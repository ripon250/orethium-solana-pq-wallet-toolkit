import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const result = await build({
    stdin: {
        contents: `
export {generate, typedSignerAddress} from "./curbline/keys.ts";
export {verifyWireOffline} from "./curbline/decode.ts";
export {signMlDsa44,generateMlDsa44Keypair,signerFromKeypair,base58Encode,parseTransactionV2,verifyTypedSignature,transactionIdHex,findSystemTransfer,encodeMlDsaTypedSignature,attachSignature,serializeTransactionV2} from "@pq402xyz/sdk";`,
        resolveDir: process.cwd(),
    },
    absWorkingDir: process.cwd(),
    platform: 'node',
    target: 'node24',
    format: 'esm',
    bundle: true,
    minify: true,
    legalComments: 'inline',
    outfile: 'engine.mjs',
    metafile: true,
});
mkdirSync('licenses', { recursive: true });
for (const name of [
    '@pq402xyz/sdk',
    'bs58',
    'base-x',
    '@noble/curves',
    '@noble/hashes',
    '@noble/post-quantum',
]) {
    copyFileSync(
        'node_modules/' + name + '/LICENSE' + (name === 'base-x' ? '.md' : ''),
        'licenses/' + name.replace('/', '-') + '.LICENSE',
    );
}
console.log([
    ...new Set(
        Object.keys(result.metafile.outputs['engine.mjs'].inputs)
            .filter((x) => x.startsWith('node_modules/'))
            .map((x) =>
                x
                    .split('/')
                    .slice(1, x.includes('@') ? 3 : 2)
                    .join('/'),
            ),
    ),
]);
