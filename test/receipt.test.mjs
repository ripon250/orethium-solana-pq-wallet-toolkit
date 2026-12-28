// Checks the archived capture, including readback using a mock RPC. Never contacts the network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyEdgenet } from '../src/edgenet.mjs';

const archived = fileURLToPath(new URL('../evidence/edgenet/', import.meta.url));
const id = 'f04f8ecc7aa8b6ceac831c124bc215a4d0c7b3e1f4e7d37aac54a731a57782e2';
const digest = '729f03492a5e8105c266556ad200ae282685cb7acc1887d0f53bb3fea2082bb8';
const genesis = 'AE5oKD8UMTERYvmqBFaUepp6YFXUHzaeZfsxm4swKqFC';
const load = (name) => JSON.parse(readFileSync(join(archived, name + '.json'), 'utf8'));

test('archived transfer matches the recorded Edgenet slot, wire digest and exact settlement', async (t) => {
    const fetch = t.mock.method(globalThis, 'fetch', () =>
        assert.fail('Offline verification used the network'),
    );
    const summary = await verifyEdgenet(archived);
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(summary.id, id);
    assert.equal(summary.genesis, genesis);
    assert.equal(summary.slot, 2013589);
    assert.equal(summary.version, 2);
    assert.equal(summary.lamports, '5000000');
    assert.equal(summary.fee, 10_000);
    assert.equal(summary.unitsConsumed, 150);
    assert.equal(summary.estimatedBytes, 3995);
    assert.equal(summary.wireBytes, summary.estimatedBytes);
    assert.deepEqual(summary.deltas, [-10_000, -5_000_000, 5_000_000]);
    assert.equal(
        summary.deltas.reduce((sum, d) => sum + d),
        -summary.fee,
    );
    assert.equal(summary.wireSha256, digest);
    assert.equal(summary.simulation, true);
    assert.equal(summary.finalized, true);
    assert.equal(summary.live, false);
    const wire = Buffer.from(load('transaction').transaction[0], 'base64');
    assert.equal(createHash('sha256').update(wire).digest('hex'), digest);
    assert.equal(wire[0], 0x82);
    assert.equal(wire.readBigUInt64LE(188), 5_000_000n);
    for (const envelope of [load('pending'), load('signed')]) {
        assert.equal(
            Object.keys(envelope).some((key) => /privateKey|secretKey|mnemonic|seed/i.test(key)),
            false,
        );
    }
});

const changes = [
    [
        'network',
        (data) => {
            data.genesis = 'other';
        },
    ],
    [
        'network',
        (data) => {
            data.agave = 'other';
        },
    ],
    [
        'initial',
        (data) => {
            data.balances[0] = 1;
        },
    ],
    [
        'airdrop-1',
        (data) => {
            data.grant++;
        },
    ],
    [
        'airdrop-2',
        (data) => {
            data.address = 'other';
        },
    ],
    [
        'funding',
        (data) => {
            data.finality.value[1].err = 'failed';
        },
    ],
    [
        'before',
        (data) => {
            data.balances[1]--;
        },
    ],
    [
        'pending',
        (data) => {
            data.lamports = '4999999';
        },
    ],
    [
        'signed',
        (data) => {
            data.id = '0'.repeat(64);
        },
    ],
    [
        'signed',
        (data) => {
            const wire = Buffer.from(data.base64, 'base64');
            wire[wire.length - 1] ^= 1;
            data.base64 = wire.toString('base64');
        },
    ],
    [
        'quote',
        (data) => {
            data.value++;
        },
    ],
    [
        'simulation',
        (data) => {
            data.value.err = 'failed';
        },
    ],
    [
        'simulation',
        (data) => {
            data.value.postBalances[2]--;
        },
    ],
    [
        'attempt',
        (data) => {
            data.height = Number.MAX_SAFE_INTEGER;
        },
    ],
    [
        'submitted',
        (data) => {
            data.id = 'other';
        },
    ],
    [
        'finality',
        (data) => {
            data.value[0].confirmationStatus = 'confirmed';
        },
    ],
    [
        'after',
        (data) => {
            data.balances[0]++;
        },
    ],
    [
        'transaction',
        (data) => {
            data.slot++;
        },
    ],
    [
        'transaction',
        (data) => {
            data.version = 1;
        },
    ],
    [
        'transaction',
        (data) => {
            data.meta.fee++;
        },
    ],
    [
        'transaction',
        (data) => {
            data.meta.computeUnitsConsumed++;
        },
    ],
    [
        'transaction',
        (data) => {
            data.transaction[0] = '';
        },
    ],
    [
        'summary',
        (data) => {
            data.finalized = false;
        },
    ],
    [
        'summary',
        (data) => {
            data.wireSha256 = '0'.repeat(64);
        },
    ],
];

test('modified copies of every receipt stage fail locally before any readback', async (t) => {
    const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Bad evidence reached the network'));
    const scratch = mkdtempDisposableSync(join(tmpdir(), 'orethium-receipt-'));
    t.after(() => scratch.remove());
    const dir = join(scratch.path, 'copy');
    cpSync(archived, dir, { recursive: true });
    const original = await verifyEdgenet(dir);
    assert.equal(original.id, id);
    for (const [index, [name, change]] of changes.entries()) {
        const target = join(dir, name + '.json');
        const value = load(name);
        change(value);
        writeFileSync(target, JSON.stringify(value));
        await assert.rejects(
            verifyEdgenet(dir, { live: true }),
            (error) => error.code !== 'ENOENT',
            'Accepted modified ' + name + ' at case ' + index,
        );
        assert.equal(fetch.mock.callCount(), 0);
        writeFileSync(target, JSON.stringify(load(name)));
    }
    assert.deepEqual(await verifyEdgenet(dir), original);
});

test('mocked readback requests only pinned genesis and finalized history with v2 support', async (t) => {
    const calls = [];
    const history = load('transaction');
    let currentGenesis = genesis;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://edgenet.solana.com');
        assert.equal(options.method, 'POST');
        assert.equal(options.redirect, 'error');
        const req = JSON.parse(options.body);
        calls.push(req.method);
        if (req.method === 'getGenesisHash') {
            assert.deepEqual(req.params, []);
            return Response.json({ jsonrpc: '2.0', id: req.id, result: currentGenesis });
        }
        assert.equal(req.method, 'getTransaction');
        assert.deepEqual(req.params, [
            id,
            { commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 2 },
        ]);
        return Response.json({ jsonrpc: '2.0', id: req.id, result: history });
    });
    assert.equal((await verifyEdgenet(archived, { live: true })).live, true);
    assert.deepEqual(calls, ['getGenesisHash', 'getTransaction']);
    history.slot++;
    await assert.rejects(verifyEdgenet(archived, { live: true }));
    assert.deepEqual(calls.slice(2), ['getGenesisHash', 'getTransaction']);
    currentGenesis = 'other';
    await assert.rejects(verifyEdgenet(archived, { live: true }), /Unexpected network/);
    assert.deepEqual(calls.slice(4), ['getGenesisHash']);
});
