# Orethium v0.1.0 verification report

**Solana v2 · Edgenet · 28 December 2026**

A new sponsored transfer finalized on [Edgenet](https://edgenet.solana.com/) at **slot 2,013,589**. The sender used ML-DSA-44. The fee payer used Ed25519. The sponsor signed first. The toolkit checked that the wallet completed the same message without changing the sponsor signature. The validator accepted the transaction and a separate finalized RPC lookup returned the exact signed bytes.

**Transaction ID**

`f04f8ecc7aa8b6ceac831c124bc215a4d0c7b3e1f4e7d37aac54a731a57782e2`

| Account | Before | After | Change in test lamports |
| --- | ---: | ---: | ---: |
| Sponsor | 10,000,000 | 9,990,000 | −10,000 |
| ML-DSA-44 wallet | 10,000,000 | 5,000,000 | −5,000,000 |
| Recipient | 0 | 5,000,000 | +5,000,000 |

The fee quote and charged fee both measured 10,000 test lamports. Both simulation and execution consumed 150 compute units. Simulation used signature verification. Disposable keys and faucet funds were used. This transaction is distinct from the earlier [Kit #2324](https://github.com/anza-xyz/kit/pull/2324) example.

| Evidence | Result |
| --- | --- |
| [Network identity](../evidence/edgenet/network.json) | Pinned genesis and Agave revision, reported node version 5.0.0-alpha.2 |
| [Wallet handoff](../evidence/edgenet/pending.json) | 196 message bytes, 326 partially signed bytes, 3,995 predicted signed bytes |
| [Final wire bytes](../evidence/edgenet/signed.json) | 3,995 bytes including 65 Ed25519 and 3,734 ML-DSA-44 signature bytes |
| [Wire SHA-256](../evidence/edgenet/summary.json) | `729f03492a5e8105c266556ad200ae282685cb7acc1887d0f53bb3fea2082bb8` |
| [Validator history](../evidence/edgenet/transaction.json) | Version 2, no execution error, matches the submitted bytes |
| [Offline tests](../evidence/tests.tap) | 29 passed, 0 failed |
| [Address comparison](../interop/rust-check.json) | 17 of 17 Kit and Rust addresses and canonical bumps matched |

## Planning and compatibility

Actual local signatures matched these four planner cases. All used one Ed25519 sponsor. The numbers below describe the specified test instructions, without the additional transfer configuration used on Edgenet.

| Case | Unique ML-DSA wallets | Instruction payloads | Combined estimate | Signed outputs |
| --- | ---: | --- | ---: | --- |
| Below limit | 2 | 240 + 238 | 8,191 | 8,191 |
| Exact limit | 2 | 240 + 239 | 8,192 | 8,192 |
| Split | 2 | 240 + 240 | 8,193 | 4,182 and 4,182 |
| Shared wallet | 1 | 240 + 240 | 4,427 | 4,427 |

Kit and the native Rust Solana address routine exposed through solders 0.29.0 independently derived the 17 addresses and canonical bumps. The first input matches a published [Blueshift Rust vector](https://github.com/blueshift-gg/solana-sdk/blob/68650ae75301f169e060698457594c9339b1bb4f/ml-dsa-keypair/src/lib.rs#L211-L230). The native Rust comparison covers address derivation. Separate Node/OpenSSL and Noble checks exercised ML-DSA-44 signatures. No commercial or hardware wallet integration was tested.

## Local performance

The [raw samples](../evidence/benchmark.json) include 50 measured rounds after five warm-ups on Windows x64 with Node 24.21.0 and an AMD Ryzen 5 7500X3D. These timings exclude network requests.

| Operation | Median | 95th percentile |
| --- | ---: | ---: |
| Test wallet creation | 0.463 ms | 0.924 ms |
| Sponsor preparation | 1.012 ms | 1.374 ms |
| ML-DSA signing callback | 0.536 ms | 0.947 ms |
| Wallet completion including signing and verification | 3.557 ms | 5.061 ms |
| Independent repeat verification | 1.157 ms | 1.614 ms |
| Split batch planning | 0.877 ms | 1.373 ms |

The Node process peaked at 67.3 MiB of sampled resident memory. Treat these numbers as a single-machine reference. Callback and completion times overlap.

## Recheck

Run `npm test` from the toolkit root. Use `node src/cli.mjs verify` to verify the saved evidence and `node src/cli.mjs verify --live` to compare it with the network. Follow the [native setup instructions](../interop/README.md) before running `node interop/check.mjs --rust`. A network reset can make historical lookups unavailable.

The results cover the pinned experimental [Kit build](https://github.com/anza-xyz/kit/commit/66fa2db525945187dfb387bc5df5552ac17c0bf1) and one real test-cluster transfer. The test suite provides interoperability evidence only. It is not a security audit, a production wallet certification or an assurance of mainnet support.
