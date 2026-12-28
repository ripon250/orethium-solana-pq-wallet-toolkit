# Integrate a sponsored Solana v2 test wallet

Use Node.js 24.8 or later. Run commands from the toolkit root. Start with `npm run demo` for an offline transfer and `npm run interop` for the [Rust address vector](../interop/README.md). Use disposable test keys only. The network adapter targets a specific [Solana Edgenet cluster](https://edgenet.solana.com/info.json). It has no mainnet or devnet mode.

## Request approval before signing

Save this example as `approve.mjs` in the toolkit root and run `node approve.mjs` in a terminal. It uses a dummy blockhash and never broadcasts. The Ed25519 sponsor signs first. A sponsor service should apply its own spending policy before calling `prepareSponsoredTransfer`.

```js
import { createInterface } from 'node:readline/promises';
import {
  connectWallet, generateTestSponsor, generateTestWallet,
  prepareSponsoredTransfer, signSponsoredTransfer, verifySponsoredTransfer,
} from './src/index.mjs';

if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Interactive approval required');
const payer = await generateTestSponsor();
const recipient = (await generateTestSponsor()).address;
const provider = await generateTestWallet();
const lifetime = { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 0n };
const lamports = 5_000_000n;
try {
  const pending = await prepareSponsoredTransfer({
    payer, sender: provider.address, recipient, lamports, lifetime,
  });
  const wallet = await connectWallet({
    publicKey: provider.publicKey,
    async sign(message, context, intent) {
      if (intent.sponsor !== payer.address || intent.sender !== provider.address ||
          intent.recipient !== recipient || intent.lamports !== String(lamports) ||
          intent.blockhash !== lifetime.blockhash) throw Error('Unexpected transfer');
      console.log('Offline test transfer in lamports', intent);
      const ui = createInterface({ input: process.stdin, output: process.stdout });
      try {
        if (await ui.question('Type APPROVE to sign this test transfer > ') !== 'APPROVE') {
          throw Error('Declined');
        }
      } finally { ui.close(); }
      return provider.sign(message, context);
    },
  });
  const received = JSON.parse(JSON.stringify(pending));
  const signed = await signSponsoredTransfer(received, wallet);
  console.log({ verified: await verifySponsoredTransfer(signed), bytes: signed.wireBytes });
} finally { provider.destroy(); }
```

For a separate wallet, take expected details from the user's original request. Run the checks and approval prompt inside the trusted wallet. Call `inspectSponsoredTransfer(pending)` for a verified preview. The adapter accepts a 1,312-byte ML-DSA-44 public key. Return a raw 2,420-byte signature over the exact message with the sender's 32 address bytes as the FIPS 204 context. Keep private keys inside the provider. [Solana signing guide](https://solana.com/upgrades/post-quantum-transaction-signing)

Both signatures cover the compiled message, including addresses, transfer amount, program, resource limits and blockhash. The JSON wrapper, expiry height, network name and fee quote are outside the signed message. Before submission, check the intended cluster, fresh blockhash validity and fee independently. The adapter accepts one System Program transfer between three distinct accounts and requires the canonical wallet bump.

## Budget and plan

Count each required signer once per transaction, including the payer. Under this build's 8,192-byte limit, the example uses 196 message bytes + 65 for Ed25519 (scheme 0) + 3,734 for ML-DSA-44 (scheme 1) = **3,995 bytes**. The 326-byte partial packet still contains a placeholder. [SIMD-0759](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0759-typed-transaction-signers.md)

```sh
node src/cli.mjs size 196 1 1
node src/cli.mjs plan 240 239
node src/cli.mjs plan 240 240
node src/cli.mjs plan 240 240 --shared
node src/cli.mjs batch examples/batch.json
```

The first plan fits exactly. One extra byte splits the two instructions. Reusing the same signer brings them back together. The [CLI example](../examples/batch.json) uses `dataBytes` to size zero-filled payloads.

For custom batches, pass `planBatch({ payer, signers, instructions, config })` a payer and signer roster of `{ address, scheme }` entries. Each instruction takes `programAddress`, `accounts` and optional `Uint8Array` data. Account roles are read-only (0), writable (1), read-only signer (2) and writable signer (3). Supply actual resource limits for accurate sizing. The planner preserves order across 1–256 instructions and returns zero-based ranges with an exclusive end. Separate transactions can succeed independently. Byte fit alone cannot predict execution.

## Verify evidence and measure locally

- `node src/cli.mjs check evidence/edgenet/signed.json` verifies the transaction and signatures. `npm run verify` checks the saved Edgenet receipt, including simulation, reported finality, wire bytes, fees and balance changes. Offline checks establish consistency of the saved responses. `npm run verify -- --live` additionally reads the cluster genesis and finalized transaction. Resets or pruned history can prevent that lookup. [Edgenet RPC implementation](https://github.com/apfitzge/agave/blob/4a6dd2f873daba301e5e67733742a0cde7295a42/rpc/src/rpc.rs#L6732-L6865)
- `npm run bench -- 50` matches the [recorded run](../evidence/benchmark.json). Five warmups precede 5–500 measured rounds (default 40). Each round generates a new sender and reuses the sponsor and recipient. Stage percentiles use nearest rank. Completion includes wallet signing and verification, so avoid adding those times together. The separate verification stage repeats the check. CPU and wall time include warmups. Peak sampled RSS uses the initial and end-of-round process readings and may miss brief spikes. These are local timings.

## Rebuild the bundled modules

Use Git and pnpm 10.34.9 with a fresh sibling path `../kit`. Rebuilding requires network access and replaces the toolkit's generated vendor files. The [pinned Kit revision](https://github.com/anza-xyz/kit/commit/66fa2db525945187dfb387bc5df5552ac17c0bf1) and Noble 0.8.0 are recorded in the [manifest](../vendor/manifest.json).

```sh
git clone --no-checkout --depth 1 https://github.com/anza-xyz/kit.git ../kit
git -C ../kit fetch --depth 1 origin 66fa2db525945187dfb387bc5df5552ac17c0bf1
git -C ../kit checkout --detach FETCH_HEAD
pnpm --dir ../kit install --frozen-lockfile
pnpm --dir ../kit exec turbo run compile:js compile:typedefs --filter=@solana/kit...
npm ci --ignore-scripts
npm run rebuild -- ../kit
npm test
npm run interop
```
