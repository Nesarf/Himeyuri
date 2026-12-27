// 宿主运行时第一块的判据：Rust 那台对同一份指令与 JS 的虚拟机给出同一个答案。
//
// 这一份是 design/RUSTHOST.txt 第一条判据的最先一小格：同一份程序，两台机器对答案。
// 范围是数值子集：值只有 空 / 布尔 / 数，指令是 常量、取、存、弃、负、加、减、乘、除、
// 布尔、跳、假跳、真跳、返回，外加数值比较六条。
//
// 五节：一、wasm 产物与导出；二、同一批程序两台机器同一个答案；三、除零两台都停；
// 四、反向：不认的操作码交回错码，不是 0；五、cargo 在的话从源码重编一遍。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { 虚拟机 } from "../src/vm.mjs";
import { 本机能力 } from "../src/capabilities.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WASM = path.join(ROOT, "rust", "hmyr-host", "hmyr_host.wasm");

let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 码表 = {
  常量: 0, 取: 1, 存: 2, 弃: 3, 负: 4, 加: 5, 减: 6, 乘: 7, 除: 8, 布尔: 9,
  跳: 10, 假跳: 11, 真跳: 12, 返回: 13, 等: 14, 不等: 15, 小: 16, 大: 17, 小等: 18, 大等: 19,
};

console.log("一、wasm 产物与导出");
ok("rust/hmyr-host/hmyr_host.wasm 在盘上", fs.existsSync(WASM), WASM);
const 模块 = new WebAssembly.Module(fs.readFileSync(WASM));
const 导出 = new WebAssembly.Instance(模块).exports;
ok("导出 alloc_words / alloc_out / run",
   typeof 导出.alloc_words === "function" && typeof 导出.alloc_out === "function" && typeof 导出.run === "function",
   Object.keys(导出).join(" "));

const 编 = (指令们, 槽数) => {
  const n = 指令们.length * 5;
  const ptr = 导出.alloc_words(n);
  const 视 = new Uint32Array(导出.memory.buffer, ptr, n);
  let at = 0;
  for (const it of 指令们) {
    const op = it[0];
    const 位 = new DataView(new ArrayBuffer(8));
    if (op === "常量") 位.setFloat64(0, it[1], true);
    视[at++] = 码表[op];
    视[at++] = op === "常量" ? 0 : (it[1] ?? 0);
    视[at++] = op === "存" && it[2] === true ? 1 : 0;
    视[at++] = 位.getUint32(0, true);
    视[at++] = 位.getUint32(4, true);
  }
  const out = 导出.alloc_out();
  const st = 导出.run(ptr, n, 槽数, out);
  let 值 = null;
  if (st === 0) 值 = new Float64Array(导出.memory.buffer, out, 1)[0];
  导出.free_words(ptr, n);
  导出.free_out(out);
  return { st, 值 };
};

const JS码 = (指令们) => 指令们.map((it) => {
  const op = it[0];
  if (op === "常量") return { op, a: it[1] };
  if (op === "存取") return {};
  if (op === "存") return { op, a: it[1], b: it[2] === true };
  if (["取", "跳", "假跳", "真跳"].includes(op)) return { op, a: it[1] };
  return { op };
});

const 能力 = 本机能力();
const JS跑 = (指令们, 槽数) => {
  const 程序 = {
    函数族: new Map([["main", { 名: "main", 参数量: 0, 槽数, 效果: [], 码: JS码(指令们) }]]),
    全局册: [],
  };
  const vm = new 虚拟机(程序, { capabilities: 能力, write: () => {} });
  return vm.调用("main", [], null);
};

console.log("二、两台机器对同一批程序给同一个答案");
{
  const 套 = [
    { 名: "常量加常量 1.5 + 2.5 = 4", 槽: 2, 码: [["常量", 1.5], ["常量", 2.5], ["加"], ["返回"]] },
    { 名: "存与取：5 * 3 = 15", 槽: 2, 码: [["常量", 5], ["存", 0, true], ["取", 0], ["常量", 3], ["乘"], ["存", 0, true], ["取", 0], ["返回"]] },
    { 名: "减与负：(10 - 4) 取负 = -6", 槽: 1, 码: [["常量", 10], ["常量", 4], ["减"], ["负"], ["返回"]] },
    { 名: "除：7 / 2 = 3.5", 槽: 1, 码: [["常量", 7], ["常量", 2], ["除"], ["返回"]] },
    { 名: "循环：1 加到 10 = 55", 槽: 2, 码: [
      ["常量", 0], ["存", 0, true], ["常量", 10], ["存", 1, true],
      ["取", 1], ["假跳", 15], ["取", 0], ["取", 1], ["加"], ["存", 0, true],
      ["取", 1], ["常量", 1], ["减"], ["存", 1, true], ["跳", 4],
      ["取", 0], ["返回"],
    ] },
    { 名: "比较后跳：3 < 2 是假，走另一边 = 200", 槽: 1, 码: [
      ["常量", 3], ["常量", 2], ["小"], ["假跳", 6], ["常量", 100], ["返回"], ["常量", 200], ["返回"],
    ] },
  ];
  for (const t of 套) {
    const r = 编(t.码, t.槽);
    const j = JS跑(t.码, t.槽);
    ok(t.名, r.st === 0 && j.ok === true && r.值 === j.值,
       "Rust=" + JSON.stringify(r) + " · JS=" + JSON.stringify(j));
  }
}

console.log("三、除零两台都停");
{
  const 码 = [["常量", 1], ["常量", 0], ["除"], ["返回"]];
  const r = 编(码, 1);
  const j = JS跑(码, 1);
  ok("Rust 交回错码 1（除零）", r.st === 1, "st=" + r.st);
  ok("JS 那台也停下（ok 为假）", j.ok === false, JSON.stringify(j));
  ok("JS 的码是 HMYR-行-012", j.码 === "HMYR-行-012", String(j.码));
}

console.log("四、反向：不认的操作码交回错码 6");
{
  const ptr = 导出.alloc_words(5);
  const 视 = new Uint32Array(导出.memory.buffer, ptr, 5);
  视[0] = 99;
  const out = 导出.alloc_out();
  const st = 导出.run(ptr, 5, 1, out);
  ok("不认的操作码不是 0", st === 6, "st=" + st);
  导出.free_words(ptr, 5);
  导出.free_out(out);
}

console.log("五、cargo 在的话从源码重编一遍");
{
  const 有cargo = (() => {
    try { return spawnSync("cargo", ["--version"], { encoding: "utf8" }).status === 0; } catch { return false; }
  })();
  const 有目标 = (() => {
    try {
      const r = spawnSync("rustup", ["target", "list", "--installed"], { encoding: "utf8" });
      return r.status === 0 && String(r.stdout).includes("wasm32-unknown-unknown");
    } catch { return false; }
  })();
  if (!有cargo || !有目标) {
    console.log("  跳过：没有 cargo 或没有 wasm32-unknown-unknown 目标");
  } else {
    const r = spawnSync("cargo",
      ["build", "--release", "--target", "wasm32-unknown-unknown", "--manifest-path",
        path.join(ROOT, "rust", "hmyr-host", "Cargo.toml")],
      { encoding: "utf8", timeout: 300000 });
    ok("cargo build 成功", r.status === 0, String(r.stderr).slice(0, 300));
  }
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
