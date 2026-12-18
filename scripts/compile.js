const fs = require("node:fs");
const path = require("node:path");
const solc = require("solc");

const root = path.join(__dirname, "..");
const source = fs.readFileSync(path.join(root, "contracts", "Bell.sol"), "utf8");
const input = {
  language: "Solidity",
  sources: { "Bell.sol": { content: source } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: "shanghai",
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
  },
};

const output = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (output.errors || []).filter((e) => e.severity === "error");
if (errors.length) {
  for (const e of errors) console.error(e.formattedMessage || e.message);
  process.exit(1);
}

const contracts = output.contracts["Bell.sol"];
const artifacts = path.join(root, "artifacts");
fs.mkdirSync(artifacts, { recursive: true });
const webAbi = {};
for (const name of Object.keys(contracts)) {
  const item = contracts[name];
  if (!item?.evm.bytecode.object) continue;
  fs.writeFileSync(path.join(artifacts, `${name}.json`), JSON.stringify({
    abi: item.abi,
    bytecode: "0x" + item.evm.bytecode.object,
    deployedBytecode: "0x" + item.evm.deployedBytecode.object,
  }, null, 2));
  if (name === "Bell") webAbi.Bell = item.abi;
}
fs.mkdirSync(path.join(root, "web"), { recursive: true });
fs.writeFileSync(path.join(root, "web", "abi.json"), JSON.stringify(webAbi));
console.log(`compiled ${Object.keys(webAbi).join(", ")}`);
