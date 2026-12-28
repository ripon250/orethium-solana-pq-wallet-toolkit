// This file also runs in the self-contained dashboard. Inputs count unique signers, including the payer.
export function estimateSize({ messageBytes, ed25519, mlDsa44 }) {
    if (
        ![messageBytes, ed25519, mlDsa44].every(Number.isSafeInteger) ||
        messageBytes < 1 ||
        messageBytes > 65535 ||
        ed25519 < 0 ||
        mlDsa44 < 0 ||
        ed25519 + mlDsa44 < 1 ||
        ed25519 + mlDsa44 > 255
    ) {
        throw new RangeError('Use 1–65,535 compiled bytes and 1–255 unique signers in total');
    }
    const limit = 8192;
    const edBytes = ed25519 * 65;
    const mlBytes = mlDsa44 * 3734;
    const total = messageBytes + edBytes + mlBytes;
    return { messageBytes, edBytes, mlBytes, total, limit, remaining: limit - total, fits: total <= limit };
}
