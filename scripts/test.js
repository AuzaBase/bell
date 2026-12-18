const { ethers } = require("ethers");
const ganache = require("ganache");
const path = require("node:path");

require("./compile");

const root = path.join(__dirname, "..");
const load = (name) => require(path.join(root, "artifacts", `${name}.json`));
const DEAD = "0x000000000000000000000000000000000000dEaD";
const WEEK = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
let passed = 0;

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const errorIface = new ethers.Interface(load("Bell").abi.filter((item) => item.type === "error"));

async function fails(promise, name) {
  try {
    const tx = await promise;
    if (tx && tx.wait) await tx.wait();
    throw new Error(`expected revert ${name}`);
  } catch (err) {
    if (String(err.message).startsWith("expected revert")) throw err;
    const data = err.info?.error?.data?.result || err.info?.error?.result || err.data;
    let decoded = "";
    if (typeof data === "string" && data.startsWith("0x")) {
      try { decoded = errorIface.parseError(data).name; } catch { decoded = data.slice(0, 10); }
    }
    const blob = `${decoded} ${err.shortMessage || ""} ${err.message || ""}`;
    if (!blob.includes(name)) throw new Error(`expected ${name}, got ${blob}`);
  }
}

function ny(iso) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type) => parts.find((part) => part.type === type).value;
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: WEEK[get("weekday")],
    minute: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

