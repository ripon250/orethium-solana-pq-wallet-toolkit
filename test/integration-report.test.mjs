import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { profiles } from '../providers/pair.mjs';
import { crossCheck } from '../providers/dual.mjs';

const html = readFileSync(new URL('../integration-report.html', import.meta.url), 'utf8');
test('offline report embeds the six exact signed transfers and one integrity-pinned verifier', () => {
    const payload = html.match(/<script id="wires" type="application\/json">([^<]+)<\/script>/)[1];
    const rows = JSON.parse(payload);
    assert.deepEqual(
        rows.map((x) => x.key),
        profiles,
    );
    for (const row of rows) {
        const load = (file) =>
            JSON.parse(
                readFileSync(
                    new URL('../evidence/integrations/' + row.key + '/' + file + '.json', import.meta.url),
                    'utf8',
                ),
            );
        const signed = load('signed'),
            summary = load('summary');
        assert.equal(row.wire, signed.base64);
        for (const field of ['id', 'sponsor', 'sender', 'recipient', 'wireSha256'])
            assert.equal(row[field], summary[field]);
        crossCheck(signed);
    }
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 1);
    const hash = createHash('sha256').update(scripts[0][1]).digest('base64');
    assert.ok(html.includes("script-src 'sha256-" + hash + "'"));
    assert.ok(html.includes("default-src 'none'"));
});
test('standalone report embeds all four local font weights and keeps copyable receipt data case-sensitive', () => {
    for (const weight of [400, 500, 600, 700]) {
        const bytes = readFileSync(new URL('../web/plex-' + weight + '.woff2', import.meta.url));
        assert.ok(html.includes(bytes.toString('base64')));
    }
    assert.match(html, /text-transform:uppercase/);
    assert.match(html, /code,\.ids dd,pre,\.api\{text-transform:none/);
});
