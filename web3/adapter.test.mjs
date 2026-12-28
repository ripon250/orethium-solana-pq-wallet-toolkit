import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair, PublicKey, SystemProgram, TransactionV2 } from '@solana/web3.js';
import { createWeb3Wallet } from './adapter.mjs';

const b64 = (value) => Buffer.from(value).toString('base64');
const flipped = (input) => {
    const bytes = Uint8Array.from(input);
    bytes[0] ^= 1;
    return bytes;
};

// An offline, ephemeral Web3.js sponsor makes these tests independent of Orethium's installation path.
async function fixture(t) {
    const wallet = await createWeb3Wallet();
    t.after(() => wallet.destroy());
    const payer = await Keypair.generate();
    const recipient = (await Keypair.generate()).publicKey;
    const signer = new PublicKey(wallet.address);
    const blockhash = '11111111111111111111111111111111';
    const lamports = 5_000_000n;
    const tx = new TransactionV2({ feePayer: payer.publicKey, recentBlockhash: blockhash, sizeLimit: 8192 });
    tx.add(SystemProgram.transfer({ fromPubkey: signer, toPubkey: recipient, lamports }));
    tx.setComputeUnitLimit(10_000).setLoadedAccountsDataSizeLimit(65_536);
    await tx.partialSign(payer);
    const message = tx.serializeMessage();
    const wire = tx.serialize({ requireAllSignatures: false });
    const intent = Object.freeze({
        sponsor: payer.address,
        sender: wallet.address,
        recipient: recipient.toBase58(),
        blockhash,
        lamports: String(lamports),
        estimatedBytes: 3995,
    });
    const pending = Object.freeze({
        ...intent,
        format: 'orethium-sol-v2-transfer/1',
        lastValidBlockHeight: '0',
        messageBase64: b64(message),
        base64: b64(wire),
    });
    return { wallet, tx, intent, pending, message, wire, signer, context: signer.toBytes() };
}

test('Web3.js signs a pending transfer, preserving the message, transaction ID and sponsor', async (t) => {
    const { wallet, tx, intent, pending, message, wire, signer, context } = await fixture(t);
    const id = tx.id;
    const signature = await wallet.sign(message, context, intent, pending);
    assert.equal(signature.length, 2420);
    await tx.addSignature(signer, {
        scheme: 'ml-dsa-44',
        bump: wallet.bump,
        mlDsaPublicKey: wallet.publicKey,
        signature,
    });
    assert.equal(await tx.verifySignatures(), true);
    const signed = tx.serialize();
    assert.equal(signed.length, pending.estimatedBytes);
    assert.equal(tx.id, id);
    assert.deepEqual(signed.subarray(0, message.length + 65), wire.subarray(0, message.length + 65));
});

test('Web3.js rejects mismatched intent, context, amount and message bytes', async (t) => {
    const { wallet, intent, pending, message, context } = await fixture(t);
    await assert.rejects(wallet.sign(flipped(message), context, intent, pending), /wrong message/);
    await assert.rejects(wallet.sign(message, flipped(context), intent, pending), /context mismatch/);
    const altered = { ...intent, lamports: '7000000' };
    await assert.rejects(wallet.sign(message, context, altered, pending), /intent mismatch/);
    await assert.rejects(wallet.sign(message, context, altered, { ...pending, ...altered }), /wrong message/);
});

test('Web3.js checks the original sponsor signature and empty signer slot before signing', async (t) => {
    const { wallet, intent, pending, message, context, wire } = await fixture(t);
    const changed = Uint8Array.from(wire);
    changed[message.length + 1] ^= 1;
    await assert.rejects(
        wallet.sign(message, context, intent, { ...pending, base64: b64(changed) }),
        /invalid sponsor signature/,
    );
    const occupied = Uint8Array.from(wire);
    occupied[wire.length - 1] = 1;
    await assert.rejects(
        wallet.sign(message, context, intent, { ...pending, base64: b64(occupied) }),
        /wrong sender slot/,
    );
});

test('the public key is copied, and signing is disabled after destruction', async (t) => {
    const { wallet, intent, pending, message, context } = await fixture(t);
    const original = wallet.publicKey;
    wallet.publicKey.fill(0);
    assert.deepEqual(wallet.publicKey, original);
    wallet.destroy();
    await assert.rejects(wallet.sign(message, context, intent, pending), /destroyed/);
});
