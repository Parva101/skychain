const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");


const Status = { Registered: 0, Serviceable: 1, UnderRepair: 2, Retired: 3 };

const ORIGINAL_HASH = "0x857ec59f36614046f94bc4cf54035871d3780fc38e1afd1e9e62ad2f5d1535c1";
const TAMPERED_HASH = "0x025e7337341b322e03b6a6ca78ce7ed1727da09d21b4918fcfa3358f17e99601";
const CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

const PART_NUMBER = "PN-7421";
const SERIAL = "SN-0001";

async function deployFixture() {
  const [admin, manufacturer, issuer, repair, airline, stranger] = await ethers.getSigners();
  const skychain = await (await ethers.getContractFactory("SkyChain")).deploy(admin.address);
  await skychain.waitForDeployment();

  await skychain.grantRole(await skychain.MANUFACTURER_ROLE(), manufacturer.address);
  await skychain.grantRole(await skychain.ISSUER_ROLE(), issuer.address);
  await skychain.grantRole(await skychain.REPAIR_STATION_ROLE(), repair.address);

  const partId = await skychain.getPartId(PART_NUMBER, SERIAL);
  return { skychain, admin, manufacturer, issuer, repair, airline, stranger, partId };
}

async function registeredFixture() {
  const base = await deployFixture();
  await base.skychain.connect(base.manufacturer).registerPart(PART_NUMBER, SERIAL);
  return base;
}

async function certifiedFixture() {
  const base = await registeredFixture();
  await base.skychain.connect(base.issuer).recordCertificate(base.partId, ORIGINAL_HASH, CID);
  return base;
}

async function repairHoldsFixture() {
  const base = await certifiedFixture();
  const { skychain, manufacturer, repair, partId } = base;
  await skychain.connect(manufacturer).initiateTransfer(partId, repair.address);
  await skychain.connect(repair).acceptTransfer(partId);
  return base;
}

