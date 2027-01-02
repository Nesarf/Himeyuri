// 自举 VM 接 C 那台位置的第一格：它有了自己的命令行入口。
//
// 前三个台阶：vmload（读得进来）、vmrun（跑得对）、vmboot（驮着自举层跑得动）。
// 这一格问的是「像个引擎那样被启动」：由 C 那台（vm/hmyr.c）引导，跑
// runtime/vm.hmoks（self/vm-cli.hmoca 编出来的字节码），再由自举 VM 去装载与执行
// 目标 .hmoks。入口选择照 C 那台（vm/hmyr.c 6334 行）：带参数且程序里有 命令行入口
// 时用它、否则 main；argv、退出码与装载失败的消息都要对得上。
//
// 判据不另写一份期望：同一份字节码，C 那台自己跑与经自举 VM 跑，输出与退出码
// 必须相同 —— 与 vm-run 比 src/vm.mjs 是同一种比法。
//
// 跑在 C 那台上（编 vm/hmyr.c）是没办法的事：自举 VM 再驮一层，宿主 bin/hmyr.mjs
// 在 hello 这种小客人上都撞步限，而这一格还要驮自举层（runtime/run.hmoks）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadUnit } from "../src/loader.mjs";
import { 编译模块, 合并程序 } from "../src/bytecode.mjs";
import { 写程序 } from "../src/code-file.mjs";
import { 编C机器, 有C编译器 } from "../src/cc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

console.log("一、产物与工具");
const 器 = path.join(ROOT, "runtime/vm.hmoks");
ok("runtime/vm.hmoks 在仓库里（self/vm-cli.hmoca 的字节码）", fs.existsSync(器), 器);
{
  // 新鲜度：生成它的源比它新，就该重新生成。比的是 vm-cli 与它引入的那一台
  // （vm.hmoca 与四个 vm-*.hmoca、f64.hmoca），不把无关的 self 文件算进来。
  const 源 = ["vm-cli.hmoca", "vm.hmoca", "vm-files.hmoca", "vm-index.hmoca", "vm-scalars.hmoca", "vm-io.hmoca", "f64.hmoca"]
    .map((n) => path.join(ROOT, "self", n));
  const 最新 = Math.max(...源.map((p) => fs.statSync(p).mtimeMs));
  ok("runtime/vm.hmoks 不比它的源旧", fs.existsSync(器) && fs.statSync(器).mtimeMs >= 最新,
    "源更新了，跑 node tools/emit-code.mjs self/vm-cli.hmoca runtime/vm.hmoks");
}

const 编 = (源路) => {
  const u = loadUnit(源路);
  if (!u.ok) return null;
  return 写程序(合并程序(
    u.order.map((f) => 编译模块(u.modules.get(f))),
    编译模块(u.modules.get(u.order[u.order.length - 1])),
  ));
};

const 有编译器 = (() => {
  try { return 有C编译器(); } catch { return false; }
})();

