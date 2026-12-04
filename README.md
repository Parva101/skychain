# SkyChain: Blockchain-Based Aircraft Parts Provenance System

CSE 540: Engineering Blockchain Applications, Fall B 2026, Group 16
Team: Parva Vasudevbhai Sheta, Surya Chaitanya Buse, Rimpa Nandi, Saniya Mujahid Mulla

SkyChain records the history of an aircraft part on a shared ledger: its registration, the fingerprint (SHA-256 hash) of its release certificate, every custody transfer, and its status. Aircraft parts pass between manufacturers, airlines, repair stations and certifiers across companies and countries, and approval is shown by paperwork such as the FAA Form 8130-3. Paper and PDF certificates can be altered or copied, and the FAA lists altered paperwork as a sign of a suspected unapproved part. With SkyChain, anyone can hash a certificate file and compare it with the hash recorded on-chain, and only the part's current holder can hand it over.

> **Safety note.** A recorded status is a participant's claim. It is not proof of FAA approval or of the physical condition of a part. The certificates used here are simulated.

## What is implemented

| Component | Status |
| --- | --- |
| Smart contract (`SkyChain.sol`, `ISkyChain.sol`): part registry, two-step custody transfer, certificate hash + CID, status, role-based access control, events, custom errors | Done |
| Automated test suite (46 tests, 100% statement / function / line coverage, 98% branch coverage) | Done |
| Gas measurement script (`npm run gas`) | Done |
| Web app (ethers.js + MetaMask): register, certify, verify, transfer, status, admin, history | Done, tested end to end in headless Chrome against a local chain |
| IPFS certificate storage via Pinata | Implemented. Needs your own Pinata JWT. A clearly labelled mock mode exists for demos |
| Deployment to Polygon Amoy | Done: contract deployed on Amoy (address below). Gas measured on Amoy |

## Architecture

| Layer | Technology | Purpose |
| --- | --- | --- |
| Frontend | Plain JavaScript, ethers.js v6, MetaMask | Register parts, transfer custody, record and verify certificates, view history |
| On-chain | Solidity 0.8.28, OpenZeppelin `AccessControl` | One record per part, role-based permissions, event log |
| Off-chain | IPFS (Pinata) | Stores the release certificate files |
| Network | Hardhat local chain for development, Polygon Amoy testnet as the deployment target | EVM chain |

```mermaid
flowchart LR
  M[Manufacturer] -->|registerPart| C[(SkyChain contract)]
  I[Certificate issuer] -->|hash + CID| C
  I -->|file| P[(IPFS)]
  H[Current custodian] -->|initiateTransfer| C
  R[Recipient] -->|acceptTransfer| C
  S[Repair station] -->|updateStatus| C
  V[Anyone] -->|file hash| C
  V -->|fetch by CID| P
```

**Why only a hash and a CID on-chain?** Storing the file on-chain would be expensive. The hash makes any change to the file detectable, and the CID tells you where to fetch it.

### Roles

| Role | What it can do |
| --- | --- |
| Consortium admin (`DEFAULT_ADMIN_ROLE`) | Grants and revokes the roles below |
| Manufacturer | Registers a part and becomes its first custodian |
| Certificate issuer | Records or replaces a part's certificate hash and CID (not for retired parts) |
| Repair station | Changes the status of a part it currently holds |
| Current custodian | Starts or cancels a transfer (no special role needed) |
| Named recipient | Accepts a pending transfer |
| Anyone | Reads a part, reads its history, verifies a certificate |

### Status values

| Value | Status | Meaning |
| --- | --- | --- |
| 0 | Registered | Initial record. No condition claim |
| 1 | Serviceable | Reported ready for use by a repair station |
| 2 | UnderRepair | Reported in repair |
| 3 | Retired | Final. No more status changes, certificates or transfers |

### Contract functions

