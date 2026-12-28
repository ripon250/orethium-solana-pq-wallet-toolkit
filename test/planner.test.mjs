import test from 'node:test';
import assert from 'node:assert/strict';
import * as k from '../vendor/kit.mjs';
import {
    boundaryCase,
    estimateSize,
    planBatch,
    ML_DSA_44,
    ED25519,
    generateTestWallet,
} from '../src/index.mjs';

const addr = (n) => k.getAddressDecoder().decode(new Uint8Array(32).fill(n));
const payer = { address: addr(1), scheme: ED25519 };
const signer = { address: addr(2), scheme: ML_DSA_44 };
const instruction = (address, n) => ({
    programAddress: addr(9),
    data: new Uint8Array(n),
    accounts: [{ address, role: k.AccountRole.WRITABLE_SIGNER }],
});

test('size estimator counts the sponsor, scheme byte and canonical bump', () => {
    assert.equal(estimateSize({ messageBytes: 196, ed25519: 1, mlDsa44: 1 }).total, 3995);
    assert.equal(estimateSize({ messageBytes: 196, ed25519: 2, mlDsa44: 0 }).total, 326);
    assert.equal(estimateSize({ messageBytes: 660, ed25519: 1, mlDsa44: 2 }).remaining, -1);
    assert.equal(estimateSize({ messageBytes: 659, ed25519: 1, mlDsa44: 2 }).fits, true);
    for (const [m, e, p] of [
        [0, 1, 1],
        [2, 0, 0],
        [2, -1, 1],
        [1.5, 1, 1],
        [200, 2, Infinity],
        [200, '1', 0],
        [1024, 256, 0],
    ]) {
        assert.throws(() => estimateSize({ messageBytes: m, ed25519: e, mlDsa44: p }), RangeError);
    }
});
for (const [b, shared, expected] of [
    [238, false, [8191]],
    [239, false, [8192]],
    [240, false, [4182, 4182]],
    [240, true, [4427]],
]) {
    test('real signatures agree with plan for payloads 240 and ' + b + ', shared ' + shared, async (t) => {
        const plan = await boundaryCase(240, b, shared);
        assert.deepEqual(
            plan.transactions.map((x) => x.total),
            expected,
        );
        const sponsor = await k.generateKeyPairSigner();
        const a = await generateTestWallet(),
            c = shared ? a : await generateTestWallet();
        t.after(() => {
            a.destroy();
            c.destroy();
        });
        const wallets = await Promise.all(
            [a, c].map((w) =>
                k.createTypedSigner({ publicKey: w.publicKey, scheme: ML_DSA_44, sign: w.sign }),
            ),
        );
        if (shared) wallets[1] = wallets[0];
        const ixs = wallets.map((w, i) => {
            const ix = instruction(w.address, i ? b : 240);
            ix.accounts[0].signer = w;
            return ix;
        });
        for (const row of plan.transactions) {
            const msg = k.pipe(
                k.createTransactionMessage({ version: 2 }),
                (m) => k.setTransactionMessageFeePayerSigner(sponsor, m),
                (m) =>
                    k.setTransactionMessageLifetimeUsingBlockhash(
                        { blockhash: addr(5), lastValidBlockHeight: 0n },
                        m,
                    ),
                (m) => k.appendTransactionMessageInstructions(ixs.slice(row.start, row.endExclusive), m),
            );
            const tx = await k.signTransactionMessageWithSigners(msg);
            assert.equal(k.getTransactionEncoder().encode(tx).length, row.total);
        }
    });
}
test('planner ignores unused signers and deduplicates the payer by address', async () => {
    const plan = await planBatch({
        payer: signer,
        signers: [signer, payer],
        instructions: [instruction(signer.address, 8)],
    });
    assert.equal(plan.transactions[0].ed25519, 0);
    assert.equal(plan.transactions[0].mlDsa44, 1);
});
test('missing, unknown, duplicate conflicting and mismatched scheme information fails', async () => {
    const instructions = [instruction(signer.address, 4)];
    await assert.rejects(planBatch({ payer, instructions }), /Missing/);
    await assert.rejects(
        planBatch({ payer, signers: [signer, { ...signer, scheme: 0 }], instructions }),
        /Conflicting/,
    );
    await assert.rejects(planBatch({ payer: { ...payer, scheme: 9 }, instructions }), /Specify/);
    instructions[0].accounts[0].signer = payer;
    await assert.rejects(planBatch({ payer, signers: [signer], instructions }), /disagrees/);
});
test('planner rejects a single instruction that cannot fit', async () => {
    await assert.rejects(
        planBatch({ payer, signers: [signer], instructions: [instruction(signer.address, 5000)] }),
    );
});
