import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { verifyEdgenet } from '../src/edgenet.mjs';
import { boundaryCase } from '../src/planner.mjs';
import { verifyCapture } from '../web/check.mjs';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const read = (p) => readFileSync(p, 'utf8');
const json = (p) => JSON.parse(read(p));
const bytes = (p) => readFileSync(p).toString('base64');
const summary = await verifyEdgenet('evidence/edgenet');
const signed = json('evidence/edgenet/signed.json');
await verifyCapture(summary, signed);
const interop = json('interop/rust-check.json');
const reference = JSON.parse(execFileSync(process.execPath, ['interop/check.mjs'], { encoding: 'utf8' }));
assert.deepEqual(interop.cases[0], reference.cases[0]);
assert.equal(interop.native.matches, interop.cases.length);
const benchmark = json('evidence/benchmark.json');
assert.equal(benchmark.wireBytes, summary.wireBytes);
const cases = [
    ['Below limit', 238, false, 8191],
    ['Exact fit', 239, false, 8192],
    ['One byte over', 240, false, 8193],
    ['Shared wallet', 240, true, 4427],
];
const plans = [];
for (const [name, second, shared, combined] of cases) {
    const result = await boundaryCase(240, second, shared);
    plans.push({ name, second, shared, combined, results: result.transactions.map((t) => t.total) });
}
const files = readdirSync('test')
    .filter((f) => f.endsWith('.test.mjs'))
    .map((f) => 'test/' + f);
const log = execFileSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { encoding: 'utf8' });
const tests = {
    passed: Number(log.match(/^# pass (\d+)$/m)?.[1]),
    total: Number(log.match(/^# tests (\d+)$/m)?.[1]),
};
assert.ok(tests.passed > 0 && tests.passed === tests.total);
writeFileSync('evidence/tests.tap', log);
const data = {
    kitCommit: json('vendor/manifest.json').kitCommit,
    summary,
    signed,
    tests,
    interop,
    benchmark,
    plans,
};
const fonts = [400, 500, 600, 700]
    .map(
        (weight) =>
            '@font-face{font-family:Plex;font-weight:' +
            weight +
            ';src:url(data:font/woff2;base64,' +
            bytes('web/plex-' + weight + '.woff2') +
            ') format("woff2")}',
    )
    .join('\n');
const css = fonts + read('web/style.css').replace('HERO_PNG', () => bytes('web/horizon.png'));
const scripts =
    read('src/size.mjs').replace('export function estimateSize', 'function estimateSize') +
    '\n' +
    read('web/ui.js');
const notices = readdirSync('vendor')
    .filter((name) => name.endsWith('.LICENSE'))
    .sort()
    .map((name) => name + '\n' + read('vendor/' + name))
    .join('\n\n');
const html = read('web/template.html')
    .replace(
        '</body>',
        () =>
            '<script type="text/plain" id="third-party-notices">' +
            notices.replace(/<\/script/gi, '&lt;/script') +
            '</script></body>',
    )
    .replace('/*STYLES*/', () => css)
    .replace('LOGODATA', () => bytes('web/orethium.png'))
    .replace('SOLANAMARK', () => bytes('web/solanaLogoMark.svg'))
    .replace('/*VERIFY*/', () => read('vendor/browser.js'))
    .replace('/*DATA*/', () => JSON.stringify(data).replace(/</g, '\\u003c'))
    .replace('/*SCRIPTS*/', () => scripts);
writeFileSync('dashboard.html', html);
console.log('dashboard.html', tests, summary.id);
