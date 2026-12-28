import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

const commit = '722f9f0d6c2c9ee8626a23085023403d4e01e198';
const source =
    'https://raw.githubusercontent.com/0xNyk/solana-pq-sdk-stack/' +
    commit +
    '/packages/wallet-standard-pq/src/';
const modules = {
    constants: 'dcdef121a1809f76b3bb738b31487ad566b110032f313f68989dae291393b18b',
    mldsa: '96e40bffbf04e06995d4f9de078d7220089d1b8e5573016442060082eb6a3a09',
    pda: '0d64ccc864fdb1572a06b3698ee0f4b10b4ad4548b8b9d71f8d831ec261af77c',
    txv2: '7b69ded915bb663319ee8e79c9a6fdd92cc5d24556ae9672e71ea48cae00111e',
    referenceWallet: 'fd396b622447d92f98144240df88960a53522bd85bf4aa56a4ce2979c4d4e882',
};
const target = new URL('./node_modules/.reference-pq-wallet/', import.meta.url);

// Fetch just the runtime sources. Verify all five before writing or importing any module.
const files = await Promise.all(
    Object.entries(modules).map(async ([name, expected]) => {
        const res = await fetch(source + name + '.ts', {
            redirect: 'error',
            signal: AbortSignal.timeout(30000),
        });
        if (!res.ok) throw new Error(name + ' fetch failed (HTTP ' + res.status + ')');
        const bytes = Buffer.from(await res.arrayBuffer());
        if (createHash('sha256').update(bytes).digest('hex') !== expected) {
            throw new Error(name + ' source checksum mismatch');
        }
        return [name + '.js', stripTypeScriptTypes(bytes.toString('utf8'), { mode: 'strip' })];
    }),
);
await mkdir(target, { recursive: true });
await writeFile(new URL('package.json', target), JSON.stringify({ private: true, type: 'module' }));
for (const [name, content] of files) await writeFile(new URL(name, target), content);
console.log('Checked and installed 0xNyk/solana-pq-sdk-stack reference wallet @ ' + commit);
