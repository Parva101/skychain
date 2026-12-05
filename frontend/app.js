// skychain web app this connects the MetaMask to the SkyChain contract through ethers.js.
"use strict";
(() => {
  const { ethers } = window;
  const CFG = window.SKYCHAIN_CONFIG;

  const STATUS = ["Registered", "Serviceable", "UnderRepair", "Retired"];

  const ABI = [
    "function DEFAULT_ADMIN_ROLE() view returns (bytes32)",
    "function MANUFACTURER_ROLE() view returns (bytes32)",
    "function ISSUER_ROLE() view returns (bytes32)",
    "function REPAIR_STATION_ROLE() view returns (bytes32)",
    "function hasRole(bytes32 role, address account) view returns (bool)",
    "function grantRole(bytes32 role, address account)",
    "function revokeRole(bytes32 role, address account)",
    "event RoleGranted(bytes32 indexed role, address indexed account, address indexed sender)",
    "event RoleRevoked(bytes32 indexed role, address indexed account, address indexed sender)",
    "function getPartId(string partNumber, string serialNumber) pure returns (bytes32)",
    "function registerPart(string partNumber, string serialNumber) returns (bytes32 partId)",
    "function recordCertificate(bytes32 partId, bytes32 certificateHash, string certificateCID)",
    "function updateStatus(bytes32 partId, uint8 newStatus)",
    "function initiateTransfer(bytes32 partId, address recipient)",
    "function acceptTransfer(bytes32 partId)",
    "function cancelTransfer(bytes32 partId)",
    "function getPart(bytes32 partId) view returns (tuple(string partNumber, string serialNumber, address manufacturer, address custodian, bytes32 certificateHash, string certificateCID, uint8 status, uint256 registeredAt))",
    "function partExists(bytes32 partId) view returns (bool)",
    "function pendingRecipient(bytes32 partId) view returns (address)",
    "function verifyCertificate(bytes32 partId, bytes32 candidateHash) view returns (bool)",
    "event PartRegistered(bytes32 indexed partId, address indexed manufacturer, string partNumber, string serialNumber)",
    "event CertificateRecorded(bytes32 indexed partId, address indexed issuer, bytes32 certificateHash, string certificateCID)",
    "event StatusUpdated(bytes32 indexed partId, address indexed repairStation, uint8 previousStatus, uint8 newStatus)",
    "event TransferStarted(bytes32 indexed partId, address indexed from, address indexed to)",
    "event TransferAccepted(bytes32 indexed partId, address indexed from, address indexed to)",
    "event TransferCancelled(bytes32 indexed partId, address indexed recipient)",
    "error AccessControlUnauthorizedAccount(address account, bytes32 neededRole)",
    "error ZeroAdmin()",
    "error EmptyIdentifier()",
    "error IdentifierTooLong(uint256 length, uint256 maxLength)",
    "error PartAlreadyRegistered(bytes32 partId)",
    "error UnknownPart(bytes32 partId)",
    "error PartRetired(bytes32 partId)",
    "error NotCurrentCustodian(bytes32 partId, address caller)",
    "error NotPendingRecipient(bytes32 partId, address caller)",
    "error InvalidRecipient(address recipient)",
    "error TransferAlreadyPending(bytes32 partId)",
    "error NoPendingTransfer(bytes32 partId)",
    "error EmptyCertificateHash()",
    "error EmptyCertificateCID()",
    "error InvalidStatusChange(uint8 current, uint8 requested)",
  ];
  const iface = new ethers.Interface(ABI);

  const ROLE_IDS = {
    DEFAULT_ADMIN_ROLE: ethers.ZeroHash,
    MANUFACTURER_ROLE: ethers.id("MANUFACTURER_ROLE"),
    ISSUER_ROLE: ethers.id("ISSUER_ROLE"),
    REPAIR_STATION_ROLE: ethers.id("REPAIR_STATION_ROLE"),
  };
  const ROLE_LABEL = {
    DEFAULT_ADMIN_ROLE: "Admin",
    MANUFACTURER_ROLE: "Manufacturer",
    ISSUER_ROLE: "Certificate issuer",
    REPAIR_STATION_ROLE: "Repair station",
  };
  const roleNameById = (id) => Object.keys(ROLE_IDS).find((k) => ROLE_IDS[k] === id);
  const isLocalChain = CFG.chainId === 31337;

  const state = {
    browser: null,
    signer: null,
    account: null,
    chainOk: false,
    roles: {},
    codeOk: false,
    busy: false,
    part: null,
  };
  let fallbackProvider = null;

  const $ = (id) => document.getElementById(id);

  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === false || v == null) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return n;
  }
  const show = (node, on) => node.classList.toggle("hidden", !on);
  const short = (s, a = 6, b = 4) => (s && s.length > a + b + 2 ? `${s.slice(0, a)}…${s.slice(-b)}` : s);
  const sameAddr = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  const isZeroHash = (h) => h === ethers.ZeroHash;
  const fmtTime = (ts) => new Date(Number(ts) * 1000).toLocaleString();

  function toast(msg, kind = "") {
    const t = el("div", { class: `toast ${kind}`, text: msg });
    $("toasts").append(t);
    setTimeout(() => t.remove(), kind === "err" ? 12000 : 7000);
  }

  function labelFor(addr) {
    const known = CFG.accountLabels && CFG.accountLabels[addr.toLowerCase()];
    const me = sameAddr(addr, state.account);
    if (known && me) return `${known} (you)`;
    if (known) return known;
    if (me) return "You";
    return null;
  }
  function addrNode(addr) {
    if (!addr || addr === ethers.ZeroAddress) return el("span", { class: "hint", text: "none" });
    const label = labelFor(addr);
    return el("span", { title: addr }, label ? `${label} ` : "", el("span", { class: "mono", text: short(addr, 6, 4) }));
  }
  function txLink(hash) {
    return CFG.explorerUrl
      ? el("a", { href: `${CFG.explorerUrl}/tx/${hash}`, target: "_blank", rel: "noopener", text: short(hash, 10, 6) })
      : el("span", { class: "mono", title: hash, text: short(hash, 10, 6) });
  }
  const partIdOf = (pn, sn) => ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["string", "string"], [pn, sn]));

  async function sha256Hex(bytes) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return "0x" + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  async function readFileBytes(file) {
    return new Uint8Array(await file.arrayBuffer());
  }

  function decodeRevert(e) {
    const name = e?.revert?.name || e?.errorName;
    const args = e?.revert?.args || e?.errorArgs;
    if (name) return { name, args: args || [] };
    const candidates = [e?.data, e?.info?.error?.data?.data, e?.info?.error?.data, e?.error?.data];
    for (const data of candidates) {
      if (typeof data === "string" && data.startsWith("0x") && data.length >= 10) {
        try {
          const parsed = iface.parseError(data);
          if (parsed) return { name: parsed.name, args: [...parsed.args] };
        } catch (_) { }
      }
    }
    return null;
  }

  function friendly(e) {
    if (e?.code === "ACTION_REJECTED" || e?.info?.error?.code === 4001) return "You rejected the request in MetaMask.";
    const r = decodeRevert(e);
    if (r) {
      const a = r.args;
      switch (r.name) {
        case "AccessControlUnauthorizedAccount":
          return `This wallet does not have the "${ROLE_LABEL[roleNameById(a[1])] || "required"}" role.`;
        case "EmptyIdentifier": return "Part number and serial number cannot be empty.";
        case "IdentifierTooLong": return "Part number and serial number can be at most 64 characters.";
        case "PartAlreadyRegistered": return "A part with that part number and serial number is already registered.";
        case "UnknownPart": return "No part is registered with that part number and serial number.";
        case "PartRetired": return "This part is retired. No further changes are allowed.";
        case "NotCurrentCustodian": return "Only the part's current custodian can do that.";
        case "NotPendingRecipient": return "This wallet is not the nominated recipient for this part.";
        case "InvalidRecipient": return "The recipient must be a valid wallet address other than your own.";
        case "TransferAlreadyPending": return "A transfer is already pending for this part. Cancel it first.";
        case "NoPendingTransfer": return "There is no pending transfer to cancel.";
        case "EmptyCertificateHash": return "The certificate hash is empty.";
        case "EmptyCertificateCID": return "The certificate CID is empty.";
        case "InvalidStatusChange": return "That status change is not allowed (same status, or back to Registered).";
        default: return `Rejected by the contract: ${r.name}`;
      }
    }
    return e?.shortMessage || e?.message || String(e);
  }

  const newBrowserProvider = () => new ethers.BrowserProvider(window.ethereum, undefined, { cacheTimeout: -1 });

  function readProvider() {
    if (state.browser && state.chainOk) return state.browser;
    if (!fallbackProvider) {
      fallbackProvider = new ethers.JsonRpcProvider(CFG.rpcUrl, CFG.chainId, {
        staticNetwork: ethers.Network.from(CFG.chainId),
        batchMaxCount: 1,
        cacheTimeout: -1,
      });
    }
    return fallbackProvider;
  }
  const hasContract = () => !!CFG.contractAddress && state.codeOk;
  const reader = () => new ethers.Contract(CFG.contractAddress, ABI, readProvider());
  const writer = () => new ethers.Contract(CFG.contractAddress, ABI, state.signer);

  async function getLogs(contract, filter, fromBlock = CFG.deployBlock || 0) {
    const provider = contract.runner.provider || contract.runner;
    const latest = await provider.getBlockNumber();
    let step = isLocalChain ? latest + 1 : 3000;
    const out = [];
    let from = fromBlock;
    while (from <= latest) {
      const to = Math.min(latest, from + step - 1);
      try {
        out.push(...(await contract.queryFilter(filter, from, to)));
        from = to + 1;
      } catch (err) {
        if (step <= 200) throw err;
        step = Math.max(200, Math.floor(step / 4));
      }
    }
    return out;
  }
  const blockTimes = new Map();
  async function timeOfBlock(n) {
    if (!blockTimes.has(n)) blockTimes.set(n, (await readProvider().getBlock(n)).timestamp);
    return blockTimes.get(n);
  }

  //  wallet,  network
  async function connect() {
    if (!window.ethereum) {
      toast("MetaMask was not found in this browser. Install the extension and reload.", "err");
      return;
    }
    try {
      state.browser = newBrowserProvider();
      await state.browser.send("eth_requestAccounts", []);
      await syncWallet();
    } catch (e) {
      toast(`Could not connect: ${friendly(e)}`, "err");
    }
  }

  async function syncWallet() {
    state.account = null; state.signer = null; state.chainOk = false; state.roles = {};
    if (state.browser) {
      try {
        const accounts = await state.browser.send("eth_accounts", []);
        const net = await state.browser.getNetwork();
        state.chainOk = Number(net.chainId) === CFG.chainId;
        if (accounts.length) {
          state.account = ethers.getAddress(accounts[0]);
          state.signer = await state.browser.getSigner(accounts[0]);
        }
      } catch (e) {
        console.error(e);
      }
    }
    await loadMyRoles();
    renderHeader();
    renderBanner();
    if (state.part) await showPart(state.part.id, { quiet: true });
    await Promise.all([refreshParts(), refreshRoles()]);
  }

  async function loadMyRoles() {
    state.roles = {};
    if (!state.account || !hasContract()) return;
    try {
      const c = reader();
      const entries = await Promise.all(
        Object.entries(ROLE_IDS).map(async ([name, id]) => [name, await c.hasRole(id, state.account)])
      );
      state.roles = Object.fromEntries(entries);
    } catch (e) {
      console.error(e);
    }
  }

  async function switchNetwork() {
    const chainIdHex = "0x" + CFG.chainId.toString(16);
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainIdHex }] });
    } catch (e) {
      if (e?.code === 4902 || e?.data?.originalError?.code === 4902 || /unrecognized chain/i.test(e?.message || "")) {
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [{
            chainId: chainIdHex,
            chainName: CFG.chainName,
            rpcUrls: [CFG.rpcUrl],
            nativeCurrency: { name: CFG.currencySymbol, symbol: CFG.currencySymbol, decimals: 18 },
            blockExplorerUrls: CFG.explorerUrl ? [CFG.explorerUrl] : undefined,
          }],
        });
      } else {
        toast(`Could not switch network: ${friendly(e)}`, "err");
      }
    }
  }

  function renderHeader() {
    const pill = $("networkPill");
    pill.className = "pill";
    if (!state.account) {
      pill.textContent = `${CFG.chainName} · read-only`;
      pill.classList.add("muted");
    } else if (state.chainOk) {
      pill.textContent = `${CFG.chainName} · chain ${CFG.chainId}`;
      pill.classList.add("ok");
    } else {
      pill.textContent = "Wrong network";
      pill.classList.add("bad");
    }
    show($("accountBox"), !!state.account);
    $("connectBtn").textContent = state.account ? "Reconnect" : "Connect MetaMask";
    if (state.account) {
      const label = labelFor(state.account);
      $("accountLabel").textContent = `${label ? label.replace(/ \(you\)$/, "") + " · " : ""}${short(state.account, 6, 4)}`;
      $("accountLabel").title = state.account;
      const chips = $("roleChips");
      chips.replaceChildren();
      const active = Object.keys(ROLE_IDS).filter((r) => state.roles[r]);
      if (!active.length) chips.append(el("span", { class: "chip none", text: "no role" }));
      active.forEach((r) => chips.append(el("span", { class: "chip", text: ROLE_LABEL[r] })));
    }
  }

  function renderBanner() {
    const b = $("banner");
    b.replaceChildren();
    b.className = "banner hidden";
    const say = (msg, bad, button) => {
      b.className = `banner${bad ? " bad" : ""}`;
      b.append(el("span", { text: msg }));
      if (button) b.append(button);
    };
    if (!CFG.contractAddress) {
      say("No contract address is configured yet. Start a local node (npm run node), then run npm run deploy:local and reload this page.", true);
    } else if (!state.codeOk) {
      say(`No SkyChain contract was found at ${short(CFG.contractAddress, 8, 6)} on ${CFG.chainName} (${CFG.rpcUrl}). Is the node running? Re-run the deploy script and reload.`, true);
    } else if (state.account && !state.chainOk) {
      say(`Your wallet is on a different network. SkyChain is on ${CFG.chainName} (chain ${CFG.chainId}).`, false,
        el("button", { class: "primary", text: `Switch to ${CFG.chainName}`, onclick: async () => { await switchNetwork(); } }));
    } else if (!state.account) {
      say("Read-only mode: you can look up parts and verify certificates. Connect MetaMask to register parts or make changes.", false);
    }
  }

  // shared path for every transaction
  async function send(label, fn) {
    if (state.busy) return null;
    if (!state.account) { toast("Connect MetaMask first.", "err"); return null; }
    if (!state.chainOk) { toast(`Switch MetaMask to ${CFG.chainName} first.`, "err"); return null; }
    state.busy = true;
    document.body.classList.add("busy");
    try {
      toast(`${label}: confirm in MetaMask…`);
      const tx = await fn(writer());
      toast(`${label}: submitted, waiting for confirmation…`);
      const receipt = await tx.wait();
      toast(`${label}: confirmed in block ${receipt.blockNumber} (${receipt.gasUsed.toLocaleString("en-US")} gas)`, "ok");
      return receipt;
    } catch (e) {
      console.error(e);
      toast(`${label} failed: ${friendly(e)}`, "err");
      return null;
    } finally {
      state.busy = false;
      document.body.classList.remove("busy");
    }
  }

  async function afterWrite() {
    await loadMyRoles();
    renderHeader();
    await Promise.all([refreshParts(), refreshRoles()]);
    if (state.part) await showPart(state.part.id, { quiet: true });
  }

  // the list of parts, theur details and history
  function statusBadge(status) {
    return el("span", { class: `badge s${status}`, text: STATUS[status] });
  }

  async function refreshParts() {
    const tbody = $("partsTable").querySelector("tbody");
    tbody.replaceChildren();
    if (!hasContract()) { show($("partsEmpty"), false); return; }
    try {
      const c = reader();
      const logs = await getLogs(c, c.filters.PartRegistered());
      show($("partsEmpty"), logs.length === 0);
      const rows = await Promise.all(logs.map(async (log) => {
        const id = log.args.partId;
        const [rec, pending] = await Promise.all([c.getPart(id), c.pendingRecipient(id)]);
        return { id, rec, pending };
      }));
      for (const { id, rec, pending } of rows) {
        tbody.append(el("tr", { class: "clickable", "data-part": id, onclick: () => showPart(id) },
          el("td", { text: rec.partNumber }),
          el("td", { text: rec.serialNumber }),
          el("td", {}, statusBadge(Number(rec.status))),
          el("td", {}, addrNode(rec.custodian)),
          el("td", { text: isZeroHash(rec.certificateHash) ? "none" : "recorded" }),
          el("td", {}, pending === ethers.ZeroAddress ? "—" : el("span", {}, "to ", addrNode(pending)))));
      }
    } catch (e) {
      console.error(e);
      toast(`Could not load parts: ${friendly(e)}`, "err");
    }
  }

  async function lookup() {
    const pn = $("lookupPN").value.trim();
    const sn = $("lookupSN").value.trim();
    if (!pn || !sn) { toast("Enter both a part number and a serial number.", "err"); return; }
    if (!hasContract()) { toast("No contract available. See the banner above.", "err"); return; }
    const id = partIdOf(pn, sn);
    try {
      if (!(await reader().partExists(id))) {
        show($("partDetail"), false);
        toast(`No part registered with number "${pn}" and serial "${sn}".`, "err");
        return;
      }
      await showPart(id);
    } catch (e) {
      toast(`Lookup failed: ${friendly(e)}`, "err");
    }
  }

  async function showPart(id, { quiet = false } = {}) {
    try {
      const c = reader();
      const [rec, pending] = await Promise.all([c.getPart(id), c.pendingRecipient(id)]);
      state.part = { id, rec, pending };
      $("lookupPN").value = rec.partNumber; $("lookupSN").value = rec.serialNumber;
      $("certPN").value = rec.partNumber; $("certSN").value = rec.serialNumber;

      const status = Number(rec.status);
      const dd = (...kids) => el("dd", {}, ...kids);
      const cidNode = rec.certificateCID
        ? (rec.certificateCID.startsWith("MOCK-")
            ? el("span", { class: "mono", text: `${rec.certificateCID}  (mock: not on IPFS)` })
            : el("a", { href: ipfsUrl(rec.certificateCID), target: "_blank", rel: "noopener", class: "mono", text: rec.certificateCID }))
        : el("span", { class: "hint", text: "none" });
      $("detailFields").replaceChildren(
        el("dt", { text: "Part ID" }), dd(el("span", { class: "mono", text: id })),
        el("dt", { text: "Part number" }), dd(rec.partNumber),
        el("dt", { text: "Serial number" }), dd(rec.serialNumber),
        el("dt", { text: "Manufacturer" }), dd(addrNode(rec.manufacturer)),
        el("dt", { text: "Current custodian" }), dd(addrNode(rec.custodian)),
        el("dt", { text: "Pending transfer to" }), dd(addrNode(pending)),
        el("dt", { text: "Certificate hash (SHA-256)" }), dd(isZeroHash(rec.certificateHash) ? el("span", { class: "hint", text: "none recorded" }) : el("span", { class: "mono", text: rec.certificateHash })),
        el("dt", { text: "Certificate CID" }), dd(cidNode),
        el("dt", { text: "Registered at" }), dd(fmtTime(rec.registeredAt))
      );
      const badge = $("detailStatus");
      badge.className = `badge s${status}`;
      badge.textContent = STATUS[status];
      show($("partDetail"), true);
      renderActions();
      await renderHistory(id);
      if (!quiet) $("partDetail").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      console.error(e);
      toast(`Could not load part: ${friendly(e)}`, "err");
    }
  }

  function renderActions() {
    const p = state.part;
    if (!p) return;
    const me = state.account;
    const ready = !!me && state.chainOk;
    const status = Number(p.rec.status);
    const retired = status === 3;
    const isCustodian = ready && sameAddr(p.rec.custodian, me);
    const hasPending = p.pending !== ethers.ZeroAddress;
    const isRecipient = ready && hasPending && sameAddr(p.pending, me);

    const canStatus = isCustodian && state.roles.REPAIR_STATION_ROLE && !retired;
    const canTransfer = isCustodian && !retired && !hasPending;
    const canCancel = isCustodian && hasPending;
    const canAccept = isRecipient && !retired;
    show($("actStatus"), canStatus);
    show($("actTransfer"), canTransfer);
    show($("actCancel"), canCancel);
    show($("actAccept"), canAccept);

    const sel = $("statusSelect");
    sel.replaceChildren();
    [1, 2, 3].filter((s) => s !== status).forEach((s) =>
      sel.append(el("option", { value: String(s), text: s === 3 ? "Retired (final)" : STATUS[s] })));

    let note = "";
    if (!me) note = "Connect MetaMask to act on this part.";
    else if (!state.chainOk) note = `Switch MetaMask to ${CFG.chainName} to act on this part.`;
    else if (!(canStatus || canTransfer || canCancel || canAccept)) {
      note = retired ? "This part is retired, so nothing can change any more."
        : "Your wallet has no custody action available for this part right now. Only the current custodian can start a transfer, and only the named recipient can accept one.";
    }
    $("actionsNote").textContent = note;
    show($("actionsNote"), !!note);
  }

  async function renderHistory(id) {
    const list = $("history");
    list.replaceChildren(el("li", { class: "hint", text: "Loading history…" }));
    try {
      const c = reader();
      const names = ["PartRegistered", "CertificateRecorded", "StatusUpdated", "TransferStarted", "TransferAccepted", "TransferCancelled"];
      const logs = (await Promise.all(names.map((n) => getLogs(c, c.filters[n](id))))).flat()
        .sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
      const times = await Promise.all(logs.map((l) => timeOfBlock(l.blockNumber)));
      const items = logs.map((log, i) => {
        const a = log.args;
        let text;
        switch (log.fragment.name) {
          case "PartRegistered": text = ["Registered by ", addrNode(a.manufacturer)]; break;
          case "CertificateRecorded":
            text = ["Certificate recorded by ", addrNode(a.issuer), el("br"), el("span", { class: "mono", text: `hash ${short(a.certificateHash, 10, 8)} · CID ${a.certificateCID}` })];
            break;
          case "StatusUpdated": text = [addrNode(a.repairStation), ` changed status ${STATUS[Number(a.previousStatus)]} → ${STATUS[Number(a.newStatus)]}`]; break;
          case "TransferStarted": text = [addrNode(a.from), " offered custody to ", addrNode(a.to)]; break;
          case "TransferAccepted": text = [addrNode(a.to), " accepted custody from ", addrNode(a.from)]; break;
          case "TransferCancelled": text = ["Pending transfer to ", addrNode(a.recipient), " was cancelled"]; break;
          default: text = [log.fragment.name];
        }
        return el("li", {},
          el("div", { class: "when", text: `${fmtTime(times[i])} · block ${log.blockNumber}` }),
          el("div", {}, ...text),
          el("div", { class: "tx" }, "tx ", txLink(log.transactionHash)));
      });
      list.replaceChildren(...items);
    } catch (e) {
      console.error(e);
      list.replaceChildren(el("li", { class: "hint", text: `Could not load history: ${friendly(e)}` }));
    }
  }

  async function doUpdateStatus() {
    const p = state.part;
    const next = Number($("statusSelect").value);
    if (next === 3 && !confirm("Retiring a part is final: no further status, certificate or custody changes. Continue?")) return;
    if (await send("Update status", (c) => c.updateStatus(p.id, next))) await afterWrite();
  }
  async function doTransfer() {
    const to = $("recipientInput").value.trim();
    if (!ethers.isAddress(to)) { toast("Enter a valid wallet address (0x…) for the recipient.", "err"); return; }
    if (await send("Start transfer", (c) => c.initiateTransfer(state.part.id, to))) {
      $("recipientInput").value = "";
      await afterWrite();
    }
  }
  async function doCancel() {
    if (await send("Cancel transfer", (c) => c.cancelTransfer(state.part.id))) await afterWrite();
  }
  async function doAccept() {
    if (await send("Accept custody", (c) => c.acceptTransfer(state.part.id))) await afterWrite();
  }

  async function doRegister() {
    const pn = $("regPN").value.trim();
    const sn = $("regSN").value.trim();
    if (!pn || !sn) { toast("Enter both a part number and a serial number.", "err"); return; }
    if (pn.length > 64 || sn.length > 64) { toast("Each identifier can be at most 64 characters.", "err"); return; }
    const receipt = await send("Register part", (c) => c.registerPart(pn, sn));
    if (!receipt) return;
    const id = partIdOf(pn, sn);
    const res = $("registerResult");
    res.replaceChildren("Registered ", el("strong", { text: `${pn} / ${sn}` }), ". Part ID: ", el("span", { class: "mono", text: id }));
    show(res, true);
    $("regPN").value = ""; $("regSN").value = "";
    await afterWrite();
  }

  // IPFS storage
  function ipfsSettings() {
    return {
      mode: localStorage.getItem("sc_ipfs_mode") || "mock",
      gateway: localStorage.getItem("sc_ipfs_gateway") || "https://ipfs.io/ipfs/",
      jwt: sessionStorage.getItem("sc_pinata_jwt") || "",
    };
  }
  function ipfsUrl(cid) {
    const gw = ipfsSettings().gateway;
    return gw.replace(/\/*$/, "/") + cid;
  }
  const toBase64 = (bytes) => { let s = ""; bytes.forEach((b) => (s += String.fromCharCode(b))); return btoa(s); };
  const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  async function ipfsUpload(name, bytes, hashHex) {
    const s = ipfsSettings();
    if (s.mode === "pinata") {
      if (!s.jwt) throw new Error("Pinata mode is selected but no JWT is set. Open the IPFS settings tab.");
      const form = new FormData();
      form.append("file", new Blob([bytes]), name);
      form.append("network", "public");
      const res = await fetch("https://uploads.pinata.cloud/v3/files", { method: "POST", headers: { Authorization: `Bearer ${s.jwt}` }, body: form });
      if (!res.ok) throw new Error(`Pinata upload failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
      const json = await res.json();
      const cid = json?.data?.cid || json?.IpfsHash;
      if (!cid) throw new Error("Pinata did not return a CID.");
      return { cid, real: true };
    }
    const cid = `MOCK-${hashHex.slice(2, 22)}`;
    try {
      if (bytes.length <= 1_000_000) localStorage.setItem(`sc_mock_${cid}`, toBase64(bytes));
    } catch (_) { }
    return { cid, real: false };
  }

  async function ipfsFetch(cid) {
    if (cid.startsWith("MOCK-")) {
      const stored = localStorage.getItem(`sc_mock_${cid}`);
      if (!stored) throw new Error("Mock certificate not found in this browser (it was uploaded from a different browser or the storage was cleared).");
      return fromBase64(stored);
    }
    const res = await fetch(ipfsUrl(cid));
    if (!res.ok) throw new Error(`IPFS gateway returned HTTP ${res.status}. Try another gateway in IPFS settings.`);
    return new Uint8Array(await res.arrayBuffer());
  }

  // certificate verification and recording 
  function certPart() {
    const pn = $("certPN").value.trim();
    const sn = $("certSN").value.trim();
    if (!pn || !sn) { toast("Enter the part number and serial number first.", "err"); return null; }
    return { pn, sn, id: partIdOf(pn, sn) };
  }

  function showVerdict(ok, title, lines) {
    const box = $("verifyResult");
    box.className = `verdict ${ok ? "good" : "bad"}`;
    box.replaceChildren(el("strong", { text: title }), ...lines.map(([k, v]) => el("div", {}, `${k}: `, el("span", { class: "mono", text: v }))));
  }

  async function verifyBytes(bytes, sourceLabel) {
    const part = certPart();
    if (!part) return;
    if (!hasContract()) { toast("No contract available. See the banner above.", "err"); return; }
    try {
      const c = reader();
      if (!(await c.partExists(part.id))) throw Object.assign(new Error("unknown"), { errorName: "UnknownPart", errorArgs: [part.id] });
      const [rec, hash] = [await c.getPart(part.id), await sha256Hex(bytes)];
      const onChain = rec.certificateHash;
      if (isZeroHash(onChain)) {
        showVerdict(false, "No certificate has been recorded for this part yet.", [["Computed hash", hash]]);
        return;
      }
      const ok = await c.verifyCertificate(part.id, hash);
      showVerdict(ok, ok ? "VERIFIED: the file matches the certificate recorded on-chain." : "NOT VERIFIED: the file does NOT match the recorded certificate.",
        [["Source", sourceLabel], ["Computed hash", hash], ["On-chain hash", onChain], ["On-chain CID", rec.certificateCID]]);
    } catch (e) {
      console.error(e);
      toast(`Verification failed: ${friendly(e)}`, "err");
    }
  }

  async function doVerifyFile() {
    const file = $("verifyFile").files[0];
    if (!file) { toast("Choose a certificate file first.", "err"); return; }
    await verifyBytes(await readFileBytes(file), `file "${file.name}"`);
  }

  async function loadSample(kind) {
    const name = kind === "original" ? "cert-PN-7421-SN-0001.txt" : "cert-tampered.txt";
    try {
      const res = await fetch(`/samples/${name}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}. Start the app with npm run serve.`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name));
      $("verifyFile").files = dt.files;
      if (!$("certPN").value.trim() && !$("certSN").value.trim()) { $("certPN").value = "PN-7421"; $("certSN").value = "SN-0001"; }
      await verifyBytes(bytes, `sample file "${name}"`);
    } catch (e) {
      toast(`Could not load the sample: ${friendly(e)}`, "err");
    }
  }

  async function doVerifyIpfs() {
    const part = certPart();
    if (!part || !hasContract()) return;
    try {
      const rec = await reader().getPart(part.id).catch((e) => { throw e; });
      if (!rec.certificateCID) { toast("This part has no certificate CID on-chain yet.", "err"); return; }
      toast(`Fetching ${short(rec.certificateCID, 14, 6)} from IPFS…`);
      const bytes = await ipfsFetch(rec.certificateCID);
      await verifyBytes(bytes, `IPFS (${rec.certificateCID})`);
    } catch (e) {
      toast(`Could not verify from IPFS: ${friendly(e)}`, "err");
    }
  }

  function setSteps(items) {
    const ol = $("recordSteps");
    ol.replaceChildren(...items.map(([cls, text]) => el("li", { class: cls, text })));
    show(ol, true);
  }

  async function doRecord() {
    const part = certPart();
    if (!part) return;
    const file = $("recordFile").files[0];
    if (!file) { toast("Choose a certificate file first.", "err"); return; }
    if (!state.roles.ISSUER_ROLE) { toast('This wallet does not have the "Certificate issuer" role.', "err"); return; }
    if (state.busy) return;
    const steps = [["", "1. Hash the file in the browser"], ["", "2. Store the file on IPFS"], ["", "3. Record hash + CID on-chain"]];
    const mark = (i, cls, text) => { steps[i] = [cls, text ?? steps[i][1]]; setSteps(steps); };
    setSteps(steps);
    try {
      const bytes = await readFileBytes(file);
      const hash = await sha256Hex(bytes);
      mark(0, "done", `1. Hashed: ${hash}`);
      const { cid, real } = await ipfsUpload(file.name, bytes, hash);
      mark(1, "done", `2. ${real ? "Stored on IPFS" : "Mock mode: NOT published to IPFS"}: ${cid}`);
      const receipt = await send("Record certificate", (c) => c.recordCertificate(part.id, hash, cid));
      if (!receipt) { mark(2, "fail", "3. Transaction was not completed"); return; }
      mark(2, "done", `3. Recorded on-chain in block ${receipt.blockNumber}`);
      await afterWrite();
    } catch (e) {
      console.error(e);
      toast(`Record failed: ${friendly(e)}`, "err");
      const idx = steps.findIndex(([cls]) => cls === "");
      if (idx >= 0) mark(idx, "fail");
    }
  }

  // role administration
  async function doRole(grant) {
    const role = $("roleSelect").value;
    const addr = $("roleAddress").value.trim();
    if (!ethers.isAddress(addr)) { toast("Enter a valid wallet address (0x…).", "err"); return; }
    if (role === "DEFAULT_ADMIN_ROLE" && !grant && sameAddr(addr, state.account) &&
        !confirm("You are about to remove your own admin role. Nobody may be able to manage roles afterwards. Continue?")) return;
    const label = `${grant ? "Grant" : "Revoke"} ${ROLE_LABEL[role]}`;
    if (await send(label, (c) => (grant ? c.grantRole(ROLE_IDS[role], addr) : c.revokeRole(ROLE_IDS[role], addr)))) {
      $("roleAddress").value = "";
      await afterWrite();
    }
  }

  async function refreshRoles() {
    const tbody = $("rolesTable").querySelector("tbody");
    tbody.replaceChildren();
    if (!hasContract()) return;
    try {
      const c = reader();
      const [granted, revoked] = await Promise.all([getLogs(c, c.filters.RoleGranted()), getLogs(c, c.filters.RoleRevoked())]);
      const events = [...granted, ...revoked].sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
      const holders = new Map();
      for (const ev of events) {
        const set = holders.get(ev.args.role) || new Set();
        if (ev.fragment.name === "RoleGranted") set.add(ev.args.account); else set.delete(ev.args.account);
        holders.set(ev.args.role, set);
      }
      for (const [name, id] of Object.entries(ROLE_IDS)) {
        for (const addr of holders.get(id) || []) {
          if (await c.hasRole(id, addr)) tbody.append(el("tr", {}, el("td", { text: ROLE_LABEL[name] }), el("td", {}, addrNode(addr), " ", el("span", { class: "mono hint", text: addr }))));
        }
      }
    } catch (e) {
      console.error(e);
    }
  }

  // settings, startup 
  function loadSettingsUI() {
    const s = ipfsSettings();
    $("ipfsMode").value = s.mode;
    $("ipfsGateway").value = s.gateway;
    $("pinataJwt").value = s.jwt;
    const pin = s.mode === "pinata";
    show($("pinataBox"), pin); show($("pinataWarn"), pin);

    const info = $("contractInfo");
    info.replaceChildren(
      el("dt", { text: "Network" }), el("dd", { text: `${CFG.chainName} (chain ${CFG.chainId})` }),
      el("dt", { text: "RPC URL" }), el("dd", { class: "mono", text: CFG.rpcUrl }),
      el("dt", { text: "Contract address" }), el("dd", { class: "mono", text: CFG.contractAddress || "not deployed" }),
      el("dt", { text: "Deployed at block" }), el("dd", { text: String(CFG.deployBlock) }),
    );
  }
  function saveSettings() {
    localStorage.setItem("sc_ipfs_mode", $("ipfsMode").value);
    localStorage.setItem("sc_ipfs_gateway", $("ipfsGateway").value.trim() || "https://ipfs.io/ipfs/");
    sessionStorage.setItem("sc_pinata_jwt", $("pinataJwt").value.trim());
    loadSettingsUI();
    toast("IPFS settings saved.", "ok");
  }

  function selectTab(name) {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
    document.querySelectorAll(".tabpane").forEach((p) => p.classList.toggle("active", p.id === `tab-${name}`));
  }

  async function init() {
    document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => selectTab(t.dataset.tab)));
    $("connectBtn").addEventListener("click", connect);
    $("lookupBtn").addEventListener("click", lookup);
    ["lookupPN", "lookupSN"].forEach((id) => $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") lookup(); }));
    $("refreshParts").addEventListener("click", refreshParts);
    $("refreshRoles").addEventListener("click", refreshRoles);
    $("statusBtn").addEventListener("click", doUpdateStatus);
    $("transferBtn").addEventListener("click", doTransfer);
    $("cancelBtn").addEventListener("click", doCancel);
    $("acceptBtn").addEventListener("click", doAccept);
    $("toCertBtn").addEventListener("click", () => selectTab("cert"));
    $("registerBtn").addEventListener("click", doRegister);
    $("verifyBtn").addEventListener("click", doVerifyFile);
    $("sampleOriginal").addEventListener("click", () => loadSample("original"));
    $("sampleTampered").addEventListener("click", () => loadSample("tampered"));
    $("verifyIpfsBtn").addEventListener("click", doVerifyIpfs);
    $("recordBtn").addEventListener("click", doRecord);
    $("grantBtn").addEventListener("click", () => doRole(true));
    $("revokeBtn").addEventListener("click", () => doRole(false));
    $("ipfsMode").addEventListener("change", () => { const pin = $("ipfsMode").value === "pinata"; show($("pinataBox"), pin); show($("pinataWarn"), pin); });
    $("saveIpfs").addEventListener("click", saveSettings);
    loadSettingsUI();

    if (CFG.contractAddress) {
      try { state.codeOk = (await readProvider().getCode(CFG.contractAddress)) !== "0x"; } catch (_) { state.codeOk = false; }
    }
    renderHeader();
    renderBanner();

    if (window.ethereum) {
      try {
        const accounts = await window.ethereum.request({ method: "eth_accounts" });
        if (accounts.length) { state.browser = newBrowserProvider(); }
      } catch (_) { }
      window.ethereum.on?.("accountsChanged", () => { if (!state.browser) state.browser = newBrowserProvider(); syncWallet(); });
      window.ethereum.on?.("chainChanged", () => window.location.reload());
    }
    await syncWallet();
    window.__skychainReady = true;
  }

  init().catch((e) => { console.error(e); toast(`Startup problem: ${e.message}`, "err"); });
})();