const fs = require("fs");
const path = require("path");
const { ethers, network } = require("hardhat");

const ORIGINAL_HASH = "0x857ec59f36614046f94bc4cf54035871d3780fc38e1afd1e9e62ad2f5d1535c1";
const CID_V1 = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

async function gasOf(txPromise) {
  const receipt = await (await txPromise).wait();
  return { gas: receipt.gasUsed, price: receipt.gasPrice ?? receipt.effectiveGasPrice ?? 0n };
}

async function main() {
  const signers = await ethers.getSigners();
  if (signers.length < 2) {
    throw new Error("Need at least 2 funded accounts (set EXTRA_PRIVATE_KEYS in .env) so a recipient can accept a transfer.");
  }
  const [admin, second, third] = signers;
  const manufacturer = admin; // one wallet can hold several roles
  const issuer = admin;
  const repair = second;
  const sc = await (await ethers.getContractFactory("SkyChain", admin)).deploy(admin.address);
  const deployReceipt = await sc.deploymentTransaction().wait();

  const rows = [];
  const record = async (name, caller, txPromise) => {
    const { gas, price } = await gasOf(txPromise);
    rows.push({ name, caller, gas, price });
  };

  await record("grantRole (MANUFACTURER_ROLE)", "Admin", sc.connect(admin).grantRole(await sc.MANUFACTURER_ROLE(), manufacturer.address));
  await record("grantRole (ISSUER_ROLE)", "Admin", sc.connect(admin).grantRole(await sc.ISSUER_ROLE(), issuer.address));
  await record("grantRole (REPAIR_STATION_ROLE)", "Admin", sc.connect(admin).grantRole(await sc.REPAIR_STATION_ROLE(), repair.address));

  const partId = await sc.getPartId("PN-7421", "SN-0001");
  await record("registerPart (7+7 char identifiers)", "Manufacturer", sc.connect(manufacturer).registerPart("PN-7421", "SN-0001"));
  await record("recordCertificate (first time, 59-char CID)", "Issuer", sc.connect(issuer).recordCertificate(partId, ORIGINAL_HASH, CID_V1));
  await record("initiateTransfer", "Custodian", sc.connect(manufacturer).initiateTransfer(partId, repair.address));
  await record("acceptTransfer", "Recipient", sc.connect(repair).acceptTransfer(partId));
  await record("updateStatus (Registered -> Serviceable)", "Repair station", sc.connect(repair).updateStatus(partId, 1));
  await record("cancelTransfer (after a new initiateTransfer)", "Custodian", (async () => {
    await (await sc.connect(repair).initiateTransfer(partId, admin.address)).wait();
    return sc.connect(repair).cancelTransfer(partId);
  })());

  await record("registerPart (64+64 char identifiers, worst case)", "Manufacturer", sc.connect(manufacturer).registerPart("P".repeat(64), "S".repeat(64)));
  const NEW_HASH = "0x025e7337341b322e03b6a6ca78ce7ed1727da09d21b4918fcfa3358f17e99601";
  await record("recordCertificate (replace an existing certificate)", "Issuer", sc.connect(issuer).recordCertificate(partId, NEW_HASH, CID_V1));

  const handoff = rows.find((r) => r.name === "initiateTransfer").gas + rows.find((r) => r.name === "acceptTransfer").gas;
  const isLocal = network.name === "hardhat" || network.name === "localhost";
  const gweiPrice = isLocal ? 0n : (await ethers.provider.getFeeData()).gasPrice ?? 0n;
  const symbol = network.name === "amoy" ? "POL" : "ETH";

  const lines = [];
  lines.push(`# SkyChain gas measurements`);
  lines.push("");
  lines.push(`Network: ${network.name} | Solidity 0.8.28, optimizer 200 runs, EVM paris | generated ${new Date().toISOString()}`);
  lines.push(`Contract deployment: ${deployReceipt.gasUsed.toLocaleString("en-US")} gas`);
  lines.push("");
  lines.push(`| Operation | Caller | Gas used |${gweiPrice > 0n ? " Cost at the gas price below |" : ""}`);
  lines.push(`|---|---|---:|${gweiPrice > 0n ? "---:|" : ""}`);
  for (const r of rows) {
    const cost = gweiPrice > 0n ? ` ${ethers.formatEther(r.gas * gweiPrice)} ${symbol} |` : "";
    lines.push(`| ${r.name} | ${r.caller} | ${r.gas.toLocaleString("en-US")} |${cost}`);
  }
  lines.push("");
  lines.push(`Custody handoff (initiateTransfer + acceptTransfer): ${handoff.toLocaleString("en-US")} gas`);
  if (gweiPrice > 0n) lines.push(`Gas price used for the cost column: ${ethers.formatUnits(gweiPrice, "gwei")} gwei (read once from the network)`);
  else lines.push("Cost column omitted on a local network (local gas is not money). Run with --network amoy for gas units and prices on Amoy; Amoy measured higher gas units than the local network.");

  const out = lines.join("\n") + "\n";
  console.log(out);
  const file = path.join(__dirname, "..", `gas-measurements-${network.name}.md`);
  fs.writeFileSync(file, out);
  console.log(`Saved ${path.basename(file)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
