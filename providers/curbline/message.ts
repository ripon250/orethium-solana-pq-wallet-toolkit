import { blake3 } from '@noble/hashes/blake3.js';
import { addressBytes } from './address.js';
import { compactU16, concat, toBase58, toHex, u16le, u32le, u8, utf8 } from './bytes.js';
import { MissingSigner, TxTooLarge } from './errors.js';
import type { Address, CompiledMessage, Instruction, Signer } from './types.js';

export const V2_PREFIX = 0x82;
export const MAX_V2_TRANSACTION_BYTES = 8192;
export const MAX_LEGACY_TRANSACTION_BYTES = 1232;
export const MAX_V2_INSTRUCTIONS = 64;
export const MAX_V2_ADDRESSES = 64;
/** SIMD-0385: more than 12 signatures is a sanitization failure. */
export const MAX_V2_SIGNATURES = 12;
export const DEFAULT_COMPUTE_UNIT_LIMIT = 200_000;
export const DEFAULT_LOADED_ACCOUNTS_DATA_SIZE_LIMIT = 262_144;
/** configMask bits: 2 = compute-unit limit (u32), 3 = loaded-accounts data size limit (u32). */
export const CONFIG_MASK_CU_LIMIT = 1 << 2;
export const CONFIG_MASK_LOADED_DATA_LIMIT = 1 << 3;
export const SUPPORTED_CONFIG_MASK = CONFIG_MASK_CU_LIMIT | CONFIG_MASK_LOADED_DATA_LIMIT;

const TXID_DOMAIN = utf8('solana-tx-message-v1');

type PayerLike = Address | { address: Address };
const payerAddress = (p: PayerLike): Address => (typeof p === 'string' ? p : p.address);

export interface CompileArgs {
  feePayer: PayerLike;
  instructions: Instruction[];
  recentBlockhash: string;
}
export interface CompileV2Args extends CompileArgs {
  computeUnitLimit?: number;
  loadedAccountsDataSizeLimit?: number;
}

interface OrderedAccounts {
  keys: Address[];
  numRequiredSignatures: number;
  numReadonlySigned: number;
  numReadonlyUnsigned: number;
  index: Map<Address, number>;
}

/**
 * Account order: fee payer, writable signers, readonly signers, writable non-signers,
 * readonly non-signers. First-seen order inside each group (each instruction's accounts,
 * then its program id). Duplicates are merged by OR-ing the flags.
 */
export function orderAccounts(feePayer: Address, instructions: Instruction[]): OrderedAccounts {
  addressBytes(feePayer);
  const flags = new Map<Address, { s: boolean; w: boolean }>();
  const add = (a: Address, s: boolean, w: boolean): void => {
    const f = flags.get(a);
    if (f) {
      f.s ||= s;
      f.w ||= w;
    } else {
      addressBytes(a);
      flags.set(a, { s, w });
    }
  };
  add(feePayer, true, true);
  for (const ix of instructions) {
    for (const m of ix.accounts) add(m.address, m.isSigner, m.isWritable);
    add(ix.programId, false, false);
  }
  const all = [...flags.entries()].filter(([a]) => a !== feePayer);
  const group = (s: boolean, w: boolean): Address[] => all.filter(([, f]) => f.s === s && f.w === w).map(([a]) => a);
  const ws = group(true, true);
  const rs = group(true, false);
  const wn = group(false, true);
  const rn = group(false, false);
  const keys = [feePayer, ...ws, ...rs, ...wn, ...rn];
  return {
    keys,
    numRequiredSignatures: 1 + ws.length + rs.length,
    numReadonlySigned: rs.length,
    numReadonlyUnsigned: rn.length,
    index: new Map(keys.map((k, i) => [k, i])),
  };
}

function checkBlockhash(b: string): Uint8Array {
  try {
    return addressBytes(b);
  } catch {
    throw new Error(`invalid recentBlockhash: ${b}`);
  }
}

/** SIMD-0759 v2 message (SIMD-0385 v1 layout with version byte 0x82). */
export function compileV2(args: CompileV2Args): CompiledMessage {
  const { instructions } = args;
  const computeUnitLimit = args.computeUnitLimit ?? DEFAULT_COMPUTE_UNIT_LIMIT;
  const loadedLimit = args.loadedAccountsDataSizeLimit ?? DEFAULT_LOADED_ACCOUNTS_DATA_SIZE_LIMIT;
  if (instructions.length === 0) throw new Error('at least one instruction is required');
  if (instructions.length > MAX_V2_INSTRUCTIONS) {
    throw new Error(`v2 allows at most ${MAX_V2_INSTRUCTIONS} instructions, got ${instructions.length}`);
  }
  const acc = orderAccounts(payerAddress(args.feePayer), instructions);
  if (acc.keys.length > MAX_V2_ADDRESSES) {
    throw new Error(`v2 allows at most ${MAX_V2_ADDRESSES} addresses (no lookup tables), got ${acc.keys.length}`);
  }
  if (acc.numRequiredSignatures > MAX_V2_SIGNATURES) {
    throw new Error(`v2 allows at most ${MAX_V2_SIGNATURES} signatures (SIMD-0385), got ${acc.numRequiredSignatures}`);
  }
  const headers: Uint8Array[] = [];
  const payloads: Uint8Array[] = [];
  for (const ix of instructions) {
    if (ix.accounts.length > 255) throw new Error('an instruction may reference at most 255 accounts');
    if (ix.data.length > 0xffff) throw new Error('instruction data longer than 65535 bytes');
    headers.push(u8(acc.index.get(ix.programId)!), u8(ix.accounts.length), u16le(ix.data.length));
    payloads.push(Uint8Array.from(ix.accounts.map((m) => acc.index.get(m.address)!)), ix.data);
  }
  const bytes = concat(
    Uint8Array.of(V2_PREFIX, acc.numRequiredSignatures, acc.numReadonlySigned, acc.numReadonlyUnsigned),
    u32le(SUPPORTED_CONFIG_MASK),
    checkBlockhash(args.recentBlockhash),
    u8(instructions.length),
    u8(acc.keys.length),
    ...acc.keys.map(addressBytes),
    u32le(computeUnitLimit),
    u32le(loadedLimit),
    ...headers,
    ...payloads,
  );
  return { version: 'v2', bytes, accountKeys: acc.keys, numRequiredSignatures: acc.numRequiredSignatures };
}

