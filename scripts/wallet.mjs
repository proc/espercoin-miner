// Opens a local page with buttons that ask MetaMask to add the network EsperCoin is
// deployed on, and the ESPER token itself. Nothing is sent anywhere: the page only talks
// to the MetaMask extension in your browser.
//
//   node scripts/wallet.mjs [chainId]      (default 84532, Base Sepolia)

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const NETWORKS = {
  84532: { name: "Base Sepolia", rpc: "https://sepolia.base.org", explorer: "https://sepolia.basescan.org", testnet: true },
  8453: { name: "Base", rpc: "https://mainnet.base.org", explorer: "https://basescan.org" },
};

const root = path.dirname(import.meta.dirname);
const chainId = Number(process.argv[2] ?? 84532);
const net = NETWORKS[chainId];
if (!net) throw new Error(`Unknown chain ${chainId}. Use 84532 (Base Sepolia) or 8453 (Base).`);
const record = path.join(root, "ignition", "deployments", `chain-${chainId}`, "deployed_addresses.json");
if (!fs.existsSync(record)) throw new Error(`EsperCoin has not been deployed to ${net.name} from this project yet.`);
const token = JSON.parse(fs.readFileSync(record, "utf8"))["EsperCoinModule#EsperCoin"];

const config = JSON.stringify({ chainIdHex: "0x" + chainId.toString(16), token, ...net });
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>EsperCoin wallet setup</title>
<style>
  :root { --bg:#f6f4fb; --card:#fff; --line:#e1dcef; --text:#1c1730; --dim:#6b6385; --accent:#6b3fd4; --ok:#1a7f4b; --bad:#b3261e; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0e0b1a; --card:#19142b; --line:#2c2447; --text:#ece8f7; --dim:#9a90b8; --accent:#b48cff; --ok:#5fd39a; --bad:#ff8a80; } }
  * { box-sizing:border-box; }
  body { margin:0; padding:32px 16px; background:var(--bg); color:var(--text); font:16px/1.5 system-ui, sans-serif; }
  main { max-width:560px; margin:0 auto; }
  h1 { margin:0 0 4px; font-size:26px; display:flex; align-items:center; gap:12px; } h1 span { color:var(--accent); }
  h1 img { width:48px; height:48px; flex:none; }
  .dim { color:var(--dim); }
  .step { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:18px; margin-top:16px; }
  .step h2 { margin:0 0 6px; font-size:17px; }
  button { margin-top:10px; padding:12px 18px; border:0; border-radius:10px; background:var(--accent); color:#fff; font:inherit; font-weight:600; cursor:pointer; }
  button:disabled { opacity:.5; cursor:default; }
  .status { margin-top:10px; min-height:1.5em; } .ok { color:var(--ok); } .bad { color:var(--bad); }
  .big { font-size:34px; font-weight:700; font-variant-numeric:tabular-nums; }
  code { font-family:ui-monospace, Menlo, monospace; font-size:13px; word-break:break-all; }
</style>
</head>
<body>
<main>
  <h1><img src="/logo.svg" alt="" onerror="this.remove()"><div>Esper<span>Coin</span> wallet setup</div></h1>
  <div class="dim">Two clicks to see your ESPER in MetaMask on <b id="net"></b>.</div>

  <div class="step">
    <h2>Your balance</h2>
    <div class="big"><span id="esp">–</span> ESPER</div>
    <div class="dim"><span id="eth">–</span> <span id="ethLabel">ETH</span> for gas &middot; <span id="mined">–</span> solutions mined by everyone</div>
    <div class="dim" style="margin-top:8px">Account <code id="acct">not connected</code></div>
    <div class="dim" id="mmnet"></div>
    <button id="connect" hidden>Connect MetaMask to show my balance</button>
    <div class="status" id="balStatus"></div>
  </div>

  <div class="step" id="missing" hidden>
    <h2>MetaMask was not found in this browser</h2>
    <div>Open this page in the browser where the MetaMask extension is installed (copy the address from the address bar). If it is installed here, make sure it is unlocked, then reload.</div>
  </div>

  <div class="step">
    <h2>1. Add the network</h2>
    <div class="dim">MetaMask will pop up and ask to add and switch to this network. Approve it.</div>
    <button id="addNet">Add network to MetaMask</button>
    <div class="status" id="netStatus"></div>
  </div>

  <div class="step">
    <h2>2. Add the ESPER token</h2>
    <div class="dim">MetaMask will ask to add ESPER to your token list. Approve it.</div>
    <button id="addToken">Add ESPER to MetaMask</button>
    <div class="status" id="tokenStatus"></div>
  </div>

  <div class="step">
    <h2>Token address</h2>
    <code id="addr"></code>
  </div>
</main>
<script>
  const cfg = ${config};
  const $ = (id) => document.getElementById(id);
  $("net").textContent = cfg.name;
  $("ethLabel").textContent = cfg.testnet ? "test ETH" : "ETH";
  $("addr").textContent = cfg.token;

  const say = (id, text, ok) => { const el = $(id); el.textContent = text; el.className = "status " + (ok ? "ok" : "bad"); };
  const explain = (err) => (err && err.code === 4001 ? "You declined the request in MetaMask. Click the button to try again." : "MetaMask said: " + ((err && err.message) || err));

  function ready() {
    const has = Boolean(window.ethereum);
    $("missing").hidden = has;
    $("addNet").disabled = $("addToken").disabled = !has;
    return has;
  }
  ready();
  setTimeout(ready, 1500); // some wallets inject a moment after the page loads

  async function addNetwork() {
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId: cfg.chainIdHex,
        chainName: cfg.name,
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: [cfg.rpc],
        blockExplorerUrls: [cfg.explorer],
      }],
    });
    const current = await window.ethereum.request({ method: "eth_chainId" });
    if (current !== cfg.chainIdHex) await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: cfg.chainIdHex }] });
  }

  // ---- balance, read straight from the network by this page's local server ----
  let account = new URLSearchParams(location.search).get("address");

  async function showBalance() {
    if (!account) return;
    $("acct").textContent = account;
    try {
      const b = await (await fetch("/balance?address=" + account)).json();
      if (b.error) throw new Error(b.error);
      $("esp").textContent = b.esp;
      $("eth").textContent = b.eth;
      $("mined").textContent = b.solutions;
      $("balStatus").textContent = "";
    } catch (err) { say("balStatus", "Could not read the balance: " + err.message, false); }
  }

  async function findAccount(ask) {
    if (window.ethereum) try {
      const accounts = await window.ethereum.request({ method: ask ? "eth_requestAccounts" : "eth_accounts" });
      if (accounts[0]) account = accounts[0];
      const chain = await window.ethereum.request({ method: "eth_chainId" });
      $("mmnet").textContent = chain === cfg.chainIdHex ? "MetaMask is on " + cfg.name + "." : "MetaMask is currently on a different network (chain " + parseInt(chain, 16) + ").";
    } catch (err) { say("balStatus", explain(err), false); }
    $("connect").hidden = Boolean(account) || !window.ethereum;
    showBalance();
  }
  $("connect").onclick = () => findAccount(true);
  findAccount(false);
  setTimeout(() => findAccount(false), 1500);
  setInterval(showBalance, 10000);
  if (window.ethereum && window.ethereum.on) {
    window.ethereum.on("accountsChanged", () => findAccount(false));
    window.ethereum.on("chainChanged", () => findAccount(false));
  }

  $("addNet").onclick = async () => {
    try {
      await addNetwork();
      say("netStatus", cfg.name + " is added and selected.", true);
    } catch (err) { say("netStatus", explain(err), false); }
  };

  $("addToken").onclick = async () => {
    try {
      await addNetwork(); // the token can only be added while on its own network
      const added = await window.ethereum.request({
        method: "wallet_watchAsset",
        params: { type: "ERC20", options: { address: cfg.token, symbol: "ESPER", decimals: 18, image: location.origin + "/logo.png" } },
      });
      say("tokenStatus", added ? "ESPER is in your MetaMask token list." : "MetaMask did not add the token.", Boolean(added));
    } catch (err) { say("tokenStatus", explain(err), false); }
  };