| Function | Caller | What it does |
| --- | --- | --- |
| `registerPart(partNumber, serialNumber)` | Manufacturer | Creates the record. Rejects duplicates, empty and over-64-byte identifiers |
| `recordCertificate(partId, hash, cid)` | Issuer | Stores the hash and CID. Cancels a pending transfer |
| `updateStatus(partId, status)` | Repair station that holds the part | Changes status. Cannot go back to Registered. Cancels a pending transfer |
| `initiateTransfer(partId, recipient)` | Current custodian | Names a recipient. Custody does not move yet |
| `acceptTransfer(partId)` | Named recipient | Custody moves now |
| `cancelTransfer(partId)` | Current custodian | Withdraws a pending transfer |
| `verifyCertificate(partId, hash)` | Anyone | True only if the hash equals the stored hash |
| `getPart`, `getPartId`, `partExists`, `pendingRecipient` | Anyone | Read functions |

The part ID is `keccak256(abi.encode(partNumber, serialNumber))`.

Design choices worth knowing:
- **Two-step transfer.** Nobody can be handed a part without accepting it.
- **Recording a new certificate or changing the status cancels any pending transfer**, so the recipient always agrees to the final record.
- **Custom errors** (for example `NotCurrentCustodian`, `PartRetired`, `InvalidStatusChange`) instead of revert strings. They are cheaper and the web app turns them into plain-language messages.
- **Events** (`PartRegistered`, `CertificateRecorded`, `StatusUpdated`, `TransferStarted`, `TransferAccepted`, `TransferCancelled`) form the audit trail. The web app rebuilds each part's history from them.

## Quick start (local, no real money needed)

You need Node.js 18 or newer, Git, and the MetaMask browser extension.

```bash
git clone https://github.com/Parva101/skychain
cd skychain
npm install
npm test            # 46 tests
```

Run the whole app locally with three terminals:

```bash
# Terminal 1: local blockchain (prints 20 test accounts and their keys)
npm run node

# Terminal 2: deploy the contract and grant roles (also writes frontend/config.js)
npm run deploy:local

# Terminal 3: serve the web app
npm run serve       # open http://localhost:8080
```

### Set up MetaMask for the local chain

1. In MetaMask add a network: RPC URL `http://127.0.0.1:8545`, chain ID `31337`, currency `ETH`. The app also offers a "Switch network" button that does this for you.
2. Import accounts with *Import account* and paste the private keys printed by `npm run node`. These keys are public. Use them only on this local chain, never on a real network.

| Hardhat account | Role in the demo |
| --- | --- |
| #0 | Consortium admin |
| #1 | Manufacturer |
| #2 | Certificate issuer |
| #3 | Repair station |
| #4 | Airline (recipient, no role) |

If you restart `npm run node`, the chain starts empty, so run `npm run deploy:local` again and reload the page.

### Demo flow in the web app

1. As **#1 (Manufacturer)**: Register tab, register `PN-7421` / `SN-0001`.
2. As **#2 (Issuer)**: Certificates tab, choose `samples/cert-PN-7421-SN-0001.txt`, click *Upload and record*.
3. As anyone: *Load original sample* shows VERIFIED. *Load tampered sample* (one byte changed) shows NOT VERIFIED.
4. As **#1**: Parts tab, look up the part, enter the address of account #3 and click *Start transfer*.
5. As **#3 (Repair station)**: *Accept custody*, then *Update status* to Serviceable.
6. As **#1** again: the transfer controls are gone, because #1 no longer holds the part. The History list shows every step.
7. As **#0 (Admin)**: Admin tab, grant a role to another address.

## IPFS certificate storage

The web app has two modes (Settings tab, "IPFS settings"):

- **Mock (default):** nothing is published. The CID is labelled `MOCK-…` and the file is kept in your browser so the round trip can be demonstrated. Use it for local testing.
- **Pinata:** a real upload to public IPFS.
  1. Create a free account at pinata.cloud and make an API key with file-upload permission only.
  2. Choose *Pinata* in IPFS settings, paste the JWT, and save. The JWT is kept only in that browser tab.
  3. Optionally change the read gateway (default `https://ipfs.io/ipfs/`) if you use a Pinata dedicated gateway.

Because public IPFS content is visible to anyone who knows the CID, never upload a real certificate. The files in `samples/` are simulated.

## Deploying to Polygon Amoy (optional)

