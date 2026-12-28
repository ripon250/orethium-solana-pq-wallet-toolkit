/** Frozen public types (see the typedsigner README). Other packages code against these. */

export type Address = string; // base58, 32 bytes
export type SignerKind = 'ml-dsa-44' | 'ed25519';

export interface Signer {
  kind: SignerKind;
  address: Address;
  addressBytes: Uint8Array; // 32
  /** returns the typed signature as it appears on the v2 wire: 0x01||bump||pk(1312)||sig(2420) or 0x00||sig(64) */
  signTyped(message: Uint8Array): Promise<Uint8Array>;
  /** ed25519 only: raw 64-byte signature for legacy/v0; throws for ml-dsa-44 */
  signLegacy(message: Uint8Array): Promise<Uint8Array>;
}

export interface AccountMeta {
  address: Address;
  isSigner: boolean;
  isWritable: boolean;
}

export interface Instruction {
  programId: Address;
  accounts: AccountMeta[];
  data: Uint8Array;
}

export interface CompiledMessage {
  version: 'v2' | 'legacy';
  bytes: Uint8Array;
  accountKeys: Address[];
  numRequiredSignatures: number;
}

export interface SendResult {
  txid: string;
  slot: number;
  err: unknown | null;
  wire: Uint8Array;
  message: Uint8Array;
  feePayer: Address;
  bytes: number;
}