if (!有编译器) {
  console.log("  跳过  这台机器上没有 clang");
} else {
  const 临 = fs.mkdtempSync(path.join(os.tmpdir(), "hmyr-vmcli-"));
  const exe = path.join(临, "hmyr");
  const c = 编C机器(exe);
  ok("C 那台（引导）编得出来", c.status === 0, String(c.stderr).slice(0, 200));

  if (c.status === 0) {
    const hello = 编(path.join(ROOT, "examples/hello.hmoca"));
    ok("examples/hello.hmoca 编成字节码", !!hello, "");
    const hello路 = path.join(临, "hello.hmoks");
    if (hello) fs.writeFileSync(hello路, hello);

    // 带参数的程序：main 返 1，命令行入口 打出它看到的 argv 并返 3。
    // 这一份同时验 入口选择、argv 透传与退出码 —— 少一样读数就不对。
    const 参源 = [
      "函数 main() -> Int { 返回 1 }",
      "公开 函数 命令行入口() -> Int 效果串(process) {",
      "  定 参 = argv()",
      "  print(\"args \" + str(len(参)) + \" \" + 参[1] + chr(10))",
      "  返回 3",
      "}",
      "",
    ].join("\n");
    const 参路 = path.join(临, "argscli.hmoca");
    fs.writeFileSync(参路, 参源, "utf8");
    const 参字节 = 编(参路);
    ok("带 命令行入口 的样例编成字节码", !!参字节, "");
    const 参码路 = path.join(临, "argscli.hmoks");
    if (参字节) fs.writeFileSync(参码路, 参字节);

    // 步限放到 C 机器认的最大那一档：自举层跑 hello 要几千万步。
    const 环境 = { ...process.env, HMYR_STEPS: "2000000000", HMYR_GC: "1", HMYR_MEM_LIMIT: "0" };
    const 跑 = (参) => spawnSync(exe, 参, { cwd: ROOT, encoding: "utf8", timeout: 900000, env: 环境 });
    const 形 = (r) => ({ 码: r.status, 出: String(r.stdout || ""), 错: String(r.stderr || "") });

    console.log("二、普通 .hmoks：main 的退出码两边相同");
    if (hello) {
      const 直 = 形(跑([hello路]));
      const 借 = 形(跑(["runtime/vm.hmoks", hello路]));
      ok("C 那台自己跑 hello.hmoks 是 5", 直.码 === 5, JSON.stringify(直));
      ok("经自举 VM 跑是同一个退出码与同一份输出",
        借.码 === 直.码 && 借.出 === 直.出, JSON.stringify(借));
    }

    console.log("三、带参数的 .hmoks：走 命令行入口，argv 与退出码都透传");
    if (参字节) {
      const 直 = 形(跑([参码路, "foo"]));
      const 借 = 形(跑(["runtime/vm.hmoks", 参码路, "foo"]));
      ok("C 那台自己跑是 args 2 foo / 3",
         直.码 === 3 && 直.出 === "args 2 foo\n", JSON.stringify(直));
      ok("经自举 VM 跑与它逐字相同",
         借.码 === 直.码 && 借.出 === 直.出, JSON.stringify(借));
    }

    console.log("四、自举层：自举 VM 驮着 runtime/run.hmoks 跑 hello.hmoca");
    {
      const 直 = 形(跑(["runtime/run.hmoks", "examples/hello.hmoca"]));
      const 借 = 形(跑(["runtime/vm.hmoks", "runtime/run.hmoks", "examples/hello.hmoca"]));
      ok("C 那台跑自举层打出 5", 直.码 === 0 && 直.出.includes("5"), JSON.stringify(直));
      ok("经自举 VM 跑与它逐字相同", 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify(借));
    }

    console.log("五、对不上的输入：说清楚并给同一个退出码");
    {
      const 坏 = 形(跑(["runtime/vm.hmoks", "README.md"]));
      ok("不是字节码：按 C 那台的字面说 hmyr: not a .hmyrb file 并返 2",
         坏.码 === 2 && 坏.错 === "hmyr: not a .hmyrb file\n", JSON.stringify(坏));
      const 无参 = 形(跑(["runtime/vm.hmoks"]));
      ok("无参数：走 main、用法上 stderr 并返 2",
         无参.码 === 2 && 无参.错.includes("用法：hmyr <vm.hmoks> <目标.hmoks>"), JSON.stringify(无参));
      const 缺 = 形(跑(["runtime/vm.hmoks", path.join(临, "没有这一份.hmoks")]));
      ok("目标文件读不到：按 C 那台的两行字面、返 1",
         缺.码 === 1 && 缺.错.includes("hmyr: cannot open ")
         && 缺.错.includes("HMYR-詞-009 cannot read that bytecode file: "), JSON.stringify(缺));
    }
  }
  try { fs.rmSync(临, { recursive: true, force: true }); } catch { /* Windows 上偶尔还被占着 */ }
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
