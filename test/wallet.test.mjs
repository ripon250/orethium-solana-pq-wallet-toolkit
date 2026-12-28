// Offline integration. Each provider owns a new, ephemeral Node ML-DSA-44 key.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as nativeSign } from 'node:crypto';
import test from 'node:test';
import * as kit from '../vendor/kit.mjs';
import { ml_dsa44 } from '../vendor/ml-dsa.mjs';
import {
    connectWallet,
    deriveWallet,
    generateTestWallet,
    inspectSponsoredTransfer,
    prepareSponsoredTransfer,
    signSponsoredTransfer,
    verifySponsoredTransfer,
} from '../src/wallet.mjs';

const address = (n) => kit.getAddressDecoder().decode(new Uint8Array(32).fill(n));
const raw = (encoded) => Buffer.from(encoded, 'base64');
const alternate = address(7);
function provider() {
    const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-44');
    // The final 1,312 bytes of this SubjectPublicKeyInfo are the raw ML-DSA-44 public key.
    return {
        publicKey: Uint8Array.from(publicKey.export({ type: 'spki', format: 'der' }).subarray(-1312)),
        sign: (message, context) => nativeSign(null, message, { key: privateKey, context }),
    };
}
async function sample(wallet) {
    const payer = await kit.generateKeyPairSigner();
    const input = {
        payer,
        sender: wallet.address,
        recipient: address(3),
        lamports: 5_000_000n,
        lifetime: { blockhash: address(4), lastValidBlockHeight: 1000n },
    };
    return { input, pending: await prepareSponsoredTransfer(input) };
}
function flip(encoded, index) {
    const bytes = raw(encoded);
    assert.ok(index >= 0 && index < bytes.length);
    bytes[index] ^= 1;
    return bytes.toString('base64');
}

test('a native asynchronous wallet signs the exact sponsor-approved transfer across JSON boundaries', async () => {
    const external = provider();
    let calls = 0;
    const wallet = await connectWallet({
        publicKey: external.publicKey,
        async sign(message, context, details) {
            calls++;
            assert.ok(Object.isFrozen(details));
            assert.deepEqual(details, inspectSponsoredTransfer(pending));
            assert.equal(details.lamports, '5000000');
            assert.equal(details.sponsor, input.payer.address);
            assert.equal(details.sender, wallet.address);
            assert.equal(details.recipient, input.recipient);
            assert.equal(details.blockhash, input.lifetime.blockhash);
            assert.ok(raw(pending.messageBase64).equals(message));
            assert.equal(kit.getAddressDecoder().decode(context), wallet.address);
            const signature = external.sign(message, context);
            // A provider gets isolated buffers and may reuse them after signing.
            message.fill(0);
            context.fill(0);
            return signature;
        },
    });
    const { pending, input } = await sample(wallet);
    assert.ok(Object.isFrozen(pending));
    const signed = await signSponsoredTransfer(JSON.parse(JSON.stringify(pending)), wallet);
    assert.equal(calls, 1);
    assert.ok(Object.isFrozen(signed));
    assert.equal(await verifySponsoredTransfer(JSON.parse(JSON.stringify(signed))), true);
    assert.equal(signed.estimatedBytes, 3995);
    const wire = raw(signed.base64);
    const message = raw(pending.messageBase64);
    assert.equal(message.length, 196);
    assert.equal(wire.length, pending.estimatedBytes);
    assert.equal(signed.wireBytes, wire.length);
    assert.match(signed.id, /^[0-9a-f]{64}$/);
    const partial = raw(pending.base64);
    const offset = message.length + 65;
    assert.equal(partial.length, offset + 65);
    assert.ok(partial.subarray(offset).every((byte) => byte === 0));
    assert.ok(wire.subarray(0, offset).equals(partial.subarray(0, offset)));
    assert.equal(wire[message.length], 0);
    assert.equal(wire[offset], 1);
    assert.equal(wire[offset + 1], wallet.bump);
    assert.ok(wire.subarray(offset + 2, offset + 1314).equals(external.publicKey));
    const context = kit.getAddressEncoder().encode(wallet.address);
    assert.equal(ml_dsa44.verify(wire.subarray(-2420), message, external.publicKey, { context }), true);
    assert.equal(message.readBigUInt64LE(message.length - 8), input.lamports);
    assert.equal(message.readUInt32LE(message.length - 12), 2);
});

test('a connected wallet copies the provider key and returns independent public bytes', async () => {
    const external = provider();
    const original = external.publicKey.slice();
    const wallet = await connectWallet(external);
    external.publicKey.fill(0);
    wallet.publicKey.fill(0);
    assert.ok(Buffer.from(wallet.publicKey).equals(original));
    assert.deepEqual(await deriveWallet(original), { address: wallet.address, bump: wallet.bump, scheme: 1 });
    assert.ok(Object.isFrozen(wallet));
    await assert.rejects(connectWallet({ publicKey: original }), /signing callback/);
    for (const key of [null, [], new Uint8Array(1311), new Uint8Array(1313)]) {
        await assert.rejects(deriveWallet(key), /1312-byte/);
    }
});

