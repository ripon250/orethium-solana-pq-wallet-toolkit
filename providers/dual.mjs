import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import * as kit from '../vendor/kit.mjs';
import { build, deriveWallet } from '../src/wallet.mjs';
import * as sdk from './engine.mjs';

const b64 = (data) => Buffer.from(data).toString('base64');
export const dualFormat = 'orethium-sol-v2-dual/1';
function compile({ sponsor, sender, recipient, lamports, blockhash, lastValidBlockHeight }) {
    for (const value of [lamports, lastValidBlockHeight])
        assert.ok(typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value));
    const payer = { ...kit.createNoopSigner(sponsor), scheme: kit.ML_DSA_44_SIGNATURE_SCHEME };
    const tx = build(payer, sender, recipient, BigInt(lamports), {
        blockhash,
        lastValidBlockHeight: BigInt(lastValidBlockHeight),
    });
    const message = kit.compileTransaction(tx).messageBytes;
    const estimatedBytes = kit.getTransactionMessageSize(tx);
    assert.equal(message.length, 196);
    assert.equal(estimatedBytes, 7664);
    assert.ok(estimatedBytes <= kit.V1_TRANSACTION_SIZE_LIMIT);
    return { message, estimatedBytes };
}

export async function verifyDual(packet, complete) {
    assert.equal(packet.format, dualFormat);
    assert.equal(typeof complete, 'boolean');
    const { message, estimatedBytes } = compile(packet);
    assert.equal(packet.estimatedBytes, estimatedBytes);
    assert.equal(packet.messageBase64, b64(message));
    assert.ok(typeof packet.base64 === 'string' && packet.base64.length <= 10924);
    const raw = Uint8Array.from(Buffer.from(packet.base64, 'base64'));
    assert.equal(b64(raw), packet.base64);
    assert.equal(raw.length, estimatedBytes);
    const parsed = sdk.parseTransactionV2(raw);
    assert.equal(b64(parsed.message), packet.messageBase64);
    assert.deepEqual(
        parsed.signatures.map((x) => x.scheme),
        [1, 1],
    );
    const tx = kit.getTransactionDecoder().decode(raw);
    assert.deepEqual(Object.keys(tx.signatures), [packet.sponsor, packet.sender]);
    assert.equal(b64(kit.getTransactionEncoder().encode(tx)), packet.base64);
    for (const [i, sig] of parsed.signatures.entries()) {
        const { address, bump } = await deriveWallet(sig.publicKey);
        assert.equal(address, i ? packet.sender : packet.sponsor);
        assert.equal(bump, sig.bump);
        if (i === 1 && !complete) {
            assert.ok(
                sig.signature.length === 2420 && sig.signature.every((v) => v === 0),
                'Sender placeholder must be empty',
            );
            continue;
        }
        assert.ok(sdk.verifyTypedSignature(parsed, i), 'PQ402 rejected signature');
        const key = createPublicKey({
            key: Buffer.concat([
                Buffer.from('30820532300b06096086480165030403110382052100', 'hex'),
                sig.publicKey,
            ]),
            format: 'der',
            type: 'spki',
        });
        assert.ok(
            verify(null, message, { key, context: kit.getAddressEncoder().encode(address) }, sig.signature),
            'OpenSSL rejected signature',
        );
    }
    if (complete) {
        kit.assertIsSendableTransaction(tx);
        assert.equal(packet.id, kit.getSignatureFromTransaction(tx));
        assert.equal(packet.wireBytes, raw.length);
    } else {
        assert.equal(packet.id, undefined);
        assert.equal(packet.wireBytes, undefined);
    }
    return raw;
}
export async function prepareDual({ payer, sender, recipient, lamports, lifetime }, wallet) {
    assert.equal(wallet.address, sender);
    const intent = {
        format: dualFormat,
        sponsor: payer.address,
        sender,
        recipient,
        lamports: String(lamports),
        blockhash: lifetime.blockhash,
        lastValidBlockHeight: String(lifetime.lastValidBlockHeight),
    };
    const { message, estimatedBytes } = compile(intent);
    const feeSignature = await payer.signTyped(message.slice());
    const placeholder = sdk.encodeMlDsaTypedSignature(wallet.bump, wallet.publicKey, new Uint8Array(2420));
    const pending = Object.freeze({
        ...intent,
        estimatedBytes,
        messageBase64: b64(message),
        base64: b64(sdk.serializeTransactionV2(message, [feeSignature, placeholder])),
    });
    await verifyDual(pending, false);
    return pending;
}
export async function signDual(packet, wallet) {
    const pending = Object.freeze({ ...packet });
    const raw = await verifyDual(pending, false);
    assert.equal(wallet.address, pending.sender);
    const wire = wallet.attach(raw.slice());
    assert.ok(
        Buffer.from(raw).subarray(0, -2420).equals(wire.subarray(0, -2420)),
        'Only the raw sender signature can change',
    );
    const signed = Object.freeze({
        ...pending,
        base64: b64(wire),
        id: sdk.transactionIdHex(Buffer.from(pending.messageBase64, 'base64')),
        wireBytes: wire.length,
    });
    await verifyDual(signed, true);
    return signed;
}

export function crossCheck(packet) {
    const wire = Uint8Array.from(Buffer.from(packet.base64, 'base64'));
    const receipt = sdk.verifyWireOffline(wire);
    assert.ok(receipt.ok, 'Curbline rejected transaction: ' + receipt.errors.join(', '));
    assert.equal(receipt.txid, packet.id);
    assert.equal(receipt.version, 'v2');
    assert.equal(receipt.size, packet.wireBytes);
    const tx = sdk.parseTransactionV2(wire);
    assert.equal(sdk.transactionIdHex(tx.message), packet.id);
    assert.equal(b64(tx.message), packet.messageBase64);
    assert.deepEqual(
        tx.addresses.slice(0, 3).map((a) => sdk.base58Encode(a)),
        [packet.sponsor, packet.sender, packet.recipient],
    );
    assert.deepEqual(
        tx.signatures.map((s) => s.scheme),
        [packet.format === dualFormat ? 1 : 0, 1],
    );
    for (const [i, sig] of tx.signatures.entries())
        if (sig.scheme === 1) assert.ok(sdk.verifyTypedSignature(tx, i));
    assert.deepEqual(sdk.findSystemTransfer(tx), {
        fromIndex: 1,
        toIndex: 2,
        lamports: BigInt(packet.lamports),
    });
}
