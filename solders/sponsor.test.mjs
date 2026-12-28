import test from 'node:test';
import assert from 'node:assert/strict';
import { createSoldersSponsor } from './sponsor.mjs';
import {
    build,
    generateTestWallet,
    prepareSponsoredTransfer,
    signSponsoredTransfer,
    verifySponsoredTransfer,
} from '../src/wallet.mjs';
import { generateKeyPairSigner, compileTransaction } from '../vendor/kit.mjs';

async function example(t) {
    const wallet = await generateTestWallet();
    t.after(() => wallet.destroy());
    const config = {
        sender: wallet.address,
        recipient: (await generateKeyPairSigner()).address,
        lamports: 5000000n,
    };
    const payer = await createSoldersSponsor(config);
    t.after(() => payer.destroy());
    const lifetime = { blockhash: (await generateKeyPairSigner()).address, lastValidBlockHeight: 17n };
    const tx = compileTransaction(build(payer, config.sender, config.recipient, config.lamports, lifetime));
    return { wallet, payer, config, lifetime, tx };
}
test('solders pays a single sponsored transfer and refuses reuse', async (t) => {
    const { wallet, payer, config, lifetime } = await example(t);
    const pending = await prepareSponsoredTransfer({ ...config, payer, lifetime });
    const signed = await signSponsoredTransfer(pending, wallet);
    assert.equal(await verifySponsoredTransfer(signed), true);
    await assert.rejects(prepareSponsoredTransfer({ ...config, payer, lifetime }), /single-use/);
});
for (const [label, offset] of Object.entries({
    version: 0,
    header: 2,
    blockhash: 8,
    payer: 42,
    sender: 74,
    recipient: 106,
    program: 138,
    config: 170,
    instruction: 178,
    accounts: 182,
    amount: 188,
})) {
    test('solders independently refuses changed ' + label, async (t) => {
        const { payer, tx } = await example(t);
        const messageBytes = Uint8Array.from(tx.messageBytes);
        messageBytes[offset] ^= 1;
        await assert.rejects(payer.signTransactions([{ ...tx, messageBytes }]), /rejected the transfer/);
    });
}
test('a closed sponsor refuses requests', async (t) => {
    const { payer, tx } = await example(t);
    payer.destroy();
    await assert.rejects(payer.signTransactions([tx]), /closed/);
});
