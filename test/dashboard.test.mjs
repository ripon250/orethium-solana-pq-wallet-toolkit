import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifyCapture } from '../web/check.mjs';
import summary from '../evidence/edgenet/summary.json' with { type: 'json' };
import signed from '../evidence/edgenet/signed.json' with { type: 'json' };
import manifest from '../vendor/manifest.json' with { type: 'json' };

test('browser verification also checks the recorded bytes offline', async () => {
    assert.equal(await verifyCapture(summary, signed), true);
    await assert.rejects(
        verifyCapture(summary, { ...signed, base64: signed.base64.slice(4) }),
        /recorded bytes/,
    );
    await assert.rejects(verifyCapture({ ...summary, sender: summary.recipient }, signed), /signer order/);
});
test('bundled dependencies match the release manifest', () => {
    for (const [path, expected] of Object.entries(manifest.files)) {
        const data = readFileSync(new URL('../' + path, import.meta.url));
        assert.equal(createHash('sha256').update(data).digest('hex'), expected, path);
    }
});
