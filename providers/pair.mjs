import assert from 'node:assert/strict';
import * as sdk from './engine.mjs';
import { deriveWallet, inspectSponsoredTransfer } from '../src/wallet.mjs';
import { createSoldersSponsor } from '../solders/sponsor.mjs';

export const profiles = Object.freeze(['curbline', 'pq402', 'web3', 'blueshift', 'dual', 'reference']);
const equal = (x, y) => Buffer.from(x).equals(y);
function check(sender, message, context, intent, pending) {
    assert.deepEqual(intent, inspectSponsoredTransfer(pending));
    assert.equal(intent.sender, sender);
    assert.equal(intent.lamports, '5000000');
    assert.equal(sdk.base58Encode(context), sender);
    assert.ok(equal(message, Buffer.from(pending.messageBase64, 'base64')));
}
export function curbline() {
    let { signer, secret } = sdk.generate('ml-dsa-44');
    secret.fill(0);
    const { address, publicKey, bump } = signer;
    let used = false;
    async function signTyped(message) {
        assert.ok(signer && !used, 'Curbline key unavailable');
        used = true;
        const typed = await signer.signTyped(message);
        assert.ok(
            typed.length === 3734 &&
                typed[0] === 1 &&
                typed[1] === bump &&
                equal(publicKey, typed.subarray(2, 1314)),
        );
        return typed;
    }
    return Object.freeze({
        address,
        bump,
        get publicKey() {
            return publicKey.slice();
        },
        signTyped,
        async sign(message, context, intent, pending) {
            check(address, message, context, intent, pending);
            return (await signTyped(message)).slice(1314);
        },
        destroy() {
            signer = null;
            used = true;
        },
    });
}
export function pq402() {
    const signer = sdk.signerFromKeypair(sdk.generateMlDsa44Keypair());
    const address = sdk.base58Encode(signer.address);
    let used = false;
    function consume() {
        assert.ok(!used, 'PQ402 test key unavailable');
        used = true;
    }
    return Object.freeze({
        address,
        bump: signer.bump,
        get publicKey() {
            return signer.publicKey.slice();
        },
        sign(message, context, intent, pending) {
            check(address, message, context, intent, pending);
            consume();
            return sdk.signMlDsa44(message, signer.secretKey, { context: signer.address });
        },
        attach(raw) {
            consume();
            return sdk.attachSignature(raw, 1, signer);
        },
        destroy() {
            signer.secretKey.fill(0);
            used = true;
        },
    });
}
async function createWallet(name) {
    switch (name) {
        case 'curbline':
            return curbline();
        case 'pq402':
        case 'dual':
            return pq402();
        case 'blueshift':
            return (await import('./blueshift.mjs')).createBlueshiftWallet();
        case 'web3':
            return (await import('../web3/adapter.mjs')).createWeb3Wallet();
        case 'reference':
            return (await import('../reference/adapter.mjs')).createReferenceWallet();
        default:
            throw Error('Unknown profile');
    }
}
export async function createPair(profile, recipient, lamports) {
    assert.equal(lamports, 5000000n);
    const wallet = await createWallet(profile);
    try {
        const identity = await deriveWallet(wallet.publicKey);
        assert.equal(wallet.address, identity.address);
        assert.equal(wallet.bump, identity.bump);
        const payer =
            profile === 'dual'
                ? curbline()
                : await createSoldersSponsor({ sender: wallet.address, recipient, lamports });
        return { wallet, payer };
    } catch (error) {
        await wallet.destroy();
        throw error;
    }
}
