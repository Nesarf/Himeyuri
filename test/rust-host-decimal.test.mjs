// 数字成文与解析：Rust 宿主那一侧与 JS 的 String(x) 逐条对。
//
// 样本取自 test/decimal.test.mjs：定位 30 个、随机位模式 3000 个、随机缩放
// 2000 个，共 5,030 个值。五节：一、成文逐字一致；二、String(x) 读回位模式；
// 三、排版的分界点；四、认什么拒什么；五、成文再解析的往返。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { 位, 由位 } from "../src/numbers.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WASM = path.join(ROOT, "rust", "hmyr-host", "hmyr_host.wasm");

let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

ok("rust/hmyr-host/hmyr_host.wasm 在盘上", fs.existsSync(WASM), WASM);
const 模块 = new WebAssembly.Module(fs.readFileSync(WASM));
const 导出 = new WebAssembly.Instance(模块).exports;
ok("导出 format_number / parse_number",
   ["format_number", "parse_number"].every((k) => typeof 导出[k] === "function"),
   Object.keys(导出).join(" "));

const 字出口 = 导出.alloc_words(32);   // 64 个 u16
const 数出口 = 导出.alloc_out();

const 成文 = (x) => {
  const b = 位(x);
  const lo = Number(b & 0xffffffffn);
  const hi = Number((b >> 32n) & 0xffffffffn);
  const n = 导出.format_number(lo, hi, 字出口, 64);
  if (n < 0) return null;
  return String.fromCharCode(...new Uint16Array(导出.memory.buffer, 字出口, n));
};

const 解析 = (s) => {
  const 单元 = [];
  for (let i = 0; i < s.length; i++) 单元.push(s.charCodeAt(i));
  const n = 单元.length;
  const 词数 = Math.max(1, (n + 1) >> 1);
  const ptr = 导出.alloc_words(词数);
  if (n > 0) new Uint16Array(导出.memory.buffer, ptr, n).set(单元);
  const st = 导出.parse_number(ptr, n, 数出口);
  导出.free_words(ptr, 词数);
  if (st !== 0) return null;
  return new Float64Array(导出.memory.buffer, 数出口, 1)[0];
};

const 定位 = [
  0, -0, 1, -1, 0.1, 0.2, 0.3, 1 / 3, 1e21, 1e-7, 1e-6, 1e20, 1e22, 123456789012345680000,
  9007199254740992, 9007199254740993, 5e-324, 1.7976931348623157e308,
  2.2250738585072014e-308, 1e-310, 0.30000000000000004, 1e308, 100, 0.5, 3.5,
  1234.5678, 1e100, 1e-100, 1.5e-10, 123456789012345678,
];
let 种 = 20261023;
const 随 = () => { 种 = (种 * 1103515245 + 12345) % 2147483648; return 种 / 2147483648; };
const 随值 = [];
for (let i = 0; i < 3000; i++) {
  const b = (BigInt(Math.floor(随() * 0x100000000)) << 32n) | BigInt(Math.floor(随() * 0x100000000));
  随值.push(由位(b));
}
for (let i = 0; i < 2000; i++) 随值.push((随() - 0.5) * Math.pow(10, Math.floor(随() * 40) - 20));
const 全 = [...定位, ...随值];

console.log("一、成文：" + 全.length + " 个值，逐字对照 JS 的 String(x)");
{
  const 坏 = [];
  for (const x of 全) {
    const 得 = 成文(x);
    const 应 = String(x);
    if (得 !== 应 && 坏.length < 8) 坏.push(应 + " -> " + 得);
  }
  ok("一字不差", 坏.length === 0, 坏.join(" · "));
}

console.log("二、解析：String(x) 读回同一个位模式");
{
  const 坏 = [];
  let 次数 = 0;
  for (const x of 全) {
    if (!Number.isFinite(x) || Object.is(x, -0)) continue;
    次数++;
    const 得 = 解析(String(x));
    if (得 === null || 位(得) !== 位(x)) {
      if (坏.length < 8) 坏.push(String(x) + " -> " + (得 === null ? "null" : String(得)));
    }
  }
  ok(次数 + " 个串一位不差", 坏.length === 0, 坏.join(" · "));
}

console.log("三、排版：定点与指数形式的分界");
{
  const 表 = [
    [1e21, "1e+21"],
    [1e20, "100000000000000000000"],
    [1e-7, "1e-7"],
    [1e-6, "0.000001"],
    [123456789012345680000, "123456789012345680000"],
    [0.30000000000000004, "0.30000000000000004"],
    [1.7976931348623157e308, "1.7976931348623157e+308"],
    [5e-324, "5e-324"],
    [-0, "0"],
    [NaN, "NaN"],
    [Infinity, "Infinity"],
    [-Infinity, "-Infinity"],
  ];
  for (const [值, 应] of 表) {
    const 得 = 成文(值);
    ok("成文(" + String(值) + ") 是 " + 应, 得 === 应, String(得));
  }
}

console.log("四、解析认什么、拒什么");
{
  ok("零位", 位(解析("0")) === 0n);
  ok("负零位（带符号）", 位(解析("-0")) === 0x8000000000000000n);
  ok("点在前面的那种写法", 位(解析(".5")) === 位(0.5));
  ok("点在后头的也算", 位(解析("5.")) === 位(5));
  ok("带正号的指数", 位(解析("1e+3")) === 位(1000));
  ok("大写得下去的指数", 位(解析("1E3")) === 位(1000));
  ok("首尾空白裁掉", 位(解析("  -1.5\t")) === 位(-1.5) && 位(解析("\u{FEFF}2 ")) === 位(2));
  ok("溢出给无穷", 位(解析("1e400")) === 位(Infinity));
  ok("下溢给零", 位(解析("1e-400")) === 0n);
  ok("十六进制不认", 解析("0x10") === null);
  ok("NaN 字母不认", 解析("NaN") === null);
  ok("空串不认", 解析("") === null);
  ok("只有点不认", 解析(".") === null);
  ok("中间夹字母不认", 解析("1a2") === null);
  ok("Infinity 不认", 解析("Infinity") === null);
}

console.log("五、往返：成文再解析回同一个位模式");
{
  const 坏 = [];
  let 次数 = 0;
  for (const x of 全) {
    if (!Number.isFinite(x) || Object.is(x, -0)) continue;
    次数++;
    const 串 = 成文(x);
    const 得 = 解析(串);
    if (串 === null || 得 === null || 位(得) !== 位(x)) {
      if (坏.length < 8) 坏.push(String(x) + " -> " + 串 + " -> " + String(得));
    }
  }
  ok(次数 + " 个值往返不变", 坏.length === 0, 坏.join(" · "));
}

导出.free_words(字出口, 32);
导出.free_out(数出口);

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
