import {
    generateTestSponsor,
    generateTestWallet,
    connectWallet,
    inspectSponsoredTransfer,
    prepareSponsoredTransfer,
    signSponsoredTransfer,
    verifySponsoredTransfer,
} from '../src/index.mjs';

export async function demo() {
    const payer = await generateTestSponsor();
    const recipient = (await generateTestSponsor()).address;
    const provider = await generateTestWallet();
    const lamports = 5_000_000n;
    try {
        const pending = await prepareSponsoredTransfer({
            payer,
            sender: provider.address,
            recipient,
            lamports,
            lifetime: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 0n },
        });
        // A separate wallet can receive this public packet over its usual transport.
        const received = JSON.parse(JSON.stringify(pending));
        const details = inspectSponsoredTransfer(received);
        const wallet = await connectWallet({
            publicKey: provider.publicKey,
            async sign(message, context, intent) {
                // A real wallet would display these verified details and require user approval.
                if (
                    intent.sponsor !== payer.address ||
                    intent.recipient !== recipient ||
                    intent.sender !== provider.address ||
                    intent.lamports !== String(lamports)
                )
                    throw Error('Unexpected transfer');
                return provider.sign(message, context);
            },
        });
        const signed = await signSponsoredTransfer(received, wallet);
        return {
            mode: 'offline',
            broadcast: false,
            ...details,
            verified: await verifySponsoredTransfer(signed),
            wireBytes: signed.wireBytes,
            id: signed.id,
        };
    } finally {
        provider.destroy();
    }
}
if (import.meta.main) console.log(JSON.stringify(await demo(), null, 2));
