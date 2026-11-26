<p align="center"><img src="https://proc.github.io/espercoin/esper-256.png" width="128" alt="EsperCoin logo"></p>

# EsperCoin (ESPER) miner

EsperCoin is a token on Base that can only be created by mining. There was no premine and there is no owner: every ESPER in existence was earned by solving a proof-of-work puzzle. This repository has the GPU miner for Apple Silicon Macs and the token's full source code.

- **Website:** https://proc.github.io/espercoin/
- **Official contract on Base:** [`0x6932d4ceE6E6BA57b36A25B3cba3Cd000765A758`](https://basescan.org/token/0x6932d4ceE6E6BA57b36A25B3cba3Cd000765A758)

Anyone can create a token called ESPER. The address above is the only official one.

## Mine ESPER on a Mac

You need:

- A Mac with Apple Silicon (M1 or newer). The miner runs on the Mac's GPU using Metal.
- [Node.js](https://nodejs.org) 20 or newer.
- The Xcode command line tools. If you don't have them, run `xcode-select --install`.
- A wallet with a little ETH **on the Base network**. Each reward claim is a transaction costing a fraction of a cent; 0.001 ETH covers thousands of claims.

**Use a fresh wallet just for mining.** The miner needs that wallet's private key on your computer to send claims, so never use a wallet that holds your savings. Move mined ESPER somewhere safer from time to time.

### 1. Download and install

```bash
git clone https://github.com/proc/espercoin-miner.git
```

```bash
cd espercoin-miner
```

```bash
npm install
```

### 2. Store your mining wallet's key

```bash
npm run setup
```

It asks you to choose a password, then for the wallet's private key (MetaMask can show it in the account's details). The key is stored encrypted on your computer, never in this folder, and never sent anywhere.

### 3. Mine

```bash
npm run mine
```

It asks for your password, compiles the GPU miner the first time, and starts searching. Each time it finds a solution it claims the reward, and the ESPER goes straight to your wallet. Press Ctrl+C to stop.

To see ESPER in MetaMask, switch MetaMask to the Base network and add a custom token with the contract address above.

### Tips

- The public Base endpoint is rate-limited. For long mining sessions, get a free Base endpoint from a provider such as Alchemy and run `BASE_RPC_URL=<your endpoint> npm run mine`.
- An M1 Max searches roughly 250 to 380 million hashes per second. How often you win depends on the current difficulty and how many other people are mining.
- "Someone else solved this challenge" is normal: another miner got there first, and your GPU moves straight on to the next puzzle.

## How ESPER works

| | |
|---|---|
| Network | Base |
| Maximum supply | just under 21,000,000 ESPER |
| Supply at launch | 0 (no premine, no team allocation, no presale) |
| Reward | 50 ESPER per solution, halving every 210,000 solutions |
| Pace | one solution per 10 minutes on average; difficulty retargets every 144 solutions, by at most 4x |
| Proof of work | Keccak-256, following [EIP-918](https://eips.ethereum.org/EIPS/eip-918) |
| Owner / admin | none: no pause, blocklist, upgrade or special minting |

A solution is a number `nonce` such that `keccak256(challengeNumber, minerAddress, nonce)` is below `miningTarget`. Because your address is part of the hash, nobody can copy your solution from a pending transaction and claim it themselves. After each claim the contract sets a new challenge.

The contract is [contracts/EsperCoin.sol](contracts/EsperCoin.sol). The token logic is [OpenZeppelin Contracts](https://docs.openzeppelin.com/contracts) 5.x; the mining logic on top is about 60 lines. Any EIP-918 compatible miner pointed at the contract address also works.

## Risks

- ESPER is an experiment. It may never be worth anything.
- Mining costs gas and electricity whether or not ESPER has value.
- The OpenZeppelin token code is audited; the mining logic is tested but has had no independent security review.
- Early miners, including the creator, mined at low difficulty before anyone else knew about ESPER.
- Nothing here is financial advice.

## For developers

```bash
npm test
```

runs the contract tests. `npm run local` starts a private test chain, deploys a copy of the token to it and mines it, so you can try everything without spending anything. The [deployment record](ignition/deployments/chain-8453) for the live contract is in this repository.

## License

MIT
