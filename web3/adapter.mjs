import { MlDsa44Keypair, PublicKey, SystemProgram, TransactionV2 } from '@solana/web3.js';

const sizeLimit = 8192;
const sponsorBytes = 65;
const walletBytes = 3734;
const check = (ok, reason) => {
    if (!ok) throw new Error('Web3.js wallet: ' + reason);
};
const matches = (a, b) => b instanceof Uint8Array && Buffer.from(a).equals(b);

// Rebuild the only operation this test wallet accepts, independent of the pending wire.
function expectedMessage({ sponsor, sender, recipient, blockhash, lamports }) {
    check(typeof lamports === 'string' && /^[1-9][0-9]{0,19}$/.test(lamports), 'invalid lamports');
    check(BigInt(lamports) <= 0xffffffffffffffffn, 'amount exceeds u64');
    const accounts = [sponsor, sender, recipient];
    check(new Set(accounts).size === 3, 'accounts must be distinct');
    check(
        accounts.every(
            (a) =>
                typeof a === 'string' &&
                new PublicKey(a).toBase58() === a &&
                a !== SystemProgram.programId.toBase58(),
        ),
        'invalid transfer account',
    );
    const tx = new TransactionV2({ feePayer: new PublicKey(sponsor), recentBlockhash: blockhash, sizeLimit });
    tx.add(
        SystemProgram.transfer({
            fromPubkey: new PublicKey(sender),
            toPubkey: new PublicKey(recipient),
            lamports: BigInt(lamports),
        }),
    );
    tx.setComputeUnitLimit(10_000).setLoadedAccountsDataSizeLimit(65_536);
    return Buffer.from(tx.serializeMessage());
}

// Only the ephemeral SDK keypair can sign. No key import, persistence, RPC or broadcast.
export async function createWeb3Wallet() {
    let key = await MlDsa44Keypair.generate();
    const publicKey = key.mlDsaPublicKey;
    const address = key.signerAddress.toBase58();
    const bump = key.bump;
    const active = () => check(key !== null, 'destroyed');
    return Object.freeze({
        address,
        bump,
        get publicKey() {
            return publicKey.slice();
        },
        async sign(message, context, intent, pending) {
            active();
            check(pending?.format === 'orethium-sol-v2-transfer/1', 'expected a v2 transfer packet');
            check(
                intent?.sender === address && matches(key.signerAddress.toBytes(), context),
                'sender/context mismatch',
            );
            for (const field of [
                'sponsor',
                'sender',
                'recipient',
                'lamports',
                'blockhash',
                'estimatedBytes',
            ]) {
                check(intent[field] === pending[field], 'intent mismatch: ' + field);
            }
            const expected = expectedMessage(intent);
            check(
                matches(expected, message) && expected.toString('base64') === pending.messageBase64,
                'wrong message',
            );
            const size = expected.length + sponsorBytes + walletBytes;
            check(size === pending.estimatedBytes && size <= sizeLimit, 'wrong signed size');
            check(
                typeof pending.base64 === 'string' && pending.base64.length <= 10924,
                'invalid packet length',
            );
            const wire = Buffer.from(pending.base64, 'base64');
            check(
                wire.toString('base64') === pending.base64 && wire.length === expected.length + 130,
                'invalid pending wire',
            );

            const tx = await TransactionV2.from(Uint8Array.from(wire), { sizeLimit });
            check(tx.version === 2 && matches(expected, tx.serializeMessage()), 'unexpected v2 message');
            check(matches(wire, tx.serialize({ requireAllSignatures: false })), 'wire changed on decode');
            const [payer, sender, ...extra] = tx.signatures;
            check(
                payer?.publicKey.toBase58() === intent.sponsor && payer.signature?.scheme === 'ed25519',
                'missing sponsor',
            );
            check(
                sender?.publicKey.toBase58() === address && sender.signature === null && !extra.length,
                'wrong sender slot',
            );
            check(await tx.verifySignatures(false), 'invalid sponsor signature');
            const id = tx.id;
            active();
            await tx.partialSign(key);
            check(await tx.verifySignatures(true), 'invalid completed transaction');
            active();
            const output = Buffer.from(tx.serialize());
            const offset = expected.length + sponsorBytes;
            check(
                tx.id === id &&
                    output.length === size &&
                    output.subarray(0, offset).equals(wire.subarray(0, offset)),
                'message, sponsor or size changed',
            );
            const typed = tx.signatures[1].signature;
            check(
                typed?.scheme === 'ml-dsa-44' &&
                    typed.bump === bump &&
                    matches(publicKey, typed.mlDsaPublicKey),
                'wrong typed signer',
            );
            check(
                typed.signature.length === 2420 && matches(output.subarray(-2420), typed.signature),
                'wrong signature payload',
            );
            return Uint8Array.from(typed.signature);
        },
        destroy() {
            key = null;
        },
    });
}
