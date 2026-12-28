// Public fixtures only. No user seeds, signatures, funding or network calls.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as kit from '../vendor/kit.mjs';
import { ml_dsa44 } from '../vendor/ml-dsa.mjs';

const args = process.argv.slice(2);
const nativeCheck = args.length === 1 && args[0] === '--rust';
if (args.length && !nativeCheck) throw new Error('Usage: node interop/check.mjs [--rust]');

const reference = {
    source: 'https://github.com/blueshift-gg/solana-sdk/blob/68650ae75301f169e060698457594c9339b1bb4f/ml-dsa-keypair/src/lib.rs#L211-L230',
    xi: '47d2ad5170ff3f2347201aafaf3f0897a63a2732f30c950f515a9c5f60b128b2',
    publicKeySha256: '7b23206e4dcccb0e31ebf5983ea3690ef755e204341c8e726e7f8ec177869ca7',
    address: 'ANs5WiVVQwFjf89gEkMyDbSHCfKm2UznpRjMCkhfaRGz',
    bump: 253,
};

function sha256(...parts) {
    const h = createHash('sha256');
    for (const part of parts) h.update(part);
    return h.digest();
}

const cases = [];
const publicKeys = [];
for (let i = 0; i < (nativeCheck ? 17 : 1); i++) {
    // The extra samples are deterministic so that the comparison can be reproduced byte for byte.
    const seed =
        i === 0 ? Uint8Array.from({ length: 32 }, (_, j) => j) : sha256('orethium/interop/test-only/' + i);
    const xi = sha256('solana-ml-dsa-44-key-derive-v1', seed);
    if (i === 0) assert.equal(xi.toString('hex'), reference.xi);
    const { publicKey, secretKey } = ml_dsa44.keygen(new Uint8Array(xi));
    secretKey.fill(0);
    assert.equal(publicKey.length, 1312);
    const publicKeySha256 = sha256(publicKey).toString('hex');
    const [address, bump] = await kit.getTypedSignerAddress({
        publicKey,
        scheme: kit.ML_DSA_44_SIGNATURE_SCHEME,
    });
    if (i === 0) {
        assert.equal(publicKeySha256, reference.publicKeySha256);
        assert.equal(address, reference.address);
        assert.equal(bump, reference.bump);
    }
    publicKeys.push(Buffer.from(publicKey).toString('base64'));
    cases.push({ publicKeySha256, address, bump });
}
assert.equal(new Set(cases.map((c) => c.address)).size, cases.length);

let native = null;
if (nativeCheck) {
    const executable = process.platform === 'win32' ? 'python' : 'python3';
    const script = fileURLToPath(new URL('./derive.py', import.meta.url));
    const run = spawnSync(executable, ['-I', '-S', '-B', script], {
        input: JSON.stringify(publicKeys),
        encoding: 'utf8',
        windowsHide: true,
        timeout: 30_000,
    });
    if (run.error) throw run.error;
    if (run.status !== 0) throw new Error(run.stderr || 'Rust comparison failed. See interop/README.md.');
    const result = JSON.parse(run.stdout);
    assert.equal(result.solders, '0.29.0');
    assert.deepEqual(result.cases, cases);
    native = {
        implementation: 'solders.pubkey.Pubkey.find_program_address',
        version: result.solders,
        matches: cases.length,
    };
}

console.log(
    JSON.stringify(
        {
            status: 'pass',
            scope: 'ML-DSA-44 public key to Solana typed address and canonical bump',
            source: reference.source,
            native,
            cases,
        },
        null,
        2,
    ),
);
