// load_bytes 的判据：同一份 .hmoks 走两条路，两次调用的返回必须相同。
//
// 这一条先于安卓。YunookA 那一侧的 design/HOSTDOOR.txt 第十节把「桌面上现在就能验的一半」
// 列了几条，这是第一条 —— 它不需要一台安卓机器，也不需要 hmyr 的 JS 那一侧，它要的是
// 两份字节走进同一个装载函数。而 design/HOSTDOOR.txt 的结论是一句减法（hmyr_load 不再收
// 路径、收字节），所以这一条判的就是那句减法：路径那一版存在，只是它把文件读成字节之后
// 交给了字节那一版。
//
// 三节：一、编得通（带 -DHMYR_NO_MAIN，hmyr.c 那个入口本来就有这道门）；二、两条路同答案；
// 三、反向（三个空参数各要返回 1）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CC, CC_ARGS, 有C编译器 } from "../src/cc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "loadbytes-"));

let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 有gcc = (() => {
  try { return 有C编译器(); } catch { return false; }
})();

// 行尾的 \r 要剥掉。Windows 上 printf("\n") 落成 CRLF —— capabilities-c 那一份第一次跑时
// 二十三里二十二项「两边一致」不通过，而打印出来的值看起来一模一样。这一条注释留在两处，
// 因为「看起来一样而对不上」是最费时间的那一种。
const 解 = (文) => {
  const o = {};
  for (const 行 of String(文 || "").split("\n")) {
    const 净 = 行.replace(/\r$/, "");
    if (!净) continue;
    const i = 净.indexOf("=");
    if (i < 0) continue;
    o[净.slice(0, i)] = 净.slice(i + 1);
  }
  return o;
};

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 clang —— load_bytes 那一条不运行");
} else {
  console.log("一、编得通");
  const 目标 = path.join(TMP, "probe-loadbytes");
  const 编 = spawnSync(CC, [...CC_ARGS, "-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "vm"), "-DHMYR_NO_MAIN",
      path.join(ROOT, "vm", "hmyr.c"),
      path.join(ROOT, "test", "probe-loadbytes.c"),
      "-o", 目标],
    { encoding: "utf8", timeout: 120000 });
  ok("clang -std=c11 编得通（hmyr.c 带 -DHMYR_NO_MAIN，加 probe-loadbytes.c）",
    !编.error && 编.status === 0,
    String(编.error || 编.stderr || "").slice(0, 600));

  if (!编.error && 编.status === 0) {
    console.log("二、两条路对同一份字节给同一个答案");
    const 夹具 = path.join(ROOT, "runtime", "run.hmoks");
    if (!fs.existsSync(夹具)) {
      console.log("  跳过比对：runtime/run.hmoks 不在这台机器上");
    } else {
      const 跑 = spawnSync(目标, [夹具, "main"], { cwd: TMP, encoding: "utf8", timeout: 120000 });
      const 答 = 解(跑.stdout);
      ok("探针跑完了", 跑.status === 0 && 答.done === "1", JSON.stringify(答).slice(0, 200));
      ok("文件装载成功", 答.file_load === "0", "file_load=" + 答.file_load);
      ok("字节装载成功", 答.bytes_load === "0", "bytes_load=" + 答.bytes_load);
      ok("两次调用的返回码相同", 答.file_call === 答.bytes_call, "file_call=" + 答.file_call + " bytes_call=" + 答.bytes_call);
      ok("两次算出的数相同，整条 same 为真", 答.same === "1",
        "file_num=" + 答.file_num + " bytes_num=" + 答.bytes_num);
      ok("字节数不为零", Number(答.bytes) > 0, "bytes=" + 答.bytes);
    }

    console.log("三、反向：空参数要被拒，而不是让宿主带着半载入的机器往下走");
    const 守 = spawnSync(目标, ["--guard"], { cwd: TMP, encoding: "utf8", timeout: 30000 });
    const 守答 = 解(守.stdout);
    ok("空句柄返回 1", 守答.guard_null_vm === "1", JSON.stringify(守答).slice(0, 160));
    ok("空字节返回 1", 守答.guard_null_bytes === "1", JSON.stringify(守答).slice(0, 160));
    ok("零长度返回 1", 守答.guard_zero_len === "1", JSON.stringify(守答).slice(0, 160));
  }
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
