import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { addressBytes, isOnCurve, toAddress } from './address.js';
import { concat, equalBytes, utf8 } from './bytes.js';
import type { Address, Signer, SignerKind } from './types.js';

export const ML_DSA_44_PUBLIC_KEY_BYTES = 1312;
export const ML_DSA_44_SIGNATURE_BYTES = 2420;
/** 0x01 || bump || pk || sig */
export const ML_DSA_44_TYPED_SIGNATURE_BYTES = 2 + ML_DSA_44_PUBLIC_KEY_BYTES + ML_DSA_44_SIGNATURE_BYTES; // 3734
/** 0x00 || sig */
export const ED25519_TYPED_SIGNATURE_BYTES = 65;

export const SCHEME_ED25519 = 0x00;
export const SCHEME_ML_DSA_44 = 0x01;

const KEY_DERIVE_DOMAIN = utf8('solana-ml-dsa-44-key-derive-v1');
const TYPED_SIGNER_SEED = utf8('typed-signer');
const PDA_MARKER = utf8('ProgramDerivedAddress');
const SYSTEM_PROGRAM_BYTES = new Uint8Array(32);

export type MlDsa44Signer = Signer & { kind: 'ml-dsa-44'; publicKey: Uint8Array; bump: number };
export type Ed25519Signer = Signer & { kind: 'ed25519'; publicKey: Uint8Array };

/**
 * Address for an ML-DSA-44 public key with a given bump, or null when the hash lands on the curve.
 * Equals create_program_address(["typed-signer", [0x01], sha256(pk), [bump]], SystemProgram).
 */
export function deriveTypedSignerAddress(publicKey: Uint8Array, bump: number): Address | null {
  if (publicKey.length !== ML_DSA_44_PUBLIC_KEY_BYTES) throw new Error(`ML-DSA-44 public key must be ${ML_DSA_44_PUBLIC_KEY_BYTES} bytes`);
  const h = sha256(
    concat(TYPED_SIGNER_SEED, Uint8Array.of(SCHEME_ML_DSA_44), sha256(publicKey), Uint8Array.of(bump), SYSTEM_PROGRAM_BYTES, PDA_MARKER),
  );
  return isOnCurve(h) ? null : toAddress(h);
}

/** The canonical typed-signer address: the first off-curve bump from 255 down. */
export function typedSignerAddress(publicKey: Uint8Array): { address: Address; bump: number } {
  for (let bump = 255; bump >= 0; bump--) {
    const address = deriveTypedSignerAddress(publicKey, bump);
    if (address) return { address, bump };
  }
  throw new Error('no viable bump for typed-signer address');
}

function checkSeed(seed: Uint8Array): void {
  if (!(seed instanceof Uint8Array) || seed.length !== 32) throw new Error('seed must be 32 bytes');
}

/** ML-DSA-44 signer from a 32-byte seed (FACTS.md recipe). */
export function mlDsa44FromSeed(seed: Uint8Array): MlDsa44Signer {
  checkSeed(seed);
  const xi = sha256(concat(KEY_DERIVE_DOMAIN, seed));
  const { publicKey, secretKey } = ml_dsa44.keygen(xi);
  const { address, bump } = typedSignerAddress(publicKey);
  const addrBytes = addressBytes(address);
  return {
    kind: 'ml-dsa-44',
    address,
    addressBytes: addrBytes,
    publicKey,
    bump,
    async signTyped(message: Uint8Array): Promise<Uint8Array> {
      const sig = ml_dsa44.sign(message, secretKey, { context: addrBytes });
      if (!ml_dsa44.verify(sig, message, publicKey, { context: addrBytes })) {
        throw new Error('ML-DSA-44 signature failed self-verification');
      }
      return concat(Uint8Array.of(SCHEME_ML_DSA_44, bump), publicKey, sig);
    },
    async signLegacy(): Promise<Uint8Array> {
      throw new Error('ML-DSA-44 signers cannot sign legacy/v0 transactions; use a v2 message');
    },
  };
}

/** Ed25519 signer from a 32-byte seed or a 64-byte solana-keygen secret (seed || pubkey). */
export function ed25519FromSecret(secret: Uint8Array): Ed25519Signer {
  let seed: Uint8Array;
  if (secret.length === 64) {
    seed = secret.slice(0, 32);
    if (!equalBytes(ed25519.getPublicKey(seed), secret.subarray(32))) {
      throw new Error('64-byte ed25519 secret: public half does not match the seed');
    }
  } else if (secret.length === 32) {
    seed = secret.slice();
  } else {
    throw new Error('ed25519 secret must be 32 or 64 bytes');
  }
  const publicKey = ed25519.getPublicKey(seed);
  const sign = async (message: Uint8Array): Promise<Uint8Array> => ed25519.sign(message, seed);
  return {
    kind: 'ed25519',
    address: toAddress(publicKey),
    addressBytes: publicKey,
    publicKey,
    async signTyped(message: Uint8Array): Promise<Uint8Array> {
      return concat(Uint8Array.of(SCHEME_ED25519), await sign(message));
    },
    signLegacy: sign,
  };
}

/** Signer from a kind and its 32-byte secret seed. */
export function signerFromSecret(kind: SignerKind, secret: Uint8Array): MlDsa44Signer | Ed25519Signer {
  if (kind === 'ml-dsa-44') return mlDsa44FromSeed(secret);
  if (kind === 'ed25519') return ed25519FromSecret(secret);
  throw new Error(`unknown signer kind: ${String(kind)}`);
}

/** New random key. `secret` is the 32-byte seed for either kind. Keep it secret. */
export function generate(kind: SignerKind): { signer: MlDsa44Signer | Ed25519Signer; secret: Uint8Array } {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  return { signer: signerFromSecret(kind, secret), secret };
}
