# Reference PQ Wallet integration

This optional test adapter connects to the community [ReferencePqWallet implementation by 0xNyk](https://github.com/0xNyk/solana-pq-sdk-stack/blob/722f9f0d6c2c9ee8626a23085023403d4e01e198/packages/wallet-standard-pq/src/referenceWallet.ts).
It exercises that implementation's proposed `solana:signTypedTransaction` feature in a Node.js process.
This is an in-memory reference wallet. The exercise does not establish production wallet support,
official Wallet Standard adoption, an endorsement or third-party use of Orethium.

## Reproduce the offline checks

From this directory inside the toolkit, use Node.js 24.8 or later. Tested on Node.js 24.21.0.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node setup.mjs
npm test
```

The first two commands require network access. The lockfile pins Noble Curves 1.9.7, Hashes 1.8.0
and Post-Quantum 0.4.1. Setup fetches five runtime modules directly from upstream commit
`722f9f0d6c2c9ee8626a23085023403d4e01e198`, checks their SHA-256 digests, and uses Node's
`stripTypeScriptTypes` to emit local JavaScript under the ignored `node_modules` directory.
Node 24 can display an experimental API warning for this step. No upstream installation or
build scripts run. Re-run setup after each clean npm install. Keep downloaded code local.

The tests run without RPC, funding or broadcast. A fresh account connects with `standard:connect`.
Orethium validates the sponsored transfer, including its Ed25519 signature and empty sender slot.
The reference wallet receives the full partial wire with the `solana:edgenet` chain identifier,
then serializes the co-signed transaction. The adapter compares the message and sponsor bytes,
typed signature, key, bump and size. Both the reference SDK and Orethium verify the completed wire.
Kit checks the reference wallet's transaction ID after conversion from 32 bytes to hexadecimal.

Use `await wallet.destroy()` in a `finally` block to disable the adapter and disconnect. The
reference wallet uses ephemeral keys in process memory and does not guarantee memory erasure.
Only use the integration with disposable test accounts. Never use production keys or funds.
