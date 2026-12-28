// Public, experimental Solana Edgenet only. No endpoint override or user-supplied keys.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as kit from '../vendor/kit.mjs';
import { createPair, profiles } from '../providers/pair.mjs';
import { prepareDual, signDual, dualFormat, verifyDual, crossCheck } from '../providers/dual.mjs';
import {
    generateTestWallet,
    inspectSponsoredTransfer,
    prepareSponsoredTransfer,
    signSponsoredTransfer,
    verifySponsoredTransfer,
} from './wallet.mjs';

const endpoint = 'https://edgenet.solana.com';
const genesis = 'AE5oKD8UMTERYvmqBFaUepp6YFXUHzaeZfsxm4swKqFC';
const agave = '4a6dd2f873daba301e5e67733742a0cde7295a42';
const amount = 5_000_000;
const grant = 10_000_000;
const confirmed = { commitment: 'confirmed' };
const finalized = { commitment: 'finalized' };
const now = () => new Date().toISOString();
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const read = (dir, name) => JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'));

async function fetchJson(url, options) {
    const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw Error('Edgenet HTTP ' + response.status);
    return response.json();
}
let nextId = 0;
async function rpc(method, params = []) {
    const id = ++nextId;
    const data = await fetchJson(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    assert.equal(data.jsonrpc, '2.0');
    assert.equal(data.id, id, 'Mismatched response to ' + method);
    if (data.error) throw Error(method + ' failed ' + JSON.stringify(data.error));
    assert.ok('result' in data, 'Missing result for ' + method);
    return data.result;
}
async function checkGenesis() {
    assert.equal(await rpc('getGenesisHash'), genesis, 'Unexpected network or Edgenet reset');
}
async function identifyNetwork() {
    const cluster = await fetchJson(endpoint + '/info.json');
    assert.equal(cluster.genesis_hash, genesis, 'Published Edgenet genesis changed');
    assert.ok(
        Array.isArray(cluster.nodes) && cluster.nodes.length && cluster.nodes.every((n) => n.sha === agave),
        'Published Edgenet validator revision changed',
    );
    await checkGenesis();
    const version = await rpc('getVersion');
    const rent = await rpc('getMinimumBalanceForRentExemption', [0, finalized]);
    const network = {
        endpoint,
        genesis,
        agave,
        version,
        publishedNodes: cluster.nodes.length,
        rent,
        observedAt: now(),
    };
    checkNetwork(network);
    return network;
}
function checkNetwork(network) {
    assert.equal(network.endpoint, endpoint);
    assert.equal(network.genesis, genesis);
    assert.equal(network.agave, agave);
    assert.ok(positive(network.publishedNodes));
    assert.ok(typeof network.version?.['solana-core'] === 'string' && network.version['solana-core'].length);
    assert.ok(positive(network.rent) && network.rent <= Math.min(amount, grant - amount), 'Unexpected rent');
}
// Only polling reads repeat. Never send a second transfer or request replacement funds on timeout.
async function poll(label, get) {
    const end = Date.now() + 90_000;
    do {
        const result = await get();
        if (result) return result;
        await delay(1200);
    } while (Date.now() < end);
    throw Error(label + ' timed out. Check recorded IDs before starting another run.');
}
function checkStatus(response, count) {
    assert.equal(response.value.length, count);
    for (const item of response.value) {
        assert.equal(item?.confirmationStatus, 'finalized');
        assert.equal(item.err, null);
        assert.ok(positive(item.slot) && item.slot <= response.context.slot);
    }
    return Math.max(...response.value.map((item) => item.slot));
}
async function waitForFinality(ids) {
    return poll('Finalization', async () => {
        const response = await rpc('getSignatureStatuses', [ids]);
        assert.equal(response.value.length, ids.length);
        for (const item of response.value) if (item) assert.equal(item.err, null, 'Transaction failed');
        if (response.value.some((item) => item?.confirmationStatus !== 'finalized')) return null;
        checkStatus(response, ids.length);
        return response;
    });
}
async function balances(addresses, minContextSlot = 0) {
    const data = await rpc('getMultipleAccounts', [
        addresses,
        { ...finalized, minContextSlot, encoding: 'base64' },
    ]);
    assert.ok(positive(data.context.slot) && data.context.slot >= minContextSlot);
    return { slot: data.context.slot, balances: data.value.map((a) => (a === null ? 0 : a.lamports)) };
}
const lookup = (id) =>
    rpc('getTransaction', [id, { ...finalized, encoding: 'base64', maxSupportedTransactionVersion: 2 }]);

export async function checkSigned(signed, addresses, pending) {
    assert.equal(pending.format, signed.format);
    const dual = signed.format === dualFormat;
    if (dual) {
        await verifyDual(pending, false);
        await verifyDual(signed, true);
    } else {
        inspectSponsoredTransfer(pending);
        assert.equal(await verifySponsoredTransfer(signed), true);
    }
    crossCheck(signed);
    assert.deepEqual([signed.sponsor, signed.sender, signed.recipient], addresses);
    assert.equal(new Set(addresses).size, 3);
    assert.equal(signed.lamports, String(amount));
    assert.match(signed.id, /^[0-9a-f]{64}$/);
    assert.equal(signed.estimatedBytes, signed.wireBytes);
    assert.equal(Buffer.from(signed.base64, 'base64').length, signed.wireBytes);
    for (const field of [
        'sponsor',
        'sender',
        'recipient',
        'lamports',
        'messageBase64',
        'estimatedBytes',
        'blockhash',
        'lastValidBlockHeight',
    ]) {
        assert.equal(pending[field], signed[field], 'Wallet changed ' + field);
    }
    // Both envelopes were validated independently. The wallet must preserve the
    // sponsor's signature and append only its own typed signature.
    const prefix = dual
        ? signed.wireBytes - 2420
        : Buffer.from(signed.messageBase64, 'base64').length +
          kit.getTypedSignatureLength(kit.ED25519_SIGNATURE_SCHEME);
    assert.ok(
        Buffer.from(pending.base64, 'base64')
            .subarray(0, prefix)
            .equals(Buffer.from(signed.base64, 'base64').subarray(0, prefix)),
        'Wallet changed sponsor signature',
    );
}
function checkExecution(result, fee) {
    assert.equal(result.err, null, 'Validator rejected transfer');
    assert.equal(result.fee, fee);
    assert.deepEqual(result.preBalances.slice(0, 3), [grant, grant, 0]);
    assert.deepEqual(result.postBalances.slice(0, 3), [grant - fee, grant - amount, amount]);
    assert.deepEqual(result.preBalances.slice(3), result.postBalances.slice(3));
}
function checkQuote(fee, rent) {
    assert.ok(positive(fee) && grant - fee >= rent, 'Invalid fee or insufficient test balance');
}
function checkHistory(history, signed, slot, fee) {
    assert.ok(history, 'Finalized transaction unavailable on Edgenet');
    assert.equal(history.version, 2);
    assert.equal(history.slot, slot);
    assert.deepEqual(history.transaction, [signed.base64, 'base64']);
    checkExecution(history.meta, fee);
    assert.ok(positive(history.meta.computeUnitsConsumed));
}

export async function runEdgenet({ outDir, confirm, profile = 'original' } = {}) {
    assert.ok(profile === 'original' || profiles.includes(profile), 'Unknown signer profile');
    assert.equal(confirm, 'edgenet-test-only', 'Explicit Edgenet test confirmation required');
    assert.ok(typeof outDir === 'string' && outDir.trim(), 'Supply a new evidence directory');
    mkdirSync(outDir, { recursive: false });
    const save = (name, data) =>
        writeFileSync(join(outDir, name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    let stage = 'network';
    try {
        const network = await identifyNetwork();
        save('network', network);
        stage = 'fresh accounts';
        const recipient = (await kit.generateKeyPairSigner()).address;
        const { payer, wallet } =
            profile === 'original'
                ? { payer: await kit.generateKeyPairSigner(), wallet: await generateTestWallet() }
                : await createPair(profile, recipient, BigInt(amount));
        let signed;
        try {
            const addresses = [payer.address, wallet.address, recipient];
            assert.equal(new Set(addresses).size, 3);
            const initial = await balances(addresses);
            save('initial', { addresses, ...initial });
            assert.deepEqual(initial.balances, [0, 0, 0]);
            stage = 'test funding';
            const ids = [];
            for (const address of addresses.slice(0, 2)) {
                await checkGenesis();
                const id = await rpc('requestAirdrop', [address, grant, confirmed]);
                save('airdrop-' + (ids.length + 1), { address, grant, id });
                assert.ok(typeof id === 'string' && id.length && !ids.includes(id));
                ids.push(id);
            }
            const finality = await waitForFinality(ids);
            save('funding', { ids, addresses, grant, finality });
            const before = await balances(addresses, checkStatus(finality, 2));
            save('before', before);
            assert.deepEqual(before.balances, [grant, grant, 0]);
            stage = 'external wallet signing';
            const life = (await rpc('getLatestBlockhash', [confirmed])).value;
            assert.ok(positive(life.lastValidBlockHeight));
            const transfer = {
                payer,
                sender: wallet.address,
                recipient,
                lamports: BigInt(amount),
                lifetime: {
                    blockhash: life.blockhash,
                    lastValidBlockHeight: BigInt(life.lastValidBlockHeight),
                },
            };
            const pending =
                profile === 'dual'
                    ? await prepareDual(transfer, wallet)
                    : await prepareSponsoredTransfer(transfer);
            save('pending', pending);
            signed =
                profile === 'dual'
                    ? await signDual(pending, wallet)
                    : await signSponsoredTransfer(pending, wallet);
            await checkSigned(signed, addresses, pending);
            save('signed', signed);
            if (profile !== 'original')
                save('profile', {
                    profile,
                    id: signed.id,
                    node: process.version,
                    platform: process.platform,
                    arch: process.arch,
                });
        } finally {
            try {
                await wallet.destroy();
            } finally {
                await payer.destroy?.();
            }
        }
        stage = 'simulation';
        const quote = await rpc('getFeeForMessage', [signed.messageBase64, confirmed]);
        save('quote', quote);
        checkQuote(quote.value, network.rent);
        const sim = await rpc('simulateTransaction', [
            signed.base64,
            { ...confirmed, encoding: 'base64', sigVerify: true },
        ]);
        save('simulation', sim);
        checkExecution(sim.value, quote.value);
        assert.ok(positive(sim.value.unitsConsumed));
        stage = 'submission';
        await checkGenesis();
        const height = await rpc('getBlockHeight', [confirmed]);
        assert.ok(
            positive(height) && BigInt(height) <= BigInt(signed.lastValidBlockHeight),
            'Expired blockhash',
        );
        save('attempt', { id: signed.id, height, observedAt: now() });
        const id = await rpc('sendTransaction', [
            signed.base64,
            {
                encoding: 'base64',
                skipPreflight: false,
                preflightCommitment: 'confirmed',
                maxRetries: 3,
            },
        ]);
        save('submitted', { id });
        assert.equal(id, signed.id);
        stage = 'finalization';
        const status = await waitForFinality([id]);
        save('finality', status);
        const slot = checkStatus(status, 1);
        save('after', await balances([signed.sponsor, signed.sender, signed.recipient], slot));
        save('transaction', await poll('Finalized history', () => lookup(id)));
        stage = 'receipt verification';
        const summary = await inspect(outDir, now());
        save('summary', summary);
        return summary;
    } catch (error) {
        save('failure', { stage, observedAt: now(), message: String(error.message).slice(0, 500) });
        throw error;
    }
}

async function inspect(dir, observedAt) {
    const load = (name) => read(dir, name);
    const network = load('network');
    checkNetwork(network);
    const initial = load('initial');
    const funding = load('funding');
    assert.deepEqual(initial.balances, [0, 0, 0]);
    assert.deepEqual(funding.addresses, initial.addresses);
    assert.equal(funding.grant, grant);
    assert.equal(funding.ids.length, 2);
    assert.equal(new Set(funding.ids).size, 2);
    funding.ids.forEach((id, i) =>
        assert.deepEqual(load('airdrop-' + (i + 1)), { id, grant, address: initial.addresses[i] }),
    );
    const before = load('before');
    assert.ok(before.slot >= checkStatus(funding.finality, 2));
    assert.deepEqual(before.balances, [grant, grant, 0]);
    const signed = load('signed');
    await checkSigned(signed, initial.addresses, load('pending'));
    const { id, sponsor, sender, recipient, lamports, estimatedBytes, wireBytes } = signed;
    const attempt = load('attempt');
    assert.equal(attempt.id, id);
    assert.ok(positive(attempt.height) && BigInt(attempt.height) <= BigInt(signed.lastValidBlockHeight));
    assert.equal(load('submitted').id, id);
    const fee = load('quote').value;
    checkQuote(fee, network.rent);
    const sim = load('simulation').value;
    checkExecution(sim, fee);
    const slot = checkStatus(load('finality'), 1);
    assert.ok(slot >= before.slot);
    const history = load('transaction');
    checkHistory(history, signed, slot, fee);
    const after = load('after');
    assert.ok(after.slot >= slot);
    assert.deepEqual(after.balances, history.meta.postBalances.slice(0, 3));
    const deltas = after.balances.map((v, i) => v - before.balances[i]);
    const unitsConsumed = history.meta.computeUnitsConsumed;
    assert.equal(sim.unitsConsumed, unitsConsumed);
    const wireSha256 = createHash('sha256').update(Buffer.from(signed.base64, 'base64')).digest('hex');
    assert.equal(new Date(observedAt).toISOString(), observedAt);
    return {
        id,
        slot,
        fee,
        estimatedBytes,
        wireBytes,
        wireSha256,
        unitsConsumed,
        sponsor,
        sender,
        recipient,
        lamports,
        deltas,
        endpoint,
        genesis,
        agave,
        nodeVersion: network.version,
        version: 2,
        simulation: true,
        finalized: true,
        observedAt,
    };
}

export async function verifyEdgenet(outDir, { live = false } = {}) {
    assert.equal(typeof live, 'boolean');
    const stored = read(outDir, 'summary');
    const summary = await inspect(outDir, stored.observedAt);
    assert.deepEqual(summary, stored, 'Summary differs from saved evidence');
    if (live) {
        await checkGenesis();
        const history = await lookup(summary.id);
        checkHistory(history, read(outDir, 'signed'), summary.slot, summary.fee);
        assert.equal(history.meta.computeUnitsConsumed, summary.unitsConsumed);
    }
    return { ...summary, live };
}
