# Solana typed address interoperability

**Use only for testing. Every seed here is public. Never fund these addresses.**

From the toolkit root, run the fixed reference test with Node.js 24.8 or later. It requires no network connection or package installation.

```sh
node interop/check.mjs
```

The first case uses the [Blueshift Rust SDK test vector](https://github.com/blueshift-gg/solana-sdk/blob/68650ae75301f169e060698457594c9339b1bb4f/ml-dsa-keypair/src/lib.rs#L211-L230) for seed bytes `00 01 … 1f`. It checks the key generation input, ML-DSA-44 public key digest, Solana address and canonical bump of 253. The bundled modules are listed in [the vendor manifest](../vendor/manifest.json). A result of `"native": null` means only this fixed case ran.

## Compare Kit with native Rust

Use standard CPython 3.10 or later on a platform with a [solders 0.29.0 wheel](https://pypi.org/project/solders/0.29.0/#files). On macOS or Linux, use `python3` for the installation command. The first command downloads hash-checked dependencies into this folder. The second runs offline.

```sh
python -I -m pip --isolated --disable-pip-version-check install --target interop/.rust --no-deps --no-compile --require-hashes --only-binary=:all: -r interop/requirements.txt
node interop/check.mjs --rust
```

Kit and [the native Rust PDA implementation exposed by solders](https://kevinheavey.github.io/solders/api_reference/pubkey.html#solders.pubkey.Pubkey.find_program_address) must agree on the reference case and 16 reproducible test wallets. Only public keys cross into Python. The Python helper independently constructs the [SIMD-0759 address seeds](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0759-typed-transaction-signers.md#typed-signer-addresses) and checks the returned addresses are off curve.

The check exits with an error on any mismatch or missing native dependency. The [recorded run](rust-check.json) contains only public key hashes, addresses, bumps and test metadata. This comparison covers address derivation. ML-DSA key generation uses the bundled JavaScript library. The check does not sign, submit or validate a transaction.
