import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const worker = fileURLToPath(new URL('./sponsor.py', import.meta.url));
const rust = fileURLToPath(new URL('../interop/.rust/', import.meta.url));
const base58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const system = '11111111111111111111111111111111';
const addressLike = (s) => typeof s === 'string' && base58.test(s) && s !== system;

/** Create a single-use Kit partial signer. No private key crosses the process boundary. */
export async function createSoldersSponsor({ sender, recipient, lamports }) {
    if (!addressLike(sender) || !addressLike(recipient) || sender === recipient) {
        throw new Error('Expected distinct sender and recipient addresses');
    }
    if (
        !(typeof lamports === 'bigint' || Number.isSafeInteger(lamports)) ||
        lamports <= 0 ||
        lamports > 0xffffffffffffffffn
    ) {
        throw new Error('Expected a positive u64 transfer amount');
    }
    const child = spawn(
        process.env.ORETHIUM_PYTHON || 'python',
        [
            '-I',
            '-S',
            '-B',
            '-u',
            worker,
            resolve(process.env.ORETHIUM_SOLDERS_DIR || rust),
            sender,
            recipient,
            String(lamports),
        ],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    let pending,
        stopped,
        timer,
        used = false;
    let buffer = '';

    function stop(error) {
        if (stopped) return;
        stopped = error;
        clearTimeout(timer);
        pending?.reject(error);
        pending = undefined;
        child.stdin.destroy();
        if (child.exitCode === null && !child.killed) child.kill();
    }
    function readReply() {
        clearTimeout(timer);
        if (stopped) return Promise.reject(stopped);
        return new Promise((resolve, reject) => {
            pending = { resolve, reject };
            timer = setTimeout(() => stop(new Error('Solders sponsor timed out')), 15_000);
        });
    }
    const interrupted = () => stop(new Error('Solders sponsor exited before completing the transfer'));
    child.once('error', () => stop(new Error('Cannot start solders sponsor. Check ORETHIUM_PYTHON.')));
    child.once('close', interrupted);
    child.stdin.on('error', interrupted);
    child.stdout.on('error', interrupted);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (part) => {
        buffer += part;
        if (!pending || buffer.length > 128) return stop(new Error('Invalid solders response'));
        if (!buffer.endsWith('\n')) return;
        const value = buffer.trimEnd();
        if (value === 'REJECTED') return stop(new Error('Solders rejected the transfer policy or message'));
        clearTimeout(timer);
        pending.resolve(value);
        pending = undefined;
        buffer = '';
    });
    const destroy = () => stop(new Error('Solders sponsor closed'));
    const address = await readReply();
    if (!addressLike(address) || address === sender || address === recipient) {
        destroy();
        throw new Error('Invalid solders fee payer');
    }
    // Allow time for test-cluster funding and finalization before the one signing request.
    timer = setTimeout(() => stop(new Error('Idle solders sponsor expired')), 300_000);
    return Object.freeze({
        address,
        destroy,
        async signTransactions(txs) {
            if (used) throw new Error('Solders sponsor is single-use');
            if (stopped) throw stopped;
            used = true;
            try {
                if (!Array.isArray(txs) || txs.length !== 1) throw new Error('Expected one transfer');
                const { messageBytes, lifetimeConstraint, signatures } = txs[0];
                const blockhash = lifetimeConstraint?.blockhash;
                if (
                    !addressLike(blockhash) ||
                    !(messageBytes instanceof Uint8Array) ||
                    messageBytes.length !== 196 ||
                    !signatures ||
                    Object.keys(signatures).length !== 2 ||
                    signatures[address] !== null ||
                    signatures[sender] !== null
                ) {
                    throw new Error('Expected an unsigned sponsored v2 transfer');
                }
                const message = Buffer.from(messageBytes).toString('base64');
                const reply = readReply();
                child.stdin.end(JSON.stringify({ blockhash, message }) + '\n');
                const encoded = await reply;
                const sig = Buffer.from(encoded, 'base64');
                if (sig.length !== 64 || sig.toString('base64') !== encoded) {
                    throw new Error('Invalid solders signature encoding');
                }
                return [Object.freeze({ [address]: Uint8Array.from(sig) })];
            } finally {
                destroy();
            }
        },
    });
}
