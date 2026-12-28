import { verifyWireOffline, decodeWire } from './curbline/decode.ts';
import { typedSignerAddress } from './curbline/keys.ts';
import { sha256 } from '@noble/hashes/sha2.js';
import { toHex } from './curbline/bytes.ts';
const button = document.getElementById('check-all');
const feedback = document.getElementById('feedback');
function check(row) {
    const bytes = Uint8Array.from(atob(row.wire), (ch) => ch.charCodeAt(0));
    const digest = toHex(sha256(bytes));
    const tx = decodeWire(bytes);
    const verification = verifyWireOffline(bytes);
    const { accountKeys, compiledInstructions, config, header } = tx.message;
    const [ix] = compiledInstructions;
    const data = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength);
    return (
        verification.ok &&
        tx.version === 'v2' &&
        tx.txid === row.id &&
        digest === row.wireSha256 &&
        bytes.length === row.actual &&
        row.actual === row.predicted &&
        tx.message.bytes.length === 196 &&
        tx.signatures.length === 2 &&
        tx.signatures[1].kind === 'ml-dsa-44' &&
        tx.signatures[0].kind === (row.key === 'dual' ? 'ml-dsa-44' : 'ed25519') &&
        tx.signatures.every((s) => {
            if (s.kind === 'ed25519') return true;
            const identity = typedSignerAddress(s.publicKey);
            return identity.address === s.address && identity.bump === s.bump;
        }) &&
        accountKeys.length === 4 &&
        accountKeys[0] === row.sponsor &&
        accountKeys[1] === row.sender &&
        accountKeys[2] === row.recipient &&
        accountKeys[3] === '11111111111111111111111111111111' &&
        header.numRequiredSignatures === 2 &&
        header.numReadonlySigned === 0 &&
        header.numReadonlyUnsigned === 1 &&
        config.computeUnitLimit === 10000 &&
        config.loadedAccountsDataSizeLimit === 65536 &&
        compiledInstructions.length === 1 &&
        ix.programIndex === 3 &&
        ix.accountIndexes.join(',') === '1,2' &&
        data.byteLength === 12 &&
        data.getUint32(0, true) === 2 &&
        data.getBigUint64(4, true) === 5000000n
    );
}
button.addEventListener('click', () => {
    button.disabled = true;
    feedback.textContent = 'Checking the saved transaction bytes…';
    setTimeout(() => {
        try {
            const rows = JSON.parse(document.getElementById('wires').textContent);
            if (rows.length !== 6 || new Set(rows.map((x) => x.id)).size !== 6)
                throw Error('Incomplete receipt set');
            for (const row of rows) if (!check(row)) throw Error('Mismatch in ' + row.key);
            feedback.textContent =
                '12 signatures, 6 IDs and 6 transfers verified offline. Finality is recorded separately.';
            feedback.style.color = 'var(--green)';
        } catch {
            feedback.textContent = 'Verification failed. Check the source bundle and receipt hashes.';
            feedback.style.color = '#ffad95';
        } finally {
            button.disabled = false;
        }
    }, 20);
});
