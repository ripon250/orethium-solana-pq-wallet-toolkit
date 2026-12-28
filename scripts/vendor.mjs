import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const kit = resolve(process.argv[2] || '../kit');
const commit = '66fa2db525945187dfb387bc5df5552ac17c0bf1';
const git = (...args) => execFileSync('git', ['-C', kit, ...args], { encoding: 'utf8' }).trim();
if (git('rev-parse', 'HEAD') !== commit) throw Error('Kit must be at ' + commit);
const dirty = git('diff', '--name-only', 'HEAD', '--', 'packages/')
    .split('\n')
    .filter((p) => p && !p.includes('/__tests__/') && !p.endsWith('.md'));
if (dirty.length) throw Error('Use an unmodified Kit runtime');
mkdirSync('vendor', { recursive: true });
const audit = { kitCommit: commit, noble: '0.8.0', files: {} };
const copy = (src, dst) => copyFileSync(src, dst);
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const kitNames =
    `AccountRole address isAddress isBlockhash blockhash getAddressEncoder getAddressDecoder getTypedSignerAddress
 ML_DSA_44_SIGNATURE_SCHEME ED25519_SIGNATURE_SCHEME V1_TRANSACTION_SIZE_LIMIT getTypedSignatureLength
 generateKeyPairSigner createTypedSigner createNoopSigner createTransactionMessage appendTransactionMessageInstructions
 appendTransactionMessageInstruction setTransactionMessageFeePayer setTransactionMessageFeePayerSigner
 setTransactionMessageLifetimeUsingBlockhash setTransactionMessageConfig getTransactionMessageSize
 getTransactionMessageSizeLimit getTransactionSize getTransactionSizeLimit getTransactionDecoder getTransactionEncoder
 getSignatureFromTransaction assertIsSendableTransaction compileTransaction pipe addSignersToTransactionMessage
 partiallySignTransactionMessageWithSigners signTransactionWithSigners signTransactionMessageWithSigners
 createTransactionPlanner sequentialInstructionPlan`
        .trim()
        .split(/\s+/);
for (const [name, from, exports, dir] of [
    ['kit', './packages/kit/dist/index.node.mjs', kitNames, kit],
    ['ml-dsa', '@noble/post-quantum/ml-dsa.js', ['ml_dsa44'], root],
]) {
    const file = 'vendor/' + name + '.mjs';
    const result = await build({
        absWorkingDir: dir,
        stdin: {
            contents: 'export { ' + exports.join(',') + ' } from ' + JSON.stringify(from),
            resolveDir: dir,
        },
        platform: 'node',
        target: 'node24',
        format: 'esm',
        outfile: resolve(file),
        bundle: true,
        treeShaking: true,
        metafile: true,
        legalComments: 'inline',
        minifyWhitespace: true,
    });
    const dependencies = Object.values(result.metafile.outputs).flatMap((o) => Object.keys(o.inputs));
    console.log(name, [
        ...new Set(
            dependencies.map((m) => m.match(/node_modules\/(?:\.pnpm\/)?([^/]+)/)?.[1]).filter(Boolean),
        ),
    ]);
    audit.files[file] = hash(file);
}
for (const [src, dst] of [
    [join(kit, 'LICENSE'), 'vendor/kit.LICENSE'],
    [join(kit, 'packages/transactions/node_modules/@noble/hashes/LICENSE'), 'vendor/hashes-1.LICENSE'],
    ...['post-quantum', 'hashes', 'curves'].map((n) => [
        'node_modules/@noble/' + n + '/LICENSE',
        'vendor/' + n + '.LICENSE',
    ]),
    ['node_modules/@fontsource/ibm-plex-mono/LICENSE', 'vendor/plex.LICENSE'],
    ...[400, 500, 600, 700].map((weight) => [
        'node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-' + weight + '-normal.woff2',
        'web/plex-' + weight + '.woff2',
    ]),
]) {
    copy(src, dst);
    audit.files[dst] = hash(dst);
}
await build({
    entryPoints: ['web/check.mjs'],
    bundle: true,
    minify: true,
    format: 'iife',
    globalName: 'OrethiumCheck',
    platform: 'browser',
    target: 'es2022',
    outfile: 'vendor/browser.js',
    legalComments: 'inline',
});
audit.files['vendor/browser.js'] = hash('vendor/browser.js');
writeFileSync('vendor/manifest.json', JSON.stringify(audit, null, 2) + '\n');
