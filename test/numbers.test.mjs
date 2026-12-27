// 数的意思只有一处定义：src/numbers.mjs。
//
// 这一套钉三件事：
//   一、那一处定义被三条执行路一起用，而三条路给出的答案相同（五十七条，含错误编号）。
//   二、那四份文件里不再自己写数的原语：没有 Math.floor、没有 Number()、没有 typeof 判数。
//   三、位模式那对函数说得对——它是下一格的地基（要用自己的整数实现双精度，先得能拆位）。
//
// 为什么要有第二与第三条：第一件事只证明「行为一样」，而行为一样可能来自四处各自
// 写对了。这一格要的不是巧合，是一个地址。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../src/eval.mjs";
import { loadUnit } from "../src/loader.mjs";
import { 最小运行 } from "../src/minimal-eval.mjs";
import { 跑字节码 } from "../src/vm.mjs";
import { 本机能力 } from "../src/capabilities.mjs";
import * as 数 from "../src/numbers.mjs";
import * as 浮点 from "../src/f64.mjs";
import { 位, 由位 } from "../src/bits.mjs";
import * as 单位 from "../src/units.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 临 = fs.mkdtempSync(path.join(os.tmpdir(), "hmyr-num-"));

// 一个表达式，三种跑法。
const 案子 = [
  ["0.1 + 0.2", "加"],
  ["9007199254740993", "字面量"],
  ["7 / 2", "除"],
  ["1 / 3", "除"],
  ["1e308 * 10", "溢"],
  ["0 - 0", "零"],
  ["len(\"abc\")", "串长"],
  ["len(\"😀\")", "串长"],
  ["\"abc\"[1]", "下标"],
  ["slice(\"abcdef\", 1, 3)", "切片"],
  ["\"a\" < \"b\"", "比较"],
  ["true + 1", "布尔当一"],
  ["nil == 0", "跨型相等"],
  ["1 == \"1\"", "跨型相等"],
  ["len(\"\")", "串长"],
  ["1 / 0", "除零"],
  ["1 % 0", "余零"],
  ["\"abc\" + 1", "串加数"],
  ["str(1e21)", "大数成串"],
  ["str(0.1)", "小数成串"],
  ["str(-0)", "负零成串"],
  ["chr(128512)", "码点"],
  ["len(chr(128512))", "码点长"],
  ["to_int(\" 42 \")", "回转"],
  ["nfc(\"e\")", "归一"],
  ["is_letter(\"あ\")", "字母"],
  ["\"abc\"[1.5]", "非整数下标"],
  ["\"abc\"[-1]", "负下标"],
  ["slice(\"abcdef\", 1.5, 3)", "小数起"],
  ["slice(\"abcdef\", 2, 1)", "止比起小"],
  ["slice(\"abcdef\", -2, 3)", "负起"],
  ["slice(\"abcdef\", 0, 99)", "超界止"],
  ["chr(65.7)", "小数码点"],
  ["str(1 / 0)", "无穷成串（被拦）"],
  ["to_int(\"-0\")", "负零回转"],
  ["to_int(\"1e3\")", "指数回转（被拦）"],
  ["to_int(\"0x10\")", "进制回转（被拦）"],
  ["str(123456789012345678901)", "长整数成串"],
  ["str(1e-7)", "极小数成串"],
  ["0.000001", "小数字面量"],
  ["1 == 1.0", "整浮相等"],
  ["nil < 1", "跨型比较（被拦）"],
  ["str(true)", "布尔成串"],
  ["str(nil)", "nil 成串"],
  ["len(123)", "len 收数（被拦）"],
  ["2 * 3 + 4", "优先级"],
  ["(2 + 3) * 4", "括号"],
  ["7 % 3", "取余"],
  ["-7 % 3", "负数取余"],
  ["5 / 2 * 2", "连除"],
  // 进制字面量这一组曾经分叉：宿主的切词器漏了 numeric，于是 0x10 成了一个字符串，
  // 0x10 + 0 给 "0x100"。子集那条路一直是对的，所以它只在有人写下进制时才现形。
  ["0x10 + 0", "十六进制"],
  ["0b101", "二进制"],
  ["0o17", "八进制"],
  ["str(0x1F)", "进制成串"],
  ["0x1_0", "进制带分隔"],
  ["0xFF / 2", "进制参与除法"],
  // 非数与任何东西都不可比，而「比」把不可比压成 0（等于）——
  // 于是 <= 与 >= 曾经在五台机器上一起给真。< 与 > 一直是对的。
  // 造法：1e400 溢出成无穷，无穷减无穷就是非数。
  ["(1e400 - 1e400) <= (1e400 - 1e400)", "非数比小等于"],
  ["(1e400 - 1e400) >= (1e400 - 1e400)", "非数比大等于"],
  ["(1e400 - 1e400) < (1e400 - 1e400)", "非数比小"],
  ["(1e400 - 1e400) > (1e400 - 1e400)", "非数比大"],
];

