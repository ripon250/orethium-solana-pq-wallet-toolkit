import assert from 'node:assert/strict';
import test from 'node:test';
import {
    connectWallet,
    generateTestSponsor,
    inspectSponsoredTransfer,
    prepareSponsoredTransfer,
    signSponsoredTransfer,
    verifySponsoredTransfer,
} from '../src/index.mjs';
import { createReferenceWallet } from './adapter.mjs';
import { toAddressBytes } from './node_modules/.reference-pq-wallet/pda.js';
import {
    deserializeTransactionV2,
    verifyTransactionV2Signatures,
} from './node_modules/.reference-pq-wallet/txv2.js';

async function fixture(t) {
    const wallet = await createReferenceWallet();
    t.after(() => wallet.destroy());
    const pending = await prepareSponsoredTransfer({
        payer: await generateTestSponsor(),
        recipient: (await generateTestSponsor()).address,
        sender: wallet.address,
        lamports: 1_000_000n,
        lifetime: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 0n },
    });
    return {
        wallet,
        pending,
        message: Buffer.from(pending.messageBase64, 'base64'),
        context: toAddressBytes(wallet.address),
        intent: inspectSponsoredTransfer(pending),
        wire: Buffer.from(pending.base64, 'base64'),
    };
}

test('the reference wallet signs a Kit transfer and both implementations verify the final wire', async (t) => {
    const { wallet, pending, message, wire } = await fixture(t);
    const signer = await connectWallet({
        publicKey: wallet.publicKey,
        sign: (m, c, intent) => wallet.sign(m, c, intent, pending),
    });
    assert.equal(signer.address, wallet.address);
    assert.equal(signer.bump, wallet.bump);
    const signed = await signSponsoredTransfer(pending, signer);
    assert.equal(await verifySponsoredTransfer(signed), true);
    assert.equal(signed.wireBytes, 3995);
    const final = Buffer.from(signed.base64, 'base64');
    assert.deepEqual(final.subarray(0, message.length + 65), wire.subarray(0, message.length + 65));
    const tx = deserializeTransactionV2(Uint8Array.from(final));
    assert.equal(verifyTransactionV2Signatures(tx).valid, true);
    assert.deepEqual(
        tx.signatures.map((s) => [s.scheme, s.signature.length]),
        [
            [0, 64],
            [1, 2420],
        ],
    );
    assert.deepEqual(tx.signatures[1].publicKey, wallet.publicKey);
});

test('the adapter refuses changed intent, context and message bytes', async (t) => {
    const { wallet, pending, message, context, intent } = await fixture(t);
    const wrongAmount = { ...intent, lamports: '1' };
    await assert.rejects(wallet.sign(message, context, wrongAmount, pending), /intent mismatch/);
    await assert.rejects(
        wallet.sign(message, context, wrongAmount, { ...pending, ...wrongAmount }),
        /details do not match/,
    );
    const wrongContext = context.slice();
    wrongContext[0] ^= 1;
    await assert.rejects(wallet.sign(message, wrongContext, intent, pending), /context mismatch/);
    message[0] ^= 1;
    await assert.rejects(wallet.sign(message, context, intent, pending), /wrong message/);
});

test('the adapter refuses invalid sponsor signatures and occupied wallet slots', async (t) => {
    const { wallet, pending, message, context, intent, wire } = await fixture(t);
    const altered = (index) => {
        const bytes = Buffer.from(wire);
        bytes[index] ^= 1;
        return { ...pending, base64: bytes.toString('base64') };
    };
    await assert.rejects(
        wallet.sign(message, context, intent, altered(message.length + 1)),
        /Invalid Ed25519 sponsor signature/,
    );
    await assert.rejects(
        wallet.sign(message, context, intent, altered(wire.length - 1)),
        /Wallet signature slot must be empty/,
    );
});

test('public key access returns a copy and disconnect disables signing', async (t) => {
    const { wallet, pending, message, context, intent } = await fixture(t);
    const original = wallet.publicKey;
    wallet.publicKey.fill(0);
    assert.deepEqual(wallet.publicKey, original);
    await wallet.destroy();
    await assert.rejects(wallet.sign(message, context, intent, pending), /destroyed/);
});
