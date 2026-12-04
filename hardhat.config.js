require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

// Optional: only needed for the Polygon Amoy deployment (see README).
const AMOY_RPC_URL = process.env.AMOY_RPC_URL || "https://rpc-amoy.polygon.technology";
const DEPLOYER_PRIVATE_KEY = process.env.DEPLOYER_PRIVATE_KEY;
const EXTRA_PRIVATE_KEYS = (process.env.EXTRA_PRIVATE_KEYS || "").split(",").map((k) => k.trim()).filter(Boolean);

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.28",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "paris",
    },
  },
  networks: {
    hardhat: {},
    localhost: { url: "http://127.0.0.1:8545" },
    ...(DEPLOYER_PRIVATE_KEY
      ? { amoy: { url: AMOY_RPC_URL, chainId: 80002, accounts: [DEPLOYER_PRIVATE_KEY, ...EXTRA_PRIVATE_KEYS] } }
      : {}),
  },
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    currency: "USD",
    outputFile: process.env.REPORT_GAS === "true" ? "gas-report.txt" : undefined,
    noColors: true,
  },
};
