import { ed25519 } from '@noble/curves/ed25519.js';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { addressBytes, toAddress } from './address.js';
import { Reader, toBase58 } from './bytes.js';
import {
  deriveTypedSignerAddress,
  ML_DSA_44_PUBLIC_KEY_BYTES,
  ML_DSA_44_SIGNATURE_BYTES,
  SCHEME_ED25519,
  SCHEME_ML_DSA_44,
} from './keys.js';
import { MAX_LEGACY_TRANSACTION_BYTES, MAX_V2_ADDRESSES, MAX_V2_INSTRUCTIONS, MAX_V2_SIGNATURES, MAX_V2_TRANSACTION_BYTES, txidV2, V2_PREFIX } from './message.js';
import type { Address, Instruction, SignerKind } from './types.js';

export interface MessageHeader {
  numRequiredSignatures: number;
  numReadonlySigned: number;
  numReadonlyUnsigned: number;
}

export interface CompiledInstruction {
  programIndex: number;
  accountIndexes: number[];
  data: Uint8Array;
}

export interface DecodedMessage {
  version: 'v2' | 'legacy';
  bytes: Uint8Array;
  header: MessageHeader;
  /** v2 only */
  configMask?: number;
  /** v2 only: the decoded config values (bits 2 and 3) plus the raw u32 words in mask order */
  config?: { computeUnitLimit?: number; loadedAccountsDataSizeLimit?: number; words: number[] };
  recentBlockhash: string;
  accountKeys: Address[];
  compiledInstructions: CompiledInstruction[];
  /** instructions with signer/writable flags rebuilt from the header */
  instructions: Instruction[];
}

export interface DecodedSignature {
  index: number;
  address: Address;
  kind: SignerKind;
  /** the raw signature (64 bytes for Ed25519, 2420 for ML-DSA-44) */
  signature: Uint8Array;
  /** ML-DSA-44 only */
  bump?: number;
  publicKey?: Uint8Array;
}

export interface DecodedTransaction {
  version: 'v2' | 'legacy';
  message: DecodedMessage;
  signatures: DecodedSignature[];
  txid: string;
  size: number;
}

function isSignerIndex(h: MessageHeader, i: number): boolean {
  return i < h.numRequiredSignatures;
}
function isWritableIndex(h: MessageHeader, i: number, n: number): boolean {
  return i < h.numRequiredSignatures
    ? i < h.numRequiredSignatures - h.numReadonlySigned
    : i < n - h.numReadonlyUnsigned;
}

function checkHeader(h: MessageHeader, n: number): void {
  if (h.numRequiredSignatures < 1) throw new Error('message needs at least one signature');
  if (h.numReadonlySigned >= h.numRequiredSignatures) throw new Error('numReadonlySigned must be < numRequiredSignatures');
  if (h.numRequiredSignatures + h.numReadonlyUnsigned > n) throw new Error('header counts exceed the address count');
}

function buildInstructions(h: MessageHeader, keys: Address[], cix: CompiledInstruction[]): Instruction[] {
  const key = (i: number): Address => {
    const k = keys[i];
    if (k === undefined) throw new Error(`account index ${i} out of range (${keys.length} addresses)`);
    return k;
  };
  return cix.map((c) => ({
    programId: key(c.programIndex),
    accounts: c.accountIndexes.map((i) => ({
      address: key(i),
      isSigner: isSignerIndex(h, i),
      isWritable: isWritableIndex(h, i, keys.length),
    })),
    data: c.data,
  }));
}

function popcount(x: number): number {
  let n = 0;
  for (let v = x >>> 0; v; v &= v - 1) n++;
  return n;
}

