import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concat, fromBase58, toBase58, utf8 } from './bytes.js';
import type { Address } from './types.js';

export const SYSTEM_PROGRAM_ID: Address = '11111111111111111111111111111111';
export const BPF_LOADER_UPGRADEABLE_ID: Address = 'BPFLoaderUpgradeab1e11111111111111111111111';
export const MEMO_PROGRAM_ID: Address = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const SYSVAR_RENT_ID: Address = 'SysvarRent111111111111111111111111111111111';
export const SYSVAR_CLOCK_ID: Address = 'SysvarC1ock11111111111111111111111111111111';

const PDA_MARKER = utf8('ProgramDerivedAddress');

/** Decode a base58 address and check it is 32 bytes. */
export function addressBytes(address: Address): Uint8Array {
  let b: Uint8Array;
  try {
    b = fromBase58(address);
  } catch {
    throw new Error(`invalid base58 address: ${JSON.stringify(address)}`);
  }
  if (b.length !== 32) throw new Error(`address must be 32 bytes, got ${b.length}: ${address}`);
  return b;
}

export function toAddress(bytes: Uint8Array): Address {
  if (bytes.length !== 32) throw new Error(`address must be 32 bytes, got ${bytes.length}`);
  return toBase58(bytes);
}

export function isAddress(s: string): boolean {
  try {
    addressBytes(s);
    return true;
  } catch {
    return false;
  }
}

/** True when the 32 bytes decode to a point on the ed25519 curve (like curve25519-dalek's decompress). */
export function isOnCurve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  try {
    ed25519.Point.fromBytes(bytes, true);
    return true;
  } catch {
    return false;
  }
}

/** `create_program_address`: throws if the result is on the curve or a seed is too long. */
export function createProgramAddress(seeds: Uint8Array[], programId: Address): Address {
  if (seeds.length > 16) throw new Error('at most 16 seeds');
  for (const s of seeds) if (s.length > 32) throw new Error('seed longer than 32 bytes');
  const h = sha256(concat(...seeds, addressBytes(programId), PDA_MARKER));
  if (isOnCurve(h)) throw new Error('invalid seeds: address is on the curve');
  return toBase58(h);
}

/** `find_program_address`: the first bump from 255 down that gives an off-curve address. */
export function findProgramAddress(seeds: Uint8Array[], programId: Address): { address: Address; bump: number } {
  for (let bump = 255; bump >= 0; bump--) {
    try {
      return { address: createProgramAddress([...seeds, Uint8Array.of(bump)], programId), bump };
    } catch (e) {
      if (!(e instanceof Error) || !e.message.startsWith('invalid seeds')) throw e;
    }
  }
  throw new Error('no viable bump');
}

/** `Pubkey::create_with_seed`: sha256(base || seed || owner). */
export function createWithSeed(base: Address, seed: string, owner: Address): Address {
  const seedBytes = utf8(seed);
  if (seedBytes.length > 32) throw new Error(`seed longer than 32 bytes: ${seed}`);
  const ownerBytes = addressBytes(owner);
  const tail = ownerBytes.subarray(32 - PDA_MARKER.length);
  if (tail.every((b, i) => b === PDA_MARKER[i])) throw new Error('illegal owner for createWithSeed');
  return toBase58(sha256(concat(addressBytes(base), seedBytes, ownerBytes)));
}
