# Experimental Web3.js transaction adapter

This adapter drives the Solana Foundation's [Web3.js v2 signing API](https://solana.com/news/solana-changelog-december-24-2026) through the pinned [4.0.0 experimental package](https://www.npmjs.com/package/@solana/web3.js/v/4.0.0-experimental-20261223183733). It tests interoperability with an external SDK. It does not establish adoption by a wallet provider. The package depends on experimental Kit and bundles Noble ML-DSA, so these tests do not compare two independent implementations of the underlying signature algorithm.

## Run offline checks

Use Node.js 24.15 or later in the 24.x line, or Node.js 26 or later. The recorded development run used 24.21.0. In this directory, install the pinned dependency tree and run the four offline tests.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

The tests reconstruct an ephemeral sponsor and recipient, sign a valid transfer and check mismatched intent, amount, message, signing context, sponsor signature, occupied slots and wallet destruction. They do not make RPC requests.

## Use with Orethium

`await createWeb3Wallet()` generates an in-memory ML-DSA-44 keypair. Its public interface exposes the address, bump, a copy of the public key and the signing callback. Supply the frozen, validated sponsor packet as the fourth argument. An Orethium v0.1.0 callback supplies three arguments, so capture that packet in a closure.

```js
const provider = await createWeb3Wallet();
try {
    const pending = await prepareSponsoredTransfer({ ...transferInputs, sender: provider.address });
    const wallet = await connectWallet({
        publicKey: provider.publicKey,
        sign: (message, context, intent) => provider.sign(message, context, intent, pending),
    });
    const signed = await signSponsoredTransfer(pending, wallet);
    await verifySponsoredTransfer(signed);
} finally {
    provider.destroy();
}
```

The callback reconstructs one System transfer at 10,000 compute units and a 65,536-byte loaded data limit. It checks the exact message bytes and signer-address context, parses the pending wire with `TransactionV2.from`, validates the sponsor and signs via `partialSign`. It verifies both signatures, the original sponsor bytes, transaction ID, size, scheme, public key and bump before returning a 2,420-byte raw signature. Orethium then encodes and verifies the transaction again.

Use fresh, disposable test identities only. This adapter has no RPC, wallet UI, recovery, durable keystore or user approval mechanism. The caller validates the test network, approves the transfer and checks blockhash validity before sending. `destroy()` disables signing and releases the keypair reference. The SDK does not expose guaranteed memory erasure.