1. Add Amoy to MetaMask using the ChainList link from the course Project Resources slides.
2. Create a wallet used only for testing and get test POL from a third-party faucet. The official Polygon faucet that the course slides link to has been retired. Polygon's documentation lists the Alchemy, QuickNode, GetBlock and StakePool faucets instead. Some faucets refuse brand-new empty wallets, so if one refuses yours, try another or ask a teammate to send you a small amount of POL.
3. Copy `.env.example` to `.env` and fill in `DEPLOYER_PRIVATE_KEY` (the test wallet). Optionally add `MANUFACTURER_ADDRESS`, `ISSUER_ADDRESS` and `REPAIR_STATION_ADDRESS`. You can also grant roles later from the Admin tab.
4. Run `npm run deploy:amoy`. This writes `deployments/amoy.json` and `frontend/config.js`.
5. Run `npm run serve` and open the app. MetaMask must be on Amoy.
6. For the report, run `npm run gas:amoy` (needs `EXTRA_PRIVATE_KEYS` with a second funded test wallet) to price each operation in POL.

Commit `deployments/amoy.json` and `frontend/config.js` after an Amoy deployment so others can find the contract. Never commit `.env`.

| Item | Value |
| --- | --- |
| Network | Polygon Amoy (chain ID 80002) |
| Contract address | `0x2c010cBd80a827D6ca18EE62eEac71f1E47e255D` |
| Deployed at block | 54341317 |
| Explorer | https://amoy.polygonscan.com/address/0x2c010cBd80a827D6ca18EE62eEac71f1E47e255D |

## Testing

```bash
npm test            # run the 46 tests
npm run test:gas    # same, plus a gas report in gas-report.txt
npm run coverage    # coverage report
```

The suite covers: deployment and role management (grant, revoke, non-admin rejected); registration (happy path, duplicates, empty and over-long identifiers, wrong roles); certificates (record, replace, zero hash, empty CID, retired part, pending transfer cancelled); the one-byte tamper test; the full custody flow (initiate, accept, cancel, wrong caller, second pending transfer, accept twice, multi-hop); status rules (role, custody, Registered not reachable, Retired final); unknown parts; and an end-to-end scenario with the event trail.

Result: **46 passing, 100% statements, 100% functions, 100% lines, 98% branches** (Hardhat, Solidity 0.8.28).

The web app was tested end to end in headless Chrome against a local chain, using a mock MetaMask that signs with the Hardhat test accounts. That run covered registration, certificate recording, verification of the original and tampered files, a full transfer with accept, status updates, role grants, plain-language error messages, and a check that hostile text is shown as text and not run as HTML. The same flow was then run by hand with the real MetaMask extension against the local chain, and the contract was deployed to Polygon Amoy. Real Pinata uploads have not been tested; mock mode was used.

## Evaluation results

Measured with `npm run gas` (local Hardhat network) and `npm run gas:amoy` (Polygon Amoy testnet, run on 2026-12-01). Solidity 0.8.28, optimizer 200 runs, EVM `paris`. The same code uses more gas on Amoy than on the local network, so the two columns are reported separately. We did not establish why. Cost is gas used times the gas price (80.242 gwei when the Amoy run was made, read once from the network).

| Operation | Caller | Gas (local) | Gas (Amoy) | Cost on Amoy (POL) |
| --- | --- | ---: | ---: | ---: |
| Contract deployment | Admin | 1,382,825 | 1,386,185 | not measured |
| `grantRole` (each role) | Admin | 51,462 | 61,542 | 0.0049 |
| `registerPart` (7+7 char identifiers) | Manufacturer | 148,866 | 174,066 | 0.0140 |
| `registerPart` (64+64 char identifiers, worst case) | Manufacturer | 239,889 | 268,449 | 0.0215 |
| `recordCertificate` (first time, 59-char CID) | Issuer | 124,993 | 144,313 | 0.0116 |
| `recordCertificate` (replace an existing certificate) | Issuer | 48,333 | 66,813 | 0.0054 |
| `initiateTransfer` | Custodian | 53,303 | 66,731 | 0.0054 |
| `acceptTransfer` | Recipient | 33,908 | 46,508 | 0.0037 |
| `updateStatus` | Repair station | 56,022 | 72,822 | 0.0058 |
| `cancelTransfer` | Custodian | 28,571 | 38,651 | 0.0031 |

