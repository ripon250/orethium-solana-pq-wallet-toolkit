// No network, test keys or faucet required. All requests stop before wallet creation.
import assert from 'node:assert/strict';
import { existsSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runEdgenet, verifyEdgenet } from '../src/edgenet.mjs';

const confirm = 'edgenet-test-only';
const endpoint = 'https://edgenet.solana.com';
const genesis = 'AE5oKD8UMTERYvmqBFaUepp6YFXUHzaeZfsxm4swKqFC';
const sha = '4a6dd2f873daba301e5e67733742a0cde7295a42';
const published = { genesis_hash: genesis, nodes: [{ sha }] };

function fixture(t) {
    const temp = mkdtempDisposableSync(join(tmpdir(), 'orethium-network-test-'));
    t.after(() => temp.remove());
    return join(temp.path, 'evidence');
}

test('Edgenet requires literal opt-in before filesystem or network access', async (t) => {
    const outDir = fixture(t);
    const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected request'));
    for (const opt of [undefined, false, true, 'yes', 'edgenet-test-only ']) {
        await assert.rejects(runEdgenet({ outDir, confirm: opt }), /test confirmation required/);
    }
    assert.equal(existsSync(outDir), false);
    assert.equal(fetch.mock.callCount(), 0);
});

for (const [label, info, failure] of [
    ['wrong published genesis', { ...published, genesis_hash: 'wrong' }, /Published Edgenet genesis/],
    ['empty validator list', { ...published, nodes: [] }, /validator revision/],
    [
        'unknown validator revision',
        { ...published, nodes: [{ sha }, { sha: 'wrong' }] },
        /validator revision/,
    ],
]) {
    test('Edgenet refuses ' + label + ' without invoking RPC', async (t) => {
        const outDir = fixture(t);
        const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
            assert.equal(url, endpoint + '/info.json');
            assert.equal(options.redirect, 'error');
            return Response.json(info);
        });
        await assert.rejects(runEdgenet({ outDir, confirm }), failure);
        const report = JSON.parse(readFileSync(join(outDir, 'failure.json'), 'utf8'));
        assert.equal(report.stage, 'network');
        assert.equal(existsSync(join(outDir, 'summary.json')), false);
        await assert.rejects(runEdgenet({ outDir, confirm }), { code: 'EEXIST' });
        await assert.rejects(verifyEdgenet(outDir, { live: true }), { code: 'ENOENT' });
        assert.equal(fetch.mock.callCount(), 1);
    });
}

for (const [label, reply, failure] of [
    ['inconsistent RPC genesis', (id) => ({ id, result: 'wrong' }), /Unexpected network/],
    ['mismatched response ID', (id) => ({ id: id + 1, result: genesis }), /Mismatched response/],
    ['RPC failure', (id) => ({ id, error: { code: -1, message: 'Unavailable' } }), /getGenesisHash failed/],
    ['missing RPC result', (id) => ({ id }), /Missing result/],
]) {
    test('Edgenet stops on ' + label + ' before requesting funds', async (t) => {
        const outDir = fixture(t);
        const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
            assert.equal(options.redirect, 'error');
            if (url === endpoint + '/info.json') return Response.json(published);
            assert.equal(url, endpoint);
            const { id, method } = JSON.parse(options.body);
            assert.equal(method, 'getGenesisHash');
            return Response.json({ jsonrpc: '2.0', ...reply(id) });
        });
        await assert.rejects(runEdgenet({ outDir, confirm }), failure);
        assert.equal(fetch.mock.callCount(), 2);
        assert.equal(existsSync(join(outDir, 'attempt.json')), false);
    });
}

test('Edgenet stops if the published test grant cannot cover rent', async (t) => {
    const outDir = fixture(t);
    const methods = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (url === endpoint + '/info.json') return Response.json(published);
        assert.equal(url, endpoint);
        const { id, method } = JSON.parse(options.body);
        methods.push(method);
        const results = {
            getGenesisHash: genesis,
            getVersion: { 'solana-core': 'test' },
            getMinimumBalanceForRentExemption: 5_000_001,
        };
        assert.ok(Object.hasOwn(results, method), 'Unexpected method ' + method);
        return Response.json({ jsonrpc: '2.0', id, result: results[method] });
    });
    await assert.rejects(runEdgenet({ outDir, confirm }), /Unexpected rent/);
    assert.deepEqual(methods, ['getGenesisHash', 'getVersion', 'getMinimumBalanceForRentExemption']);
    assert.equal(existsSync(join(outDir, 'initial.json')), false);
});
