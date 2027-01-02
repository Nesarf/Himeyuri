// 自举 VM 接 C 那台位置：引擎让位（HMYR_SELF_VM / --self）与默认引擎切换（2027-01-02）。
//
// vm-cli 那一套问的是「自举 VM 自己有了命令行入口」；这一套问的是「C 那台肯把
// 位置让给它」：hmyr（vm/hmyr.c）在 HMYR_SELF_VM 指向 runtime/vm.hmoks 时、给了
// --self 旗标时，或可执行文件旁边/上一级有 runtime/vm.hmoks 时（默认，第十一节），
// 自己只做引导（装 vm.hmoks、跑它的 命令行入口），字节码的解释交给那一台。C 直接跑
// 与经引擎跑，同一份目标要给出同一份 stdout 与同一个退出码：
//   · .hmoks 普通程序（main 的退出码）与带 命令行入口 的程序（argv 透传）；
//   · .hmoca 源码（种子编成临时 .hmoks，客人看到的 argv[0] 仍是用户敲的源文件）；
//   · 自举层 runtime/run.hmoks + examples/hello.hmoca；
//   · 对不上的输入（缺文件、不是字节码）的 stderr 字面与退出码。
//
// 这一套的 exe 编在临时目录里，上一级没有 runtime/vm.hmoks，也没设 HMYR_SELF_VM，
// 所以「直」跑的那一支是「默认查找不到引擎时的回退 C」—— 与旧日的 C 直接同一份行为。
// 默认查找不查当前目录，因此 cwd 在仓库根也不会让这一套的「直」变成自举 VM；显式
// 开关 --self / --c、HMYR_C_VM 与默认布局都在第十一节里验。
//
// 引擎与客人之间的约定是 argv = (引擎, "--argv0", 客人 argv[0], 装载路径, 参数…)，
// 见 vm/hmyr.c 跑用户字节码 那一段与 self/vm-cli.hmoca 的头注。
// 环境变量清干净再跑：这一套要证明「不设 HMYR_STEPS / HMYR_MEM_LIMIT 也跑得通」，
// 那是 C 那台在引擎模式下自己放开的（单层解释器的默认档对解释器套解释器太小）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadUnit } from "../src/loader.mjs";
import { 编译模块, 合并程序 } from "../src/bytecode.mjs";
import { 写程序 } from "../src/code-file.mjs";
import { 编C机器, 有C编译器, 平台参数, CC, CC_ARGS } from "../src/cc.mjs";
import { 写容器 } from "../src/ittgn.mjs";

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
  const 临 = fs.mkdtempSync(path.join(os.tmpdir(), "hmyr-vmengine-"));
  const exe = path.join(临, "hmyr");
  const c = 编C机器(exe);
  ok("C 那台编得出来", c.status === 0, String(c.stderr).slice(0, 300));

  if (c.status === 0) {
    const 写编 = (名, 源文) => {
      const 源路 = path.join(临, 名 + ".hmoca");
      if (源文 !== undefined) fs.writeFileSync(源路, 源文, "utf8");
      const 码 = 编(源路);
      if (!码) return null;
      const 码路 = path.join(临, 名 + ".hmoks");
      fs.writeFileSync(码路, 码);
      return { 源路, 码路 };
    };
    const hello码 = 编(path.join(ROOT, "examples/hello.hmoca"));
    const hello路 = path.join(临, "hello.hmoks");
    if (hello码) fs.writeFileSync(hello路, hello码);
    ok("examples/hello.hmoca 与两个小样编成字节码", !!hello码, "");

    const 参 = 写编("argscli", [
      "函数 main() -> Int { 返回 1 }",
      "公开 函数 命令行入口() -> Int 效果串(process) {",
      "  定 参 = argv()",
      "  print(\"args \" + str(len(参)) + \" \" + 参[1] + chr(10))",
      "  返回 3",
      "}",
      "",
    ].join("\n"));
    const 名0 = 写编("argv0prog", [
      "函数 main() -> Int 效果串(process) {",
      "  定 参 = argv()",
      "  print(\"argv0=\" + 参[0] + chr(10))",
      "  返回 0",
      "}",
      "",
    ].join("\n"));
    ok("带 命令行入口 与打印 argv[0] 的两个小样都在", !!参 && !!名0, "");

    const 净 = { ...process.env };
    for (const k of ["HMYR_STEPS", "HMYR_GC", "HMYR_MEM_LIMIT", "HMYR_TIER", "HMYR_SELF_VM", "HMYR_SEED", "HMYR_C_VM", "HMYR_OPS"]) delete 净[k];
    const 跑 = (参s, 引擎开) => {
      const env = 引擎开 ? { ...净, HMYR_SELF_VM: 器 } : 净;
      const r = spawnSync(exe, 参s, { cwd: ROOT, encoding: "utf8", timeout: 900000, env });
      return { 码: r.status, 出: String(r.stdout || ""), 错: String(r.stderr || ""), 毫秒: 0 };
    };

    console.log("二、.hmoks 的执行交给自举 VM：退出码与输出不变");
    if (hello码) {
      const 直 = 跑([hello路], false);
      const 借 = 跑([hello路], true);
      ok("C 直接跑 hello.hmoks 返 5", 直.码 === 5, JSON.stringify(直));
      ok("设 HMYR_SELF_VM 后同码同输出", 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify(借));
    }
    if (参) {
      const 直 = 跑([参.码路, "foo"], false);
      const 借 = 跑([参.码路, "foo"], true);
      ok("带参数的 .hmoks：C 直接是 args 2 foo / 3", 直.码 === 3 && 直.出 === "args 2 foo\n", JSON.stringify(直));
      ok("设 HMYR_SELF_VM 后同输出同码（入口选择与 argv 透传照旧）",
         借.码 === 直.码 && 借.出 === 直.出, JSON.stringify(借));
    }

    console.log("三、.hmoca 源码入口：种子照编，执行交给自举 VM，argv[0] 仍是用户敲的那份源");
    {
      const 直 = 跑(["examples/hello.hmoca"], false);
      const 借 = 跑(["examples/hello.hmoca"], true);
      ok("hello.hmoca：C 直接与引擎模式同 stdout（空）同退出码 5",
         直.码 === 5 && 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify({ 直, 借 }));
    }
    if (参) {
      const 相对 = path.relative(ROOT, 参.源路).split(path.sep).join("/");
      const 直 = 跑([相对, "foo"], false);
      const 借 = 跑([相对, "foo"], true);
      ok("argscli.hmoca foo：两边都是 args 2 foo / 3",
         直.码 === 3 && 直.出 === "args 2 foo\n" && 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify({ 直, 借 }));
    }
    if (名0) {
      const 相对 = path.relative(ROOT, 名0.源路).split(path.sep).join("/");
      const 直 = 跑([相对], false);
      const 借 = 跑([相对], true);
      ok("源码入口的 argv[0] 是原 .hmoca 路径而不是临时 .hmoks",
         直.码 === 0 && 直.出 === "argv0=" + 相对 + "\n", JSON.stringify(直));
      ok("引擎模式给客人的 argv[0] 与 C 直接相同",
         借.码 === 直.码 && 借.出 === 直.出, JSON.stringify(借));
      const 直2 = 跑([名0.码路], false);
      const 借2 = 跑([名0.码路], true);
      ok(".hmoks 入口的 argv[0] 两边也相同（就是该字节码的路径）", 借2.码 === 直2.码 && 借2.出 === 直2.出, JSON.stringify({ 直2, 借2 }));
    }

    console.log("四、自举层经引擎跑：runtime/run.hmoks 驮着 hello.hmoca");
    {
      const 起1 = Date.now();
      const 直 = 跑(["runtime/run.hmoks", "examples/hello.hmoca"], false);
      const 毫秒直 = Date.now() - 起1;
      const 起2 = Date.now();
      const 借 = 跑(["runtime/run.hmoks", "examples/hello.hmoca"], true);
      const 毫秒借 = Date.now() - 起2;
      ok("C 直接跑自举层打出 5", 直.码 === 0 && 直.出.includes("5"), JSON.stringify(直));
      ok("引擎模式同输出同码", 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify(借));
      console.log("    （仅记数，不作阈：C 直接 " + 毫秒直 + " ms，引擎模式 " + 毫秒借 + " ms）");
    }

    console.log("五、对不上的输入：两边字面与退出码相同");
    {
      const 直 = 跑(["no-such-file.hmoks"], false);
      const 借 = 跑(["no-such-file.hmoks"], true);
      ok("缺文件：两边 stderr 都是那两行、返 1",
         直.码 === 1 && 借.码 === 直.码 && 借.错 === 直.错, JSON.stringify({ 直, 借 }));
      const 直2 = 跑(["README.md"], false);
      const 借2 = 跑(["README.md"], true);
      ok("不是字节码：两边都是 hmyr: not a .hmyrb file、返 2",
         直2.码 === 2 && 直2.错 === "hmyr: not a .hmyrb file\n"
         && 借2.码 === 直2.码 && 借2.错 === 直2.错, JSON.stringify({ 直2, 借2 }));
    }

    console.log("六、版本不对的字节码：两边字面与退出码相同");
    if (hello码) {
      const 坏版 = Buffer.from(hello码);
      坏版.writeUInt16LE(2, 5);
      const 坏版路 = path.join(临, "hello-v2.hmoks");
      fs.writeFileSync(坏版路, 坏版);
      const 直 = 跑([坏版路], false);
      const 借 = 跑([坏版路], true);
      ok("C 直接说 hmyr: file version 2, this reader knows 1 并返 2",
         直.码 === 2 && 直.错 === "hmyr: file version 2, this reader knows 1\n", JSON.stringify(直));
      ok("引擎模式字面与码相同", 借.码 === 直.码 && 借.错 === 直.错, JSON.stringify(借));
    }

    console.log("七、容器入口（.hm-ittgn-krgn-m）也经引擎");
    {
      const 写 = (名, 成员) => {
        const 路 = path.join(临, 名 + ".hm-ittgn-krgn-m");
        写容器(路, 成员);
        return 路;
      };
      if (hello码) {
        const 源容器 = 写("hellosrc", [{ 名: "main.hmoca", 数据: fs.readFileSync(path.join(ROOT, "examples/hello.hmoca")) }]);
        const 相对 = path.relative(ROOT, 源容器).split(path.sep).join("/");
        const 直 = 跑([相对], false);
        const 借 = 跑([相对], true);
        ok("容器里的源码入口：两边同 stdout（空）同退出码 5",
           直.码 === 5 && 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify({ 直, 借 }));
        const 码容器 = 写("hellobin", [{ 名: "hello.hmoks", 数据: hello码 }]);
        const 直2 = 跑([码容器], false);
        const 借2 = 跑([码容器], true);
        ok("容器里的字节码入口：两边同 stdout（空）同退出码 5",
           直2.码 === 5 && 借2.码 === 直2.码 && 借2.出 === 直2.出, JSON.stringify({ 直2, 借2 }));
      }
      if (参) {
        const 参容器 = 写("argsbin", [{ 名: "argscli.hmoks", 数据: fs.readFileSync(参.码路) }]);
        const 直 = 跑([参容器, "foo"], false);
        const 借 = 跑([参容器, "foo"], true);
        ok("容器里的字节码带参数：两边都是 args 2 foo / 3",
           直.码 === 3 && 直.出 === "args 2 foo\n" && 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify({ 直, 借 }));
      }
      if (名0) {
        const 名容器 = 写("argv0bin", [{ 名: "argv0prog.hmoks", 数据: fs.readFileSync(名0.码路) }]);
        const 相对 = path.relative(ROOT, 名容器).split(path.sep).join("/");
        const 直 = 跑([相对], false);
        const 借 = 跑([相对], true);
        ok("容器入口的 argv[0] 是容器路径，两边相同",
           直.码 === 0 && 直.出 === "argv0=" + 相对 + "\n" && 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify({ 直, 借 }));
      }
      const 坏路 = path.join(临, "bad.hm-ittgn-krgn-m");
      fs.writeFileSync(坏路, "not a container", "utf8");
      const 直坏 = 跑([坏路], false);
      const 借坏 = 跑([坏路], true);
      ok("坏容器：两边同字面同码（C 的解容器在引擎之前就拒了）",
         直坏.码 === 1 && 直坏.错.includes("not a container")
         && 借坏.码 === 直坏.码 && 借坏.错 === 直坏.错, JSON.stringify({ 直坏, 借坏 }));
    }

    console.log("八、--self 旗标：不设环境变量也能切到自举 VM");
    {
      const 跑2 = (参s) => {
        const r = spawnSync(exe, 参s, { cwd: ROOT, encoding: "utf8", timeout: 900000, env: 净 });
        return { 码: r.status, 出: String(r.stdout || ""), 错: String(r.stderr || "") };
      };
      if (hello码) {
        const 直 = 跑2([hello路]);
        const 借 = 跑2(["--self", hello路]);
        ok("--self（默认找 runtime/vm.hmoks）与 C 直接同码同输出",
           直.码 === 5 && 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify({ 直, 借 }));
      }
      {
        const 直 = 跑2(["examples/hello.hmoca"]);
        const 借 = 跑2(["--self=runtime/vm.hmoks", "examples/hello.hmoca"]);
        ok("--self=runtime/vm.hmoks 跑 .hmoca 源码：同码 5、同 stdout（空）",
           直.码 === 5 && 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify({ 直, 借 }));
      }
      if (参) {
        const 直 = 跑2([参.码路, "foo"]);
        const 借 = 跑2(["--self", 参.码路, "foo"]);
        ok("--self 带参数：args 2 foo / 3 两边相同",
           直.码 === 3 && 直.出 === "args 2 foo\n" && 借.码 === 直.码 && 借.出 === 直.出, JSON.stringify({ 直, 借 }));
      }
      {
        const 缺 = 跑2(["--self=no-such-vm.hmoks", "examples/hello.hmoca"]);
        ok("--self= 指向的引擎读不到：返 1 且说 cannot read that bytecode file",
           缺.码 === 1 && 缺.错.includes("cannot read that bytecode file"), JSON.stringify(缺));
        const 无 = 跑2(["--self"]);
        ok("--self 没给目标：用法返 2", 无.码 === 2 && 无.错.includes("usage: hmyr [--self"), JSON.stringify(无));
        const 空 = 跑2(["--self="]);
        ok("--self= 空路径：返 2 并说缺路径", 空.码 === 2 && 空.错.includes("--self= needs the path"), JSON.stringify(空));
      }
      {
        // 找不到默认引擎的处境：cwd 移到临时目录（里面没有 runtime/vm.hmoks），
        // exe 在临目录下（没有 runtime/），也没有环境变量。
        const 空目录 = path.join(临, "emptycwd");
        fs.mkdirSync(空目录, { recursive: true });
        const r = spawnSync(exe, ["--self", path.join(ROOT, "examples/hello.hmoca")],
          { cwd: 空目录, encoding: "utf8", timeout: 600000, env: 净 });
        const 码 = r.status, 错 = String(r.stderr || "");
        ok("--self 找不到默认引擎时报 no self VM、返 2", 码 === 2 && 错.includes("no self VM"), JSON.stringify({ 码, 错 }));
      }
    }

    console.log("九、嵌入入口 hmyr_运行 也经引擎");
    {
      const 宿主源 = path.join(临, "embed_main.c");
      fs.writeFileSync(宿主源, [
        "#include <stdio.h>",
        "#include \"hmyr-port.h\"",
        "int main(int argc, char **argv) {",
        "  if (argc < 2) { fprintf(stderr, \"usage: embed-host program.hmoks\\n\"); return 2; }",
        "  char *参[1] = { argv[1] };",
        "  return hmyr_运行(argv[1], 1, 参);",
        "}",
        "",
      ].join("\n"), "utf8");
      const 嵌exe = path.join(临, "embed-host.exe");
      const 编嵌 = spawnSync(CC, [...CC_ARGS, "-std=c11", "-O2", "-Wall", ...平台参数(), "-DHMYR_LIB",
        "-I", path.join(ROOT, "vm"), "-o", 嵌exe, 宿主源, path.join(ROOT, "vm/hmyr.c"), "-lm"],
        { encoding: "utf8" });
      ok("嵌入宿主（-DHMYR_LIB）编得出来", 编嵌.status === 0, String(编嵌.stderr).slice(0, 300));
      if (编嵌.status === 0 && hello码) {
        const 嵌跑 = (e) => {
          const r = spawnSync(嵌exe, [hello路], { cwd: ROOT, encoding: "utf8", timeout: 600000, env: e });
          return { 码: r.status, 出: String(r.stdout || ""), 错: String(r.stderr || "") };
        };
        const 直 = 嵌跑(净);
        const 借 = 嵌跑({ ...净, HMYR_SELF_VM: 器 });
        ok("hmyr_运行 直接跑 hello.hmoks 是 5", 直.码 === 5, JSON.stringify(直));
        ok("设 HMYR_SELF_VM 后 hmyr_运行 同码同输出（嵌入入口也交给自举 VM）",
           借.码 === 直.码 && 借.出 === 直.出, JSON.stringify(借));
        const 坏 = 嵌跑({ ...净, HMYR_SELF_VM: path.join(临, "no-such-vm.hmoks") });
        ok("嵌入入口看得到 HMYR_SELF_VM（坏引擎路径返 1 且说读不到）",
           坏.码 === 1 && 坏.错.includes("cannot read that bytecode file"), JSON.stringify(坏));
        // 库入口不参与默认查找（hmyr_运行 没有 argv[0] 可找）：把嵌exe 放进默认布局，
        // 不设 HMYR_SELF_VM 时仍是 C 那台自己跑（ops 个位数）。
        const 嵌旁 = path.join(临, "嵌入旁");
        fs.mkdirSync(path.join(嵌旁, "runtime"), { recursive: true });
        fs.copyFileSync(嵌exe, path.join(嵌旁, "embed-host.exe"));
        fs.copyFileSync(器, path.join(嵌旁, "runtime/vm.hmoks"));
        const 嵌观 = spawnSync(path.join(嵌旁, "embed-host.exe"), [hello路],
          { cwd: ROOT, encoding: "utf8", timeout: 600000, env: { ...净, HMYR_OPS: "1" } });
        const 嵌ops = /ops=(\d+)/.exec(String(嵌观.stderr || ""));
        ok("嵌入入口默认不查 exe 旁/上一级的引擎：仍是 C 那台（码 5、ops 个位数）",
           嵌观.status === 5 && !!嵌ops && Number(嵌ops[1]) < 100,
           JSON.stringify({ 码: 嵌观.status, 错: String(嵌观.stderr || "").slice(0, 100) }));
      }
    }

    console.log("十、线程内置：自举 VM 转手给宿主的线程");
    {
      const 线程源 = path.join(临, "threadsprog.hmoca");
      fs.writeFileSync(线程源, [
        "函数 main() -> Int 效果串(thread) {",
        "  定 手 = thr_spawn(\"(fn work() -> Int { return 1 })\", \"work\")",
        "  定 果 = thr_join(手, 5000)",
        "  print(str(果) + chr(10))",
        "  返回 0",
        "}",
        "",
      ].join("\n"), "utf8");
      const 直 = 跑([线程源], false);
      const 借 = 跑([线程源], true);
      ok("C 那台自己跑线程样例：打印 1、返 0", 直.码 === 0 && 直.出 === "1\n", JSON.stringify(直));
      ok("自举 VM 里 thr_spawn 与 thr_join 转手给宿主：同输出同码",
         借.码 === 直.码 && 借.出 === 直.出, JSON.stringify(借));
      const 数源 = path.join(临, "thrcount.hmoca");
      fs.writeFileSync(数源, [
        "函数 main() -> Int 效果串(thread) {",
        "  print(str(thr_count()) + chr(10))",
        "  返回 0",
        "}",
        "",
      ].join("\n"), "utf8");
      const 直数 = 跑([数源], false);
      const 借数 = 跑([数源], true);
        ok("thr_count 也转手：两边都打印 0、返 0",
           直数.码 === 0 && 直数.出 === "0\n" && 借数.码 === 直数.码 && 借数.出 === 直数.出,
           JSON.stringify({ 直数, 借数 }));
    }

    console.log("十一、默认引擎切换（2027-01-02）：exe 旁/上一级的 runtime/vm.hmoks 自动接手；--c / HMYR_C_VM 回退 C");
    {
      // 四份复制出去的 hmyr.exe：exe 旁有引擎、上一级有引擎、旁有坏引擎、没有引擎而
      // cwd 里有引擎。默认查找只看 exe 旁与上一级，不查 cwd。
      const 旁 = path.join(临, "默认旁");
      const 上 = path.join(临, "默认上");
      const 坏 = path.join(临, "默认坏");
      const 空 = path.join(临, "默认空");
      const cwd有 = path.join(临, "默认cwd");
      for (const d of [旁, 上, 坏, cwd有]) fs.mkdirSync(path.join(d, "runtime"), { recursive: true });
      fs.mkdirSync(path.join(上, "bin"), { recursive: true });
      fs.mkdirSync(空, { recursive: true });
      const 器字节 = fs.readFileSync(器);
      // Windows 上编译器把 (临, "hmyr") 落成 hmyr.exe（见 src/cc.mjs 编C机器）。
      const 现成exe = (process.platform === "win32" && fs.existsSync(exe + ".exe")) ? exe + ".exe" : exe;
      fs.copyFileSync(现成exe, path.join(旁, "hmyr.exe"));
      fs.writeFileSync(path.join(旁, "runtime/vm.hmoks"), 器字节);
      fs.copyFileSync(现成exe, path.join(上, "bin/hmyr.exe"));
      fs.writeFileSync(path.join(上, "runtime/vm.hmoks"), 器字节);
      fs.copyFileSync(现成exe, path.join(坏, "hmyr.exe"));
      fs.writeFileSync(path.join(坏, "runtime/vm.hmoks"), "not a vm.hmoks", "utf8");
      fs.copyFileSync(现成exe, path.join(空, "hmyr.exe"));
      fs.writeFileSync(path.join(cwd有, "runtime/vm.hmoks"), 器字节);
      const 旁器 = path.join(旁, "hmyr.exe");
      const 上器 = path.join(上, "bin/hmyr.exe");
      const 坏器 = path.join(坏, "hmyr.exe");
      const 空器 = path.join(空, "hmyr.exe");
      // HMYR_OPS=1 让 C 那台把外层的步数打到 stderr：hello.hmoks 在 C 上只有几步，
      // 经自举 VM 是几千步 —— 这是「谁在跑」的现成记号，不另写探针、不写死数字。
      const 观 = (程序, 参s, cwd, 环境) => {
        const r = spawnSync(程序, 参s, { cwd, encoding: "utf8", timeout: 900000, env: { ...净, HMYR_OPS: "1", ...(环境 || {}) } });
        const m = /ops=(\d+)/.exec(String(r.stderr || ""));
        return { 码: r.status, 出: String(r.stdout || ""), 错: String(r.stderr || ""), ops: m ? Number(m[1]) : -1 };
      };
      const 是引擎 = (o) => o.码 === 5 && o.ops > 100;
      const 是C = (o) => o.码 === 5 && o.ops >= 0 && o.ops < 100;
      if (hello码) {
        const 默 = 观(旁器, [hello路], 临);
        ok("exe 旁的 runtime/vm.hmoks：不设任何开关，默认由自举 VM 跑（码 5、外层 ops 数千）", 是引擎(默), JSON.stringify(默));
        const 上默 = 观(上器, [hello路], 临);
        ok("上一级的 runtime/vm.hmoks 也算：默认自举 VM", 是引擎(上默), JSON.stringify(上默));
        const 空默 = 观(空器, [hello路], 临);
        ok("旁与上一级都没有 runtime/vm.hmoks：默认回退 C（ops 个位数）", 是C(空默), JSON.stringify(空默));
        const cwd默 = 观(空器, [hello路], cwd有);
        ok("默认查找不查当前目录：cwd 有 runtime/vm.hmoks 也仍是回退 C", 是C(cwd默), JSON.stringify(cwd默));
        const cwd自 = 观(空器, ["--self", hello路], cwd有);
        ok("--self 单独时照旧查当前目录：cwd 里的 vm.hmoks 被用上", 是引擎(cwd自), JSON.stringify(cwd自));
        const 环境自 = 观(空器, [hello路], 临, { HMYR_SELF_VM: 器 });
        ok("HMYR_SELF_VM 显式指定：在空布局里也用上自举 VM", 是引擎(环境自), JSON.stringify(环境自));
        const envC = 观(旁器, [hello路], 临, { HMYR_C_VM: "1" });
        ok("HMYR_C_VM=1：旁有引擎也强制回退 C", 是C(envC), JSON.stringify(envC));
        const envC0 = 观(旁器, [hello路], 临, { HMYR_C_VM: "0" });
        ok("HMYR_C_VM=0 不算强制：默认仍是自举 VM", 是引擎(envC0), JSON.stringify(envC0));
        const 旗C = 观(旁器, ["--c", hello路], 临);
        ok("--c 旗标：强制回退 C", 是C(旗C), JSON.stringify(旗C));
        const env压环境 = 观(旁器, [hello路], 临, { HMYR_SELF_VM: path.join(临, "no-such-vm.hmoks"), HMYR_C_VM: "1" });
        ok("HMYR_C_VM 压过 HMYR_SELF_VM（坏引擎路径也不去看）", 是C(env压环境), JSON.stringify(env压环境));
        const 旗压环境 = 观(空器, ["--c", hello路], 临, { HMYR_SELF_VM: 器 });
        ok("--c 压过 HMYR_SELF_VM（环境指了引擎也走 C）", 是C(旗压环境), JSON.stringify(旗压环境));
        const 坏默 = 观(坏器, [hello路], 临);
        ok("默认查到的是坏引擎：照引擎的路报错、不落回 C（码不是 5、错非空）",
           坏默.码 !== 5 && 坏默.错.length > 0, JSON.stringify(坏默));
        const 坏回C = 观(坏器, [hello路], 临, { HMYR_C_VM: "1" });
        ok("坏引擎布局里 HMYR_C_VM=1：回退 C 照样成功 5", 是C(坏回C), JSON.stringify(坏回C));
        const 坏旗C = 观(坏器, ["--c", hello路], 临);
        ok("坏引擎布局里 --c：回退 C 照样成功 5", 是C(坏旗C), JSON.stringify(坏旗C));
        const 源坏 = 观(坏器, [path.join(ROOT, "examples/hello.hmoca")], ROOT);
        ok("坏引擎布局里的 .hmoca 源码入口：默认查引擎、报错（不走 C 直接编跑）",
           源坏.码 !== 5 && 源坏.错.length > 0, JSON.stringify(源坏));
        const 源旁 = 观(旁器, [path.join(ROOT, "examples/hello.hmoca")], ROOT);
        ok("exe 旁的引擎布局里 .hmoca 源码入口照常跑出 5", 源旁.码 === 5, JSON.stringify(源旁));
        const 旗无参 = spawnSync(旁器, ["--c"], { cwd: 临, encoding: "utf8", timeout: 60000, env: 净 });
        ok("--c 没给目标：用法返 2 且 usage 里列了 --c",
           旗无参.status === 2 && String(旗无参.stderr).includes("[--c]"), String(旗无参.stderr).slice(0, 120));
      }
    }
  }
  try { fs.rmSync(临, { recursive: true, force: true }); } catch { /* Windows 上偶尔还被占着 */ }
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
