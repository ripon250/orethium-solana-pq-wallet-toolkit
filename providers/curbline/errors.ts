/** Base class: every error thrown on purpose by typedsigner has a stable `code`. */
export class TypedSignerError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = code;
    this.code = code;
  }
}

export class TxTooLarge extends TypedSignerError {
  readonly size: number;
  readonly limit: number;
  constructor(size: number, limit: number, what = 'transaction') {
    super('TxTooLarge', `${what} is ${size} bytes, over the ${limit}-byte limit by ${size - limit}`);
    this.size = size;
    this.limit = limit;
  }
}

export class MissingSigner extends TypedSignerError {
  readonly address: string;
  constructor(address: string) {
    super('MissingSigner', `no signer given for required signer ${address}`);
    this.address = address;
  }
}

export class KeystoreMismatch extends TypedSignerError {
  constructor(message = 'keystore secret does not derive the stored address') {
    super('KeystoreMismatch', message);
  }
}

export class WrongPassphrase extends TypedSignerError {
  constructor() {
    super('WrongPassphrase', 'wrong passphrase, or the keystore file was modified');
  }
}

export class RpcError extends TypedSignerError {
  readonly rpcCode: number | undefined;
  readonly data: unknown;
  constructor(method: string, message: string, rpcCode?: number, data?: unknown) {
    super('RpcError', `${method}: ${message}`);
    this.rpcCode = rpcCode;
    this.data = data;
  }
}
