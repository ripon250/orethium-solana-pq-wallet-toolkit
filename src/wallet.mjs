import { createPublicKey, verify } from 'node:crypto';
import * as kit from '../vendor/kit.mjs';
import { ml_dsa44 } from '../vendor/ml-dsa.mjs';

const scheme = kit.ML_DSA_44_SIGNATURE_SCHEME;
const programAddress = '11111111111111111111111111111111';
const config = { computeUnitLimit: 10_000, loadedAccountsDataSizeLimit: 65_536 };
const encodeAddress = (a) => kit.getAddressEncoder().encode(a);
const b64 = (data) => Buffer.from(data).toString('base64');
const requireValue = (ok, message) => {
    if (!ok) throw new Error(message);
};
function amount(value, label, min = 0n) {
    requireValue(
        typeof value === 'bigint' && value >= min && value <= 0xffffffffffffffffn,
        label + ' is outside the allowed u64 range',
    );
    return value;
}
function decimal(s, label) {
    requireValue(typeof s === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(s), 'Invalid ' + label);
    return amount(BigInt(s), label);
}
function publicKeyFor(prefix, raw) {
    return createPublicKey({
        key: Buffer.concat([Buffer.from(prefix, 'hex'), raw]),
        format: 'der',
        type: 'spki',
    });
}
function validAddress(a) {
    return typeof a === 'string' && a.length <= 44 && kit.isAddress(a);
}
export async function deriveWallet(publicKey) {
    requireValue(
        publicKey instanceof Uint8Array && publicKey.length === 1312,
        'Expected a 1312-byte ML-DSA-44 public key',
    );
    const [address, bump] = await kit.getTypedSignerAddress({
        scheme,
        publicKey: Uint8Array.from(publicKey),
    });
    return Object.freeze({ address, bump, scheme });
}

// Adapt an external provider. Only the provider holds its signing key.
export async function connectWallet({ publicKey, sign }) {
    requireValue(typeof sign === 'function', 'Supply a wallet signing callback');
    requireValue(publicKey instanceof Uint8Array, 'Wallet public key must be bytes');
    const pub = Uint8Array.from(publicKey);
    const details = await deriveWallet(pub);
    return Object.freeze({
        ...details,
        get publicKey() {
            return pub.slice();
        },
        sign,
    });
}

export async function generateTestWallet() {
    const { publicKey, secretKey } = ml_dsa44.keygen();
    let closed = false;
    const wallet = await connectWallet({
        publicKey,
        sign(message, context) {
            requireValue(!closed, 'This test wallet was destroyed');
            return ml_dsa44.sign(message, secretKey, { context });
        },
    });
    return Object.freeze({
        ...wallet,
        get publicKey() {
            return wallet.publicKey;
        },
        destroy() {
            closed = true;
            secretKey.fill(0);
        },
    });
}

export function build(payer, sender, recipient, lamports, lifetime) {
    const participants = [payer.address, sender, recipient];
    requireValue(
        participants.every(validAddress) && !participants.includes(programAddress),
        'Invalid transfer address',
    );
    requireValue(new Set(participants).size === 3, 'A sponsored transfer needs three distinct addresses');
    requireValue(
        typeof lifetime?.blockhash === 'string' &&
            lifetime.blockhash.length <= 44 &&
            kit.isBlockhash(lifetime.blockhash),
        'Invalid blockhash',
    );
    amount(lifetime.lastValidBlockHeight, 'Last valid block height');
    const data = new Uint8Array(12);
    const view = new DataView(data.buffer);
    view.setUint32(0, 2, true);
    view.setBigUint64(4, amount(lamports, 'Transfer amount', 1n), true);
    const placeholder = Object.freeze({ ...kit.createNoopSigner(sender), scheme });
    return kit.pipe(
        kit.createTransactionMessage({ version: 2 }),
        (m) => kit.setTransactionMessageFeePayerSigner(payer, m),
        (m) => kit.setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
        (m) => kit.setTransactionMessageConfig(config, m),
        (m) =>
            kit.appendTransactionMessageInstruction(
                {
                    programAddress,
                    data,
                    accounts: [
                        { address: sender, role: kit.AccountRole.WRITABLE_SIGNER, signer: placeholder },
                        { address: recipient, role: kit.AccountRole.WRITABLE },
                    ],
                },
                m,
            ),
    );
}

export async function prepareSponsoredTransfer({ payer, sender, recipient, lamports, lifetime }) {
    const message = build(payer, sender, recipient, lamports, lifetime);
    const estimatedBytes = kit.getTransactionMessageSize(message);
    const partial = await kit.partiallySignTransactionMessageWithSigners(message);
    const pending = Object.freeze({
        format: 'orethium-sol-v2-transfer/1',
        sponsor: payer.address,
        sender,
        recipient,
        lamports: lamports.toString(),
        blockhash: lifetime.blockhash,
        lastValidBlockHeight: lifetime.lastValidBlockHeight.toString(),
        estimatedBytes,
        base64: b64(kit.getTransactionEncoder().encode(partial)),
        messageBase64: b64(partial.messageBytes),
    });
    inspect(pending, false);
    return pending;
}

