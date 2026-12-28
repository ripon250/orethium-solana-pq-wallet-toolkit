import os from 'node:os';
import { performance } from 'node:perf_hooks';
import {
    generateTestWallet,
    prepareSponsoredTransfer,
    signSponsoredTransfer,
    verifySponsoredTransfer,
} from './wallet.mjs';
import * as kit from '../vendor/kit.mjs';
import { boundaryCase } from './planner.mjs';

const round = (n) => +n.toFixed(3);
function distribution(values) {
    const v = values.slice().sort((a, b) => a - b);
    const percentile = (p) => round(v[Math.ceil(p * v.length) - 1]);
    return {
        medianMs: percentile(0.5),
        p95Ms: percentile(0.95),
        minMs: round(v[0]),
        meanMs: round(v.reduce((s, x) => s + x, 0) / v.length),
    };
}
export async function benchmark(rounds = 40) {
    if (!Number.isSafeInteger(rounds) || rounds < 5 || rounds > 500)
        throw Error('Choose between 5 and 500 rounds');
    const samples = { keygen: [], prepare: [], walletSign: [], complete: [], verify: [], plan: [] };
    const recipient = (await kit.generateKeyPairSigner()).address;
    const payer = await kit.generateKeyPairSigner();
    const warmup = 5;
    const memoryBefore = process.memoryUsage().rss;
    let peak = memoryBefore;
    let wireBytes, messageBytes, partialBytes;
    const cpuStart = process.cpuUsage();
    const begin = performance.now();
    for (let i = -warmup; i < rounds; i++) {
        const timed = async (key, fn) => {
            const start = performance.now();
            const result = await fn();
            if (i >= 0) samples[key].push(performance.now() - start);
            return result;
        };
        const wallet = await timed('keygen', generateTestWallet);
        try {
            const pending = await timed('prepare', () =>
                prepareSponsoredTransfer({
                    payer,
                    sender: wallet.address,
                    recipient,
                    lamports: 5_000_000n,
                    lifetime: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 0n },
                }),
            );
            const measured = {
                ...wallet,
                sign: (...args) => timed('walletSign', () => wallet.sign(...args)),
            };
            const signed = await timed('complete', () => signSponsoredTransfer(pending, measured));
            await timed('verify', () => verifySponsoredTransfer(signed));
            await timed('plan', () => boundaryCase(240, 240));
            wireBytes = signed.wireBytes;
            partialBytes = Buffer.from(pending.base64, 'base64').length;
            messageBytes = Buffer.from(pending.messageBase64, 'base64').length;
            peak = Math.max(peak, process.memoryUsage().rss);
        } finally {
            wallet.destroy();
        }
    }
    const cpu = process.cpuUsage(cpuStart);
    return {
        observedAt: new Date().toISOString(),
        rounds,
        warmup,
        platform: process.platform,
        arch: process.arch,
        node: process.version,
        cpu: os.cpus()[0]?.model.trim(),
        wallMs: round(performance.now() - begin),
        cpuMs: round((cpu.user + cpu.system) / 1000),
        initialRssBytes: memoryBefore,
        peakSampledRssBytes: peak,
        wireBytes,
        partialBytes,
        messageBytes,
        signatureOverheadBytes: wireBytes - messageBytes,
        stages: Object.fromEntries(
            Object.entries(samples).map(([name, times]) => [name, distribution(times)]),
        ),
        samplesMs: Object.fromEntries(Object.entries(samples).map(([n, a]) => [n, a.map(round)])),
    };
}