</script>
</body>
</html>`;

async function rpc(method, params) {
  const res = await fetch(net.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message);
  return json.result;
}

/** 18-decimal integer (hex) -> decimal string, trimmed to 6 places. */
function units(hex) {
  const value = BigInt(hex === "0x" ? 0 : hex);
  const whole = value / 10n ** 18n;
  const frac = (value % 10n ** 18n).toString().padStart(18, "0").slice(0, 6).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

async function balance(address) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address ?? "")) throw new Error("Not a valid address");
  const call = (data) => rpc("eth_call", [{ to: token, data }, "latest"]);
  const [esp, eth, solutions] = await Promise.all([
    call("0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0")), // balanceOf(address)
    rpc("eth_getBalance", [address, "latest"]),
    call("0x829965cc"), // epochCount()
  ]);
  return { esp: units(esp), eth: units(eth), solutions: BigInt(solutions).toString() };
}

const LOGOS = {
  "/logo.svg": ["esper.svg", "image/svg+xml"],
  "/logo.png": ["esper-256.png", "image/png"],
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (LOGOS[url.pathname]) {
    const [file, type] = LOGOS[url.pathname];
    try {
      const data = fs.readFileSync(path.join(root, "..", "logo", file));
      res.writeHead(200, { "content-type": type, "cache-control": "no-cache" });
      return res.end(data);
    } catch {
      res.writeHead(404);
      return res.end();
    }
  }
  if (url.pathname === "/balance") {
    let body;
    try {
      body = await balance(url.searchParams.get("address"));
    } catch (err) {
      body = { error: err.message };
    }
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(body));
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(page);
});
const port = Number(process.env.PORT ?? 7788);
server.on("error", (err) => {
  console.error(err.code === "EADDRINUSE" ? `Port ${port} is busy: the wallet page is probably already running in another terminal. Stop it there with Ctrl+C, then run this again.` : err.message);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`Wallet setup page: ${url}\nOpen it in the browser that has MetaMask. Press Ctrl+C here when you are done.`);
  if (!process.env.NO_OPEN) spawn("open", [url], { stdio: "ignore" }).on("error", () => {});
});