/** Standard legacy message (compact-u16 arrays). Ed25519 signers only. */
export function compileLegacy(args: CompileArgs): CompiledMessage {
  const acc = orderAccounts(payerAddress(args.feePayer), args.instructions);
  if (acc.keys.length > 256) throw new Error('too many accounts');
  const ixBytes = args.instructions.map((ix) =>
    concat(
      u8(acc.index.get(ix.programId)!),
      compactU16(ix.accounts.length),
      Uint8Array.from(ix.accounts.map((m) => acc.index.get(m.address)!)),
      compactU16(ix.data.length),
      ix.data,
    ),
  );
  const bytes = concat(
    Uint8Array.of(acc.numRequiredSignatures, acc.numReadonlySigned, acc.numReadonlyUnsigned),
    compactU16(acc.keys.length),
    ...acc.keys.map(addressBytes),
    checkBlockhash(args.recentBlockhash),
    compactU16(args.instructions.length),
    ...ixBytes,
  );
  return { version: 'legacy', bytes, accountKeys: acc.keys, numRequiredSignatures: acc.numRequiredSignatures };
}

/** v2 txid: hex(blake3("solana-tx-message-v1" || message)), 64 hex chars. */
export function txidV2(messageBytes: Uint8Array): string {
  return toHex(blake3(concat(TXID_DOMAIN, messageBytes)));
}

function pickSigners(msg: CompiledMessage, signers: Signer[]): Signer[] {
  const byAddress = new Map(signers.map((s) => [s.address, s]));
  return msg.accountKeys.slice(0, msg.numRequiredSignatures).map((a) => {
    const s = byAddress.get(a);
    if (!s) throw new MissingSigner(a);
    return s;
  });
}

/** Size of a v2 wire for a message and the signer kinds, without signing. */
export function v2WireSize(messageBytes: number, kinds: Signer['kind'][]): number {
  return messageBytes + kinds.reduce((n, k) => n + (k === 'ml-dsa-44' ? 3734 : 65), 0);
}

/** Sign a v2 message: wire = message || typed signatures in account-index order. */
export async function signV2(msg: CompiledMessage, signers: Signer[]): Promise<Uint8Array> {
  if (msg.version !== 'v2') throw new Error('signV2 needs a v2 message');
  const ordered = pickSigners(msg, signers);
  const size = v2WireSize(msg.bytes.length, ordered.map((s) => s.kind));
  if (size > MAX_V2_TRANSACTION_BYTES) {
    const err = new TxTooLarge(size, MAX_V2_TRANSACTION_BYTES, 'v2 transaction');
    err.message += ` (message ${msg.bytes.length} bytes + signatures ${size - msg.bytes.length} bytes)`;
    throw err;
  }
  const sigs: Uint8Array[] = [];
  for (const s of ordered) sigs.push(await s.signTyped(msg.bytes));
  return concat(msg.bytes, ...sigs);
}

/** Sign a legacy message: wire = compact-u16 count || 64-byte signatures || message. */
export async function signLegacy(msg: CompiledMessage, signers: Signer[]): Promise<Uint8Array> {
  if (msg.version !== 'legacy') throw new Error('signLegacy needs a legacy message');
  const ordered = pickSigners(msg, signers);
  const size = compactU16(ordered.length).length + 64 * ordered.length + msg.bytes.length;
  if (size > MAX_LEGACY_TRANSACTION_BYTES) throw new TxTooLarge(size, MAX_LEGACY_TRANSACTION_BYTES, 'legacy transaction');
  const sigs: Uint8Array[] = [];
  for (const s of ordered) {
    if (s.kind !== 'ed25519') throw new Error(`legacy transactions need Ed25519 signers; ${s.address} is ${s.kind}`);
    sigs.push(await s.signLegacy(msg.bytes));
  }
  return concat(compactU16(ordered.length), ...sigs, msg.bytes);
}

/** Sign with the right scheme for the message version. */
export function signMessage(msg: CompiledMessage, signers: Signer[]): Promise<Uint8Array> {
  return msg.version === 'v2' ? signV2(msg, signers) : signLegacy(msg, signers);
}

/** Legacy txid: base58 of the first signature in the wire. */
export function txidLegacy(wire: Uint8Array): string {
  const n = wire[0]!;
  if (n === 0 || n >= 0x80) throw new Error('legacy wire must carry 1..127 signatures');
  return toBase58(wire.subarray(1, 65));
}
