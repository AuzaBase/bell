import { createPublicClient, createWalletClient, custom, http } from "https://esm.sh/viem@2.58.13";
import { base } from "https://esm.sh/viem@2.58.13/chains";

const cfg = window.BELL || { contract: "", token: "", chainId: 8453 };
const PRESETS = [
  { label: "IVVc", address: "0xb200000000000000000000EdD89A22DAA6Fc7810", decimals: 8 },
  { label: "IQQc", address: "0xB20000000000000000000054E32549296d805CB2", decimals: 8 },
  { label: "SOXXc", address: "0xb200000000000000000000eFd976D1442314Ec82", decimals: 8 },
  { label: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 },
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TYPES = {
  Order: [
    { name: "maker", type: "address" },
    { name: "giveToken", type: "address" },
    { name: "giveAmount", type: "uint256" },
    { name: "takeToken", type: "address" },
    { name: "takeAmount", type: "uint256" },
    { name: "expiry", type: "uint64" },
    { name: "nonce", type: "uint256" },
  ],
};
const $ = (id) => document.getElementById(id);
const publicClient = createPublicClient({ chain: base, transport: http("https://mainnet.base.org") });
let wallet;
let abi;

function say(text) { $("status").textContent = text; }

function fillSelect(node, selected) {
  for (const item of PRESETS) {
    const option = document.createElement("option");
    option.value = item.address;
    option.textContent = item.label;
    option.selected = item.label === selected;
    node.append(option);
  }
}

function preset(address) {
  return PRESETS.find((item) => item.address.toLowerCase() === address.toLowerCase());
}

function parseAmount(text, decimals) {
  if (!/^\d+(\.\d+)?$/.test(text.trim())) throw new Error("Enter a plain amount.");
  const [whole, frac = ""] = text.trim().split(".");
  if (frac.length > decimals) throw new Error(`That token uses ${decimals} decimals.`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + "0".repeat(decimals)).slice(0, decimals));
}

async function loadAbi() {
  if (!abi) abi = (await (await fetch("/abi.json")).json()).Bell;
  return abi;
}

async function readClock() {
  if (!cfg.contract) {
    $("lamp").textContent = "No contract";
    $("when").textContent = "Bell is not deployed on this page yet.";
    return;
  }
  const block = await publicClient.getBlock();
  const clock = await publicClient.readContract({
    address: cfg.contract,
    abi: await loadAbi(),
    functionName: "clock",
    args: [block.timestamp],
  });
  const open = clock[0];
  $("lamp").textContent = open ? "Open" : "Shut";
  $("lamp").className = `lamp ${open ? "open" : "shut"}`;
  const minute = Number(clock[5]);
  const hh = String(Math.floor(minute / 60)).padStart(2, "0");
  const mm = String(minute % 60).padStart(2, "0");
  $("when").textContent = `${DAYS[Number(clock[4])]} ${clock[1]}-${String(clock[2]).padStart(2, "0")}-${String(clock[3]).padStart(2, "0")} ${hh}:${mm} New York, from the contract.`;
}

async function connect() {
  if (!window.ethereum) throw new Error("No wallet in this browser.");
  wallet = createWalletClient({ chain: base, transport: custom(window.ethereum) });
  const [who] = await wallet.requestAddresses();
  $("connect").textContent = `${who.slice(0, 6)}…${who.slice(-4)}`;
  say("Wallet connected on Base.");
}

async function sign() {
  if (!cfg.contract || !cfg.token) throw new Error("Bell is not deployed on this page yet.");
  if (!wallet) throw new Error("Connect a wallet first.");
  const [who] = await wallet.getAddresses();
  const give = preset($("givePreset").value);
  const take = preset($("takePreset").value);
  if (give.address === take.address) throw new Error("The two tokens have to differ.");
  const nonce = await publicClient.readContract({
    address: cfg.contract, abi: await loadAbi(), functionName: "nonces", args: [who],
  });
  const block = await publicClient.getBlock();
  const hours = BigInt($("hours").value.trim() || "6");
  const order = {
    maker: who,
    giveToken: give.address,
    giveAmount: parseAmount($("giveAmount").value, give.decimals),
    takeToken: take.address,
    takeAmount: parseAmount($("takeAmount").value, take.decimals),
    expiry: block.timestamp + hours * 3600n,
    nonce,
  };
  const signature = await wallet.signTypedData({
    account: who,
    domain: { name: "Bell", version: "1", chainId: 8453, verifyingContract: cfg.contract },
    types: TYPES,
    primaryType: "Order",
    message: order,
  });
  $("payload").value = JSON.stringify({
    ...order,
    giveAmount: order.giveAmount.toString(),
    takeAmount: order.takeAmount.toString(),
    expiry: order.expiry.toString(),
    nonce: order.nonce.toString(),
    signature,
  }, null, 2);
  say("Signed. No tokens moved.");
}

async function bump() {
  if (!wallet) throw new Error("Connect a wallet first.");
  const [who] = await wallet.getAddresses();
  const hash = await wallet.writeContract({
    address: cfg.contract,
    abi: await loadAbi(),
    functionName: "bump",
    args: [],
    account: who,
    chain: base,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  say(`Cancelled. ${hash}`);
}

async function fill() {
  if (!wallet) throw new Error("Connect a wallet first.");
  const body = JSON.parse($("incoming").value);
  const sig = body.signature.startsWith("0x") ? body.signature : `0x${body.signature}`;
  const r = sig.slice(0, 66);
  const s = `0x${sig.slice(66, 130)}`;
  const v = parseInt(sig.slice(130, 132), 16);
  const [who] = await wallet.getAddresses();
  const hash = await wallet.writeContract({
    address: cfg.contract,
    abi: await loadAbi(),
    functionName: "fill",
    args: [{
      maker: body.maker,
      giveToken: body.giveToken,
      giveAmount: BigInt(body.giveAmount),
      takeToken: body.takeToken,
      takeAmount: BigInt(body.takeAmount),
      expiry: BigInt(body.expiry),
      nonce: BigInt(body.nonce),
    }, v, r, s],
    account: who,
    chain: base,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  say(`Filled. ${hash}`);
  await readClock();
}

function links() {
  const parts = [];
  if (cfg.contract) parts.push(`<a href="https://basescan.org/address/${cfg.contract}">Contract</a>`);
  if (cfg.token) parts.push(`<a href="https://basescan.org/token/${cfg.token}">BELL</a>`);
  $("links").innerHTML = parts.join(" · ");
  const ready = Boolean(cfg.contract);
  for (const id of ["sign", "bump", "fill"]) $(id).disabled = !ready;
}

fillSelect($("givePreset"), "IVVc");
fillSelect($("takePreset"), "USDC");
$("connect").addEventListener("click", () => connect().catch((err) => say(err.shortMessage || err.message)));
$("sign").addEventListener("click", () => sign().catch((err) => say(err.shortMessage || err.message)));
$("bump").addEventListener("click", () => bump().catch((err) => say(err.shortMessage || err.message)));
$("fill").addEventListener("click", () => fill().catch((err) => say(err.shortMessage || err.message)));
links();
readClock().catch((err) => say(err.shortMessage || err.message));
