# SkyChain gas measurements

Network: amoy | Solidity 0.8.28, optimizer 200 runs, EVM paris | generated 2026-12-01T22:29:27.652Z
Contract deployment: 1,386,185 gas

| Operation | Caller | Gas used | Cost at the gas price below |
|---|---|---:|---:|
| grantRole (MANUFACTURER_ROLE) | Admin | 61,542 | 0.004938253164 POL |
| grantRole (ISSUER_ROLE) | Admin | 61,542 | 0.004938253164 POL |
| grantRole (REPAIR_STATION_ROLE) | Admin | 61,530 | 0.00493729026 POL |
| registerPart (7+7 char identifiers) | Manufacturer | 174,066 | 0.013967403972 POL |
| recordCertificate (first time, 59-char CID) | Issuer | 144,313 | 0.011579963746 POL |
| initiateTransfer | Custodian | 66,731 | 0.005354628902 POL |
| acceptTransfer | Recipient | 46,508 | 0.003731894936 POL |
| updateStatus (Registered -> Serviceable) | Repair station | 72,822 | 0.005843382924 POL |
| cancelTransfer (after a new initiateTransfer) | Custodian | 38,651 | 0.003101433542 POL |
| registerPart (64+64 char identifiers, worst case) | Manufacturer | 268,449 | 0.021540884658 POL |
| recordCertificate (replace an existing certificate) | Issuer | 66,813 | 0.005361208746 POL |

Custody handoff (initiateTransfer + acceptTransfer): 113,239 gas
Gas price used for the cost column: 80.242 gwei (read once from the network)
