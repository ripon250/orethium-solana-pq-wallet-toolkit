# Orethium Post-Quantum Wallet Compatibility Toolkit for Solana

**Experimental v0.1.0** · **Solana Edgenet** · [MIT License](LICENSE) · [@orethium_qt on X](https://x.com/orethium_qt)

Orethium helps Solana wallet developers test ML-DSA-44 signing on experimental v2 transactions. Estimate the signed size before requesting approval, compare addresses derived by Kit and Rust, and verify a sponsored transfer using the public transaction bytes.

[Download ZIP](https://github.com/ripon250/orethium-solana-pq-wallet-toolkit/archive/refs/heads/main.zip) · [Integration guide](docs/INTEGRATION.md) · [Test report](docs/TEST-REPORT.md) · [Edgenet receipt](evidence/edgenet/summary.json)

![Gold hexagonal gateway above a violet horizon](web/horizon.png)

## What the recorded test shows

| Check | Result |
| --- | --- |
| [Sponsored transfer](evidence/edgenet/summary.json) | 0.005 test SOL finalized at slot 2,013,589. An Ed25519 sponsor paid 10,000 test lamports. |
| [Transaction size](docs/TEST-REPORT.md) | The estimate and signed transaction both measured 3,995 bytes against the experimental 8,192-byte limit. |
| [Address derivation](interop/rust-check.json) | Kit and the Rust implementation matched on 17 of 17 addresses and canonical bumps. |
| [Automated tests](evidence/tests.tap) | All 29 offline checks passed in the recorded run. |

Use disposable keys and test funds only. This independent toolkit has no mainnet mode. It does not store your wallet, certify third-party wallets, or imply endorsement by the Solana Foundation.

## Try it locally

Extract the ZIP and open `dashboard.html` in a recent browser. Select **Verify signatures** to check the recorded transfer locally. The page uses no wallet, keystore or RPC. Its charts are a snapshot. Use **Export JSON** for a shareable copy of the displayed results. The complete evidence is in `evidence/edgenet/`.

Use Node.js 24.8 or later with ML-DSA-44 support. The captured run used Node 24.21.0. The package includes its runtime dependencies. No installation, wallet secret or payment is necessary for these checks.

```sh
npm test
npm run demo
node src/cli.mjs verify
node interop/check.mjs
node src/cli.mjs size 196 1 1
node src/cli.mjs batch examples/batch.json
node src/cli.mjs bench 50
```

If your browser restricts local file features, run `npm start` in the extracted folder and open [the loopback viewer](http://127.0.0.1:4177/). Stop the server with Ctrl+C.

## What the toolkit includes

| Feature | Entry point | Scope |
| --- | --- | --- |
| Wallet integration | [Wallet module](src/wallet.mjs) | Bring a provider callback or generate a disposable in-memory test wallet. Inspect the transfer before signing. |
| Sponsored transfer | [Runnable example](examples/sponsor.mjs) | Sign a single System Program transfer using an Ed25519 sponsor and a later ML-DSA-44 signature. |
| Size calculator | [Calculator](src/size.mjs) | Work in compiled message bytes and distinct signer counts. |
| Ordered batch planner | [Planner](src/planner.mjs) | Use Kit to split eligible instructions and compare the estimated size with a separate signature budget. |
| Cross-language checks | [Native comparison](interop/README.md) | Check the published Blueshift fixture offline. Use optional Python bindings for an independent Rust address comparison across 17 public inputs. |
| Validator tests | [Edgenet integration](src/edgenet.mjs) | Check network identity, fund fresh accounts with faucet tokens, simulate with signature verification, submit once and compare finalized history. |
| Performance | [Recorded measurements](evidence/benchmark.json) | Measure signing, verification, handoff, key generation, planning, CPU and sampled memory use. |
| Test dashboard | [Offline report](dashboard.html) | Check signatures, search vectors, test capacity presets and inspect timings. |

## Reproduce the Edgenet verification

<img src="web/solanaLogoMark.svg" width="32" alt="Solana">

The captured network is **Solana Edgenet**. The sender used a post-quantum signature, while a separate Ed25519 account covered the fee. The toolkit only covers the experimental signing flow described below.

The two verification commands below never send a transaction. The first checks local evidence. The second also reads the genesis hash and finalized transaction from [Solana Edgenet](https://edgenet.solana.com/). A test cluster can reset or prune history. If the historical transaction disappears, the saved check remains useful for internal consistency. It does not establish ledger inclusion on its own.

```sh
node src/cli.mjs verify
node src/cli.mjs verify --live
```

To perform a **new public test**, use an unused output directory. This is the only CLI command that requests faucet funds and broadcasts. It uses no personal wallet. Two newly generated accounts each receive 10,000,000 faucet lamports. The sender transfers 5,000,000 to a third disposable address. The fee payer covers the network fee. The command stops if the Edgenet genesis or advertised validator revision differs from the pinned configuration.

```sh
node src/cli.mjs edgenet --edgenet-test-only ./new-edgenet-run
node src/cli.mjs verify --live ./new-edgenet-run
```

On interruption, inspect the output folder and transaction ID before trying again. A timeout can happen after submission. Keep the archived fixture intact. The test suite intentionally pins its slot, digest and transaction ID. The dashboard combines the archived capture, Rust report and benchmark with freshly rerun offline tests when you run `npm run report`.

## Scope and provenance

- This is independent experimental software. Orethium is a working name. No mainnet support, third-party wallet certification, audit or endorsement is implied. The sponsor still uses Ed25519. Only the sender in the captured transfer used ML-DSA-44.
- The wallet adapter is a callback interface. Wallet approval, provider transport, custody and key recovery belong to the integrating wallet. Use disposable test data only. Memory clearing in JavaScript is best effort.
- The 8,192-byte limit and signing layout apply to the pinned experimental v2 implementation. Size capacity alone does not guarantee validator acceptance. See [Solana's signing overview](https://solana.com/upgrades/post-quantum-transaction-signing) and [SIMD-0759](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0759-typed-transaction-signers.md).
- Runtime dependencies use [Anza Kit at 66fa2db](https://github.com/anza-xyz/kit/commit/66fa2db525945187dfb387bc5df5552ac17c0bf1) and [Noble post-quantum](https://github.com/paulmillr/noble-post-quantum) 0.8.0. [Kit #2290](https://github.com/anza-xyz/kit/pull/2290) implemented the upstream typed-signature sizing fix. The toolkit applies and tests it. The three related PRs are independent of this package.
- See [third-party notices](NOTICES.md), [pinned bundle digests](vendor/manifest.json), and [rebuild instructions](docs/INTEGRATION.md).

## License and project updates

The original toolkit software and documentation are available under the [MIT License](LICENSE). See [NOTICES.md](NOTICES.md) for third-party components and brand assets. The package is marked private in npm to prevent accidental registry publication.

Follow [@orethium_qt](https://x.com/orethium_qt) on X for updates. For reproducible test results, open a [GitHub issue](https://github.com/ripon250/orethium-solana-pq-wallet-toolkit/issues) with the Node version, toolkit revision and public test inputs. Never include wallet secrets or recovery phrases.
