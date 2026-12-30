// 编 vm/hmyr.c 的那条命令行：平台相关的那两项，以及「全量时只编一次」。
//
// 为什么要有这一页：2026-11-03 在 WSL（Nyarch Linux）里跑全量，四十套红，而其中
// 绝大多数的根因是同一个字符串 —— 每一套要编 C 机器的测试都自带一份
//
//   ["-std=c11", "-O3", "-Wall", "-Wl,--stack,67108864", ...]
//
// 而 -Wl,--stack 是 PE 链接器的选项，GNU ld 不认，于是一到 Linux 就
// "unrecognized option '--stack'"。全仓五十八处，散在 test/、bench/、tools/。
//
// 于是这里成了唯一知道那两个词的地方：
//
//   Windows  -Wl,--stack,67108864   栈大小是链接期的选项
//   POSIX    -pthread               线程要显式链上，而栈由 ulimit 定
//
// 与 test/scratch.mjs 同一课：重复的默认值就是未声明的假设。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const 平台参数 = () =>
  process.platform === "win32" ? ["-Wl,--stack,67108864"] : ["-pthread"];

// ---- 宿主 C 编译器：clang（2026-12-31 起，不再调用 gcc / g++） ----
//
// 查找顺序：环境变量 HMYR_CC_BIN → PATH 上的 clang → ProgramFiles/LLVM（独立 LLVM 的
// 默认安装处：2026-12-31 用 winget 装的 23.1.7）。都找不到时 CC 退回字符串 "clang"，
// 有C编译器() 会返回 false —— 需要编译的判据据此跳过，不回退 gcc。
// Windows 上 clang 默认 target 是 msvc，而本机没有它要的 C 头；所以加 --target=
// x86_64-w64-windows-gnu：用 MinGW 那套 C 运行库与头，ABI 与 stage2 同侧。
// 注意：HMYR_CC 这个环境变量早被 编C机器 当优化档位用（-O2 / -O3），所以编译器路径
// 另取 HMYR_CC_BIN，两者不要混。
export const CC_ARGS = process.platform === "win32" ? ["--target=x86_64-w64-windows-gnu"] : [];
export const CC = (() => {
  const 可 = [];
  if (process.env.HMYR_CC_BIN) 可.push(process.env.HMYR_CC_BIN);
  可.push("clang");
  const 程序目录 = process.env.ProgramFiles || process.env["ProgramFiles(x86)"];
  if (process.platform === "win32" && 程序目录) {
    可.push(path.join(程序目录, "LLVM", "bin", "clang.exe"));
  }
  for (const c of 可) {
    try {
      const r = spawnSync(c, [...CC_ARGS, "--version"], { encoding: "utf8" });
      if (r.status === 0) return c;
    } catch { /* 换下一个候选 */ }
  }
  return "clang";
})();
export const 有C编译器 = () => {
  try {
    return spawnSync(CC, [...CC_ARGS, "--version"], { encoding: "utf8" }).status === 0;
  } catch {
    return false;
  }
};

// ---- 编 C 机器：全量时只编一次，各套件复制同一份 ----
//
// 为什么要有它（2026-11-06）：五十七处各自 spawn 一次编译器编同一个 vm/hmyr.c，
// 一次全量在上面花三百多秒 CPU。前两次尝试都在「复用」上失败，第三次才找到根因
// （design/CHECKING.txt 第十五到十九笔，最后一笔是它）：
//
//   spawnSync("…/hmyr") 在 Windows 上走 PATHEXT，只认 .exe。所以「只有无后缀的
//   hmyr」时它报 ENOENT —— 而 copyFileSync 恰恰只造出无后缀的那一份（编译器会自己
//   加 .exe，copyFileSync 不会）。那四套失败正是因为它们把 exe 写成 (临, "hmyr")。
//
// 所以这一版复制之后补一份 .exe，与编译器的行为对齐。共享的只有一个只读路径、
// 一个写者（check-all 在起任何套件之前编好），没有并发写缓存那回事。
// 编译目录里的 Windows 图标资源：C 机器的可执行文件在任务管理器里也长成那朵山丹。
// 只认 windres（GNU 工具链）；没有它就不带图标，图标不是运行依赖 —— 与 rust/hmyr-cli/build.rs 同一个决定。
// 资源对象与 .rc 是这一次编译的临时文件，链接完就删；链接失败时也删，别把半成品留在输出目录。
const 图标资源 = (出) => {
  if (process.platform !== "win32") return { 参数: [], 清理() {} };
  const 根 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const ico = path.join(根, "assets", "himeyuri.ico");
  if (!fs.existsSync(ico)) return { 参数: [], 清理() {} };
  const 探 = spawnSync("windres", ["--version"], { encoding: "utf8" });
  if (探.error || 探.status !== 0) return { 参数: [], 清理() {} };
  const 对象 = `${出}.himeyuri.o`;
  const 述 = `${出}.himeyuri.rc`;
  try {
    fs.mkdirSync(path.dirname(出), { recursive: true });
    fs.writeFileSync(述, `1 ICON "${ico.replace(/\\/g, "/")}"\n`);
  } catch {
    return { 参数: [], 清理() {} };
  }
  const 清理 = () => {
    for (const 件 of [述, 对象]) {
      try { fs.rmSync(件, { force: true }); } catch { /* 清不掉也没关系，临时输出目录里的事 */ }
    }
  };
  const 成 = spawnSync("windres", ["--input", 述, "--output", 对象, "--output-format", "coff"], { encoding: "utf8" });
  if (成.error || 成.status !== 0) {
    清理();
    return { 参数: [], 清理() {} };
  }
  return { 参数: [对象], 清理 };
};

export const 编C机器 = (出, 额外旗标 = []) => {
  const 共用 = process.env.HMYR_EXE;
  if (共用 && fs.existsSync(共用)) {
    try {
      fs.mkdirSync(path.dirname(出), { recursive: true });
      fs.copyFileSync(共用, 出);
// 无后缀的名字 spawnSync 看不见（见上面那段），所以照着编译器的样子补一份。
      if (process.platform === "win32" && !出.toLowerCase().endsWith(".exe")) {
        fs.copyFileSync(共用, 出 + ".exe");
      }
      return { status: 0, stderr: "", stdout: "" };
    } catch { /* 复制不过去就自己编，让真正的错冒出来 */ }
  }
  const 源路 = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "vm/hmyr.c");
  // 优化档位可切换：HMYR_CC=-O2 或 -O3，缺省 -O3。
  //
  // 为什么要有这个开关（2026-11-07）：-O3 换上去时量的是单跑（tree 24.7 秒对 30.4 秒），
  // 而全量里它看起来更慢。要判那一面得在同一条件下各跑一次全量，前提是旗标能切换 ——
  // 否则每次比较都要反向替换五十七处。与 HMYR_EXE 同一个形状：只认一个环境变量，
  // 缺省值就是今天的样子。
  const 档 = process.env.HMYR_CC === "-O2" ? "-O2" : "-O3";
  const 资源 = 图标资源(出);
  const 果 = spawnSync(CC,
    [...CC_ARGS, "-std=c11", 档, "-Wall", ...平台参数(), ...额外旗标, "-lm", "-o", 出, 源路, ...资源.参数],
    { encoding: "utf8" });
  资源.清理();
  return 果;
};
