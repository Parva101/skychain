// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ISkyChain} from "./ISkyChain.sol";

contract SkyChain is AccessControl, ISkyChain {
    bytes32 public constant MANUFACTURER_ROLE = keccak256("MANUFACTURER_ROLE");
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");
    bytes32 public constant REPAIR_STATION_ROLE = keccak256("REPAIR_STATION_ROLE");

    uint256 public constant MAX_IDENTIFIER_LENGTH = 64;

    mapping(bytes32 => Part) private parts;

    mapping(bytes32 => address) public override pendingRecipient;

    constructor(address admin) {
        if (admin == address(0)) revert ZeroAdmin();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    function registerPart(string calldata partNumber, string calldata serialNumber)
        external override onlyRole(MANUFACTURER_ROLE) returns (bytes32 partId)
    {
        _validateIdentifier(partNumber);
        _validateIdentifier(serialNumber);
        partId = getPartId(partNumber, serialNumber);
        if (parts[partId].manufacturer != address(0)) revert PartAlreadyRegistered(partId);

        parts[partId] = Part({
            partNumber: partNumber,
            serialNumber: serialNumber,
            manufacturer: msg.sender,
            custodian: msg.sender,
            certificateHash: bytes32(0),
            certificateCID: "",
            status: PartStatus.Registered,
            registeredAt: block.timestamp
        });
        emit PartRegistered(partId, msg.sender, partNumber, serialNumber);
    }

    function recordCertificate(bytes32 partId, bytes32 certificateHash, string calldata certificateCID)
        external override onlyRole(ISSUER_ROLE)
    {
        Part storage part = _existingPart(partId);
        if (part.status == PartStatus.Retired) revert PartRetired(partId);
        if (certificateHash == bytes32(0)) revert EmptyCertificateHash();
        if (bytes(certificateCID).length == 0) revert EmptyCertificateCID();

        _clearTransfer(partId);
        part.certificateHash = certificateHash;
        part.certificateCID = certificateCID;
        emit CertificateRecorded(partId, msg.sender, certificateHash, certificateCID);
    }

    function updateStatus(bytes32 partId, PartStatus newStatus) external override onlyRole(REPAIR_STATION_ROLE) {
        Part storage part = _existingPart(partId);
        if (msg.sender != part.custodian) revert NotCurrentCustodian(partId, msg.sender);
        if (part.status == PartStatus.Retired) revert PartRetired(partId);
        if (newStatus == PartStatus.Registered || newStatus == part.status) {
            revert InvalidStatusChange(part.status, newStatus);
        }

        PartStatus previousStatus = part.status;
        _clearTransfer(partId);
        part.status = newStatus;
        emit StatusUpdated(partId, msg.sender, previousStatus, newStatus);
    }

    function initiateTransfer(bytes32 partId, address recipient) external override {
        Part storage part = _existingPart(partId);
        if (msg.sender != part.custodian) revert NotCurrentCustodian(partId, msg.sender);
        if (part.status == PartStatus.Retired) revert PartRetired(partId);
        if (recipient == address(0) || recipient == msg.sender) revert InvalidRecipient(recipient);
        if (pendingRecipient[partId] != address(0)) revert TransferAlreadyPending(partId);

        pendingRecipient[partId] = recipient;
        emit TransferStarted(partId, msg.sender, recipient);
    }

    function acceptTransfer(bytes32 partId) external override {
        Part storage part = _existingPart(partId);
        if (msg.sender != pendingRecipient[partId]) revert NotPendingRecipient(partId, msg.sender);
        if (part.status == PartStatus.Retired) revert PartRetired(partId);

        address previousCustodian = part.custodian;
        delete pendingRecipient[partId];
        part.custodian = msg.sender;
        emit TransferAccepted(partId, previousCustodian, msg.sender);
    }

    function cancelTransfer(bytes32 partId) external override {
        Part storage part = _existingPart(partId);
        if (msg.sender != part.custodian) revert NotCurrentCustodian(partId, msg.sender);
        if (pendingRecipient[partId] == address(0)) revert NoPendingTransfer(partId);
        _clearTransfer(partId);
    }

    function getPartId(string calldata partNumber, string calldata serialNumber) public pure override returns (bytes32) {
        return keccak256(abi.encode(partNumber, serialNumber));
    }

    function getPart(bytes32 partId) external view override returns (Part memory) {
        return _existingPart(partId);
    }

    function partExists(bytes32 partId) external view override returns (bool) {
        return parts[partId].manufacturer != address(0);
    }

    function verifyCertificate(bytes32 partId, bytes32 candidateHash) external view override returns (bool) {
        Part storage part = _existingPart(partId);
        return candidateHash != bytes32(0) && part.certificateHash == candidateHash;
    }

    function _validateIdentifier(string calldata value) private pure {
        uint256 length = bytes(value).length;
        if (length == 0) revert EmptyIdentifier();
        if (length > MAX_IDENTIFIER_LENGTH) revert IdentifierTooLong(length, MAX_IDENTIFIER_LENGTH);
    }

    function _existingPart(bytes32 partId) private view returns (Part storage part) {
        part = parts[partId];
        if (part.manufacturer == address(0)) revert UnknownPart(partId);
    }

    function _clearTransfer(bytes32 partId) private {
        address recipient = pendingRecipient[partId];
        if (recipient != address(0)) {
            delete pendingRecipient[partId];
            emit TransferCancelled(partId, recipient);
        }
    }
}