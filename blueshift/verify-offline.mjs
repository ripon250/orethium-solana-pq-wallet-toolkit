import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import test from 'node:test';

const [, , toolkit, executable] = process.argv;
if (!toolkit || !executable) {
    throw Error('Use node verify-offline.mjs <path-to-toolkit> <path-to-blue-wallet>');
}
const moduleAt = (path) => import(pathToFileURL(resolve(toolkit, path)).href);
const {
    connectWallet,
    generateTestSponsor,
    prepareSponsoredTransfer,
    signSponsoredTransfer,
    verifySponsoredTransfer,
} = await moduleAt('src/index.mjs');
const { getAddressEncoder } = await moduleAt('vendor/kit.mjs');
const { ml_dsa44 } = await moduleAt('vendor/ml-dsa.mjs');
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const binary = resolve(executable);

async function runFixture(changeRequest) {
    const walletProcess = spawn(binary, [], {
        windowsHide: true,
        timeout: 10000,
        stdio: ['pipe', 'pipe', 'pipe'],
    });
    const end = once(walletProcess, 'close');
    let error = '';
    walletProcess.stderr.on('data', (chunk) => {
        error += chunk.toString();
    });
    const stream = createInterface({ input: walletProcess.stdout })[Symbol.asyncIterator]();
    try {
        const first = await stream.next();
        assert.ok(!first.done, 'No public identity received');
        const identity = JSON.parse(first.value);
        assert.deepEqual(Object.keys(identity).sort(), ['addressHex', 'bump', 'publicKey']);
        assert.match(identity.publicKey, /^[0-9a-f]{2624}$/);
        const pub = Buffer.from(identity.publicKey, 'hex');
        const payer = await generateTestSponsor();
        const recipient = (await generateTestSponsor()).address;
        const lamports = 5_000_000n;
        const wallet = await connectWallet({
            publicKey: pub,
            async sign(message, context, intent) {
                assert.equal(hex(context), identity.addressHex);
                assert.equal(message.length, 196);
                assert.equal(intent.sponsor, payer.address);
                assert.equal(intent.sender, wallet.address);
                assert.equal(intent.recipient, recipient);
                assert.equal(intent.lamports, String(lamports));
                const data = { message: hex(message), context: hex(context) };
                const request = changeRequest ? changeRequest(data) : JSON.stringify(data);
                walletProcess.stdin.end(request + '\n');
                const result = await stream.next();
                if (changeRequest) {
                    assert.equal(result.done, true, 'Rejected requests must not return a signature');
                    throw new Error('Fixture rejected');
                }
                const response = JSON.parse(result.value);
                assert.deepEqual(Object.keys(response), ['signature']);
                assert.match(response.signature, /^[0-9a-f]{4840}$/);
                const signature = Buffer.from(response.signature, 'hex');
                assert.ok(ml_dsa44.verify(signature, message, pub, { context }));
                return signature;
            },
        });
        assert.equal(wallet.bump, identity.bump);
        assert.equal(hex(getAddressEncoder().encode(wallet.address)), identity.addressHex);
        const pending = await prepareSponsoredTransfer({
            payer,
            sender: wallet.address,
            recipient,
            lamports,
            lifetime: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 0n },
        });
        const signed = signSponsoredTransfer(pending, wallet);
        if (changeRequest) {
            await assert.rejects(signed, /Fixture rejected/);
            assert.deepEqual(await end, [1, null]);
            assert.equal(error.trim(), 'Transfer rejected');
        } else {
            const complete = await signed;
            assert.equal(await verifySponsoredTransfer(complete), true);
            assert.equal(complete.wireBytes, 3995);
            assert.equal(complete.estimatedBytes, complete.wireBytes);
            assert.equal((await stream.next()).done, true);
            assert.deepEqual(await end, [0, null]);
            assert.equal(error, '');
        }
    } finally {
        if (walletProcess.exitCode === null) walletProcess.kill();
    }
}

test('Blueshift signs an Orethium transfer verified by Noble and Node', () => runFixture());
const changeByte =
    (offset) =>
    ({ message, context }) => {
        const edited = Buffer.from(message, 'hex');
        edited[offset] ^= 1;
        return JSON.stringify({ message: hex(edited), context });
    };
const invalid = {
    'wrong context': ({ message }) => JSON.stringify({ message, context: '00'.repeat(32) }),
    'wrong sender': changeByte(74),
    'wrong version': changeByte(0),
    'wrong program': changeByte(138),
    'unexpected compute budget': changeByte(170),
    'unexpected account count': changeByte(179),
    'amount over ceiling': changeByte(195),
    'zero amount': ({ message, context }) =>
        JSON.stringify({ context, message: message.slice(0, -16) + '0'.repeat(16) }),
    'truncated message': ({ message, context }) => JSON.stringify({ context, message: message.slice(2) }),
    'invalid hex': ({ message, context }) => JSON.stringify({ context, message: 'zz' + message.slice(2) }),
    'unknown input field': (input) => JSON.stringify({ ...input, extra: true }),
    'duplicate context': (input) => '{"context":"00",' + JSON.stringify(input).slice(1),
    'oversized input': (input) => ' '.repeat(1024) + JSON.stringify(input),
};
for (const [scenario, change] of Object.entries(invalid)) {
    test('Reject ' + scenario, () => runFixture(change));
}
