// 启动器 hmyr-cli：读一份 JS 编译出来的 .hmyrb，在 Rust 宿主里跑，与 JS 虚拟机对答案。
//
// 这一份同时钉住 hmyrb.rs 的读入器（操作码表、立即数、常量值展开成 压空/压布尔/组/记录）
// 与 hmyr-cli 的输出约定（stdout 是结果的最短数字文本，错误走 stderr 与退出码）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { loadUnit } from "../src/loader.mjs";
import { 编译模块, 合并程序 } from "../src/bytecode.mjs";
import { 写程序 } from "../src/code-file.mjs";
import { 跑字节码 } from "../src/vm.mjs";
import { 本机能力 } from "../src/capabilities.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 有cargo = (() => {
  try { return spawnSync("cargo", ["--version"], { encoding: "utf8" }).status === 0; } catch { return false; }
})();
const 工具 = path.join(ROOT, "rust", "hmyr-cli", "Cargo.toml");
const 可执行 = path.join(ROOT, "rust", "hmyr-cli", "target", "release", process.platform === "win32" ? "hmyr-cli.exe" : "hmyr-cli");

ok("rust/hmyr-cli/Cargo.toml 在盘上", fs.existsSync(工具));

if (!有cargo) {
  console.log("  跳过：没有 cargo");
} else {
  const 编 = spawnSync("cargo", ["build", "--release", "--manifest-path", 工具], { encoding: "utf8", timeout: 300000 });
  ok("cargo build 成功", 编.status === 0, String(编.stderr || "").slice(-400));
  ok("release 可执行在盘上", fs.existsSync(可执行), 可执行);

  const 临 = path.join(ROOT, "rust", "hmyr-cli", "target", "cli-test-" + process.pid);
  fs.rmSync(临, { recursive: true, force: true });
  fs.mkdirSync(临, { recursive: true });
  const 写源 = (名, 文) => { const p = path.join(临, 名); fs.writeFileSync(p, 文); return p; };
  const 编法 = (u) => 写程序(合并程序(
    u.order.map((f) => 编译模块(u.modules.get(f))),
    编译模块(u.modules.get(u.order[u.order.length - 1])),
  ));

  const 例 = [
    ["hello", path.join(ROOT, "examples/hello.hmoca"), 5],
    ["while 与赋值", 写源("w.hmoca", "fn main() -> Int {\n  var i = 0\n  while i < 3 {\n    i = i + 1\n  }\n  return i\n}\n"), 3],
    ["记录", 写源("r.hmoca", "fn main() -> Int {\n  let r = {a: 1}\n  return r.a\n}\n"), 1],
    ["算术：2 + 3 * 4", 写源("a.hmoca", "fn main() -> Int {\n  return 2 + 3 * 4\n}\n"), 14],
    ["顶层常量先跑：const X = 40", 写源("top1.hmoca", "const X = 40\nfn main() -> Int {\n  return X + 2\n}\n"), 42],
    ["顶层常量连用：const B = A * 4", 写源("top2.hmoca", "const A = 3\nconst B = A * 4\nfn main() -> Int {\n  return B\n}\n"), 12],
  ];

  for (const [名, 源路, 期望] of 例) {
    const 层 = loadUnit(源路);
    if (!层.ok) { ok(名 + "：源能编译", false, JSON.stringify(层.diagnostics.errors.map((e) => e.code))); continue; }
    const 码路 = path.join(临, 名.replace(/\W+/g, "-") + ".hmyrb");
    let 写错 = "";
    try { fs.writeFileSync(码路, 编法(层)); } catch (e) { 写错 = e.message; }
    ok(名 + "：写出 .hmyrb", 写错 === "", 写错);
    if (写错) continue;

    const r = spawnSync(可执行, [码路, "main"], { encoding: "utf8", timeout: 60000 });
    const 出 = String(r.stdout || "").trim();
    let js值 = null;
    try { const j = 跑字节码(层, { capabilities: 本机能力(), write: () => {} }).调用("main", [], null); if (j.ok) js值 = j.值; } catch { /* JS 侧自己的错另外看 */ }
    ok(名 + "：hmyr-cli 退出 0、输出 " + 期望, r.status === 0 && 出 === String(期望),
       "status=" + r.status + " out=" + JSON.stringify(出) + " err=" + JSON.stringify(String(r.stderr || "").trim()));
    ok(名 + "：与 JS 虚拟机同答案", js值 === Number(出) && Number(出) === 期望, "JS=" + JSON.stringify(js值) + " Rust=" + JSON.stringify(出));
  }

  // 入口不是 main 时不跑顶层段：顶层常量初始化里的 print 不该出现。
  {
    const 源路 = 写源("topside.hmoca", "fn side() -> Int {\n  print(\"TOP\" + chr(10))\n  return 1\n}\nconst X = side()\nfn other() -> Int {\n  return 7\n}\nfn main() -> Int {\n  return X\n}\n");
    const 层 = loadUnit(源路);
    if (!层.ok) {
      ok("顶层段副作用样本能编译", false, JSON.stringify(层.diagnostics.errors.map((e) => e.code)));
    } else {
      const 码路 = path.join(临, "topside.hmyrb");
      fs.writeFileSync(码路, 编法(层));
      const 别的 = spawnSync(可执行, [码路, "other"], { encoding: "utf8", timeout: 60000 });
      ok("入口 other：顶层段没跑、输出只有 7", 别的.status === 0 && String(别的.stdout || "").trim() === "7",
         "status=" + 别的.status + " out=" + JSON.stringify(String(别的.stdout || "").trim()));
      const 主的 = spawnSync(可执行, [码路, "main"], { encoding: "utf8", timeout: 60000 });
      const 行 = String(主的.stdout || "").trim().split(/\r?\n/);
      ok("入口 main：顶层段先跑，输出 TOP 再返回 1",
         主的.status === 0 && 行.length === 2 && 行[0] === "TOP" && 行[1] === "1",
         "status=" + 主的.status + " out=" + JSON.stringify(String(主的.stdout || "").trim()));
    }
  }

  // 线程内置：spawn 用自举编译器编源脚本、子线程起独立 VM，join 取文本结果。
  {
    const 跑线程源 = (名, 文) => {
      const 路 = 写源(名 + ".hmoca", 文);
      const 层 = loadUnit(路);
      if (!层.ok) return { 编错: JSON.stringify(层.diagnostics.errors.map((e) => e.code)) };
      const 码路 = path.join(临, 名 + ".hmyrb");
      fs.writeFileSync(码路, 编法(层));
      const r = spawnSync(可执行, [码路, "main"], { encoding: "utf8", timeout: 60000 });
      return { status: r.status, out: String(r.stdout || "").trim(), err: String(r.stderr || "").trim() };
    };
    const 工源 = "\"fn worker() -> Int {\" + chr(10) + \"  return 6 * 7\" + chr(10) + \"}\" + chr(10)";
    const 甲 = 跑线程源("thr1", [
      "fn main() -> Int 效果串(thread) {",
      "  let src = " + 工源,
      "  let id = thr_spawn(src, \"worker\")",
      "  if id < 0 { return -1 }",
      "  let t = thr_join(id, 5000)",
      "  return to_int(t)",
      "}",
      "",
    ].join("\n"));
    ok("thr_spawn/thr_join：worker 交回 42", 甲.status === 0 && 甲.out === "42", JSON.stringify(甲));

    const 乙 = 跑线程源("thr2", [
      "fn main() -> Int 效果串(thread) {",
      "  let src = \"fn w() -> Int {\" + chr(10) + \"  return 1\" + chr(10) + \"}\" + chr(10)",
      "  let id = thr_spawn(src, \"w\")",
      "  if id < 0 { return -1 }",
      "  let t = thr_join(id, 5000)",
      "  return thr_count()",
      "}",
      "",
    ].join("\n"));
    ok("join 之后 thr_count 为 0", 乙.status === 0 && 乙.out === "0", JSON.stringify(乙));

    const 丙 = 跑线程源("thr3", [
      "fn main() -> Int 效果串(thread) {",
      "  let src = \"fn w() -> Int {\" + chr(10) + \"  return 1\" + chr(10) + \"}\" + chr(10)",
      "  let id = thr_spawn(src, \"w\")",
      "  if id < 0 { return -1 }",
      "  let c = thr_cancel(id)",
      "  if c == id { return 1 }",
      "  return 0",
      "}",
      "",
    ].join("\n"));
    ok("thr_cancel 交回原句柄", 丙.status === 0 && 丙.out === "1", JSON.stringify(丙));

    const 丁 = 跑线程源("thr4", [
      "fn main() -> Int {",
      "  let t = thr_join(999, 10)",
      "  return len(t)",
      "}",
      "",
    ].join("\n"));
    ok("缺句柄的 thr_join 报错 13", 丁.status === 13 && 丁.err.includes("error 13"), JSON.stringify(丁));

    const 戊 = 跑线程源("thr5", [
      "fn main() -> Int 效果串(thread) {",
      "  let id = thr_spawn(\"fn bad(\", \"bad\")",
      "  if id < 0 { return -1 }",
      "  let t = thr_join(id, 5000)",
      "  return len(t)",
      "}",
      "",
    ].join("\n"));
    ok("坏源码的 worker 交回空串", 戊.status === 0 && 戊.out === "0", JSON.stringify(戊));
  }

  // 源码入口：.hmoca 不经 JS 工具，直接由嵌入的自举编译器编成 .hmyrb 再跑。
  {
    const 直接 = spawnSync(可执行, [path.join(ROOT, "examples/hello.hmoca"), "main"], { encoding: "utf8", timeout: 60000 });
    ok("源码入口直接跑 examples/hello.hmoca：输出 5",
       直接.status === 0 && String(直接.stdout || "").trim() === "5",
       "status=" + 直接.status + " out=" + JSON.stringify(String(直接.stdout || "").trim()) + " err=" + JSON.stringify(String(直接.stderr || "").trim()));

    const 次 = path.join(临, "src-import");
    fs.mkdirSync(次, { recursive: true });
    fs.writeFileSync(path.join(次, "lib.hmoca"), "fn twice(n: Int) -> Int {\n  return n * 2\n}\n");
    fs.writeFileSync(path.join(次, "main.hmoca"), "引入 \"./lib.hmoca\"\nfn main() -> Int {\n  return twice(21)\n}\n");
    const 导入 = spawnSync(可执行, [path.join(次, "main.hmoca"), "main"], { encoding: "utf8", timeout: 60000 });
    ok("源码入口带 引入：输出 42",
       导入.status === 0 && String(导入.stdout || "").trim() === "42",
       "status=" + 导入.status + " out=" + JSON.stringify(String(导入.stdout || "").trim()) + " err=" + JSON.stringify(String(导入.stderr || "").trim()));

    const 坏路 = 写源("bad-src.hmoca", "fn (\n");
    const 坏 = spawnSync(可执行, [坏路, "main"], { encoding: "utf8", timeout: 60000 });
    ok("坏源码：退出码 6、stderr 以 error 6",
       坏.status === 6 && String(坏.stderr || "").trim().startsWith("error 6"),
       "status=" + 坏.status + " err=" + JSON.stringify(String(坏.stderr || "").trim()));
  }

  // 入口函数不存在：退出码非 0，stderr 以 error 开头。
  {
    const 层 = loadUnit(path.join(ROOT, "examples/hello.hmoca"));
    const 码路 = path.join(临, "entry.hmyrb");
    fs.writeFileSync(码路, 编法(层));
    const r = spawnSync(可执行, [码路, "nope"], { encoding: "utf8", timeout: 60000 });
    ok("入口不存在时退出码非 0 且 stderr 以 error 开头", r.status !== 0 && String(r.stderr || "").startsWith("error"),
       "status=" + r.status + " err=" + JSON.stringify(String(r.stderr || "").trim()));
  }
  // 不是 HMYRB 文件：错码 6（编码）与退出码 6。
  {
    const 码路 = path.join(临, "bad.hmyrb");
    fs.writeFileSync(码路, "not a bytecode file");
    const r = spawnSync(可执行, [码路], { encoding: "utf8", timeout: 60000 });
    ok("不是 HMYRB 文件时退出码 6", r.status === 6 && String(r.stderr || "").includes("error 6"),
       "status=" + r.status + " err=" + JSON.stringify(String(r.stderr || "").trim()));
  }

  // 效果检查：被调者声明的效果不能比调用者多；带效果的内置也要在调用者效果里出现。
  {
    const 跑源 = (名, 文, 入口 = "main") => {
      const 路 = 写源(名 + ".hmoca", 文);
      const 层 = loadUnit(路);
      if (!层.ok) return { 编错: JSON.stringify(层.diagnostics.errors.map((e) => e.code)) };
      const 码路 = path.join(临, 名 + ".hmyrb");
      fs.writeFileSync(码路, 编法(层));
      const r = spawnSync(可执行, [码路, 入口], { encoding: "utf8", timeout: 60000 });
      return { status: r.status, out: String(r.stdout || "").trim(), err: String(r.stderr || "").trim() };
    };
    const 未声明 = 跑源("eff-no", "fn f() -> Int 效果串(file) {\n  return 7\n}\nfn main() -> Int {\n  return f()\n}\n");
    ok("未声明效果调带效果函数：退出码 15", 未声明.status === 15 && 未声明.err.includes("error 15"),
       JSON.stringify(未声明));
    const 已声明 = 跑源("eff-yes", "fn f() -> Int 效果串(file) {\n  return 7\n}\nfn main() -> Int 效果串(file) {\n  return f()\n}\n");
    ok("声明了效果就能调：退出码 0、输出 7", 已声明.status === 0 && 已声明.out === "7", JSON.stringify(已声明));
    const 内置未声明 = 跑源("eff-bi", "fn main() -> Int {\n  return len(read_text(\"no-such-file\"))\n}\n");
    ok("未声明 file 调 read_text：退出码 15", 内置未声明.status === 15, JSON.stringify(内置未声明));

    const 样本 = path.join(临, "eff.txt");
    fs.writeFileSync(样本, "hello");
    const 样本p = 样本.split(path.sep).join("/");
    const 读 = 跑源("eff-read", "fn main() -> Int 效果串(file) {\n  return len(read_text(\"" + 样本p + "\"))\n}\n");
    ok("声明了 file 就能 read_text：退出码 0、输出 5", 读.status === 0 && 读.out === "5", JSON.stringify(读));
  }

  fs.rmSync(临, { recursive: true, force: true });
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