describe("SkyChain", function () {
  // deployment
  describe("deployment and roles", function () {
    it("grants DEFAULT_ADMIN_ROLE to the admin passed to the constructor", async function () {
      const { skychain, admin } = await loadFixture(deployFixture);
      expect(await skychain.hasRole(await skychain.DEFAULT_ADMIN_ROLE(), admin.address)).to.equal(true);
    });

    it("reverts on a zero admin address", async function () {
      const factory = await ethers.getContractFactory("SkyChain");
      await expect(factory.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(factory, "ZeroAdmin");
    });

    it("only the admin can grant roles", async function () {
      const { skychain, stranger } = await loadFixture(deployFixture);
      const role = await skychain.MANUFACTURER_ROLE();
      await expect(skychain.connect(stranger).grantRole(role, stranger.address))
        .to.be.revertedWithCustomError(skychain, "AccessControlUnauthorizedAccount");
    });

    it("the admin can revoke a role, after which the account is rejected", async function () {
      const { skychain, admin, manufacturer } = await loadFixture(deployFixture);
      await skychain.connect(admin).revokeRole(await skychain.MANUFACTURER_ROLE(), manufacturer.address);
      await expect(skychain.connect(manufacturer).registerPart(PART_NUMBER, SERIAL))
        .to.be.revertedWithCustomError(skychain, "AccessControlUnauthorizedAccount");
    });
  });

  // registerPart
  describe("registerPart", function () {
    it("creates the record, makes the caller manufacturer and custodian, and emits PartRegistered", async function () {
      const { skychain, manufacturer, partId } = await loadFixture(deployFixture);
      await expect(skychain.connect(manufacturer).registerPart(PART_NUMBER, SERIAL))
        .to.emit(skychain, "PartRegistered")
        .withArgs(partId, manufacturer.address, PART_NUMBER, SERIAL);

      const part = await skychain.getPart(partId);
      expect(part.partNumber).to.equal(PART_NUMBER);
      expect(part.serialNumber).to.equal(SERIAL);
      expect(part.manufacturer).to.equal(manufacturer.address);
      expect(part.custodian).to.equal(manufacturer.address);
      expect(part.certificateHash).to.equal(ethers.ZeroHash);
      expect(part.certificateCID).to.equal("");
      expect(part.status).to.equal(Status.Registered);
      expect(part.registeredAt).to.be.greaterThan(0n);
      expect(await skychain.partExists(partId)).to.equal(true);
    });

    it("getPartId matches keccak256(abi.encode(partNumber, serialNumber))", async function () {
      const { skychain, partId } = await loadFixture(deployFixture);
      const expected = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["string", "string"], [PART_NUMBER, SERIAL]));
      expect(partId).to.equal(expected);
    });

    it("rejects callers without MANUFACTURER_ROLE (admin, issuer, stranger)", async function () {
      const { skychain, admin, issuer, stranger } = await loadFixture(deployFixture);
      for (const signer of [admin, issuer, stranger]) {
        await expect(skychain.connect(signer).registerPart(PART_NUMBER, SERIAL))
          .to.be.revertedWithCustomError(skychain, "AccessControlUnauthorizedAccount")
          .withArgs(signer.address, await skychain.MANUFACTURER_ROLE());
      }
    });

    it("rejects a duplicate part number + serial number", async function () {
      const { skychain, manufacturer, partId } = await loadFixture(registeredFixture);
      await expect(skychain.connect(manufacturer).registerPart(PART_NUMBER, SERIAL))
        .to.be.revertedWithCustomError(skychain, "PartAlreadyRegistered")
        .withArgs(partId);
    });

    it("allows the same part number with a different serial number", async function () {
      const { skychain, manufacturer } = await loadFixture(registeredFixture);
      await expect(skychain.connect(manufacturer).registerPart(PART_NUMBER, "SN-0002")).to.emit(skychain, "PartRegistered");
    });

    it("rejects empty identifiers", async function () {
      const { skychain, manufacturer } = await loadFixture(deployFixture);
      await expect(skychain.connect(manufacturer).registerPart("", SERIAL)).to.be.revertedWithCustomError(skychain, "EmptyIdentifier");
      await expect(skychain.connect(manufacturer).registerPart(PART_NUMBER, "")).to.be.revertedWithCustomError(skychain, "EmptyIdentifier");
    });

    it("rejects identifiers over 64 bytes but accepts exactly 64", async function () {
      const { skychain, manufacturer } = await loadFixture(deployFixture);
      await expect(skychain.connect(manufacturer).registerPart("A".repeat(65), SERIAL))
        .to.be.revertedWithCustomError(skychain, "IdentifierTooLong")
        .withArgs(65, 64);
      await expect(skychain.connect(manufacturer).registerPart("A".repeat(64), "B".repeat(64))).to.emit(skychain, "PartRegistered");
    });
  });

  // recordCertificate
  describe("recordCertificate", function () {
    it("stores the hash and CID and emits CertificateRecorded", async function () {
      const { skychain, issuer, partId } = await loadFixture(registeredFixture);
      await expect(skychain.connect(issuer).recordCertificate(partId, ORIGINAL_HASH, CID))
        .to.emit(skychain, "CertificateRecorded")
        .withArgs(partId, issuer.address, ORIGINAL_HASH, CID);
      const part = await skychain.getPart(partId);
      expect(part.certificateHash).to.equal(ORIGINAL_HASH);
      expect(part.certificateCID).to.equal(CID);
    });

    it("rejects callers without ISSUER_ROLE", async function () {
      const { skychain, manufacturer, partId } = await loadFixture(registeredFixture);
      await expect(skychain.connect(manufacturer).recordCertificate(partId, ORIGINAL_HASH, "FAKE-CID"))
        .to.be.revertedWithCustomError(skychain, "AccessControlUnauthorizedAccount")
        .withArgs(manufacturer.address, await skychain.ISSUER_ROLE());
    });

    it("rejects an unknown part", async function () {
      const { skychain, issuer } = await loadFixture(registeredFixture);
      const unknown = await skychain.getPartId("PN-0000", "SN-9999");
      await expect(skychain.connect(issuer).recordCertificate(unknown, ORIGINAL_HASH, CID))
        .to.be.revertedWithCustomError(skychain, "UnknownPart")
        .withArgs(unknown);
    });

    it("rejects a zero hash and an empty CID", async function () {
      const { skychain, issuer, partId } = await loadFixture(registeredFixture);
      await expect(skychain.connect(issuer).recordCertificate(partId, ethers.ZeroHash, CID))
        .to.be.revertedWithCustomError(skychain, "EmptyCertificateHash");
      await expect(skychain.connect(issuer).recordCertificate(partId, ORIGINAL_HASH, ""))
        .to.be.revertedWithCustomError(skychain, "EmptyCertificateCID");
    });

    it("lets the issuer replace an existing certificate", async function () {
      const { skychain, issuer, partId } = await loadFixture(certifiedFixture);
      await skychain.connect(issuer).recordCertificate(partId, TAMPERED_HASH, "new-cid");
      const part = await skychain.getPart(partId);
      expect(part.certificateHash).to.equal(TAMPERED_HASH);
      expect(part.certificateCID).to.equal("new-cid");
    });

    it("rejects a certificate for a retired part", async function () {
      const { skychain, issuer, repair, partId } = await loadFixture(repairHoldsFixture);
      await skychain.connect(repair).updateStatus(partId, Status.Retired);
      await expect(skychain.connect(issuer).recordCertificate(partId, ORIGINAL_HASH, CID))
        .to.be.revertedWithCustomError(skychain, "PartRetired")
        .withArgs(partId);
    });

    it("cancels a pending transfer", async function () {
      const { skychain, manufacturer, issuer, airline, partId } = await loadFixture(certifiedFixture);
      await skychain.connect(manufacturer).initiateTransfer(partId, airline.address);
      await expect(skychain.connect(issuer).recordCertificate(partId, TAMPERED_HASH, "new-cid"))
        .to.emit(skychain, "TransferCancelled")
        .withArgs(partId, airline.address);
      expect(await skychain.pendingRecipient(partId)).to.equal(ethers.ZeroAddress);
      await expect(skychain.connect(airline).acceptTransfer(partId)).to.be.revertedWithCustomError(skychain, "NotPendingRecipient");
    });
  });

  // verifyCertificate
  describe("verifyCertificate (one-byte tamper test)", function () {
    it("returns true for the recorded hash", async function () {
      const { skychain, partId } = await loadFixture(certifiedFixture);
      expect(await skychain.verifyCertificate(partId, ORIGINAL_HASH)).to.equal(true);
    });

    it("returns false for the tampered file's hash", async function () {
      const { skychain, partId } = await loadFixture(certifiedFixture);
      expect(await skychain.verifyCertificate(partId, TAMPERED_HASH)).to.equal(false);
    });

    it("returns false for a part with no certificate, even for the zero hash", async function () {
      const { skychain, partId } = await loadFixture(registeredFixture);
      expect(await skychain.verifyCertificate(partId, ORIGINAL_HASH)).to.equal(false);
      expect(await skychain.verifyCertificate(partId, ethers.ZeroHash)).to.equal(false);
    });

    it("reverts for an unknown part", async function () {
      const { skychain } = await loadFixture(registeredFixture);
      const unknown = await skychain.getPartId("PN-0000", "SN-9999");
      await expect(skychain.verifyCertificate(unknown, ORIGINAL_HASH)).to.be.revertedWithCustomError(skychain, "UnknownPart");
    });

    it("can be called by anyone (no role needed)", async function () {
      const { skychain, stranger, partId } = await loadFixture(certifiedFixture);
      expect(await skychain.connect(stranger).verifyCertificate(partId, ORIGINAL_HASH)).to.equal(true);
    });
  });

  // custody flow
  describe("custody transfer", function () {
    it("initiateTransfer records the recipient and emits TransferStarted, custody unchanged", async function () {
      const { skychain, manufacturer, airline, partId } = await loadFixture(certifiedFixture);
      await expect(skychain.connect(manufacturer).initiateTransfer(partId, airline.address))
        .to.emit(skychain, "TransferStarted")
        .withArgs(partId, manufacturer.address, airline.address);
      expect(await skychain.pendingRecipient(partId)).to.equal(airline.address);
      expect((await skychain.getPart(partId)).custodian).to.equal(manufacturer.address);
    });

    it("acceptTransfer moves custody, clears the pending recipient and keeps the manufacturer", async function () {
      const { skychain, manufacturer, airline, partId } = await loadFixture(certifiedFixture);
      await skychain.connect(manufacturer).initiateTransfer(partId, airline.address);
      await expect(skychain.connect(airline).acceptTransfer(partId))
        .to.emit(skychain, "TransferAccepted")
        .withArgs(partId, manufacturer.address, airline.address);
      const part = await skychain.getPart(partId);
      expect(part.custodian).to.equal(airline.address);
      expect(part.manufacturer).to.equal(manufacturer.address);
      expect(await skychain.pendingRecipient(partId)).to.equal(ethers.ZeroAddress);
    });

    it("rejects initiateTransfer from someone who is not the custodian (including a former custodian)", async function () {
      const { skychain, manufacturer, repair, stranger, partId } = await loadFixture(repairHoldsFixture);
      await expect(skychain.connect(manufacturer).initiateTransfer(partId, stranger.address))
        .to.be.revertedWithCustomError(skychain, "NotCurrentCustodian")
        .withArgs(partId, manufacturer.address);
      await expect(skychain.connect(stranger).initiateTransfer(partId, repair.address))
        .to.be.revertedWithCustomError(skychain, "NotCurrentCustodian");
    });

    it("rejects a zero-address recipient and a transfer to oneself", async function () {
      const { skychain, manufacturer, partId } = await loadFixture(certifiedFixture);
      await expect(skychain.connect(manufacturer).initiateTransfer(partId, ethers.ZeroAddress))
        .to.be.revertedWithCustomError(skychain, "InvalidRecipient");
      await expect(skychain.connect(manufacturer).initiateTransfer(partId, manufacturer.address))
        .to.be.revertedWithCustomError(skychain, "InvalidRecipient");
    });

    it("rejects a second transfer while one is pending", async function () {
      const { skychain, manufacturer, airline, stranger, partId } = await loadFixture(certifiedFixture);
      await skychain.connect(manufacturer).initiateTransfer(partId, airline.address);
      await expect(skychain.connect(manufacturer).initiateTransfer(partId, stranger.address))
        .to.be.revertedWithCustomError(skychain, "TransferAlreadyPending")
        .withArgs(partId);
    });

    it("rejects acceptTransfer from anyone except the named recipient", async function () {
      const { skychain, manufacturer, airline, stranger, partId } = await loadFixture(certifiedFixture);
      await skychain.connect(manufacturer).initiateTransfer(partId, airline.address);
      await expect(skychain.connect(stranger).acceptTransfer(partId))
        .to.be.revertedWithCustomError(skychain, "NotPendingRecipient")
        .withArgs(partId, stranger.address);
      await expect(skychain.connect(manufacturer).acceptTransfer(partId))
        .to.be.revertedWithCustomError(skychain, "NotPendingRecipient");
    });

    it("rejects acceptTransfer when nothing is pending", async function () {
      const { skychain, airline, partId } = await loadFixture(certifiedFixture);
      await expect(skychain.connect(airline).acceptTransfer(partId)).to.be.revertedWithCustomError(skychain, "NotPendingRecipient");
    });

    it("rejects accepting the same transfer twice", async function () {
      const { skychain, manufacturer, airline, partId } = await loadFixture(certifiedFixture);
      await skychain.connect(manufacturer).initiateTransfer(partId, airline.address);
      await skychain.connect(airline).acceptTransfer(partId);
      await expect(skychain.connect(airline).acceptTransfer(partId)).to.be.revertedWithCustomError(skychain, "NotPendingRecipient");
    });

    it("cancelTransfer clears the pending recipient and emits TransferCancelled", async function () {
      const { skychain, manufacturer, airline, partId } = await loadFixture(certifiedFixture);
      await skychain.connect(manufacturer).initiateTransfer(partId, airline.address);
      await expect(skychain.connect(manufacturer).cancelTransfer(partId))
        .to.emit(skychain, "TransferCancelled")
        .withArgs(partId, airline.address);
      expect(await skychain.pendingRecipient(partId)).to.equal(ethers.ZeroAddress);
      await expect(skychain.connect(airline).acceptTransfer(partId)).to.be.revertedWithCustomError(skychain, "NotPendingRecipient");
    });

    it("cancelTransfer rejects non-custodians and a missing pending transfer", async function () {
      const { skychain, manufacturer, airline, partId } = await loadFixture(certifiedFixture);
      await expect(skychain.connect(manufacturer).cancelTransfer(partId))
        .to.be.revertedWithCustomError(skychain, "NoPendingTransfer")
        .withArgs(partId);
      await skychain.connect(manufacturer).initiateTransfer(partId, airline.address);
      await expect(skychain.connect(airline).cancelTransfer(partId)).to.be.revertedWithCustomError(skychain, "NotCurrentCustodian");
    });

    it("lets the new custodian pass the part on again (multi-hop chain of custody)", async function () {
      const { skychain, manufacturer, airline, repair, partId } = await loadFixture(certifiedFixture);
      await skychain.connect(manufacturer).initiateTransfer(partId, airline.address);
      await skychain.connect(airline).acceptTransfer(partId);
      await skychain.connect(airline).initiateTransfer(partId, repair.address);
      await skychain.connect(repair).acceptTransfer(partId);
      expect((await skychain.getPart(partId)).custodian).to.equal(repair.address);
    });
  });

  // updateStatus
  describe("updateStatus", function () {
    it("lets the repair station that holds the part change status and emits StatusUpdated", async function () {
      const { skychain, repair, partId } = await loadFixture(repairHoldsFixture);
      await expect(skychain.connect(repair).updateStatus(partId, Status.Serviceable))
        .to.emit(skychain, "StatusUpdated")
        .withArgs(partId, repair.address, Status.Registered, Status.Serviceable);
      expect((await skychain.getPart(partId)).status).to.equal(Status.Serviceable);
    });

    it("rejects callers without REPAIR_STATION_ROLE", async function () {
      const { skychain, manufacturer, partId } = await loadFixture(registeredFixture);
      await expect(skychain.connect(manufacturer).updateStatus(partId, Status.Serviceable))
        .to.be.revertedWithCustomError(skychain, "AccessControlUnauthorizedAccount")
        .withArgs(manufacturer.address, await skychain.REPAIR_STATION_ROLE());
    });

    it("rejects a repair station that does not hold the part", async function () {
      const { skychain, repair, partId } = await loadFixture(certifiedFixture);
      await expect(skychain.connect(repair).updateStatus(partId, Status.Serviceable))
        .to.be.revertedWithCustomError(skychain, "NotCurrentCustodian")
        .withArgs(partId, repair.address);
    });

    it("rejects going back to Registered and re-setting the same status", async function () {
      const { skychain, repair, partId } = await loadFixture(repairHoldsFixture);
      await expect(skychain.connect(repair).updateStatus(partId, Status.Registered))
        .to.be.revertedWithCustomError(skychain, "InvalidStatusChange")
        .withArgs(Status.Registered, Status.Registered);
      await skychain.connect(repair).updateStatus(partId, Status.UnderRepair);
      await expect(skychain.connect(repair).updateStatus(partId, Status.UnderRepair))
        .to.be.revertedWithCustomError(skychain, "InvalidStatusChange")
        .withArgs(Status.UnderRepair, Status.UnderRepair);
      await expect(skychain.connect(repair).updateStatus(partId, Status.Registered))
        .to.be.revertedWithCustomError(skychain, "InvalidStatusChange");
    });

    it("allows Serviceable <-> UnderRepair changes", async function () {
      const { skychain, repair, partId } = await loadFixture(repairHoldsFixture);
      await skychain.connect(repair).updateStatus(partId, Status.UnderRepair);
      await skychain.connect(repair).updateStatus(partId, Status.Serviceable);
      expect((await skychain.getPart(partId)).status).to.equal(Status.Serviceable);
    });

    it("Retired is final: no status change or transfer afterwards", async function () {
      const { skychain, repair, airline, partId } = await loadFixture(repairHoldsFixture);
      await skychain.connect(repair).updateStatus(partId, Status.Retired);
      await expect(skychain.connect(repair).updateStatus(partId, Status.Serviceable))
        .to.be.revertedWithCustomError(skychain, "PartRetired");
      await expect(skychain.connect(repair).initiateTransfer(partId, airline.address))
        .to.be.revertedWithCustomError(skychain, "PartRetired");
    });

    it("rejects an unknown part", async function () {
      const { skychain, repair } = await loadFixture(repairHoldsFixture);
      const unknown = await skychain.getPartId("PN-0000", "SN-9999");
      await expect(skychain.connect(repair).updateStatus(unknown, Status.Serviceable))
        .to.be.revertedWithCustomError(skychain, "UnknownPart");
    });

    it("cancels a pending transfer so the recipient must agree to the changed record", async function () {
      const { skychain, repair, airline, partId } = await loadFixture(repairHoldsFixture);
      await skychain.connect(repair).initiateTransfer(partId, airline.address);
      await expect(skychain.connect(repair).updateStatus(partId, Status.Serviceable))
        .to.emit(skychain, "TransferCancelled")
        .withArgs(partId, airline.address);
      expect(await skychain.pendingRecipient(partId)).to.equal(ethers.ZeroAddress);
    });

    it("a revoked repair station can no longer update status", async function () {
      const { skychain, admin, repair, partId } = await loadFixture(repairHoldsFixture);
      await skychain.connect(admin).revokeRole(await skychain.REPAIR_STATION_ROLE(), repair.address);
      await expect(skychain.connect(repair).updateStatus(partId, Status.Serviceable))
        .to.be.revertedWithCustomError(skychain, "AccessControlUnauthorizedAccount");
    });
  });

  // reads
  describe("reads", function () {
    it("getPart and verifyCertificate revert with UnknownPart for an unregistered id", async function () {
      const { skychain } = await loadFixture(deployFixture);
      const unknown = await skychain.getPartId("PN-0000", "SN-9999");
      expect(await skychain.partExists(unknown)).to.equal(false);
      await expect(skychain.getPart(unknown)).to.be.revertedWithCustomError(skychain, "UnknownPart").withArgs(unknown);
    });

    it("keeps separate records for separate parts", async function () {
      const { skychain, manufacturer, issuer } = await loadFixture(registeredFixture);
      await skychain.connect(manufacturer).registerPart(PART_NUMBER, "SN-0002");
      const id1 = await skychain.getPartId(PART_NUMBER, SERIAL);
      const id2 = await skychain.getPartId(PART_NUMBER, "SN-0002");
      await skychain.connect(issuer).recordCertificate(id1, ORIGINAL_HASH, CID);
      expect(await skychain.verifyCertificate(id1, ORIGINAL_HASH)).to.equal(true);
      expect(await skychain.verifyCertificate(id2, ORIGINAL_HASH)).to.equal(false);
    });
  });


  describe("end-to-end scenario (interim demo flow)", function () {
    it("register -> certify -> verify -> transfer -> repair status, with the full event trail", async function () {
      const { skychain, manufacturer, issuer, repair, partId } = await loadFixture(deployFixture);
      await skychain.connect(manufacturer).registerPart(PART_NUMBER, SERIAL);
      await skychain.connect(issuer).recordCertificate(partId, ORIGINAL_HASH, CID);
      expect(await skychain.verifyCertificate(partId, ORIGINAL_HASH)).to.equal(true);
      expect(await skychain.verifyCertificate(partId, TAMPERED_HASH)).to.equal(false);
      await skychain.connect(manufacturer).initiateTransfer(partId, repair.address);
      await skychain.connect(repair).acceptTransfer(partId);
      await skychain.connect(repair).updateStatus(partId, Status.Serviceable);

      const part = await skychain.getPart(partId);
      expect(part.custodian).to.equal(repair.address);
      expect(part.status).to.equal(Status.Serviceable);

      const names = [];
      for (const ev of ["PartRegistered", "CertificateRecorded", "TransferStarted", "TransferAccepted", "StatusUpdated"]) {
        const logs = await skychain.queryFilter(skychain.filters[ev](partId));
        names.push(`${ev}:${logs.length}`);
      }
      expect(names).to.deep.equal(["PartRegistered:1", "CertificateRecorded:1", "TransferStarted:1", "TransferAccepted:1", "StatusUpdated:1"]);
    });
  });
});
