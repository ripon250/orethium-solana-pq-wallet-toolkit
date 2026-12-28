import { ml_dsa44 } from '../vendor/ml-dsa.mjs';
import {
    getTransactionDecoder,
    getTypedSignerAddress,
    getAddressEncoder,
    getSignatureFromTransaction,
    ML_DSA_44_SIGNATURE_SCHEME,
} from '../vendor/kit.mjs';

// An offline browser check on the package's recorded transfer. Ledger status is verified separately by RPC.
export async function verifyCapture(summary, signed) {
    if (!globalThis.crypto?.subtle) throw Error('Use localhost or a secure browser context for Web Crypto.');
    const bytes = Uint8Array.from(atob(signed.base64), (c) => c.charCodeAt(0));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
    if (hex !== summary.wireSha256 || bytes.length !== summary.wireBytes)
        throw Error('The recorded bytes differ.');
    const tx = getTransactionDecoder().decode(bytes);
    const id = getSignatureFromTransaction(tx);
    const keys = Object.keys(tx.signatures);
    if (id !== summary.id || keys.length !== 2 || keys[0] !== summary.sponsor || keys[1] !== summary.sender)
        throw Error('Transfer ID or signer order differs.');
    const address = getAddressEncoder();
    const submitter = await crypto.subtle.importKey(
        'raw',
        address.encode(summary.sponsor),
        'Ed25519',
        false,
        ['verify'],
    );
    if (!(await crypto.subtle.verify('Ed25519', submitter, tx.signatures[summary.sponsor], tx.messageBytes)))
        throw Error('Check the sponsor signature.');
    const typed = tx.signatures[summary.sender];
    const publicKey = typed.slice(2, 1314);
    const [sender, bump] = await getTypedSignerAddress({ scheme: ML_DSA_44_SIGNATURE_SCHEME, publicKey });
    if (typed[0] !== ML_DSA_44_SIGNATURE_SCHEME || sender !== summary.sender || bump !== typed[1])
        throw Error('Signer address or bump differs.');
    if (
        !ml_dsa44.verify(typed.subarray(1314), tx.messageBytes, publicKey, {
            context: address.encode(sender),
        })
    )
        throw Error('Check the ML-DSA-44 signature.');
    return true;
}
