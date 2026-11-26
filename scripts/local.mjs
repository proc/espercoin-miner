// One command to try EsperCoin mining locally:
//   starts a private test chain, deploys the token to it, and starts the GPU miner.
// Ctrl+C stops everything. Nothing here touches a real network.

import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import path from "node:path";

const root = path.dirname(import.meta.dirname);
const hardhat = path.join(root, "node_modules", ".bin", "hardhat");
const run = (args) => spawnSync(hardhat, args, { cwd: root, stdio: "inherit" });

const portOpen = () =>
  new Promise((resolve) => {
    const socket = net.connect(8545, "127.0.0.1");
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });

let chain;
if (await portOpen()) {
  console.log("Using the test chain already running on port 8545.");
} else {
  console.log("Starting a private test chain on port 8545...");
  chain = spawn(hardhat, ["node"], { cwd: root, stdio: "ignore" });
  chain.on("exit", (code) => {
    console.error(`The test chain stopped unexpectedly (${code}).`);
    process.exit(1);
  });
  for (let i = 0; !(await portOpen()); i++) {
    if (i > 100) throw new Error("The test chain did not start within 20 seconds.");
    await new Promise((r) => setTimeout(r, 200));
  }
}

const stop = () => {
  chain?.removeAllListeners("exit");
  chain?.kill();
};
process.on("SIGINT", () => {}); // let the miner handle Ctrl+C; we clean up when it exits

try {
  // --reset: a fresh test chain has no memory of earlier deployments, so ignore old records.
  const deployed = run(["ignition", "deploy", "ignition/modules/EsperCoin.ts", "--network", "localhost", "--reset"]);
  if (deployed.status !== 0) throw new Error("Deployment to the test chain failed.");
  run(["run", "scripts/mine.ts", "--network", "localhost"]);
} finally {
  stop();
}
