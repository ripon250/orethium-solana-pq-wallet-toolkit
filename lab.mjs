import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPair, profiles } from './providers/pair.mjs';
import { prepareDual, signDual } from './providers/dual.mjs';
import { prepareSponsoredTransfer, signSponsoredTransfer, generateTestSponsor } from './src/index.mjs';
import { checkSigned, runEdgenet, verifyEdgenet } from './src/edgenet.mjs';

const [mode, arg, flag, outDir, ...extra] = process.argv.slice(2);
const known = (p) => assert.ok(profiles.includes(p), 'Use a profile from ' + profiles.join(', '));
async function local(name) {
    known(name);
    const recipient = (await generateTestSponsor()).address;
    const lifetime = { blockhash: (await generateTestSponsor()).address, lastValidBlockHeight: 12345n };
    const lamports = 5000000n;
    const { payer, wallet } = await createPair(name, recipient, lamports);
    try {
        const transfer = { payer, sender: wallet.address, recipient, lamports, lifetime };
        const pending =
            name === 'dual' ? await prepareDual(transfer, wallet) : await prepareSponsoredTransfer(transfer);
        const signed =
            name === 'dual' ? await signDual(pending, wallet) : await signSponsoredTransfer(pending, wallet);
        await checkSigned(signed, [payer.address, wallet.address, recipient], pending);
        console.log(name, 'offline verified', signed.wireBytes, 'bytes');
    } finally {
        try {
            await wallet.destroy();
        } finally {
            await payer.destroy?.();
        }
    }
}
const display = (p, s) =>
    console.log(
        p,
        s.id,
        'slot',
        s.slot,
        s.wireBytes,
        'bytes',
        s.fee,
        'fee',
        s.live ? 'verified against RPC' : 'verified from receipt',
    );
try {
    assert.equal(extra.length, 0);
    if (mode === 'local' && !flag && !outDir) {
        for (const p of arg === 'all' ? profiles : [arg]) await local(p);
    } else if (mode === 'run' && flag === '--edgenet-test-only' && outDir) {
        known(arg);
        const summary = await runEdgenet({ profile: arg, outDir, confirm: 'edgenet-test-only' });
        display(arg, { ...summary, live: true });
    } else if (mode === 'verify' && arg && (!flag || flag === '--live') && !outDir) {
        display(arg, await verifyEdgenet(arg, { live: flag === '--live' }));
    } else if (mode === 'verify-all' && (!arg || arg === '--live') && !flag && !outDir) {
        const ids = new Set(),
            keys = new Set();
        for (const p of profiles) {
            const dir = join('evidence', 'integrations', p);
            const summary = await verifyEdgenet(dir, { live: arg === '--live' });
            const meta = JSON.parse(readFileSync(join(dir, 'profile.json'), 'utf8'));
            assert.equal(meta.profile, p);
            assert.equal(summary.id, meta.id);
            assert.equal(summary.wireBytes, p === 'dual' ? 7664 : 3995);
            ids.add(summary.id);
            for (const account of [summary.sponsor, summary.sender, summary.recipient]) keys.add(account);
            display(p, summary);
        }
        assert.equal(ids.size, profiles.length);
        assert.equal(keys.size, profiles.length * 3);
    } else
        throw Error(
            'Usage: node lab.mjs local <profile|all> | run <profile> --edgenet-test-only <new-directory> | verify <directory> [--live] | verify-all [--live]',
        );
} catch (e) {
    console.error(
        e.stack
            ?.split('\n')
            .slice(0, 7)
            .map((line) => line.slice(0, 240))
            .join('\n') || 'Verification failed',
    );
    process.exitCode = 1;
}
