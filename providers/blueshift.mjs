import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { isAbsolute } from 'node:path';
import { deriveWallet } from '../src/wallet.mjs';
const hex = (a) => Buffer.from(a).toString('hex');
function bytes(s, n) {
    assert.ok(
        typeof s === 'string' && s.length === n * 2 && /^[0-9a-f]+$/.test(s),
        'Unexpected helper response',
    );
    return Uint8Array.from(Buffer.from(s, 'hex'));
}
export async function createBlueshiftWallet() {
    const exe = process.env.ORETHIUM_BLUE_EXE;
    assert.ok(
        exe && isAbsolute(exe),
        'Set ORETHIUM_BLUE_EXE to the absolute path of your locally built blue-wallet executable',
    );
    const child = spawn(exe, [], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const iterator = lines[Symbol.asyncIterator]();
    let used = false;
    function destroy() {
        used = true;
        lines.close();
        if (child.exitCode === null && !child.killed) child.kill();
    }
    child.on('error', destroy);
    child.stdin.on('error', destroy);
    async function read() {
        const timeout = setTimeout(destroy, 15000);
        try {
            const row = await iterator.next();
            assert.ok(
                !row.done && row.value.length < 6000,
                'Blueshift signer unavailable or request refused',
            );
            return JSON.parse(row.value);
        } finally {
            clearTimeout(timeout);
        }
    }
    try {
        const first = await read();
        const publicKey = bytes(first.publicKey, 1312);
        const { address, bump } = await deriveWallet(publicKey);
        const raw = bytes(first.addressHex, 32);
        const { getAddressDecoder } = await import('../vendor/kit.mjs');
        assert.equal(getAddressDecoder().decode(raw), address);
        assert.equal(bump, first.bump);
        return Object.freeze({
            address,
            bump,
            get publicKey() {
                return publicKey.slice();
            },
            async sign(message, context, intent) {
                assert.ok(!used, 'Blueshift test key is single use');
                used = true;
                try {
                    assert.equal(intent.sender, address);
                    assert.equal(intent.lamports, '5000000');
                    assert.equal(hex(context), first.addressHex);
                    assert.equal(message.length, 196);
                    child.stdin.end(JSON.stringify({ message: hex(message), context: hex(context) }) + '\n');
                    return bytes((await read()).signature, 2420);
                } finally {
                    destroy();
                }
            },
            destroy,
        });
    } catch (e) {
        destroy();
        throw e;
    }
}