const ORDER_TYPES = {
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

async function main() {
  const makerKey = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  const takerKey = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
  const server = ganache.server({
    logging: { quiet: true },
    wallet: {
      accounts: [
        { secretKey: makerKey, balance: "0x3635C9ADC5DEA00000" },
        { secretKey: takerKey, balance: "0x3635C9ADC5DEA00000" },
      ],
    },
    chain: { chainId: 8453, hardfork: "shanghai" },
    miner: { instamine: "eager", timestampIncrement: "0" },
  });
  await server.listen(18549);
  const provider = new ethers.JsonRpcProvider("http://127.0.0.1:18549", 8453, { cacheTimeout: -1 });
  const maker = new ethers.Wallet(makerKey, provider);
  const taker = new ethers.Wallet(takerKey, provider);
  const bellArt = load("Bell");
  const coinArt = load("MockCoin");

  async function now() {
    const block = await provider.send("eth_getBlockByNumber", ["latest", false]);
    return BigInt(block.timestamp);
  }

  async function warpTo(ts) {
    const current = await now();
    const delta = Number(ts - current);
    assert(delta > 0, `warp target ${ts} is not ahead of ${current}`);
    await provider.send("evm_increaseTime", [delta]);
    await provider.send("evm_mine", []);
    const after = await now();
    if (after < ts) throw new Error(`clock ${after} did not reach ${ts}`);
  }

  const coin = new ethers.ContractFactory(coinArt.abi, coinArt.bytecode, maker);
  const bellToken = await coin.deploy();
  const give = await coin.deploy();
  const take = await coin.deploy();
  await bellToken.waitForDeployment();
  await give.waitForDeployment();
  await take.waitForDeployment();
  const bell = await new ethers.ContractFactory(bellArt.abi, bellArt.bytecode, maker).deploy(await bellToken.getAddress());
  await bell.waitForDeployment();

  const stamps = [
    "2026-01-02T15:00:00Z",
    "2026-03-08T06:30:00Z",
    "2026-03-08T07:30:00Z",
    "2026-07-15T13:30:00Z",
    "2026-11-01T05:30:00Z",
    "2026-11-01T06:30:00Z",
    "2026-12-18T14:30:00Z",
    "2026-12-31T20:00:00Z",
  ];
  for (const iso of stamps) {
    const ts = BigInt(Date.parse(iso) / 1000);
    const wall = ny(iso);
    const clock = await bell.clock(ts);
    assert(clock.year === BigInt(wall.year), `${iso} year ${clock.year}`);
    assert(clock.month === BigInt(wall.month), `${iso} month ${clock.month}`);
    assert(clock.day === BigInt(wall.day), `${iso} day ${clock.day}`);
    assert(clock.weekday === BigInt(wall.weekday), `${iso} weekday ${clock.weekday}`);
    assert(clock.minuteOfDay === BigInt(wall.minute), `${iso} minute ${clock.minuteOfDay} vs ${wall.minute}`);
  }
  passed += 1;
  console.log("ok clock");

  const expectOpen = {
    "2026-12-18T14:30:00Z": true,
    "2026-12-18T14:29:00Z": false,
    "2026-12-18T20:59:00Z": true,
    "2026-12-18T21:00:00Z": false,
    "2026-12-19T15:00:00Z": false,
    "2026-12-25T15:00:00Z": false,
    "2026-07-02T14:00:00Z": true,
    "2026-07-03T14:00:00Z": false,
    "2026-07-15T13:30:00Z": true,
    "2026-07-15T13:29:00Z": false,
    "2026-11-26T15:00:00Z": false,
    "2026-01-19T15:00:00Z": false,
    "2026-04-03T14:00:00Z": false,
    "2026-04-02T14:00:00Z": true,
  };
  for (const [iso, open] of Object.entries(expectOpen)) {
    const ts = BigInt(Date.parse(iso) / 1000);
    const got = await bell.sessionOpenAt(ts);
    assert(got === open, `${iso} open ${got}`);
  }
  passed += 1;
  console.log("ok session");

  {
    const openAt = BigInt(Date.parse("2027-01-04T14:30:00Z") / 1000);
    assert(await bell.sessionOpenAt(openAt), "chosen fill time is shut");
    await warpTo(openAt);
    const domain = {
      name: "Bell",
      version: "1",
      chainId: 8453,
      verifyingContract: await bell.getAddress(),
    };
    const order = {
      maker: await maker.getAddress(),
      giveToken: await give.getAddress(),
      giveAmount: 100n,
      takeToken: await take.getAddress(),
      takeAmount: 40n,
      expiry: openAt + 3600n,
      nonce: 0n,
    };
    await (await bellToken.mint(order.maker, ethers.parseEther("2"))).wait();
    await (await give.mint(order.maker, 100n)).wait();
    await (await take.mint(await taker.getAddress(), 40n)).wait();
    await (await bellToken.connect(maker).approve(await bell.getAddress(), ethers.parseEther("2"))).wait();
    await (await give.connect(maker).approve(await bell.getAddress(), 100n)).wait();
    await (await take.connect(taker).approve(await bell.getAddress(), 40n)).wait();

    const sig = ethers.Signature.from(await maker.signTypedData(domain, ORDER_TYPES, order));
    await fails(bell.connect(taker).fill(order, sig.v, sig.r, ethers.hexlify(ethers.randomBytes(32))), "BadSig");
    const shutOrder = { ...order, expiry: openAt + 86400n * 4n };
    await warpTo(BigInt(Date.parse("2027-01-04T21:00:00Z") / 1000));
    const shutSig = ethers.Signature.from(await maker.signTypedData(domain, ORDER_TYPES, shutOrder));
    await fails(bell.connect(taker).fill(shutOrder, shutSig.v, shutSig.r, shutSig.s), "Shut");

    const next = BigInt(Date.parse("2027-01-05T15:00:00Z") / 1000);
    assert(await bell.sessionOpenAt(next), "next session is shut");
    await warpTo(next);
    const live = { ...order, expiry: next + 3600n, nonce: await bell.nonces(order.maker) };
    const liveSig = ethers.Signature.from(await maker.signTypedData(domain, ORDER_TYPES, live));
    await (await bell.connect(taker).fill(live, liveSig.v, liveSig.r, liveSig.s)).wait();
    assert(await give.balanceOf(await taker.getAddress()) === 100n, "taker did not receive the token");
    assert(await take.balanceOf(order.maker) === 40n, "maker did not receive the other side");
    assert(await bellToken.balanceOf(DEAD) === ethers.parseEther("1"), "fill did not burn 1 BELL");
    await fails(bell.connect(taker).fill(live, liveSig.v, liveSig.r, liveSig.s), "BadNonce");
    await (await bell.connect(maker).bump()).wait();
    assert(await bell.nonces(order.maker) === 2n, "bump did not move the nonce");
  }
  passed += 1;
  console.log("ok fill");

  console.log(`${passed} groups passed`);
  await server.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
