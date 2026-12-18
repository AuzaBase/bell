const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");

const root = path.join(__dirname, "..");

function readKey() {
  const fromEnv = (process.env.AGENT_PRIVATE_KEY || "").trim();
  if (fromEnv) return fromEnv;
  const file = process.env.BELL_ENV || path.join(root, ".env");
  const text = fs.readFileSync(file, "utf8");
  const line = text.split(/\r?\n/).find((l) => /^\s*AGENT_PRIVATE_KEY\s*=/.test(l));
  if (!line) throw new Error("Set AGENT_PRIVATE_KEY or BELL_ENV. The key is not printed.");
  return line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "");
}

async function main() {
  const token = process.argv[2];
  if (!ethers.isAddress(token) || token === ethers.ZeroAddress) {
    throw new Error("Pass the BELL token address. Nothing was deployed.");
  }
  const art = require(path.join(root, "artifacts", "Bell.json"));
  const provider = new ethers.JsonRpcProvider(process.env.RPC_URL_8453 || "https://mainnet.base.org", 8453);
  const wallet = new ethers.Wallet(readKey(), provider);
  const network = await provider.getNetwork();
  if (network.chainId !== 8453n) throw new Error(`Refusing chain ${network.chainId}. Base mainnet is 8453.`);
  const factory = new ethers.ContractFactory(art.abi, art.bytecode, wallet);
  const deployed = await factory.deploy(token);
  const rc = await deployed.deploymentTransaction().wait();
  if (!rc || rc.status !== 1) throw new Error("deploy failed");
  const address = await deployed.getAddress();
  fs.writeFileSync(path.join(root, "web", "config.js"), `window.BELL = { contract: "${address}", token: "${ethers.getAddress(token)}", chainId: 8453 };\n`);
  fs.writeFileSync(path.join(root, "deployed.json"), JSON.stringify({
    contract: address,
    token: ethers.getAddress(token),
    deployTx: rc.hash,
    chainId: 8453,
  }, null, 2) + "\n");
  console.log(`contract ${address}`);
  console.log(`tx ${rc.hash}`);
}

main().catch((err) => {
  console.error(err.shortMessage || err.message || err);
  process.exit(1);
});