- `registerPart` is the most expensive operation because it writes the whole record to storage for the first time, and its cost grows with the length of the identifiers.
- A custody handoff (`initiateTransfer` plus `acceptTransfer`) costs 87,211 gas locally and 113,239 gas on Amoy.
- Replacing a certificate costs far less than recording the first one, because overwriting a non-zero storage slot is cheaper than filling an empty one.
- A registration costs 128 gas more locally than in the interim demo (148,738 before, 148,866 now), most likely the added identifier length checks.
- At the Amoy gas price above, a full part life (register, certify, hand off, set status) costs about 0.040 POL in gas. The test POL has no monetary value, so the figures show relative cost only. On a real network the price per unit of gas, and therefore the cost, would be different.
- The raw tables are in `gas-measurements-hardhat.md` and `gas-measurements-amoy.md`.

**One-byte tamper test.** `samples/cert-PN-7421-SN-0001.txt` hashes to `0x857ec59f…35c1` and verifies as true. `samples/cert-tampered.txt` (`SN-0001` changed to `SN-0002`, one byte) hashes to `0x025e7337…9601` and verifies as false. Each file is one line ending in a single line feed, which is part of the hash. `.gitattributes` keeps it as LF on Windows.

```bash
npm run hash samples/cert-PN-7421-SN-0001.txt
node scripts/skychain-tools.js compare samples/cert-PN-7421-SN-0001.txt samples/cert-tampered.txt
node scripts/read-part.js --address <contract> --rpc http://127.0.0.1:8545 --part PN-7421 --serial SN-0001 --cert samples/cert-PN-7421-SN-0001.txt
```

**Negative tests** (all automated): wrong role for every role-gated function, transfer by a non-custodian, accept by a non-recipient, duplicate registration, retired part, invalid status change, and a repair station that does not hold the part.

## Limitations and risks

- **Trust in participants.** The chain proves who recorded what and that a file was not changed after recording. It cannot prove that the physical part matches its record or that a certificate was legitimate when issued. Role grants depend on the consortium admin being trustworthy.
- **Public chain and privacy.** On a public testnet everything, including custody, is visible. A real consortium would likely prefer a permissioned network such as Hyperledger Fabric, as Ho et al. used, at the cost of needing the consortium to run the nodes.
- **Single admin.** One admin wallet manages roles. A real deployment would use a multisig or a governance process.
- **Retirement is permanent**, by design.
- **IPFS availability.** A CID is only retrievable while someone keeps the file pinned.
- **Event history scan.** The web app reads history from events. Public RPC nodes limit the block range per request, so the app reads in chunks, which is slower on a long-lived chain.
- **Regulation.** On-chain data cannot be deleted, which matters for any data that falls under privacy rules.

## Repository structure

```
.env.example            Template for the Amoy settings (copy to .env)
hardhat.config.js       Solidity 0.8.28, optimizer 200 runs, EVM paris, Amoy network
contracts/
  SkyChain.sol          Registry, custody, certificate check, role checks
  ISkyChain.sol         Types, events, errors, function signatures
test/
  SkyChain.test.js      Automated test suite
scripts/
  deploy.js             Deploy, grant roles, write frontend/config.js
  measure-gas.js        Gas table for the report
  serve.js              Static server for the web app
  skychain-tools.js     Hash a certificate, compare two files
  read-part.js          Read a part from the command line and check a file against it
frontend/
  index.html, styles.css, app.js   Web app
  config.js             Written by the deploy script
  vendor/               ethers.js (browser build)
samples/                Simulated certificate and its tampered copy
deployments/            Deployment records (amoy.json is committed)
gas-measurements-hardhat.md   Output of npm run gas
```

## Team roles

| Member | Responsibility |
| --- | --- |
| Parva | Smart contract development |
| Surya | Role-based access control, Polygon Amoy deployment, IPFS integration |
| Rimpa | Frontend development |
| Saniya | Testing, documentation, final report and demo |

## References

- FAA, Advisory Circular AC 21-29C, "Detecting and reporting suspected unapproved parts."
- FAA Form 8130-3, "Authorized release certificate, airworthiness approval tag."
- G. T. S. Ho et al., "A blockchain-based system to enhance aircraft parts traceability and trackability for inventory management," Expert Syst. Appl., vol. 179, 2021.
- OpenZeppelin Contracts, "Access control."