/** Parse a v2 message from the front of `r`. */
function readV2Message(r: Reader): DecodedMessage {
  const start = r.offset;
  if (r.u8('version') !== V2_PREFIX) throw new Error('not a v2 message (expected 0x82)');
  const header = { numRequiredSignatures: r.u8(), numReadonlySigned: r.u8(), numReadonlyUnsigned: r.u8() };
  const configMask = r.u32('configMask');
  const recentBlockhash = toBase58(r.take(32, 'blockhash'));
  const numIx = r.u8('numInstructions');
  const numAddr = r.u8('numAddresses');
  const accountKeys: Address[] = [];
  for (let i = 0; i < numAddr; i++) accountKeys.push(toAddress(r.take(32, 'address')));
  checkHeader(header, numAddr);
  const words: number[] = [];
  for (let i = 0; i < popcount(configMask); i++) words.push(r.u32('config value'));
  const config: NonNullable<DecodedMessage['config']> = { words };
  // values appear in mask-bit order; map bits 2 and 3 when present
  let w = 0;
  for (let bit = 0; bit < 32; bit++) {
    if (!(configMask & (1 << bit))) continue;
    if (bit === 2) config.computeUnitLimit = words[w];
    if (bit === 3) config.loadedAccountsDataSizeLimit = words[w];
    w++;
  }
  const heads: { programIndex: number; numAccounts: number; dataLen: number }[] = [];
  for (let i = 0; i < numIx; i++) heads.push({ programIndex: r.u8(), numAccounts: r.u8(), dataLen: r.u16() });
  const compiledInstructions = heads.map((h) => ({
    programIndex: h.programIndex,
    accountIndexes: Array.from(r.take(h.numAccounts, 'account indexes')),
    data: r.take(h.dataLen, 'instruction data').slice(),
  }));
  const bytes = r.bytes.slice(start, r.offset);
  return {
    version: 'v2',
    bytes,
    header,
    configMask,
    config,
    recentBlockhash,
    accountKeys,
    compiledInstructions,
    instructions: buildInstructions(header, accountKeys, compiledInstructions),
  };
}

function readLegacyMessage(r: Reader): DecodedMessage {
  const start = r.offset;
  const first = r.bytes[r.offset];
  if (first !== undefined && first & 0x80) throw new Error(`versioned message 0x${first.toString(16)} is not supported (legacy or v2 only)`);
  const header = { numRequiredSignatures: r.u8(), numReadonlySigned: r.u8(), numReadonlyUnsigned: r.u8() };
  const n = r.compactU16();
  const accountKeys: Address[] = [];
  for (let i = 0; i < n; i++) accountKeys.push(toAddress(r.take(32, 'address')));
  checkHeader(header, n);
  const recentBlockhash = toBase58(r.take(32, 'blockhash'));
  const numIx = r.compactU16();
  const compiledInstructions: CompiledInstruction[] = [];
  for (let i = 0; i < numIx; i++) {
    const programIndex = r.u8();
    const accountIndexes = Array.from(r.take(r.compactU16(), 'account indexes'));
    const data = r.take(r.compactU16(), 'instruction data').slice();
    compiledInstructions.push({ programIndex, accountIndexes, data });
  }
  const bytes = r.bytes.slice(start, r.offset);
  return {
    version: 'legacy',
    bytes,
    header,
    recentBlockhash,
    accountKeys,
    compiledInstructions,
    instructions: buildInstructions(header, accountKeys, compiledInstructions),
  };
}

/** Decode message bytes alone (v2 or legacy). */
export function decodeMessage(bytes: Uint8Array): DecodedMessage {
  const r = new Reader(bytes);
  const m = bytes[0] === V2_PREFIX ? readV2Message(r) : readLegacyMessage(r);
  if (r.remaining !== 0) throw new Error(`${r.remaining} trailing bytes after the message`);
  return m;
}

