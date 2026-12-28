import * as kit from '../vendor/kit.mjs';
import { estimateSize } from './size.mjs';

export { estimateSize };
export const ED25519 = kit.ED25519_SIGNATURE_SCHEME;
export const ML_DSA_44 = kit.ML_DSA_44_SIGNATURE_SCHEME;

function meta({ address, scheme }) {
    if (![ED25519, ML_DSA_44].includes(scheme)) throw Error('Specify every signer scheme as 0 or 1');
    return Object.freeze({ ...kit.createNoopSigner(kit.address(address)), scheme });
}

// Input instructions may contain addresses only. Require an explicit scheme for each signer.
// Extras in the roster do not consume bytes. Duplicate addresses share the same signer.
export async function planBatch({ payer, signers = [], instructions, config }) {
    if (!Array.isArray(instructions) || !instructions.length || instructions.length > 256)
        throw Error('Plan 1–256 instructions per batch');
    const roster = new Map();
    for (const identity of [payer, ...signers]) {
        const known = roster.get(identity.address);
        if (known && known.scheme !== identity.scheme)
            throw Error('Conflicting schemes for ' + identity.address);
        if (!known) roster.set(identity.address, meta(identity));
    }
    const base = () => {
        const msg = kit.setTransactionMessageFeePayerSigner(
            roster.get(payer.address),
            kit.createTransactionMessage({ version: 2 }),
        );
        return config ? kit.setTransactionMessageConfig(config, msg) : msg;
    };
    const normalized = instructions.map((ix) => {
        if (ix.data !== undefined && (!(ix.data instanceof Uint8Array) || ix.data.length > 65535))
            throw Error('Invalid instruction data');
        const accounts = (ix.accounts || []).map(({ address, role, signer }) => {
            kit.address(address);
            if (!Number.isInteger(role) || role < 0 || role > 3) throw Error('Invalid account role');
            if (role !== kit.AccountRole.READONLY_SIGNER && role !== kit.AccountRole.WRITABLE_SIGNER)
                return { address, role };
            const item = roster.get(address);
            if (!item) throw Error('Missing signature scheme for ' + address);
            if (
                signer &&
                (signer.address !== address || (signer.scheme !== undefined && signer.scheme !== item.scheme))
            ) {
                throw Error('Signer metadata disagrees with the roster');
            }
            return { address, role, signer: item };
        });
        return {
            programAddress: kit.address(ix.programAddress),
            accounts,
            data: Uint8Array.from(ix.data ?? []),
        };
    });
    function measure(m) {
        const compiled = kit.compileTransaction(m);
        const keys = Object.keys(compiled.signatures);
        const mlDsa44 = keys.filter((k) => roster.get(k)?.scheme === ML_DSA_44).length;
        const ed25519 = keys.length - mlDsa44;
        const bytes = estimateSize({ messageBytes: compiled.messageBytes.length, ed25519, mlDsa44 });
        if (
            bytes.total !== kit.getTransactionMessageSize(m) ||
            bytes.limit !== kit.getTransactionMessageSizeLimit(m)
        ) {
            throw Error('Kit and the independent size calculation disagree');
        }
        return { ...bytes, ed25519, mlDsa44, instructions: m.instructions.length };
    }
    const plan = await kit.createTransactionPlanner({ createTransactionMessage: base })(
        kit.sequentialInstructionPlan(normalized),
    );
    const groups = plan.kind === 'single' ? [plan] : plan.plans;
    let cursor = 0;
    const transactions = groups.map((group) => {
        const result = measure(group.message);
        if (!result.fits) throw Error('Planner produced an oversized transaction');
        const start = cursor;
        cursor += result.instructions;
        return { ...result, start, endExclusive: cursor };
    });
    if (cursor !== instructions.length) throw Error('Incomplete plan');
    return {
        transactions,
        count: transactions.length,
        totalBytes: transactions.reduce((s, x) => s + x.total, 0),
    };
}

export async function boundaryCase(payloadA = 240, payloadB = 239, sameWallet = false) {
    const address = (i) => kit.getAddressDecoder().decode(new Uint8Array(32).fill(i));
    const payer = { address: address(1), scheme: ED25519 };
    const signers = [3, 4].map((i) => ({ address: address(i), scheme: ML_DSA_44 }));
    const ix = (i, n) => {
        if (!Number.isSafeInteger(n) || n < 0 || n > 8192) throw Error('Invalid payload size');
        return {
            accounts: [{ address: signers[i].address, role: kit.AccountRole.WRITABLE_SIGNER }],
            programAddress: address(2),
            data: new Uint8Array(n),
        };
    };
    return planBatch({ payer, signers, instructions: [ix(0, payloadA), ix(sameWallet ? 0 : 1, payloadB)] });
}
