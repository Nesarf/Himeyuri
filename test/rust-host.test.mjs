// 宿主运行时第一块的判据：Rust 那台对同一份指令与 JS 的虚拟机给出同一个答案。
//
// 这一份是 design/RUSTHOST.txt 第一条判据的最先一小格：同一份程序，两台机器对答案。
//
// 第一节之后是数值子集，第二节后半起是带堆的那一版：串（UTF-16 码元）、元组、记录，
// 以及标记清扫的 GC（阈值由 set_threshold 压低，跑一个循环看 gc_runs 有没有动）。
//
// 九节：一、wasm 产物与导出；二、同一批程序两台机器同一个答案；三、除零两台都停；
// 四、反向：不认的操作码交回错码 6；五、GC 会动（含跨调用的根）；六、步数上限与错误路径；
// 七、cargo 在的话从源码重编一遍；八、调函数：函数表与调用帧；九、调内置：最小一组。
//
// 2026-12-28 第十节：成串（str）、字符串拼接与完整相等判断。
// 每条程序把结果用「等 + 假跳」翻成 111/222 返回，因为顶层返回值只接数值。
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
  常量串: 20, 组: 21, 索引: 22, 字段: 23, 记录: 24,
  余: 25, 假跳留: 26, 真跳留: 27, 全域取: 28, 全域存: 29, 调函数: 30, 调内置: 31,
};

console.log("一、wasm 产物与导出");
ok("rust/hmyr-host/hmyr_host.wasm 在盘上", fs.existsSync(WASM), WASM);
const 模块 = new WebAssembly.Module(fs.readFileSync(WASM));
const 导出 = new WebAssembly.Instance(模块).exports;
ok("导出 alloc_words / alloc_out / run / run_program / set_threshold / gc_runs",
   ["alloc_words", "alloc_out", "run", "run_program", "set_threshold", "gc_runs"].every((k) => typeof 导出[k] === "function"),
   Object.keys(导出).join(" "));

const 编 = (指令们, 槽数) => {
  const 字 = [];
  const 串 = [];
  const 放串 = (s) => {
    const off = 串.length;
    for (let i = 0; i < s.length; i++) 串.push(s.charCodeAt(i));
    return off;
  };
  const 推 = (op, a = 0, b = 0, val = undefined) => {
    const 位 = new DataView(new ArrayBuffer(8));
    if (val !== undefined) 位.setFloat64(0, val, true);
    字.push(码表[op], a, b, 位.getUint32(0, true), 位.getUint32(4, true));
  };
  for (const it of 指令们) {
    const op = it[0];
    if (op === "常量") 推("常量", 0, 0, it[1]);
    else if (op === "常量串") { const off = 放串(it[1]); 推("常量串", off, it[1].length); }
    else if (op === "字段") { const off = 放串(it[1]); 推("字段", off, it[1].length); }
    else if (op === "记录") {
      const 名 = it[1];
      const start = 串.length;
      for (const nm of 名) {
        串.push(nm.length);
        for (let i = 0; i < nm.length; i++) 串.push(nm.charCodeAt(i));
      }
      推("记录", start, 名.length);
    }
    else if (op === "存") 推("存", it[1], it[2] === true ? 1 : 0);
    else if (op === "调函数") { const off = 放串(it[1]); 字.push(码表["调函数"], off, it[1].length, it[2], 0); }
    else if (op === "调内置") { const off = 放串(it[1]); 字.push(码表["调内置"], off, it[1].length, it[2], 0); }
    else if (op === "全域取" || op === "全域存") { const off = 放串(it[1]); 推(op, off, it[1].length); }
    else if (op === "假跳留" || op === "真跳留") 推(op, it[1]);
    else if (op === "取" || op === "跳" || op === "假跳" || op === "真跳") 推(op, it[1]);
    else if (op === "组") 推("组", it[1]);
    else 推(op, 0, 0);
  }

  const n = 字.length;
  const ptr = 导出.alloc_words(n);
  const slen = 串.length;
  const sptr = slen > 0 ? 导出.alloc_words((slen + 1) >> 1) : 0;
  const 视 = new Uint32Array(导出.memory.buffer, ptr, n);
  视.set(字);
  if (slen > 0) new Uint16Array(导出.memory.buffer, sptr, slen).set(串);
  const out = 导出.alloc_out();
  const st = 导出.run(ptr, n, 槽数, sptr, slen, out);
  let 值 = null;
  if (st === 0) 值 = new Float64Array(导出.memory.buffer, out, 1)[0];
  导出.free_words(ptr, n);
  if (slen > 0) 导出.free_words(sptr, (slen + 1) >> 1);
  导出.free_out(out);
  return { st, 值 };
};

