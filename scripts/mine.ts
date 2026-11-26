// Mine EsperCoin with the GPU.
//
//   npx hardhat run scripts/mine.ts --network <network>
//
// The account that mines (and receives the ESPER, and pays gas for each claim) is the one
// configured for the network: DEPLOYER_PRIVATE_KEY in the keystore for live networks.
// The token address comes from ESP_ADDRESS, or from the Ignition deployment record.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { network } from "hardhat";

const root = path.dirname(import.meta.dirname);
const { ethers } = await network.getOrCreate();
const [signer] = await ethers.getSigners();
const { chainId } = await ethers.provider.getNetwork();

function tokenAddress(): string {
  if (process.env.ESP_ADDRESS) return process.env.ESP_ADDRESS;
  const record = path.join(root, "ignition", "deployments", `chain-${chainId}`, "deployed_addresses.json");
  if (fs.existsSync(record)) return JSON.parse(fs.readFileSync(record, "utf8"))["EsperCoinModule#EsperCoin"];
  throw new Error(`No EsperCoin deployment found for chain ${chainId}. Deploy first, or set ESP_ADDRESS.`);
}

const address = tokenAddress();
if ((await ethers.provider.getCode(address)) === "0x") throw new Error(`There is no contract at ${address} on chain ${chainId}`);
const token = await ethers.getContractAt("EsperCoin", address, signer);

// Build the Metal worker if it is missing or older than its source.
const source = path.join(root, "gpu-miner", "main.swift");
const binary = path.join(root, "gpu-miner", "esper-token-miner");
if (process.platform !== "darwin") throw new Error("The GPU miner uses Metal and needs macOS on Apple Silicon");
if (!fs.existsSync(binary) || fs.statSync(binary).mtimeMs < fs.statSync(source).mtimeMs) {
  console.log("Compiling the GPU miner (first run only)...");
  const built = spawnSync("xcrun", ["swiftc", "-O", source, "-o", binary], { stdio: "inherit" });
  if (built.status !== 0) throw new Error("Could not compile the GPU miner. Install the Xcode command line tools: xcode-select --install");
}

const fmt = (wei: bigint) => ethers.formatEther(wei);
console.log(`Token:  ${address} (chain ${chainId})`);
console.log(`Miner:  ${signer.address}`);
console.log(`Gas:    ${fmt(await ethers.provider.getBalance(signer.address))} ETH available for claim transactions`);

const worker = spawn(binary, [], { stdio: ["pipe", "pipe", "inherit"] });
worker.on("exit", (code) => {
  console.error(`GPU worker exited (${code})`);
  process.exit(1);
});
process.on("SIGINT", () => {
  worker.removeAllListeners("exit");
  worker.kill();
  process.exit(0);
});

let challenge = "";
let target = 0n;
let submitting = false;
let rate = "";

/** Reads the current challenge and hands it to the GPU if it changed (or if forced). */
async function refresh(force = false, own = false) {
  const [nextChallenge, nextTarget]: [string, bigint] = await Promise.all([token.challengeNumber(), token.miningTarget()]);
  if (!force && nextChallenge === challenge && nextTarget === target) return;
  if (nextChallenge !== challenge && challenge && !own) console.log("Someone else solved this challenge; moving to the next one");
  challenge = nextChallenge;
  target = nextTarget;
  worker.stdin.write(`job ${challenge.slice(2)} ${signer.address.slice(2).toLowerCase()} ${target.toString(16).padStart(64, "0")}\n`);
}

async function submit(nonceHex: string, forChallenge: string) {
  if (submitting || forChallenge !== challenge) return;
  submitting = true;
  try {
    const nonce = BigInt(nonceHex);
    // Never trust the GPU blindly: recompute the hash here before spending gas.
    const digest = BigInt(ethers.solidityPackedKeccak256(["bytes32", "address", "uint256"], [challenge, signer.address, nonce]));
    if (digest >= target) throw new Error("GPU returned a nonce that fails the CPU check");
    await token.mint.staticCall(nonce); // dry run: reverts here cost nothing
    const tx = await token.mint(nonce);
    const receipt = await tx.wait();
    const [reward, balance, solved] = await Promise.all([token.rewardAt((await token.epochCount()) - 1n), token.balanceOf(signer.address), token.epochCount()]);
    console.log(`Mined ${fmt(reward)} ESPER  |  solution #${solved}  |  balance ${fmt(balance)} ESPER  |  gas used ${receipt!.gasUsed}${rate}`);
  } catch (err: any) {
    console.log(`Claim not accepted: ${err.shortMessage ?? err.message}`);
  } finally {
    submitting = false;
    await refresh(true, true).catch(() => {});
  }
}

readline.createInterface({ input: worker.stdout }).on("line", (line) => {
  const [kind, a, b] = line.split(" ");
  if (kind === "gpu") console.log(`GPU:    ${line.slice(4)}`);
  else if (kind === "rate") rate = `  |  ${a} MH/s`;
  else if (kind === "found") void submit("0x" + a, "0x" + b);
});

await refresh(true);
console.log(`Difficulty: ${await token.getMiningDifficulty()}  |  reward: ${fmt(await token.getMiningReward())} ESPER per solution\nMining... (Ctrl+C to stop)`);

// Other miners may solve the challenge first; poll so the GPU never works on a dead one.
setInterval(() => {
  if (!submitting) refresh().catch((err) => console.log(`Could not reach the network: ${err.shortMessage ?? err.message}`));
}, 2000);
