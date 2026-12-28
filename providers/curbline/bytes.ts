import bs58 from 'bs58';

export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function checkUint(n: number | bigint, max: bigint, what: string): bigint {
  const b = BigInt(n);
  if (b < 0n || b > max) throw new RangeError(`${what} out of range: ${n}`);
  return b;
}

export function u8(n: number): Uint8Array {
  return Uint8Array.of(Number(checkUint(n, 0xffn, 'u8')));
}
export function u16le(n: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, Number(checkUint(n, 0xffffn, 'u16')), true);
  return b;
}
export function u32le(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, Number(checkUint(n, 0xffffffffn, 'u32')), true);
  return b;
}
export function u64le(n: number | bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, checkUint(n, 0xffffffffffffffffn, 'u64'), true);
  return b;
}

/** Solana "short vec" length prefix. */
export function compactU16(n: number): Uint8Array {
  checkUint(n, 0xffffn, 'compact-u16');
  const out: number[] = [];
  let v = n;
  for (;;) {
    let byte = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(byte);
      return Uint8Array.from(out);
    }
    byte |= 0x80;
    out.push(byte);
  }
}

export const toHex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
export function fromHex(h: string): Uint8Array {
  if (!/^([0-9a-fA-F]{2})*$/.test(h)) throw new Error('invalid hex');
  return Uint8Array.from(Buffer.from(h, 'hex'));
}
export const toBase64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');
export const fromBase64 = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, 'base64'));
export const toBase58 = (b: Uint8Array): string => bs58.encode(b);
export const fromBase58 = (s: string): Uint8Array => bs58.decode(s);

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

/** Sequential reader with bounds checks; every overrun throws. */
export class Reader {
  offset = 0;
  constructor(readonly bytes: Uint8Array) {}
  get remaining(): number {
    return this.bytes.length - this.offset;
  }
  take(n: number, what = 'bytes'): Uint8Array {
    if (n < 0 || this.offset + n > this.bytes.length) {
      throw new Error(`truncated: need ${n} ${what} at offset ${this.offset}, have ${this.remaining}`);
    }
    const out = this.bytes.subarray(this.offset, this.offset + n);
    this.offset += n;
    return out;
  }
  u8(what = 'u8'): number {
    return this.take(1, what)[0]!;
  }
  u16(what = 'u16'): number {
    const b = this.take(2, what);
    return b[0]! | (b[1]! << 8);
  }
  u32(what = 'u32'): number {
    const b = this.take(4, what);
    return new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true);
  }
  u64(what = 'u64'): bigint {
    const b = this.take(8, what);
    return new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0, true);
  }
  /** Canonical compact-u16 (Solana short_vec): minimal encoding, at most 3 bytes, value <= 0xffff. */
  compactU16(what = 'compact-u16'): number {
    let value = 0;
    for (let i = 0; i < 3; i++) {
      const byte = this.u8(what);
      if (i === 2 && byte > 0x03) throw new Error(`invalid ${what}: overflows u16`);
      value |= (byte & 0x7f) << (7 * i);
      if ((byte & 0x80) === 0) {
        if (i > 0 && byte === 0) throw new Error(`invalid ${what}: non-canonical encoding`);
        return value;
      }
    }
    throw new Error(`invalid ${what}`);
  }
}