/** Decode a full transaction wire (v2: message || typed signatures; legacy: signatures || message). */
export function decodeWire(bytes: Uint8Array): DecodedTransaction {
  const r = new Reader(bytes);
  if (bytes[0] === V2_PREFIX) {
    const message = readV2Message(r);
    const signatures: DecodedSignature[] = [];
    for (let i = 0; i < message.header.numRequiredSignatures; i++) {
      const scheme = r.u8('signature scheme');
      const address = message.accountKeys[i]!;
      if (scheme === SCHEME_ED25519) {
        signatures.push({ index: i, address, kind: 'ed25519', signature: r.take(64, 'ed25519 signature').slice() });
      } else if (scheme === SCHEME_ML_DSA_44) {
        const bump = r.u8('bump');
        const publicKey = r.take(ML_DSA_44_PUBLIC_KEY_BYTES, 'ML-DSA-44 public key').slice();
        const signature = r.take(ML_DSA_44_SIGNATURE_BYTES, 'ML-DSA-44 signature').slice();
        signatures.push({ index: i, address, kind: 'ml-dsa-44', signature, bump, publicKey });
      } else {
        throw new Error(`unknown signature scheme 0x${scheme.toString(16)} at signature ${i}`);
      }
    }
    if (r.remaining !== 0) throw new Error(`${r.remaining} trailing bytes after the signatures`);
    return { version: 'v2', message, signatures, txid: txidV2(message.bytes), size: bytes.length };
  }
  const n = r.compactU16('signature count');
  const raw: Uint8Array[] = [];
  for (let i = 0; i < n; i++) raw.push(r.take(64, 'signature').slice());
  const message = readLegacyMessage(r);
  if (r.remaining !== 0) throw new Error(`${r.remaining} trailing bytes after the message`);
  if (n !== message.header.numRequiredSignatures) {
    throw new Error(`wire has ${n} signatures but the message requires ${message.header.numRequiredSignatures}`);
  }
  const signatures = raw.map((signature, index) => ({
    index,
    address: message.accountKeys[index]!,
    kind: 'ed25519' as const,
    signature,
  }));
  return { version: 'legacy', message, signatures, txid: toBase58(raw[0]!), size: bytes.length };
}

export interface SignatureCheck {
  index: number;
  address: Address;
  kind: SignerKind;
  ok: boolean;
  reason?: string;
}

export interface OfflineVerifyResult {
  ok: boolean;
  version: 'v2' | 'legacy';
  txid: string;
  size: number;
  signatures: SignatureCheck[];
  errors: string[];
}

function isSmallOrder(point: Uint8Array): boolean {
  try {
    return ed25519.Point.fromBytes(point, false).isSmallOrder();
  } catch {
    return false; // not a valid encoding: verify fails on its own
  }
}

/** Known v2 config-mask bits: 0+1 priority fee (a pair), 2 CU limit, 3 loaded-accounts limit, 4 heap size. */
const KNOWN_CONFIG_BITS = 0b11111;

/**
 * Sanitize checks the cluster runs before execution (SIMD-0385 limits, unique keys, valid
 * indexes, known config bits). Returns one message per violation; empty when clean.
 */
export function sanitizeMessage(m: DecodedMessage): string[] {
  const errors: string[] = [];
  const n = m.accountKeys.length;
  if (m.version === 'v2') {
    if (m.header.numRequiredSignatures > MAX_V2_SIGNATURES) errors.push(`${m.header.numRequiredSignatures} signatures, over the SIMD-0385 limit of ${MAX_V2_SIGNATURES}`);
    if (n > MAX_V2_ADDRESSES) errors.push(`${n} addresses, over the v2 limit of ${MAX_V2_ADDRESSES}`);
    if (m.compiledInstructions.length > MAX_V2_INSTRUCTIONS) errors.push(`${m.compiledInstructions.length} instructions, over the v2 limit of ${MAX_V2_INSTRUCTIONS}`);
    const mask = m.configMask ?? 0;
    if (mask & ~KNOWN_CONFIG_BITS) errors.push(`config mask 0x${mask.toString(16)} sets unknown bits (only bits 0-4 are defined)`);
    if (((mask >> 0) & 1) !== ((mask >> 1) & 1)) errors.push(`config mask 0x${mask.toString(16)} sets only half of the priority-fee pair (bits 0 and 1)`);
    if (mask & (1 << 4)) {
      const idx = popcount(mask & 0b1111);
      const heap = m.config?.words[idx];
      if (heap === undefined || heap % 1024 !== 0 || heap < 32 * 1024 || heap > 256 * 1024) errors.push(`heap size ${heap} is not a multiple of 1024 in [32 KiB, 256 KiB]`);
    }
  }
  if (new Set(m.accountKeys).size !== n) errors.push('duplicate account keys');
  for (const [i, c] of m.compiledInstructions.entries()) {
    if (c.programIndex === 0 || c.programIndex >= n) errors.push(`instruction ${i}: program index ${c.programIndex} is the fee payer or out of range`);
    if (c.accountIndexes.some((a) => a >= n)) errors.push(`instruction ${i}: account index out of range`);
  }
  return errors;
}

