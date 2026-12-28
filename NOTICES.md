# Attribution and release scope

## Wallet integration supplement

- [Curbline typedsigner at 85f9c03](https://github.com/augustesirois/curbline/tree/85f9c037dffae121890f980f45641b69f59f33c5/packages/typedsigner) supplies the seven TypeScript sources in [providers/curbline](providers/curbline/) and its [MIT license](providers/curbline/LICENSE). The browser build replaces Node Buffer hex formatting with equivalent browser byte formatting. The source files remain unchanged.
- [PQ402 SDK 0.9.1](https://www.npmjs.com/package/@pq402xyz/sdk/v/0.9.1), Noble Curves 2.5.2, Noble Hashes 2.5.1, Noble Post-Quantum 0.8.1, bs58 and base-x are bundled with Curbline in `providers/engine.mjs`. See the [licenses](providers/licenses/) and [lockfile](providers/package-lock.json). The standalone report embeds licenses for its included code and fonts.
- The optional Web3.js, 0xNyk reference wallet, solders and Blueshift dependencies are installed separately. The archive includes adapter source and setup information. The reference wallet setup downloads five versioned files from its upstream repository into a local dependency folder and checks their hashes. No downstream license is asserted for those files.

## Baseline

Runtime code in the vendor folder contains third-party software. Keep the included notices with redistributed copies. For the standalone dashboard, the third-party notices are embedded in the HTML.

- [Solana Kit](https://github.com/anza-xyz/kit/commit/66fa2db525945187dfb387bc5df5552ac17c0bf1) — [MIT](vendor/kit.LICENSE).
- [Noble post-quantum](https://github.com/paulmillr/noble-post-quantum) — [MIT](vendor/post-quantum.LICENSE).
- Noble hashes — [1.8.0 MIT](vendor/hashes-1.LICENSE) and [2.5.0 MIT](vendor/hashes.LICENSE). Noble curves — [MIT](vendor/curves.LICENSE).
- IBM Plex Mono from Fontsource — [SIL Open Font License](vendor/plex.LICENSE). The dashboard embeds the Latin files in weights 400, 500, 600 and 700.
- The unmodified [Solana logomark](https://solana.com/src/img/branding/solanaLogoMark.svg) identifies the network used for testing. Solana marks belong to the Solana Foundation and are subject to its [brand guidelines](https://solana.com/branding). This project is independent and has no Foundation endorsement.
- The dashboard includes a [panoramic illustration](web/horizon.png) created for this project.
- The [Blueshift test vector](https://github.com/blueshift-gg/solana-sdk/blob/68650ae75301f169e060698457594c9339b1bb4f/ml-dsa-keypair/src/lib.rs#L211-L230) supplies reference values. The included Rust comparison uses the separately installed [solders package](https://pypi.org/project/solders/0.29.0/). Its binaries are excluded from the release.
- The Orethium emblem was provided by the project owner. The [MIT License](LICENSE) covers the original software and documentation. Third-party components retain their own licenses. No trademark rights or endorsement are granted.
