# Wallet integrations on Solana Edgenet

**28 December 2026 · 0.1.1-lab.1 · Windows x64 · Node.js 24.21.0**

Orethium ran six sponsored System Program transfers with disposable test accounts on [Solana Edgenet](https://edgenet.solana.com/). Each moved 5,000,000 test lamports. Each fee payer spent 10,000 test lamports. All 18 participant addresses and all six transaction IDs are distinct. The separate v0.1.0 example is excluded from these counts.

## Evidence

| Sender | Fee payer | Slot and public receipt | Estimate | Final size |
| --- | --- | ---: | ---: | ---: |
| 0xNyk reference wallet | solders Ed25519 | [2,031,680](../evidence/integrations/reference/summary.json) | 3,995 B | 3,995 B |
| Blueshift Rust | solders Ed25519 | [2,031,703](../evidence/integrations/blueshift/summary.json) | 3,995 B | 3,995 B |
| PQ402 typed signature | Curbline ML-DSA-44 | [2,031,725](../evidence/integrations/dual/summary.json) | 7,664 B | 7,664 B |
| Curbline | solders Ed25519 | [2,031,786](../evidence/integrations/curbline/summary.json) | 3,995 B | 3,995 B |
| PQ402 raw signature | solders Ed25519 | [2,031,809](../evidence/integrations/pq402/summary.json) | 3,995 B | 3,995 B |
| Solana Web3.js | solders Ed25519 | [2,031,833](../evidence/integrations/web3/summary.json) | 3,995 B | 3,995 B |

Five mixed-signature transfers used a 196-byte message, 65-byte Ed25519 slot and 3,734-byte ML-DSA-44 slot. Replacing the sponsor with a second ML-DSA-44 signer added 3,669 bytes. That left **528 bytes** under the pinned 8,192-byte limit. Additional instructions or accounts can exhaust this remaining space. A wallet can check the full size before prompting for a second signature.

## Verify without signing

Open [the self-contained report](../integration-report.html) and select **Verify all signatures**. It validates SHA-256 digests, transaction IDs, public keys and bumps, signatures, signer roles, recipient, resource limits and transfer instruction. This works offline with the bundled Curbline decoder. Finality, fee and settlement require ledger evidence.

Run these commands at the package root with Node.js 24.21.0. No package installation is needed for receipt replay.

```sh
node lab.mjs verify-all
npm test
node lab.mjs verify-all --live
```

The first command reconstructs each message with Kit, validates the fee payer and wallet signatures with Node's crypto implementation, checks Curbline's wire verification and PQ402's ML-DSA verification, and compares the simulation, finality and account records. The final command queries the pinned genesis and requests each transaction with finalized commitment and maximum supported version 2. It compares the exact bytes, slot, version, execution status, balances, fee and compute units. These are read-only requests. A reset or pruned history can make old transactions unavailable. Offline receipts alone cannot authenticate an RPC server or prove finality.

Each [profile directory](../evidence/integrations/) includes the pending and completed envelopes, test funding, simulation, RPC readback and balance snapshots. The software label in profile.json records the operator's choice. The blockchain authenticates signed messages and does not attest which software produced a signature.

## What each integration exercises

- **reference** uses [0xNyk's reference implementation](https://github.com/0xNyk/solana-pq-sdk-stack/blob/722f9f0d6c2c9ee8626a23085023403d4e01e198/packages/wallet-standard-pq/src/referenceWallet.ts). It connects, requests a co-signature through the proposed `solana:signTypedTransaction` feature and disconnects. The adapter checks the entire returned wire. This community extension has no implied official status.
- **blueshift** uses a [Rust signing process](../blueshift/) with [Blueshift's pinned SDK](https://github.com/blueshift-gg/solana-sdk/blob/68650ae75301f169e060698457594c9339b1bb4f/ml-dsa-keypair/src/lib.rs). The disposable process checks the message structure and sender context. The host checks exact intent. SHA-256 of the Windows executable used for the capture was `0add66da7defe5aef4d18127befc4ff4b303072fc15ebe15f144ba4b377474dd`. Build the source locally. Binary hashes can differ between builds.
- **curbline** checks [typedsigner](https://github.com/augustesirois/curbline/blob/85f9c037dffae121890f980f45641b69f59f33c5/packages/typedsigner/src/keys.ts) output including its scheme, bump and key before extracting the 2,420-byte signature.
- **pq402** uses [SDK 0.9.1](https://www.npmjs.com/package/@pq402xyz/sdk/v/0.9.1) through `signMlDsa44` with the sender's address as context. The mixed case uses only its raw signing API. The SDK's payment helper requires other signature slots to use ML-DSA-44.
- **dual** exercises [PQ402 attachSignature](https://github.com/pq402/pq402/blob/424e951d0aa273ae44d3956f35031cb79eab0f52/packages/sdk/src/solana/txv2.ts) after Curbline signs as fee payer. Kit reconstructs the transfer and predicts the size. The pending envelope contains the sender's key, bump and zero-filled signature. Only the final 2,420 bytes may change.
- **web3** uses [experimental Web3.js](../web3/README.md) to reconstruct the transfer, decode the partially signed packet, verify the sponsor, call `partialSign` and verify both signatures.
- **solders** handles all five Ed25519 fee payers. A [Python process](../solders/sponsor.py) builds the System transfer and independently encodes this specific message layout before allowing one signature using Rust-backed solders 0.29.0.

The mixed flow passes the frozen pending envelope as a fourth callback argument. Existing three-argument callbacks can ignore it. The Curbline, PQ402, reference and Web3.js paths share portions of the JavaScript cryptography stack. All five sender implementations use ML-DSA-44. The tests cover one transfer shape and a single host platform. They provide no evidence of consumer-wallet support, mainnet readiness or a security audit.

## Reproduce a fresh run

Use an isolated test environment. The included adapters generate fresh keys without a recovery path. Never import personal keys, use real assets or send assets to recorded addresses. Some JavaScript libraries hold private data until garbage collection. The harness discards references and wipes directly accessible secret buffers where possible.

1. The **dual** profile works with the included modules. Run `node lab.mjs local dual`.
2. For mixed signing, install the [pinned Python wheels](../interop/README.md) into `interop/.rust`. Set `ORETHIUM_PYTHON` to your trusted Python executable if needed.
3. For **web3**, follow [Web3.js setup](../web3/README.md). For **reference**, follow [reference wallet setup](../reference/README.md). These require separate installs. The reference adapter verifies five upstream file hashes before installing the modules locally.
4. For **blueshift**, follow the [Rust build guide](../blueshift/README.md) and set `ORETHIUM_BLUE_EXE` to the absolute path of the resulting executable.
5. Run `node lab.mjs local all` to exercise each fresh signing path without RPC. To exercise one profile, replace `all` with the lowercase profile name.

The following optional example requests faucet funds and sends one real **test-cluster** transaction. Use a fresh directory. It performs no mainnet operation.

```sh
node lab.mjs run dual --edgenet-test-only ./new-dual-run
node lab.mjs verify ./new-dual-run --live
```

The runner checks the Edgenet genesis and published validator revision, starts with zero balances, requests 0.01 test SOL for each signer, verifies the signatures and fee, and simulates with signature checks enabled. It checks expiry before sending. If interrupted, inspect attempt.json and submitted.json before any new run. A timeout can occur after broadcast. Never overwrite a capture.

## Test record and rebuild

[Recorded checks](../evidence/integration-tests/) total **79 passes** with no failures or skips. The 44 core tests include the earlier suite. Four Web3.js tests, four reference wallet tests, thirteen sponsor checks and fourteen Rust process tests run separately. These counts exclude the six live transfers.

```sh
npm test
node --test web3/adapter.test.mjs reference/adapter.test.mjs solders/sponsor.test.mjs
node blueshift/verify-offline.mjs . /absolute/path/to/blue-wallet
```

To rebuild the provider bundle and the report, install the pinned build dependencies then run the following from the root.

```sh
npm ci --prefix providers --ignore-scripts --no-fund --no-audit
node providers/build.mjs
node scripts/integration-report.mjs
```

## Independent reproduction

An external project can run the read-only checks, test its own adapter and share a dated public log with the toolkit revision, project name, runtime, result and maintainer confirmation. A fresh transfer is optional. Remove private paths and secrets before sharing. [The public feedback thread](https://github.com/ripon250/orethium-solana-pq-wallet-toolkit/issues/1) is available for voluntary reports.

Orethium is a working name. The project operator ran all examples. Independent adoption remains unverified. No Foundation or upstream partner endorsement is claimed.
