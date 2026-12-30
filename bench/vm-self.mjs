// 自举 VM 的基准：同一份探针，量「HMYR 写的字节码机」驮着自举层跑示例要多久。
//
// 为什么单独一份，不并进 tools/bench.mjs：tools/bench.mjs 量的是 JS 侧的词法、
// 语法、求值与自举词法，单位是毫秒；这一份量的是 C 那台驮着 self/vm.hmoca、
// self/vm.hmoca 再驮着 runtime/run.hmoks 跑一份源码，单位是秒。两者差三个数量级，
// 放在一起小数字会被淹没。
//
// 与 test/vm-boot.test.mjs 同一条路：编 conformance/vm-boot.hmoca 的字节码 →
// 装上 runtime/run.hmoks → 让 C 机器跑 examples/hello.hmoca 与
// conformance/vm-hands.hmoca。期望值不写死：从 src/vm.mjs 跑同一份源码取出来，
// 脚本只报「同 / 不同」，写死常数等于把我对这语言的理解抄两遍。
//
//   node bench/vm-self.mjs
//   node bench/vm-self.mjs --runs 3
//
// 不进 tools/check-all.mjs：它回答「多快」，不回答「对不对」；阈值的红留给套件。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadUnit } from "../src/loader.mjs";
import { 编译模块, 合并程序 } from "../src/bytecode.mjs";
import { 写程序 } from "../src/code-file.mjs";
import { 跑字节码 } from "../src/vm.mjs";
import { 本机能力 } from "../src/capabilities.mjs";
import { 编C机器 } from "../src/cc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const 参 = process.argv.slice(2);
const 次数 = (() => {
  const i = 参.indexOf("--runs");
  const n = i >= 0 ? Number(参[i + 1]) : 1;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
})();

const 编 = (相对) => {
  const u = loadUnit(path.join(ROOT, 相对));
  if (!u.ok) return null;
  return 写程序(合并程序(
    u.order.map((f) => 编译模块(u.modules.get(f))),
    编译模块(u.modules.get(u.order[u.order.length - 1])),
  ));
};

const 中位 = (数们) => {
  const 排 = [...数们].sort((a, b) => a - b);
  return 排.length % 2 ? 排[(排.length - 1) / 2] : (排[排.length / 2 - 1] + 排[排.length / 2]) / 2;
};

const 有编译器 = (() => {
  try { return spawnSync("gcc", ["--version"], { encoding: "utf8" }).status === 0; } catch { return false; }
})();
if (!有编译器) {
  console.log("  跳过  这台机器上没有 gcc");
  process.exit(0);
}

const 探针 = 编("conformance/vm-boot.hmoca");
if (!探针) {
  console.error("conformance/vm-boot.hmoca 编不动");
  process.exit(2);
}
const 自举 = path.join(ROOT, "runtime/run.hmoks");
if (!fs.existsSync(自举)) {
  console.error("缺 runtime/run.hmoks：" + 自举);
  process.exit(2);
}

const 临 = fs.mkdtempSync(path.join(os.tmpdir(), "hmyr-vm-self-"));
const exe = path.join(临, "hmyr-vm-self");
const 编起 = Date.now();
const c = 编C机器(exe);
const 编秒 = (Date.now() - 编起) / 1000;
if (c.status !== 0) {
  console.error("C 那台编不出来：" + String(c.stderr).slice(0, 200));
  process.exit(2);
}
const 器路 = path.join(临, "vm-boot.hmoks");
fs.writeFileSync(器路, 探针);

// 步限放到 C 机器认的最大那一档：这一跑是「解释器套解释器」，默认五百万步
// 连自举层的一个函数都走不完。HMYR_OPS 让每次跑把 ops 打到 stderr。
const 环境 = { ...process.env, HMYR_STEPS: "2000000000", HMYR_GC: "1", HMYR_MEM_LIMIT: "0", HMYR_OPS: "1" };

const 量 = (名, 期望, ...参数) => {
  const 秒们 = [];
  const 步们 = [];
  let 对 = true;
  let 最后出 = "";
  for (let k = 0; k < 次数; k++) {
    const 起 = Date.now();
    const r = spawnSync(exe, [器路, 自举, ...参数], {
      encoding: "utf8", timeout: 1800000, env: 环境, cwd: ROOT,
    });
    秒们.push((Date.now() - 起) / 1000);
    const 出 = String(r.stdout || "");
    最后出 = 出;
    const 首行 = (出.split("\n")[0] || "").trim();
    const 步 = /^ops=(\d+)/m.exec(String(r.stderr || ""));
    if (步) 步们.push(Number(步[1]));
    if (r.status !== 0 || 首行 !== 期望) 对 = false;
  }
  const 中 = 中位(秒们);
  const 步文 = 步们.length ? " · ops " + Math.round(中位(步们)) : "";
  console.log("  " + 名.padEnd(34) + 中.toFixed(2).padStart(8) + " s"
    + (次数 > 1 ? "（" + 次数 + " 次，中位）" : "") + 步文
    + " · " + (对 ? "同 src/vm.mjs" : "与 src/vm.mjs 不同"));
  if (!对) {
    console.log("    末次首行：" + (最后出.split("\n")[0] || "") + "（期望 " + 期望 + "）");
  }
  return 对;
};

console.log("  测于 " + new Date().toISOString().slice(0, 19).replace("T", " ") + " · Node " + process.version);
console.log("  编 C 机器 " + 编秒.toFixed(1) + " s · runtime/run.hmoks "
  + Math.round(fs.statSync(自举).size / 1024) + " KB");
console.log("");

let 全对 = true;

// 期望值：examples/hello.hmoca 打 5，而 conformance/vm-hands.hmoca 的值从 src/vm.mjs 取。
const hello期望 = "5";
全对 = 量("自举链跑 hello.hmoca", hello期望, "examples/hello.hmoca") && 全对;

const 源路 = path.join(ROOT, "conformance/vm-hands.hmoca");
const u = loadUnit(源路);
const vm = 跑字节码(u, { capabilities: 本机能力() });
const 那 = vm.调用("main", []);
const hands期望 = 那.ok ? String(那.值) : ("失败：" + 那.话);
全对 = 量("自举链跑 vm-hands.hmoca", hands期望, "conformance/vm-hands.hmoca") && 全对;

try { fs.rmSync(临, { recursive: true, force: true }); } catch { /* Windows 上偶尔还被占着，留给系统清 */ }
process.exit(全对 ? 0 : 1);