// Accept exactly the single System Program transfer we would construct. The block height is
// advisory RPC metadata and is not part of a Solana message. Recheck expiry before sending.
function inspect(packet, complete) {
    requireValue(packet?.format === 'orethium-sol-v2-transfer/1', 'Wrong handoff format');
    const { sponsor, sender, recipient, blockhash, lamports, lastValidBlockHeight } = packet;
    const lifetime = {
        blockhash,
        lastValidBlockHeight: decimal(lastValidBlockHeight, 'lastValidBlockHeight'),
    };
    const message = build(
        kit.createNoopSigner(sponsor),
        sender,
        recipient,
        decimal(lamports, 'lamports'),
        lifetime,
    );
    const expected = kit.compileTransaction(message);
    const size = kit.getTransactionMessageSize(message);
    requireValue(
        size === packet.estimatedBytes && size <= kit.V1_TRANSACTION_SIZE_LIMIT,
        'Incorrect size estimate',
    );
    requireValue(
        packet.messageBase64 === b64(expected.messageBytes),
        'Transfer details do not match the message',
    );
    requireValue(typeof packet.base64 === 'string' && packet.base64.length <= 10924, 'Invalid encoded size');
    const raw = Buffer.from(packet.base64, 'base64');
    const expectedLength = complete ? size : kit.getTransactionSize(expected);
    requireValue(
        raw.length === expectedLength && b64(raw) === packet.base64,
        'Noncanonical transfer encoding',
    );
    requireValue(
        raw.subarray(0, expected.messageBytes.length).equals(expected.messageBytes),
        'Unexpected transfer message',
    );
    const decoded = kit.getTransactionDecoder().decode(Uint8Array.from(raw));
    const [payerKey, senderKey, ...extra] = Object.keys(decoded.signatures);
    requireValue(payerKey === sponsor && senderKey === sender && !extra.length, 'Incorrect signer ordering');
    requireValue(
        b64(kit.getTransactionEncoder().encode(decoded)) === packet.base64,
        'Transaction did not round-trip',
    );
    const sig = decoded.signatures[sponsor];
    requireValue(
        sig?.length === 64 &&
            verify(
                null,
                decoded.messageBytes,
                publicKeyFor('302a300506032b6570032100', encodeAddress(sponsor)),
                sig,
            ),
        'Invalid Ed25519 sponsor signature',
    );
    const typed = decoded.signatures[sender];
    if (complete) {
        kit.assertIsSendableTransaction(decoded);
        requireValue(
            packet.id === kit.getSignatureFromTransaction(decoded) && packet.wireBytes === size,
            'Incorrect transaction ID or wire size',
        );
        requireValue(
            typed?.length === kit.getTypedSignatureLength(scheme) && typed[0] === scheme,
            'Missing ML-DSA-44 signature',
        );
    } else {
        requireValue(typed === null, 'Wallet signature slot must be empty');
    }
    return { ...decoded, lifetimeConstraint: lifetime };
}

export function inspectSponsoredTransfer(packet) {
    inspect(packet, false);
    const { sponsor, sender, recipient, lamports, blockhash, estimatedBytes } = packet;
    return Object.freeze({ sponsor, sender, recipient, lamports, blockhash, estimatedBytes });
}

export async function signSponsoredTransfer(pending, wallet) {
    const {
        sponsor,
        sender,
        recipient,
        lamports,
        blockhash,
        lastValidBlockHeight,
        estimatedBytes,
        base64,
        messageBase64,
        format,
    } = pending;
    const request = Object.freeze({
        sponsor,
        sender,
        recipient,
        lamports,
        blockhash,
        lastValidBlockHeight,
        estimatedBytes,
        base64,
        messageBase64,
        format,
    });
    const partial = inspect(request, false);
    const publicKey = Uint8Array.from(wallet.publicKey);
    const identity = await deriveWallet(publicKey);
    requireValue(wallet.address === sender && identity.address === sender, 'Wallet does not match sender');
    const signer = await kit.createTypedSigner({
        scheme,
        publicKey,
        sign: async (message, context) => {
            const result = await wallet.sign(
                Uint8Array.from(message),
                Uint8Array.from(context),
                inspectSponsoredTransfer(request),
                request,
            );
            requireValue(
                result instanceof Uint8Array && result.length === 2420,
                'Wallet must return a raw ML-DSA-44 signature',
            );
            return Uint8Array.from(result);
        },
    });
    const tx = await kit.signTransactionWithSigners([signer], partial);
    const wire = kit.getTransactionEncoder().encode(tx);
    const signed = Object.freeze({
        ...request,
        base64: b64(wire),
        wireBytes: wire.length,
        id: kit.getSignatureFromTransaction(tx),
    });
    await verifySponsoredTransfer(signed);
    return signed;
}

export async function verifySponsoredTransfer(signed) {
    const { sender } = signed;
    const tx = inspect(signed, true);
    const signature = tx.signatures[sender];
    const pub = signature.slice(2, 1314);
    const { address, bump } = await deriveWallet(pub);
    requireValue(address === sender && bump === signature[1], 'Wallet key or canonical bump mismatch');
    const key = publicKeyFor('30820532300b06096086480165030403110382052100', pub);
    requireValue(
        verify(null, tx.messageBytes, { key, context: encodeAddress(sender) }, signature.subarray(1314)),
        'Invalid ML-DSA-44 wallet signature',
    );
    return true;
}
