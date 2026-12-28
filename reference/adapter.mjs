import { deriveWallet, inspectSponsoredTransfer, verifySponsoredTransfer } from '../src/index.mjs';
import { ReferencePqWallet } from './node_modules/.reference-pq-wallet/referenceWallet.js';
import { toAddressBytes } from './node_modules/.reference-pq-wallet/pda.js';
import {
    deserializeTransactionV2,
    verifyTransactionV2Signatures,
} from './node_modules/.reference-pq-wallet/txv2.js';

const chain = 'solana:edgenet';
const feature = 'solana:signTypedTransaction';
const check = (ok, reason) => {
    if (!ok) throw new Error('Reference wallet: ' + reason);
};
const same = (a, b) => b instanceof Uint8Array && Buffer.from(a).equals(b);

export async function createReferenceWallet() {
    let wallet = ReferencePqWallet.create({ includeEd25519: false });
    const {
        accounts: [account, ...others],
    } = await wallet.features['standard:connect'].connect();
    check(
        !others.length && account?.schemeId === 1 && account.signatureType === 'ml-dsa-44',
        'expected one ML-DSA-44 account',
    );
    check(
        account.chains.includes(chain) &&
            account.features.includes(feature) &&
            wallet.features[feature].supportedTransactionVersions.includes(2) &&
            wallet.features[feature].supportedSignatureSchemes.includes(account.schemeId),
        'unsupported account or transaction version',
    );
    const publicKey = Uint8Array.from(account.publicKey);
    const { address, bump, scheme } = await deriveWallet(publicKey);
    check(
        account.address === address && account.bump === bump && account.schemeId === scheme,
        'account does not match Kit derivation',
    );
    const active = () => check(wallet !== null, 'destroyed');

    return Object.freeze({
        address,
        bump,
        get publicKey() {
            return publicKey.slice();
        },
        async sign(message, context, intent, pending) {
            active();
            const request = Object.freeze({ ...pending });
            // Kit reconstructs the transfer and checks the Ed25519 sponsor and vacant wallet slot.
            const checked = inspectSponsoredTransfer(request);
            for (const field of Object.keys(checked)) {
                check(checked[field] === intent?.[field], 'intent mismatch: ' + field);
            }
            check(
                checked.sender === address && same(toAddressBytes(address), context),
                'sender/context mismatch',
            );
            check(same(Buffer.from(request.messageBase64, 'base64'), message), 'wrong message');
            const wire = Buffer.from(request.base64, 'base64');
            const prefix = wire.subarray(0, message.length + 65);
            const [output, ...extra] = await wallet.features[feature].signTypedTransaction({
                account,
                chain,
                transaction: Uint8Array.from(wire),
            });
            active();
            check(output && !extra.length, 'expected a single signed transaction');
            const { signature: typed, signedTransaction, txid } = output;
            check(
                signedTransaction.length === checked.estimatedBytes &&
                    same(prefix, signedTransaction.subarray(0, prefix.length)),
                'message, sponsor or size changed',
            );
            check(
                typed.schemeId === scheme &&
                    typed.signatureType === 'ml-dsa-44' &&
                    typed.bump === bump &&
                    same(publicKey, typed.publicKey),
                'wrong signing account',
            );
            const slot = signedTransaction.subarray(prefix.length);
            check(
                slot[0] === scheme &&
                    slot[1] === bump &&
                    same(publicKey, slot.subarray(2, 1314)) &&
                    same(slot, typed.wireBytes) &&
                    typed.signature.length === 2420 &&
                    same(slot.subarray(1314), typed.signature),
                'inconsistent signature envelope',
            );
            check(
                verifyTransactionV2Signatures(deserializeTransactionV2(signedTransaction)).valid,
                'wallet verification failed',
            );
            const signature = Uint8Array.from(typed.signature);
            await verifySponsoredTransfer({
                ...request,
                base64: Buffer.from(signedTransaction).toString('base64'),
                wireBytes: signedTransaction.length,
                id: Buffer.from(txid).toString('hex'),
            });
            active();
            return signature;
        },
        destroy() {
            if (!wallet) return;
            const current = wallet;
            wallet = null;
            return current.features['standard:disconnect'].disconnect();
        },
    });
}
