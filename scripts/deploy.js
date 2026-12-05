// usage: npm run deploy:local / npm run deploy:amoy
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

const ROOT = path.join(__dirname, "..");

// display names 
const LOCAL_LABELS = ["Admin", "Manufacturer", "Certificate issuer", "Repair station", "Airline (recipient)"];

// deploys the contract, grants initial roles and writes the files the app reads
async function main() {
  const { ethers, network } = hre;
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  const isLocal = network.name === "localhost" || network.name === "hardhat";

  console.log(`Network: ${network.name}`);
  console.log(`Deployer / consortium admin: ${deployer.address}`);

  const skychain = await (await ethers.getContractFactory("SkyChain")).deploy(deployer.address);
  await skychain.waitForDeployment();
  const address = await skychain.getAddress();
  const receipt = await skychain.deploymentTransaction().wait();
  console.log(`SkyChain deployed at ${address} (block ${receipt.blockNumber}, gas ${receipt.gasUsed})`);

  // grant roles
  const roleTargets = isLocal
    ? { MANUFACTURER_ROLE: signers[1]?.address, ISSUER_ROLE: signers[2]?.address, REPAIR_STATION_ROLE: signers[3]?.address }
    : {
        MANUFACTURER_ROLE: process.env.MANUFACTURER_ADDRESS,
        ISSUER_ROLE: process.env.ISSUER_ADDRESS,
        REPAIR_STATION_ROLE: process.env.REPAIR_STATION_ADDRESS,
      };

  for (const [roleName, account] of Object.entries(roleTargets)) {
    if (!account) {
      console.log(`  (skipped ${roleName}: no address given, grant it later from the web app's Admin tab)`);
      continue;
    }
    const tx = await skychain.grantRole(await skychain[roleName](), account);
    await tx.wait();
    console.log(`  granted ${roleName} -> ${account}`);
  }

  // save the deployment record 
  // generate the frontend configuration
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const labels = {};
  if (isLocal) signers.slice(0, LOCAL_LABELS.length).forEach((s, i) => (labels[s.address.toLowerCase()] = LOCAL_LABELS[i]));

  const deployment = {
    network: network.name,
    chainId,
    contractAddress: address,
    deployBlock: receipt.blockNumber,
    admin: deployer.address,
    deployedAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.join(ROOT, "deployments"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "deployments", `${network.name}.json`), JSON.stringify(deployment, null, 2) + "\n");

  const config = {
    network: network.name,
    chainId,
    chainName: isLocal ? "Hardhat Local" : "Polygon Amoy",
    rpcUrl: isLocal ? "http://127.0.0.1:8545" : (process.env.AMOY_RPC_URL || "https://rpc-amoy.polygon.technology"),
    currencySymbol: isLocal ? "ETH" : "POL",
    explorerUrl: isLocal ? "" : "https://amoy.polygonscan.com",
    contractAddress: address,
    deployBlock: receipt.blockNumber,
    accountLabels: labels,
  };
  fs.writeFileSync(
    path.join(ROOT, "frontend", "config.js"),
    "// Written by scripts/deploy.js. Re-run the deploy script to update it.\n" +
      "window.SKYCHAIN_CONFIG = " + JSON.stringify(config, null, 2) + ";\n"
  );
  console.log("Wrote deployments/" + network.name + ".json and frontend/config.js");

  if (isLocal) {
    console.log("\nAdd these local test accounts to MetaMask (PUBLIC test keys, never use them on a real network):");
    console.log("  npm run node prints the private keys. Accounts #0..#4 = " + LOCAL_LABELS.join(", "));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});