# Disposable Blueshift signer

This Rust process adapts [Blueshift’s Solana SDK](https://github.com/blueshift-gg/solana-sdk/blob/68650ae75301f169e060698457594c9339b1bb4f/ml-dsa-keypair/src/lib.rs) to the Orethium v2 System transfer fixture. It exercises an independently developed SDK. It does not establish adoption by Blueshift, an integration with a commercial wallet or independent certification.

## Build

Use a current stable Rust toolchain, Cargo and its target's linker. Rust 1.101.0 on 64-bit Windows GNU was tested. The first build fetches crates and the pinned SDK. Run these commands in the directory containing this README.

```sh
cargo build --locked --release
```

The default executable path is `target/release/blue-wallet.exe` on Windows and `target/release/blue-wallet` on macOS and Linux. A custom `CARGO_TARGET_DIR` replaces the `target` directory. If Cargo has cached all dependencies, use `cargo build --frozen --release` to rebuild offline.

## Offline checks

Use Node.js 24.8 or later and a local checkout or extracted release of the [Orethium toolkit](https://github.com/ripon250/orethium-solana-pq-wallet-toolkit/releases/tag/v0.1.0). Substitute your own paths. The first argument must point to the toolkit directory containing `src/index.mjs` and `vendor/`.

```sh
node verify-offline.mjs /path/to/toolkit /path/to/blue-wallet
```

The test launches a fresh process for each of 14 cases. One accepted transfer uses a dummy blockhash and a disposable Ed25519 sponsor. A valid run cross-checks the native wallet address and bump with Kit, verifies its signature with Noble and verifies the full 3,995-byte transaction with Node. Other cases check rejected input, signer identity, signature context, amount and message format. No tests in this file make RPC calls, request funds or submit a transaction.

## One request per process

All numbers of bytes below refer to decoded binary values. All wire fields except the numeric bump are hexadecimal. Use one UTF-8 JSON object per line with a final newline.

1. The process generates an in-memory `MlDsa44Keypair`. It writes `publicKey` (1,312 bytes), `addressHex` (32 bytes) and `bump` to the first stdout line. The host must cross-check these values before using the wallet.
2. The host sends exactly two fields on stdin, `message` (196 bytes) and `context` (32 bytes). The request line including its newline must fit in 1,024 bytes. Send the compiled v2 message itself, without any signatures.
3. The signer checks the address in both the sender slot and context, the account layout, distinct participants, the System Program transfer instruction, the resource configuration and an amount between 1 and 5,000,000 lamports. The SDK signs with its own derived address as the ML-DSA context.
4. Success produces a second stdout line with `signature` (2,420 bytes) and exit status 0. A rejected request returns a generic diagnostic on stderr, no signature and a nonzero exit status. Treat unexpected output or process termination as a failed request.

The process never exports its key. It cannot recover funds after it exits. **Never fund this signer with real assets or use it with a personal wallet.** The signer accepts its first matching transfer automatically. It has no network, user-confirmation or key-storage interface. The host must enforce the cluster, exact amount and recipient, blockhash lifetime, sponsor signature and match to the intended request. It must independently verify the signed transaction before any submission.

## Build provenance

The Windows build used the following inputs, all kept outside the signer source tree.

- [Rust stable 2026-12-24 manifest](https://static.rust-lang.org/dist/2026-12-24/channel-rust-stable.toml), version 1.101.0. Each of the `rustc`, `cargo`, `rust-std` and `rust-mingw` archives for `x86_64-pc-windows-gnu` was checked against its manifest SHA-256 before extraction into a shared toolchain with `tar --strip-components 2`.
- [LLVM-MinGW 20261215](https://github.com/mstorsjo/llvm-mingw/releases/tag/20261215), x86-64 UCRT ZIP, SHA-256 `3a8a99a53ba23f48e8f9c41214e3170a97aeb1b0b7d9dd2eb4e2c514669a2797`. Only the LLVM import-library tool and its runtime were needed alongside the Rust GNU linker.
- The portable test setup used a workspace containing `signer`, `toolchain`, `llvm`, `dllshim` and `temp`. The `dllshim` directory contained a copy of `llvm/bin/llvm-dlltool.exe` named `dlltool.exe`. The commands below were run from that workspace. A normal Rust installation with a functioning linker can use the simpler commands above.

```powershell
$root = (Get-Location).Path
$gnu = "$root\toolchain\lib\rustlib\x86_64-pc-windows-gnu\bin"
$env:PATH = "$root\dllshim;$gnu\self-contained;$root\toolchain\bin;$gnu;$env:PATH;$root\llvm\bin"
$env:CARGO_HOME = "$root\cargo-home"
$env:CARGO_TARGET_DIR = "$root\target"
$env:TEMP = $env:TMP = "$root\temp"
$env:CARGO_NET_GIT_FETCH_WITH_CLI = "true"
$env:CARGO_BUILD_JOBS = "4"
$env:RUSTFLAGS = "--remap-path-prefix=$root=./build-root -C link-self-contained=yes"
cargo build --locked --release --manifest-path signer/Cargo.toml
node signer/verify-offline.mjs /path/to/toolkit target/release/blue-wallet.exe
```

The original adapter and verification script use the included MIT license. The [Blueshift SDK](https://github.com/blueshift-gg/solana-sdk/blob/68650ae75301f169e060698457594c9339b1bb4f/LICENSE) uses Apache-2.0. [RustCrypto ML-DSA](https://crates.io/crates/ml-dsa/0.1.3) and other dependencies retain their own licenses. Cargo.lock records the SDK Git revision, crate versions and registry checksums. No third-party executable or SDK source is bundled with this adapter.
