#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import {
    estimateSize,
    boundaryCase,
    planBatch,
    verifySponsoredTransfer,
    inspectSponsoredTransfer,
} from './index.mjs';
import { runEdgenet, verifyEdgenet } from './edgenet.mjs';
import { benchmark } from './bench.mjs';
import { demo } from '../examples/sponsor.mjs';

const captured = fileURLToPath(new URL('../evidence/edgenet', import.meta.url));
const help = `Orethium 0.1.0 • Experimental Solana v2
  demo                              Offline wallet handoff
  size <compiledBytes> <ed> <ml>     Signature budget, count unique signers
  plan <bytesA> <bytesB> [--shared]  Ed25519 payer and two ML-DSA-44 instructions
  batch <plan.json>                 Plan ordered instructions from a public JSON file
  inspect <pending.json>            Validate sponsor and preview transfer
  check <signed.json>               Verify both signatures
  bench [rounds]                     Offline measurements (5–500, default 40)
  verify [--live] [directory]        Validate receipt, optional read-only RPC lookup
  edgenet --edgenet-test-only <new-directory>
                                    Faucet and transfer using ephemeral Edgenet accounts`;
function read(file) {
    return JSON.parse(readFileSync(file, 'utf8'));
}
function number(s) {
    if (typeof s !== 'string' || !/^\d{1,6}$/.test(s)) throw Error('Expected a non-negative decimal integer');
    return Number(s);
}
async function main([command, ...args]) {
    const [x, y, z] = args;
    if (!command || command === '--help' || command === 'help') return console.log(help);
    if (command === 'demo' && !args.length) return demo();
    if (command === 'size' && args.length === 3)
        return estimateSize({ messageBytes: number(x), ed25519: number(y), mlDsa44: number(z) });
    if (command === 'plan' && (args.length === 2 || (args.length === 3 && z === '--shared')))
        return boundaryCase(number(x), number(y), !!z);
    if (command === 'batch' && args.length === 1) {
        const plan = read(x);
        for (const ix of plan.instructions) {
            if (
                !Number.isSafeInteger(ix.dataBytes) ||
                ix.dataBytes < 0 ||
                ix.dataBytes > 8192 ||
                ix.data !== undefined
            )
                throw Error('Use dataBytes in 0–8192');
            ix.data = new Uint8Array(ix.dataBytes);
        }
        return planBatch(plan);
    }
    if (command === 'inspect' && args.length === 1) return inspectSponsoredTransfer(read(x));
    if (command === 'check' && args.length === 1) return { verified: await verifySponsoredTransfer(read(x)) };
    if (command === 'bench' && args.length <= 1) return benchmark(x === undefined ? 40 : number(x));
    if (command === 'verify') {
        const live = x === '--live';
        const dirs = live ? args.slice(1) : args;
        if (dirs.length <= 1 && !dirs[0]?.startsWith('--'))
            return verifyEdgenet(dirs[0] ?? captured, { live });
    }
    if (
        command === 'edgenet' &&
        args.length === 2 &&
        x === '--edgenet-test-only' &&
        y &&
        !y.startsWith('-')
    ) {
        return runEdgenet({ outDir: y, confirm: 'edgenet-test-only' });
    }
    throw Error('Unsupported arguments. Use --help to list commands.');
}
try {
    const result = await main(process.argv.slice(2));
    if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (err) {
    console.error('Check failed. ' + String(err.message).slice(0, 450));
    process.exitCode = 1;
}
