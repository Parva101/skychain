// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

// Public interface 
interface ISkyChain {
    enum PartStatus { Registered, Serviceable, UnderRepair, Retired }

    // on-chain record kept for each part
    struct Part {
        string partNumber;
        string serialNumber;
        address manufacturer;
        address custodian;
        bytes32 certificateHash;
        string certificateCID;
        PartStatus status;
        uint256 registeredAt;
    }

    // events
    event PartRegistered(bytes32 indexed partId, address indexed manufacturer, string partNumber, string serialNumber);
    event CertificateRecorded(bytes32 indexed partId, address indexed issuer, bytes32 certificateHash, string certificateCID);
    event StatusUpdated(bytes32 indexed partId, address indexed repairStation, PartStatus previousStatus, PartStatus newStatus);
    event TransferStarted(bytes32 indexed partId, address indexed from, address indexed to);
    event TransferAccepted(bytes32 indexed partId, address indexed from, address indexed to);
    event TransferCancelled(bytes32 indexed partId, address indexed recipient);

    // custom errors just in case
    error ZeroAdmin();
    error EmptyIdentifier();
    error IdentifierTooLong(uint256 length, uint256 maxLength);
    error PartAlreadyRegistered(bytes32 partId);
    error UnknownPart(bytes32 partId);
    error PartRetired(bytes32 partId);
    error NotCurrentCustodian(bytes32 partId, address caller);
    error NotPendingRecipient(bytes32 partId, address caller);
    error InvalidRecipient(address recipient);
    error TransferAlreadyPending(bytes32 partId);
    error NoPendingTransfer(bytes32 partId);
    error EmptyCertificateHash();
    error EmptyCertificateCID();
    error InvalidStatusChange(PartStatus current, PartStatus requested);

    //  unique ID derivation
    function getPartId(string calldata partNumber, string calldata serialNumber) external pure returns (bytes32);

    // new part registration
    function registerPart(string calldata partNumber, string calldata serialNumber) external returns (bytes32 partId);

    // recordsor replaces a part's certificate hash and CID
    function recordCertificate(bytes32 partId, bytes32 certificateHash, string calldata certificateCID) external;

    // change the part's status

    function updateStatus(bytes32 partId, PartStatus newStatus) external;

    // Steps of a custody transfer
    function initiateTransfer(bytes32 partId, address recipient) external;
    function acceptTransfer(bytes32 partId) external;

    // pending custody transfer
    function cancelTransfer(bytes32 partId) external;

    //the full record of a registered part
    function getPart(bytes32 partId) external view returns (Part memory);

    // part ID has been registered = True
    function partExists(bytes32 partId) external view returns (bool);

    // address 
    function pendingRecipient(bytes32 partId) external view returns (address);

    // this is true in case the candidate hash matches the part's recorded certificate hash
    function verifyCertificate(bytes32 partId, bytes32 candidateHash) external view returns (bool);
}