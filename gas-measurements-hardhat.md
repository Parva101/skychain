# SkyChain gas measurements

Network: hardhat | Solidity 0.8.28, optimizer 200 runs, EVM paris | generated 2026-12-01T16:31:33.241Z
Contract deployment: 1,382,825 gas

| Operation | Caller | Gas used |
|---|---|---:|
| grantRole (MANUFACTURER_ROLE) | Admin | 51,462 |
| grantRole (ISSUER_ROLE) | Admin | 51,462 |
| grantRole (REPAIR_STATION_ROLE) | Admin | 51,462 |
| registerPart (7+7 char identifiers) | Manufacturer | 148,866 |
| recordCertificate (first time, 59-char CID) | Issuer | 124,993 |
| initiateTransfer | Custodian | 53,303 |
| acceptTransfer | Recipient | 33,908 |
| updateStatus (Registered -> Serviceable) | Repair station | 56,022 |
| cancelTransfer (after a new initiateTransfer) | Custodian | 28,571 |
| registerPart (64+64 char identifiers, worst case) | Manufacturer | 239,889 |
| recordCertificate (replace an existing certificate) | Issuer | 48,333 |

Custody handoff (initiateTransfer + acceptTransfer): 87,211 gas
Cost column omitted: gas units are the same on every EVM chain, only the price per unit differs. Run with --network amoy to price them.
