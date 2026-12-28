import { build } from 'esbuild';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifyEdgenet } from '../src/edgenet.mjs';
// Upstream toHex uses a Node Buffer. Substitute byte formatting only for this standalone browser build.
const result = await build({
    entryPoints: ['providers/browser-check.mjs'],
    platform: 'browser',
    bundle: true,
    minify: true,
    target: 'es2022',
    format: 'iife',
    write: false,
    legalComments: 'inline',
    plugins: [
        {
            name: 'browser-hex',
            setup(builder) {
                builder.onLoad({ filter: /[\\/]curbline[\\/]bytes\.ts$/ }, ({ path }) => {
                    const code = readFileSync(path, 'utf8');
                    const original = "Buffer.from(b).toString('hex')";
                    if (!code.includes(original))
                        throw Error('Review Curbline byte formatting before bundling');
                    return {
                        loader: 'ts',
                        contents: code.replace(
                            original,
                            "Array.from(b, x => x.toString(16).padStart(2, '0')).join('')",
                        ),
                    };
                });
            },
        },
    ],
});
export const script = result.outputFiles[0].text.trim();
if (/<\/script/i.test(script)) throw Error('Unexpected inline script terminator');
export const digest = createHash('sha256').update(script).digest('base64');
export const notices = [
    'providers/curbline/LICENSE',
    ...readdirSync('providers/licenses').map((x) => 'providers/licenses/' + x),
]
    .map((file) => file + '\n' + readFileSync(file, 'utf8'))
    .join('\n\n');
export async function wires(reports) {
    if (reports.length !== 6) throw Error('Expected six successful runs');
    const data = [];
    for (const row of reports) {
        const dir = 'evidence/integrations/' + row.key;
        const summary = await verifyEdgenet(dir);
        if (summary.id !== row.id || summary.lamports !== '5000000') throw Error('Inconsistent transfer');
        const wire = JSON.parse(readFileSync(dir + '/signed.json', 'utf8')).base64;
        const { key, id, wireSha256, actual, predicted, sponsor, sender, recipient } = row;
        data.push({ key, id, wireSha256, actual, predicted, sponsor, sender, recipient, wire });
    }
    return JSON.stringify(data).replaceAll('<', '\\u003c');
}