const 外壳 = (源) => "fn main() -> Int {\n  return " + 源 + "\n}\n";
const 描述 = (v) => {
  if (typeof v === "number") return "num:" + (Object.is(v, -0) ? "-0" : String(v));
  if (typeof v === "string") return "str:" + JSON.stringify(v);
  if (typeof v === "boolean") return "bool:" + v;
  if (v === null) return "nil";
  if (v === undefined) return "未定义";
  // 码元序列也是字符串值：默认的底现在是它（src/text-impl.mjs）。
  // 少了这一行，三条路的对照会把「同一个字符串」判成一处聚合 —— 那不是分叉，是判据没跟上。
  //
  // 判据要用 units.mjs 的「是不是码元序列」，而不是 instanceof Uint16Array：
  // 2026-11-02 实测，字节码那台交回的 str(nil) 是 {0:91,1:93}（[] 的两个码元），
  // 它不是 Uint16Array 的实例，于是被当成「聚合」、显示成空串，看起来像三台分叉 ——
  // 而三台其实给的是同一个字符串，只是其中一台用码元序列表示。
  if (单位.是码元序列(v)) return "str:" + JSON.stringify(单位.成宿主(v));
  return "聚合:" + (v && v.tag ? v.tag : String(v));
};
// 错误只看编号：消息的措辞是三条路各自的，编号才是契约。
const 约 = (s) => { const m = /^错:(HMYR-[A-Z]?\d+)/.exec(s); return m ? "错:" + m[1] : s; };

const 宿主跑 = (文) => {
  const r = run(文);
  if (r.diagnostics.errors.length) return "错:" + r.diagnostics.errors[0].code;
  return 描述(r.value);
};
const 最小跑 = (p) => {
  const 层 = loadUnit(p);
  if (!层.ok) return "读:" + 层.diagnostics.errors.map((e) => e.code).join("|");
  try {
    const rt = 最小运行(层, { write: () => {}, capabilities: 本机能力(), argv: ["hmyr", p] });
    return 描述(rt.callFunction(rt.functions.get("main"), [], null));
  } catch (e) { return "错:" + (e.code || "?"); }
};
const 字节码跑 = (p) => {
  const 层 = loadUnit(p);
  if (!层.ok) return "读:" + 层.diagnostics.errors.map((e) => e.code).join("|");
  const rt = 跑字节码(层, { write: () => {}, capabilities: 本机能力(), argv: ["hmyr", p] });
  const r = rt.调用("main", [], null);
  if (!r.ok) return "错:" + r.码;
  // 可开的现场（HMYR_NUM_TRACE=1）：丙（字节码那台）交回的值到底长什么样。
  // 2026-11-02 实测：六个探针都显示三台一致，而这一条仍报空串 —— 所以要在这里
  // 看一眼真身，而不是继续怀疑实现。
  if (process.env.HMYR_NUM_TRACE) {
    console.error("[字节码] 值=" + JSON.stringify(r.值) + " typeof=" + typeof r.值 +
      " isArray=" + Array.isArray(r.值) + " ctor=" + (r.值 && r.值.constructor && r.值.constructor.name));
  }
  return 描述(r.值);
};

console.log("一、五十七条：三条执行路给同一个答案");
{
  let 分叉 = 0;
  const 细节 = [];
  for (const [源, 类] of 案子) {
    const 文 = 外壳(源);
    const p = path.join(临, "case.hmoca");
    fs.writeFileSync(p, 文);
    const 甲 = 约(宿主跑(文)), 乙 = 约(最小跑(p)), 丙 = 约(字节码跑(p));
    const 同 = 甲 === 乙 && 乙 === 丙;
    if (!同) { 分叉++; 细节.push(类 + " " + 源 + " -> " + 甲 + " / " + 乙 + " / " + 丙); }
  }
  ok("五十七条里没有一处分叉", 分叉 === 0, 细节.slice(0, 3).join("  ·  "));
  console.log("    （" + 案子.length + " 条，覆盖算术、比较、相等、成串、解析、取整与五个拒绝编号）");
}

