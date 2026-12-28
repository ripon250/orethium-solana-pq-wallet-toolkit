import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { verifyEdgenet, checkSigned, runEdgenet } from '../src/edgenet.mjs';
import {
    generateTestSponsor,
    prepareSponsoredTransfer,
    signSponsoredTransfer,
    estimateSize,
} from '../src/index.mjs';
import { crossCheck, prepareDual, signDual, verifyDual } from '../providers/dual.mjs';
import { curbline, pq402, profiles } from '../providers/pair.mjs';
const dir = fileURLToPath(new URL('../evidence/integrations/', import.meta.url));
const packet = (name, file) => JSON.parse(readFileSync(join(dir, name, file + '.json'), 'utf8'));
const change = (p, index) => {
    const bytes = Buffer.from(p.base64, 'base64');
    bytes[index] ^= 1;
    return { ...p, base64: bytes.toString('base64') };
};
for (const name of profiles) {
    test(
        name + ' receipt verifies offline, including both signatures, sponsor continuity and execution',
        async (t) => {
            t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected RPC'));
            const s = await verifyEdgenet(join(dir, name));
            const profile = packet(name, 'profile');
            assert.equal(profile.profile, name);
            assert.equal(profile.id, s.id);
            const expected = estimateSize({
                messageBytes: 196,
                ed25519: name === 'dual' ? 0 : 1,
                mlDsa44: name === 'dual' ? 2 : 1,
            });
            assert.equal(s.wireBytes, expected.total);
            assert.equal(s.estimatedBytes, s.wireBytes);
            assert.equal(s.fee, 10000);
            assert.deepEqual(s.deltas, [-10000, -5000000, 5000000]);
            assert.ok(s.finalized && s.simulation && !s.live);
            const signed = packet(name, 'signed');
            const pending = packet(name, 'pending');
            assert.equal(Buffer.from(pending.base64, 'base64').length, name === 'dual' ? 7664 : 326);
            for (const offset of [0, 216, signed.wireBytes - 1])
                assert.throws(() => crossCheck(change(signed, offset)));
        },
    );
}
test('six receipts have distinct transaction IDs, test accounts and funding IDs', () => {
    const runs = profiles.map((name) => packet(name, 'summary'));
    assert.equal(new Set(runs.map((x) => x.id)).size, 6);
    assert.equal(new Set(runs.flatMap((x) => [x.sender, x.sponsor, x.recipient])).size, 18);
    assert.equal(new Set(profiles.flatMap((p) => packet(p, 'funding').ids)).size, 12);
});
test('unknown profile is rejected before network or disk access', async (t) => {
    t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected RPC'));
    await assert.rejects(
        runEdgenet({ profile: 'unrecognized', confirm: 'edgenet-test-only' }),
        /Unknown signer/,
    );
});
const pending = packet('dual', 'pending'),
    signed = packet('dual', 'signed');
test('dual handoff rejects occupied slot, altered context, wrong key, sponsor or wire length', async () => {
    for (const i of [0, 42, 74, 196, 197, 198, 3910, 3930, 3931, 3932, 5244, 7663]) {
        await assert.rejects(verifyDual(change(pending, i), false));
        await assert.rejects(verifyDual(change(signed, i), true));
    }
    for (const edit of [
        { lamports: '05000000' },
        { lamports: '0' },
        { lamports: '1' },
        { sender: pending.recipient },
        { base64: pending.base64 + '=' },
        { base64: pending.base64.slice(0, -4) },
        { estimatedBytes: 3995 },
        { id: signed.id },
    ]) {
        await assert.rejects(verifyDual({ ...pending, ...edit }, false));
    }
    await assert.rejects(verifyDual({ ...signed, id: '0'.repeat(64) }, true));
    await assert.rejects(verifyDual({ ...signed, wireBytes: 3995 }, true));
});
test('handing a changed request to an adapter fails before the signature callback', async () => {
    let calls = 0;
    const wallet = {
        address: pending.sender,
        attach() {
            calls++;
            throw Error('unexpected signature');
        },
    };
    await assert.rejects(signDual(change(pending, 7663), wallet));
    await assert.rejects(signDual(change(pending, 3000), wallet));
    assert.equal(calls, 0);
});
test('dual signer continuity includes the advertised message lifetime and packet type', async () => {
    const accounts = [signed.sponsor, signed.sender, signed.recipient];
    for (const edit of [{ format: 'orethium-sol-v2-transfer/1' }, { lastValidBlockHeight: '1' }])
        await assert.rejects(checkSigned(signed, accounts, { ...pending, ...edit }));
    await assert.rejects(checkSigned(signed, accounts, packet('reference', 'pending')));
});
async function example(payer, wallet) {
    return {
        payer,
        sender: wallet.address,
        recipient: (await generateTestSponsor()).address,
        lamports: 5000000n,
        lifetime: { blockhash: (await generateTestSponsor()).address, lastValidBlockHeight: 2345n },
    };
}
test('fresh Curbline and PQ402 keys sign the same Kit callback contract once each', async (t) => {
    for (const create of [curbline, pq402]) {
        const wallet = create();
        t.after(() => wallet.destroy());
        const transfer = await example(await generateTestSponsor(), wallet);
        const partial = await prepareSponsoredTransfer(transfer);
        const complete = await signSponsoredTransfer(partial, wallet);
        crossCheck(complete);
        await assert.rejects(signSponsoredTransfer(partial, wallet));
    }
});
test('fresh native PQ402 attach preserves the entire Curbline fee signature and sender key', async (t) => {
    const payer = curbline(),
        wallet = pq402();
    t.after(() => {
        wallet.destroy();
        payer.destroy();
    });
    const transfer = await example(payer, wallet);
    const partial = await prepareDual(transfer, wallet);
    const complete = await signDual(partial, wallet);
    await checkSigned(complete, [payer.address, wallet.address, transfer.recipient], partial);
    await assert.rejects(signDual(partial, wallet));
    await assert.rejects(prepareDual(transfer, wallet));
});