const JS码 = (指令们) => 指令们.map((it) => {
  const op = it[0];
  if (op === "常量") return { op, a: it[1] };
  if (op === "常量串") return { op: "常量", a: it[1] };
  if (op === "字段") return { op: "字段", a: it[1] };
  if (op === "记录") return { op: "记录", a: it[1] };
  if (op === "组") return { op: "组", a: it[1] };
  if (op === "存") return { op, a: it[1], b: it[2] === true };
  if (op === "全域取" || op === "全域存") return { op, a: it[1] };
  if (op === "调函数") return { op, a: it[1], b: it[2] };
  if (op === "调内置") return { op, a: it[1], b: it[2] };
  if (["取", "跳", "假跳", "真跳", "假跳留", "真跳留"].includes(op)) return { op, a: it[1] };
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

// 多函数程序：头部是 [主函数序号, 函数个数]，随后每函数六个 u32
// （名字串偏移、名字串长、参数量、槽数、码起、码数），再是指令块。
const 编程序 = (函们, 主名 = "main") => {
  const 串 = [];
  const 放串 = (s) => {
    const off = 串.length;
    for (let i = 0; i < s.length; i++) 串.push(s.charCodeAt(i));
    return off;
  };
  const 码块 = [];
  for (const 函 of 函们) {
    const 字 = [];
    const 推 = (op, a = 0, b = 0, val = undefined) => {
      const 位 = new DataView(new ArrayBuffer(8));
      if (val !== undefined) 位.setFloat64(0, val, true);
      字.push(码表[op], a, b, 位.getUint32(0, true), 位.getUint32(4, true));
    };
    for (const it of 函.码) {
      const op = it[0];
      if (op === "常量") 推("常量", 0, 0, it[1]);
      else if (op === "常量串") { const off = 放串(it[1]); 推("常量串", off, it[1].length); }
      else if (op === "字段") { const off = 放串(it[1]); 推("字段", off, it[1].length); }
      else if (op === "记录") {
        const 名 = it[1];
        const start = 串.length;
        for (const nm of 名) {
          串.push(nm.length);
          for (let i = 0; i < nm.length; i++) 串.push(nm.charCodeAt(i));
        }
        推("记录", start, 名.length);
      }
      else if (op === "存") 推("存", it[1], it[2] === true ? 1 : 0);
      else if (op === "调函数") { const off = 放串(it[1]); 字.push(码表["调函数"], off, it[1].length, it[2], 0); }
    else if (op === "调内置") { const off = 放串(it[1]); 字.push(码表["调内置"], off, it[1].length, it[2], 0); }
      else if (op === "全域取" || op === "全域存") { const off = 放串(it[1]); 推(op, off, it[1].length); }
      else if (op === "假跳留" || op === "真跳留") 推(op, it[1]);
      else if (op === "取" || op === "跳" || op === "假跳" || op === "真跳") 推(op, it[1]);
      else if (op === "组") 推("组", it[1]);
      else 推(op, 0, 0);
    }
    码块.push(字);
  }
  const 主 = 函们.findIndex((f) => f.名 === 主名);
  if (主 < 0) throw new Error("没有主函数 " + 主名);
  const 头字 = [主, 函们.length];
  let 起 = 0;
  for (let i = 0; i < 函们.length; i++) {
    const f = 函们[i];
    const off = 放串(f.名);
    头字.push(off, f.名.length, f.参数量 ?? 0, f.槽数, 起, f.码.length);
    起 += f.码.length;
  }
  const 全字 = 头字.concat(...码块);
  const n = 全字.length;
  const ptr = 导出.alloc_words(n);
  const slen = 串.length;
  const sptr = slen > 0 ? 导出.alloc_words((slen + 1) >> 1) : 0;
  new Uint32Array(导出.memory.buffer, ptr, n).set(全字);
  if (slen > 0) new Uint16Array(导出.memory.buffer, sptr, slen).set(串);
  const out = 导出.alloc_out();
  const st = 导出.run_program(ptr, n, sptr, slen, out);
  let 值 = null;
  if (st === 0) 值 = new Float64Array(导出.memory.buffer, out, 1)[0];
  导出.free_words(ptr, n);
  if (slen > 0) 导出.free_words(sptr, (slen + 1) >> 1);
  导出.free_out(out);
  return { st, 值 };
};

const JS跑程序 = (函们, 主名 = "main") => {
  const 程序 = {
    函数族: new Map(函们.map((f) => [f.名, {
      名: f.名, 参数量: f.参数量 ?? 0, 槽数: f.槽数, 效果: [], 码: JS码(f.码),
    }])),
    全局册: [],
  };
  const vm = new 虚拟机(程序, { capabilities: 能力, write: () => {} });
  return vm.调用(主名, [], null);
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
    { 名: "元组：[10, 20, 30] 取第 1 个 = 20", 槽: 1, 码: [
      ["常量", 10], ["常量", 20], ["常量", 30], ["组", 3], ["常量", 1], ["索引"], ["返回"],
    ] },
    { 名: "记录：{a: 5, b: 7} 取字段 b = 7", 槽: 1, 码: [
      ["常量", 5], ["常量", 7], ["记录", ["a", "b"]], ["字段", "b"], ["返回"],
    ] },
    { 名: "元组相加：[1, 2] + [3] 取第 2 个 = 3", 槽: 1, 码: [
      ["常量", 1], ["常量", 2], ["组", 2], ["常量", 3], ["组", 1], ["加"], ["常量", 2], ["索引"], ["返回"],
    ] },
    { 名: "串取码元得一位串，与 \"B\" 相等：\"AB\"[1] === \"B\" → 111", 槽: 1, 码: [
      ["常量串", "AB"], ["常量", 1], ["索引"], ["常量串", "B"], ["等"], ["布尔"], ["假跳", 9],
      ["常量", 111], ["返回"], ["常量", 222], ["返回"],
    ] },
    { 名: "余：7 % 3 = 1", 槽: 1, 码: [["常量", 7], ["常量", 3], ["余"], ["返回"]] },
    { 名: "假跳留：栈顶为假就跳、不弹（→ 222）", 槽: 1, 码: [
      ["常量", 0], ["假跳留", 4], ["常量", 111], ["返回"], ["常量", 222], ["返回"],
    ] },
    { 名: "真跳留：栈顶为真就跳、不弹（→ 222）", 槽: 1, 码: [
      ["常量", 1], ["真跳留", 4], ["常量", 111], ["返回"], ["常量", 222], ["返回"],
    ] },
    { 名: "串比较：\"A\" < \"B\" → 111", 槽: 1, 码: [
      ["常量串", "A"], ["常量串", "B"], ["小"], ["布尔"], ["假跳", 7], ["常量", 111], ["返回"],
      ["常量", 222], ["返回"],
    ] },
    { 名: "全域：存 5 到 x 再取回 = 5", 槽: 1, 码: [["常量", 5], ["全域存", "x"], ["全域取", "x"], ["返回"]] },
    { 名: "布尔当数：true + 1 = 2", 槽: 1, 码: [["常量", 1], ["常量", 1], ["等"], ["常量", 1], ["加"], ["返回"]] },
    { 名: "布尔相等：true == false 是假 → 222", 槽: 1, 码: [
      ["常量", 1], ["常量", 1], ["等"], ["常量", 1], ["常量", 2], ["等"], ["等"],
      ["假跳", 10], ["常量", 111], ["返回"], ["常量", 222], ["返回"],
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
  const st = 导出.run(ptr, 5, 1, 0, 0, out);
  ok("不认的操作码不是 0", st === 6, "st=" + st);
  导出.free_words(ptr, 5);
  导出.free_out(out);
}

console.log("五、GC 会动：把阈值压低，跑一个造元组的循环");
{
  导出.set_threshold(64);
  const 前 = 导出.gc_runs();
  const 码 = [
    ["常量", 200], ["存", 0, true],
    ["取", 0], ["假跳", 12],
    ["常量", 1], ["组", 1], ["弃"],
    ["取", 0], ["常量", 1], ["减"], ["存", 0, true], ["跳", 2],
    ["常量", 7], ["返回"],
  ];
  const r = 编(码, 1);
  const 后 = 导出.gc_runs();
  ok("循环跑完、答案对（7）", r.st === 0 && r.值 === 7, JSON.stringify(r));
  ok("GC 至少跑过一次", 后 > 前, 前 + " -> " + 后);
  导出.set_threshold(65536);
}

console.log("五之二、跨调用的 GC：调用者的槽与栈也是根");
{
  导出.set_threshold(64);
  const 函们 = [
    { 名: "main", 参数量: 0, 槽数: 2, 码: [
      ["常量", 42], ["组", 1], ["存", 0, true],
      ["常量", 200], ["存", 1, true],
      ["取", 1], ["假跳", 14],
      ["调函数", "garbage", 0], ["弃"],
      ["取", 1], ["常量", 1], ["减"], ["存", 1, true], ["跳", 5],
      ["取", 0], ["常量", 0], ["索引"], ["返回"],
    ] },
    { 名: "garbage", 参数量: 0, 槽数: 1, 码: [["常量", 1], ["组", 1], ["弃"], ["常量", 7], ["返回"]] },
  ];
  const 前 = 导出.gc_runs();
  const r = 编程序(函们);
  const 后 = 导出.gc_runs();
  ok("调用者存的元组还在，答案 42", r.st === 0 && r.值 === 42, JSON.stringify(r));
  ok("跨调用期间 GC 至少跑过一次", 后 > 前, 前 + " -> " + 后);
  导出.set_threshold(65536);
}

console.log("六、步数上限与错误路径");
{
  导出.set_step_limit(50);
  const r = 编([["跳", 0]], 1);
  ok("无限循环撞步数上限，交回错码 4", r.st === 4, "st=" + r.st);
  导出.set_step_limit(5000000);

  {
    const r2 = 编([["常量", 1], ["组", 1], ["常量", 5], ["索引"], ["返回"]], 1);
    ok("索引越界交回错码 8", r2.st === 8, "st=" + r2.st);
  }
  {
    const r2 = 编([["常量", 1], ["记录", ["a"]], ["字段", "b"], ["返回"]], 1);
    ok("字段缺失交回错码 9", r2.st === 9, "st=" + r2.st);
  }
  {
    const r2 = 编([["返回"]], 1);
    ok("空栈返回交回错码 2", r2.st === 2, "st=" + r2.st);
  }
  {
    const r2 = 编([["常量", 1], ["存", 5, true], ["返回"]], 1);
    ok("槽越界交回错码 7", r2.st === 7, "st=" + r2.st);
  }
}

console.log("七、cargo 在的话从源码重编一遍");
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

console.log("八、调函数：函数表与调用帧");
{
  const 试 = (名, 函们, 期望) => {
    const r = 编程序(函们);
    const j = JS跑程序(函们);
    ok(名, r.st === 0 && j.ok === true && r.值 === j.值 && r.值 === 期望,
       "Rust=" + JSON.stringify(r) + " · JS=" + JSON.stringify(j));
  };
  试("add(2,3) = 5", [
    { 名: "main", 参数量: 0, 槽数: 1, 码: [["常量", 2], ["常量", 3], ["调函数", "add", 2], ["返回"]] },
    { 名: "add", 参数量: 2, 槽数: 2, 码: [["取", 0], ["取", 1], ["加"], ["返回"]] },
  ], 5);
  试("递归阶乘 fact(5) = 120", [
    { 名: "main", 参数量: 0, 槽数: 1, 码: [["常量", 5], ["调函数", "fact", 1], ["返回"]] },
    { 名: "fact", 参数量: 1, 槽数: 1, 码: [
      ["取", 0], ["常量", 1], ["小等"], ["假跳", 6],
      ["常量", 1], ["返回"],
      ["取", 0], ["取", 0], ["常量", 1], ["减"], ["调函数", "fact", 1], ["乘"], ["返回"],
    ] },
  ], 120);
  试("调用者栈保留：10 + foo(20) = 15", [
    { 名: "main", 参数量: 0, 槽数: 1, 码: [["常量", 10], ["常量", 20], ["调函数", "foo", 1], ["加"], ["返回"]] },
    { 名: "foo", 参数量: 1, 槽数: 1, 码: [["常量", 5], ["返回"]] },
  ], 15);
  试("非数值返回：foo 交回元组，main 取第 1 项 = 8", [
    { 名: "main", 参数量: 0, 槽数: 1, 码: [["调函数", "foo", 0], ["常量", 1], ["索引"], ["返回"]] },
    { 名: "foo", 参数量: 0, 槽数: 1, 码: [["常量", 7], ["常量", 8], ["组", 2], ["返回"]] },
  ], 8);
  试("嵌套调用：add(add(1,2),3) = 6", [
    { 名: "main", 参数量: 0, 槽数: 1, 码: [
      ["常量", 1], ["常量", 2], ["调函数", "add", 2], ["常量", 3], ["调函数", "add", 2], ["返回"],
    ] },
    { 名: "add", 参数量: 2, 槽数: 2, 码: [["取", 0], ["取", 1], ["加"], ["返回"]] },
  ], 6);

  const 参数错 = 编程序([
    { 名: "main", 参数量: 0, 槽数: 1, 码: [["常量", 1], ["调函数", "add", 1], ["返回"]] },
    { 名: "add", 参数量: 2, 槽数: 2, 码: [["取", 0], ["取", 1], ["加"], ["返回"]] },
  ]);
  ok("参数数不匹配交回错码 11", 参数错.st === 11, "st=" + 参数错.st);

  const 无名 = 编程序([
    { 名: "main", 参数量: 0, 槽数: 1, 码: [["调函数", "nope", 0], ["返回"]] },
  ]);
  ok("调一个不存在的函数交回错码 10", 无名.st === 10, "st=" + 无名.st);

  const 深 = 编程序([
    { 名: "main", 参数量: 0, 槽数: 1, 码: [["调函数", "f", 0], ["返回"]] },
    { 名: "f", 参数量: 0, 槽数: 1, 码: [["调函数", "f", 0], ["返回"]] },
  ]);
  ok("调用深度超限交回错码 12", 深.st === 12, "st=" + 深.st);

  {
    const ptr = 导出.alloc_words(2);
    new Uint32Array(导出.memory.buffer, ptr, 2).set([0, 0]);
    const out = 导出.alloc_out();
    const st = 导出.run_program(ptr, 2, 0, 0, out);
    ok("空函数表交回错码 6", st === 6, "st=" + st);
    导出.free_words(ptr, 2);
    导出.free_out(out);
  }
}

console.log("九、调内置：最小一组");
{
  const 试 = (名, 函们, 期望) => {
    const r = 编程序(函们);
    const j = JS跑程序(函们);
    ok(名, r.st === 0 && j.ok === true && r.值 === j.值 && r.值 === 期望,
       "Rust=" + JSON.stringify(r) + " · JS=" + JSON.stringify(j));
  };
  const 码 = (码行, 槽数 = 1) => [{ 名: "main", 参数量: 0, 槽数, 码: 码行 }];
  试("len：串长 abc = 3", 码([["常量串", "abc"], ["调内置", "len", 1], ["返回"]]), 3);
  试("len：元组长度 = 2", 码([["常量", 10], ["常量", 20], ["组", 2], ["调内置", "len", 1], ["返回"]]), 2);
  试("slice 再 len：slice(\"abcdef\",1,4) 长 3", 码([["常量串", "abcdef"], ["常量", 1], ["常量", 4], ["调内置", "slice", 3], ["调内置", "len", 1], ["返回"]]), 3);
  试("slice 起点为负夹到 0：slice(\"abc\",-5,2) 长 2", 码([["常量串", "abc"], ["常量", -5], ["常量", 2], ["调内置", "slice", 3], ["调内置", "len", 1], ["返回"]]), 2);
  试("ord(\"A\") = 65", 码([["常量串", "A"], ["调内置", "ord", 1], ["返回"]]), 65);
  试("ord 代理对：第一个码点 = 128512", 码([["常量串", String.fromCharCode(0xD83D, 0xDE00)], ["调内置", "ord", 1], ["返回"]]), 128512);
  试("chr(65) 再 ord = 65", 码([["常量", 65], ["调内置", "chr", 1], ["调内置", "ord", 1], ["返回"]]), 65);
  试("chr(128512) 是两位码元", 码([["常量", 128512], ["调内置", "chr", 1], ["调内置", "len", 1], ["返回"]]), 2);
  试("to_int 去掉空白：\"  -42 \" = -42", 码([["常量串", "  -42 "], ["调内置", "to_int", 1], ["返回"]]), -42);
  试("abs(-3.5) = 3.5", 码([["常量", -3.5], ["调内置", "abs", 1], ["返回"]]), 3.5);
  试("floor(-1.2) = -2", 码([["常量", -1.2], ["调内置", "floor", 1], ["返回"]]), -2);
  试("int(-1.2) = -1", 码([["常量", -1.2], ["调内置", "int", 1], ["返回"]]), -1);
  试("min(3,1,2) = 1", 码([["常量", 3], ["常量", 1], ["常量", 2], ["调内置", "min", 3], ["返回"]]), 1);
  试("max(3,1,2) = 3", 码([["常量", 3], ["常量", 1], ["常量", 2], ["调内置", "max", 3], ["返回"]]), 3);
  试("abs(true) 走成数 = 1", 码([["常量", 1], ["常量", 1], ["等"], ["调内置", "abs", 1], ["返回"]]), 1);
  试("函数里调内置：measure 交回 len = 2", [
    { 名: "main", 参数量: 0, 槽数: 1, 码: [["常量", 1], ["常量", 2], ["组", 2], ["调函数", "measure", 1], ["返回"]] },
    { 名: "measure", 参数量: 1, 槽数: 1, 码: [["取", 0], ["调内置", "len", 1], ["返回"]] },
  ], 2);

  const 无 = 编程序(码([["调内置", "nope", 0], ["返回"]]));
  ok("不存在的内置交回错码 10", 无.st === 10, "st=" + 无.st);
  const 类 = 编程序(码([["常量", 5], ["调内置", "len", 1], ["返回"]]));
  ok("len 拿到数交回错码 5", 类.st === 5, "st=" + 类.st);
  const 空 = 编程序(码([["常量串", ""], ["调内置", "ord", 1], ["返回"]]));
  ok("ord 空串交回错码 13", 空.st === 13, "st=" + 空.st);
  const 界 = 编程序(码([["常量", -1], ["调内置", "chr", 1], ["返回"]]));
  ok("chr 越界交回错码 13", 界.st === 13, "st=" + 界.st);
  const 非 = 编程序(码([["常量串", "abc"], ["调内置", "to_int", 1], ["返回"]]));
  ok("to_int 非整数串交回错码 13", 非.st === 13, "st=" + 非.st);
  const 零 = 编程序(码([["调内置", "min", 0], ["返回"]]));
  ok("min 不给参数交回错码 11", 零.st === 11, "st=" + 零.st);
}

console.log("十、成串、字符串拼接与完整相等");
{
  const 试 = (名, 函们, 期望) => {
    const r = 编程序(函们);
    const j = JS跑程序(函们);
    ok(名, r.st === 0 && j.ok === true && r.值 === j.值 && r.值 === 期望,
       "Rust=" + JSON.stringify(r) + " · JS=" + JSON.stringify(j));
  };
  const 码 = (码行, 槽数 = 1) => [{ 名: "main", 参数量: 0, 槽数, 码: 码行 }];
  // 把「表达式的结果为真」翻成 111，为假翻成 222。
  const 判 = (表达式) => [...表达式, ["假跳", 表达式.length + 3], ["常量", 111], ["返回"], ["常量", 222], ["返回"]];
  const 是 = (名, 表达式) => 试(名, 码(判(表达式)), 111);
  const 否 = (名, 表达式) => 试(名, 码(判(表达式)), 222);

  是("str(123) = \"123\"", [["常量", 123], ["调内置", "str", 1], ["常量串", "123"], ["等"]]);
  是("str(-0) = \"0\"", [["常量", 0], ["负"], ["调内置", "str", 1], ["常量串", "0"], ["等"]]);
  是("str(true) = \"true\"", [["常量", 1], ["常量", 1], ["等"], ["调内置", "str", 1], ["常量串", "true"], ["等"]]);
  是("str([1, 2]) = \"[1, 2]\"", [["常量", 1], ["常量", 2], ["组", 2], ["调内置", "str", 1], ["常量串", "[1, 2]"], ["等"]]);
  是("str(嵌套元组) = \"[1, [2, 3]]\"", [
    ["常量", 1], ["常量", 2], ["常量", 3], ["组", 2], ["组", 2],
    ["调内置", "str", 1], ["常量串", "[1, [2, 3]]"], ["等"],
  ]);
  是("str(nil) = \"[]\"", [["取", 0], ["调内置", "str", 1], ["常量串", "[]"], ["等"]]);
  是("str(记录) = \"[object Object]\"", [
    ["常量", 5], ["记录", ["a"]], ["调内置", "str", 1], ["常量串", "[object Object]"], ["等"],
  ]);

  是("数 + 串：5 + \"x\" = \"5x\"", [["常量", 5], ["常量串", "x"], ["加"], ["常量串", "5x"], ["等"]]);
  是("串 + 数：\"v=\" + 1.5 = \"v=1.5\"", [["常量串", "v="], ["常量", 1.5], ["加"], ["常量串", "v=1.5"], ["等"]]);
  是("串 + 布尔：\"b:\" + true = \"b:true\"", [
    ["常量串", "b:"], ["常量", 1], ["常量", 1], ["等"], ["加"], ["常量串", "b:true"], ["等"],
  ]);
  是("元组 + 串：[1, 2] + \"!\" = \"[1, 2]!\"", [
    ["常量", 1], ["常量", 2], ["组", 2], ["常量串", "!"], ["加"], ["常量串", "[1, 2]!"], ["等"],
  ]);

  是("跨类型相等：1 == \"1\" 为真", [["常量", 1], ["常量串", "1"], ["等"]]);
  否("跨类型相等：0 == false 为假", [["常量", 0], ["常量", 1], ["常量", 2], ["等"], ["等"]]);
  是("跨类型相等：\"true\" == true 为真", [
    ["常量串", "true"], ["常量", 1], ["常量", 1], ["等"], ["等"],
  ]);
  是("同一元组 == 自身 为真", [["常量", 1], ["存", 0, true], ["取", 0], ["取", 0], ["等"]]);
  否("两个同内容元组 == 为假", [["常量", 1], ["组", 1], ["常量", 1], ["组", 1], ["等"]]);
  是("同一记录 == 自身 为真", [["常量", 1], ["记录", ["a"]], ["存", 0, true], ["取", 0], ["取", 0], ["等"]]);
  否("两个同内容记录 == 为假", [
    ["常量", 1], ["记录", ["a"]], ["常量", 1], ["记录", ["a"]], ["等"],
  ]);
  是("不等：1 != \"2\" 为真", [["常量", 1], ["常量串", "2"], ["不等"]]);
  否("nil == \"[]\" 为假（串与空同属 object 比引用）", [["取", 0], ["常量串", "[]"], ["等"]]);
  否("nil == 空元组 为假（同属 object 比引用）", [["取", 0], ["组", 0], ["等"]]);

  const 少 = 编程序(码([["调内置", "str", 0], ["返回"]]));
  ok("str 不给参数交回错码 11", 少.st === 11, "st=" + 少.st);
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