test('test wallet refuses further signing after destruction, previous signatures stay verifiable', async (t) => {
    const wallet = await generateTestWallet();
    t.after(() => wallet.destroy());
    const first = wallet.publicKey;
    const second = wallet.publicKey;
    assert.notEqual(first, second);
    first.fill(0);
    assert.ok(Buffer.from(wallet.publicKey).equals(second));
    const { pending } = await sample(wallet);
    const signed = await signSponsoredTransfer(pending, wallet);
    wallet.destroy();
    await assert.rejects(signSponsoredTransfer(pending, wallet), /destroyed/);
    assert.equal(await verifySponsoredTransfer(signed), true);
});

test('single transfer validates distinct accounts, blockhash and exact unsigned quantities', async () => {
    const { input } = await sample(await connectWallet(provider()));
    for (const lamports of [0n, -1n, 1n << 64n, 1, '42', 0.5]) {
        await assert.rejects(prepareSponsoredTransfer({ ...input, lamports }), /u64/);
    }
    for (const lamports of [1n, (1n << 64n) - 1n]) {
        const packet = await prepareSponsoredTransfer({ ...input, lamports });
        assert.equal(inspectSponsoredTransfer(packet).lamports, lamports.toString());
    }
    for (const recipient of [input.sender, input.payer.address, address(0), 'bad address']) {
        await assert.rejects(
            prepareSponsoredTransfer({ ...input, recipient }),
            /distinct|Invalid transfer address/,
        );
    }
    await assert.rejects(prepareSponsoredTransfer({ ...input, sender: input.payer.address }), /distinct/);
    for (const invalid of [
        { blockhash: 'bad' },
        { lastValidBlockHeight: -1n },
        { lastValidBlockHeight: 42 },
    ]) {
        await assert.rejects(
            prepareSponsoredTransfer({ ...input, lifetime: { ...input.lifetime, ...invalid } }),
            /blockhash|u64/,
        );
    }
});

test('inconsistent requests are rejected before invoking the external provider', async () => {
    let calls = 0;
    const wallet = await connectWallet({
        publicKey: provider().publicKey,
        sign() {
            calls++;
        },
    });
    const { pending } = await sample(wallet);
    const n = raw(pending.messageBase64).length;
    const cases = [
        { format: 'unknown' },
        { lamports: '5000001' },
        { lamports: '05000000' },
        { lamports: 5_000_000 },
        { lamports: '18446744073709551616' },
        { lastValidBlockHeight: '-1' },
        { sponsor: alternate },
        { sender: alternate },
        { recipient: alternate },
        { blockhash: alternate },
        { estimatedBytes: 0 },
        { messageBase64: flip(pending.messageBase64, 5) },
        { base64: pending.base64 + '\n' },
        { base64: flip(pending.base64, 15) },
        { base64: flip(pending.base64, n + 1) },
        { base64: flip(pending.base64, n + 66) },
    ];
    for (const change of cases) {
        const request = { ...pending, ...change };
        assert.throws(() => inspectSponsoredTransfer(request));
        await assert.rejects(signSponsoredTransfer(request, wallet));
    }
    await assert.rejects(signSponsoredTransfer(pending, { ...wallet, address: alternate }), /does not match/);
    await assert.rejects(
        signSponsoredTransfer(pending, { ...wallet, publicKey: provider().publicKey }),
        /does not match/,
    );
    assert.equal(calls, 0);
});

test('wallet cancellation, wrong response type, wrong size and wrong signing context fail closed', async () => {
    const external = provider();
    const wallet = await connectWallet(external);
    const { pending } = await sample(wallet);
    const attempt = (sign) => signSponsoredTransfer(pending, { ...wallet, sign });
    const decline = new Error('User declined');
    await assert.rejects(
        attempt(async () => {
            throw decline;
        }),
        (error) => error === decline,
    );
    for (const response of [null, 'signed', new Uint8Array(2419), new Uint8Array(2421)]) {
        await assert.rejects(
            attempt(() => response),
            /raw ML-DSA-44/,
        );
    }
    await assert.rejects(
        attempt((message) => external.sign(message, new Uint8Array(32))),
        /Invalid ML-DSA-44/,
    );
});

test('completed packet validation checks identity, metadata and both signatures', async () => {
    const wallet = await connectWallet(provider());
    const { pending } = await sample(wallet);
    const signed = await signSponsoredTransfer(pending, wallet);
    const n = raw(signed.messageBase64).length;
    assert.throws(() => inspectSponsoredTransfer(signed));
    await assert.rejects(verifySponsoredTransfer(pending));
    for (const change of [
        { id: '0'.repeat(64) },
        { wireBytes: signed.wireBytes - 1 },
        { recipient: alternate },
        { base64: flip(signed.base64, n + 2) },
        { base64: flip(signed.base64, n + 66) },
        { base64: flip(signed.base64, n + 67) },
        { base64: flip(signed.base64, signed.wireBytes - 1) },
    ]) {
        await assert.rejects(verifySponsoredTransfer({ ...signed, ...change }));
    }
    assert.equal(await verifySponsoredTransfer(signed), true);
});