console.log("一·二、算术只有一处实现：默认是自家那一条，退回去也要一致");
{
  // 加、减、乘、除、余、比现在默认走 src/f64.mjs（整数快路 + 位运算）。
  // 三条执行路读的是同一份 numbers，切换对三条一起生效 ——
  // 而这一节要的是「换成自己的之后，答案与宿主那一条相同」：
  // 把开关拨回宿主再跑同一批案子，两边比。
  ok("默认走的是自家那一条", 数.在用自家算术() === true, String(数.在用自家算术()));
  数.用自家算术(false);
  let 分叉 = 0;
  const 细节 = [];
  try {
    for (const [源, 类] of 案子) {
      const 文 = 外壳(源);
      const p = path.join(临, "case2.hmoca");
      fs.writeFileSync(p, 文);
      const 甲 = 约(宿主跑(文)), 乙 = 约(最小跑(p)), 丙 = 约(字节码跑(p));
      if (!(甲 === 乙 && 乙 === 丙)) { 分叉++; 细节.push(类 + " " + 源 + " -> " + 甲 + " / " + 乙 + " / " + 丙); }
    }
  } finally {
    数.用自家算术(true);
  }
  ok("宿主算术下五十七条也没有分叉", 分叉 === 0, 细节.slice(0, 3).join("  ·  "));
  ok("换回来之后默认仍是自家那一条", 数.在用自家算术() === true);
}

console.log("一·三、整数快路：它省的是拆装，不是精度");
{
  // 安全整数范围内，加、减、乘、比都是精确的，所以快路与 f64 那条路必须给出
  // 同一个位模式 —— 这一条就是它敢存在的全部理由。出了这个范围它会落回 f64，
  // 那一段由 test/f64.test.mjs 三十万次对照看着。
  数.用自家算术(true);
  let 种 = 20261026;
  const 随 = () => { 种 = (种 * 1103515245 + 12345) % 2147483648; return 种 / 2147483648; };
  let 不同 = 0, 次数 = 0;
  const 例 = [];
  try {
    for (let i = 0; i < 4000; i++) {
      const a = Math.floor((随() - 0.5) * 2000000);
      const b = Math.floor((随() - 0.5) * 2000000);
      const 对 = [
        ["加", 数.加(a, b), 由位(浮点.加(位(a), 位(b)))],
        ["减", 数.减(a, b), 由位(浮点.减(位(a), 位(b)))],
        ["乘", 数.乘(a, b), 由位(浮点.乘(位(a), 位(b)))],
      ];
      次数 += 3;
      for (const [名, 快, 慢] of 对) {
        if (!Object.is(快, 慢)) { 不同++; if (例.length < 4) 例.push(名 + " " + a + " " + b + " " + 快 + " / " + 慢); }
      }
      if (数.比(a, b) !== 浮点.比(位(a), 位(b))) { 不同++; if (例.length < 4) 例.push("比 " + a + " " + b); }
      次数++;
    }
  } finally {
    数.用自家算术(false);
  }
  ok("一万六千次对照，快路与 f64 的位模式相同", 不同 === 0, 例.join("  ·  "));
}