function checkOne(s: DecodedSignature, message: Uint8Array): SignatureCheck {
  const base = { index: s.index, address: s.address, kind: s.kind };
  try {
    const addr = addressBytes(s.address);
    if (s.kind === 'ed25519') {
      // match Solana's verify_strict: RFC 8032 decoding (no ZIP-215) and no small-order A or R
      if (isSmallOrder(addr)) return { ...base, ok: false, reason: 'ed25519 public key is a small-order point (verify_strict rejects it)' };
      if (isSmallOrder(s.signature.subarray(0, 32))) return { ...base, ok: false, reason: 'ed25519 signature R is a small-order point (verify_strict rejects it)' };
      const ok = ed25519.verify(s.signature, message, addr, { zip215: false });
      return ok ? { ...base, ok } : { ...base, ok, reason: 'ed25519 signature does not verify' };
    }
    const derived = deriveTypedSignerAddress(s.publicKey!, s.bump!);
    if (derived !== s.address) {
      return { ...base, ok: false, reason: `public key + bump ${s.bump} derive ${derived ?? 'an on-curve point'}, not the signer address` };
    }
    const ok = ml_dsa44.verify(s.signature, message, s.publicKey!, { context: addr });
    return ok ? { ...base, ok } : { ...base, ok, reason: 'ML-DSA-44 signature does not verify (context = address)' };
  } catch (e) {
    return { ...base, ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Re-verify every signature of a wire without a network: Ed25519, or ML-DSA-44 with the
 * address as FIPS 204 context plus the address derivation from public key and bump.
 * Also recomputes the txid and checks the size limit. Never throws on bad input.
 */
export function verifyWireOffline(bytes: Uint8Array): OfflineVerifyResult {
  let tx: DecodedTransaction;
  try {
    tx = decodeWire(bytes);
  } catch (e) {
    return {
      ok: false,
      version: bytes[0] === V2_PREFIX ? 'v2' : 'legacy',
      txid: '',
      size: bytes.length,
      signatures: [],
      errors: [`decode failed: ${e instanceof Error ? e.message : String(e)}`],
    };
  }
  const errors: string[] = [];
  const limit = tx.version === 'v2' ? MAX_V2_TRANSACTION_BYTES : MAX_LEGACY_TRANSACTION_BYTES;
  if (tx.size > limit) errors.push(`size ${tx.size} is over the ${limit}-byte limit`);
  if (tx.version === 'legacy' && tx.signatures.some((s) => s.kind !== 'ed25519')) errors.push('legacy wire with a non-Ed25519 signature');
  for (const e of sanitizeMessage(tx.message)) errors.push(`sanitize: ${e}`);
  const signatures = tx.signatures.map((s) => checkOne(s, tx.message.bytes));
  for (const s of signatures) if (!s.ok) errors.push(`signature ${s.index} (${s.address}): ${s.reason}`);
  return { ok: errors.length === 0, version: tx.version, txid: tx.txid, size: tx.size, signatures, errors };
}
