# Edgenet fee sponsorship with solders

This example supplies the Ed25519 fee payer for a sponsored Solana v2 System transfer. A separate Python process uses the Rust-backed [solders Keypair API](https://kevinheavey.github.io/solders/api_reference/keypair.html#solders.keypair.Keypair.sign_message) to generate a disposable key and sign one message. The ML-DSA-44 wallet remains a separate signer. The adapter returns a [Kit partial signature dictionary](https://github.com/anza-xyz/kit/blob/66fa2db525945187dfb387bc5df5552ac17c0bf1/packages/signers/src/transaction-partial-signer.ts).

## Requirements

Use Node.js 24.8 or later and CPython with the pinned solders 0.29.0 wheels. Follow the [native dependency instructions](../interop/README.md) to install them under `interop/.rust`. Set `ORETHIUM_PYTHON` to a trusted Python executable if `python` is unavailable. Set `ORETHIUM_SOLDERS_DIR` only if the pinned wheels are installed in another trusted directory.

## Integration

The caller supplies an approved sender and recipient as address strings, a positive amount in lamports as a bigint or safe integer, and a recent blockhash lifetime for the transfer. Run this example from the project root inside an async function with those values already defined.

```js
import { createSoldersSponsor } from './solders/sponsor.mjs';
import { prepareSponsoredTransfer } from './src/wallet.mjs';

async function sponsor({ sender, recipient, lamports, lifetime }) {
    const payer = await createSoldersSponsor({ sender, recipient, lamports });
    try {
        return await prepareSponsoredTransfer({ payer, sender, recipient, lamports, lifetime });
    } finally {
        payer.destroy();
    }
}
```

For an Edgenet run, use the toolkit's network checks before requesting any test funds. The orchestration layer must obtain the payer address, fund the disposable accounts with test lamports, then fetch a fresh lifetime before preparing the transfer. The example above only prepares a partial transfer. It never submits a transaction.

## What the adapter checks

- The worker generates its own fee payer and sends only its public address to Node. It never exports the private key or writes it to disk.
- The adapter requires one unsigned message with the sender and sponsor as the two required signers. It checks the message length and requires a blockhash in the Kit lifetime metadata.
- The worker builds the transfer instruction using [solders.system_program.transfer](https://kevinheavey.github.io/solders/api_reference/system_program.html#solders.system_program.transfer). It independently assembles the pinned 196-byte [Kit v2 message layout](https://github.com/anza-xyz/kit/blob/66fa2db525945187dfb387bc5df5552ac17c0bf1/packages/transaction-messages/src/codecs/v1/message.ts). It matches the fee payer, sender, recipient, System Program, amount, blockhash, instruction account indices, 10,000 compute unit limit and 65,536-byte loaded account data limit before signing.
- A successful response contains one raw 64-byte Ed25519 signature. The worker verifies it, and the toolkit independently verifies it when checking the sponsor packet.
- The first signing attempt consumes the adapter even on rejection. Each IPC response has a 15-second deadline. An unused worker expires after five minutes. Call `destroy()` in a `finally` block to release an unused sponsor promptly.

## Limits

This is test-only interoperability with the solders signing SDK. Orethium provides the pinned v2 serialization and policy checks. The demo does not establish native v2 support in a consumer wallet or independent adoption by the solders project. The caller is responsible for network identity, account funding, blockhash freshness and expiry. Process isolation does not guarantee memory erasure or protect against a compromised host. Never use a personal wallet or real funds.