console.log("二、那四份文件不再自己写数的原语，而入口与出口也交出去了");
{
  // 判据要剥掉注释：注释里提到那些名字，是为了说明「不用它们」，那不算用到。
  const 剥注释 = (文) => 文.replace(/^[ \t]*\/\/.*$/gm, " ").replace(/([^:])\/\/.*$/gm, "$1");
  const 读 = (相对) => 剥注释(fs.readFileSync(path.join(ROOT, 相对), "utf8"));

  for (const 相对 of ["src/vm.mjs", "src/vm-builtins.mjs"]) {
    const 文 = 读(相对);
    ok(相对 + " 里没有 Math.", !文.includes("Math."));
    ok(相对 + " 里没有 Number(", !文.includes("Number("));
    ok(相对 + " 里没有自己判「是不是数」", !/typeof\s+\w+\s*===\s*"number"/.test(文));
    ok(相对 + " 里没有 Infinity 与 NaN 这两个字面名", !/\bInfinity\b/.test(文) && !/\bNaN\b/.test(文));
    ok(相对 + " 读的是同一份数的定义", /from "\.\/numbers\.mjs"/.test(文));
  }
  // 数的入口与出口：解析与成文现在走 src/decimal.mjs，而位模式那一对搬到了 bits。
  const 数源 = 读("src/numbers.mjs");
  ok("numbers.mjs 里不再有 parseInt", !/Number\.parseInt/.test(数源));
  ok("numbers.mjs 读的是自己的十进制往返", /from "\.\/decimal\.mjs"/.test(数源));
  ok("numbers.mjs 不再自己碰 DataView", !/DataView|setFloat64|getBigUint64/.test(数源));
  const 桥 = 读("src/bits.mjs");
  ok("位模式那一对搬进了 Rust，bits.mjs 只剩读 wasm 的壳",
     /WebAssembly/.test(桥) && /bits\.wasm/.test(桥));
  {
    const 锈 = 读("rust/bits/src/lib.rs");
    ok("Rust 导出了 value_to_bits 与 bits_to_value",
       /fn value_to_bits/.test(锈) && /fn bits_to_value/.test(锈));
  }
  ok("f64 也读那一份桥，不读 numbers", /from "\.\/bits\.mjs"/.test(读("src/f64.mjs")));
  for (const 相对 of ["src/lexer.mjs", "src/subset-lex.mjs"]) {
    const 文 = 读(相对);
    ok(相对 + " 里没有 Number(", !文.includes("Number("));
    ok(相对 + " 里没有 parseInt / parseFloat", !/\bparseInt\(|\bparseFloat\(/.test(文));
    ok(相对 + " 读的是同一份数的定义", /from "\.\/numbers\.mjs"/.test(文));
  }
}

console.log("三、位模式：下一格的地基说得对");
{
  // 五个位置各有它存在的理由：普通数、零、负零、无穷、次正规（指数为 0 的那一档）。
  const 例 = [0.1, 1, 0, -0, Infinity, -Infinity, 5e-324, 1.7976931348623157e308];
  let 全同 = true, 错 = "";
  for (const n of 例) {
    const 位 = 数.位(n);
    const 对照 = (() => { const b = new ArrayBuffer(8); new DataView(b).setFloat64(0, n); return new DataView(b).getBigUint64(0); })();
    if (位 !== 对照) { 全同 = false; 错 = String(n) + " 位模式不同"; break; }
    if (!Object.is(数.由位(位), n)) { 全同 = false; 错 = String(n) + " 往返不回来"; break; }
  }
  ok("八个位置的位模式与宿主一致，且往返回来是原来那个数", 全同, 错);
  ok("0.1 的位模式是那一个已知的常数", 数.位(0.1) === 0x3FB999999999999An, 数.位(0.1).toString(16));
  ok("一那一半是最高位（符号位是第六十四位）", 数.位(-0) === 0x8000000000000000n, 数.位(-0).toString(16));
  ok("负零与正零位模式不同，而它们相等", 数.位(-0) !== 数.位(0) && 数.同(-0, 0));
  // NaN 与谁都不等，位模式也有一个固定值（安静 NaN）。
  ok("NaN 与它自己不等", 数.同(NaN, NaN) === false);
  ok("解析与成串走同一处：0.1 往返成一个 0.1", 数.成文(数.解析("0.1")) === "0.1", 数.成文(数.解析("0.1")));
  ok("进制那一侧：解析 0x1F 是三十一", 数.解析("1F", 16) === 31);
  ok("下整往下取，不是往零取", 数.下整(-1.5) === -2);
  ok("比交回 -1 / 0 / 1", 数.比(1, 2) === -1 && 数.比(2, 2) === 0 && 数.比(2, 1) === 1);
  ok("布尔收进来当一用", 数.收(true) === 1 && 数.收(false) === 0);
  ok("别的一律不是数（交回 null，不抛）", 数.收("1") === null && 数.收(null) === null);
}

console.log("");
fs.rmSync(临, { recursive: true, force: true });
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
