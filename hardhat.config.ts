import hardhatToolboxMochaEthersPlugin from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { configVariable, defineConfig } from "hardhat/config";

// Secrets (RPC URLs, the deployer key, the Etherscan key) are never written in this
// file. Store them in Hardhat's encrypted keystore:  npx hardhat keystore set <NAME>
// Base publishes free public endpoints, so no RPC account is needed there. Set
// BASE_SEPOLIA_RPC_URL / BASE_RPC_URL in your shell to use a private provider instead
// (worth doing for serious mining: the public endpoints are rate-limited).
const key = [configVariable("DEPLOYER_PRIVATE_KEY")];

export default defineConfig({
  plugins: [hardhatToolboxMochaEthersPlugin],
  solidity: {
    profiles: {
      // evmVersion is pinned to "cancun" so the same bytecode runs on Ethereum and on L2s.
      default: { version: "0.8.34", settings: { evmVersion: "cancun" } },
      production: {
        version: "0.8.34",
        settings: { evmVersion: "cancun", optimizer: { enabled: true, runs: 200 } },
      },
    },
  },
  networks: {
    baseSepolia: {
      type: "http",
      chainType: "op",
      url: process.env.BASE_SEPOLIA_RPC_URL ?? "https://sepolia.base.org", // Base testnet (free)
      accounts: key,
    },
    base: {
      type: "http",
      chainType: "op",
      url: process.env.BASE_RPC_URL ?? "https://mainnet.base.org", // Base mainnet (real money, low fees)
      accounts: key,
    },
    sepolia: { type: "http", chainType: "l1", url: configVariable("SEPOLIA_RPC_URL"), accounts: key }, // Ethereum testnet
    mainnet: { type: "http", chainType: "l1", url: configVariable("MAINNET_RPC_URL"), accounts: key }, // Ethereum mainnet (high fees)
  },
  verify: {
    etherscan: { apiKey: configVariable("ETHERSCAN_API_KEY") },
  },
});
