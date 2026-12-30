// 三条入口收敛的判据：壳、资源、组件，三条路交进来的字节到宿主口就没有区别了。
//
// 这一条是 YunookA 的 design/HOSTDOOR.txt 第十节「现在就能验的一半」的第二条。
// 那一节原话是「三个不同的来源函数，一个共同的 run(bytes) —— 判据是三条路的输出一样」。
// 所以这一份探的就是那一句，而它比「答案一样」多要一样东西：**出口也一样**。
//
// 为什么出口必须比：前三样（装载返回码、调用返回码、算出的数）一样，只说明三份字节进了
// 同一个门；而 print 走哪个出口是另一件事。一个把输出写进自己缓冲的实现，前三样可以全对
// 而出口全错 —— 那种实现在安卓上就是「程序跑了，屏幕上什么都没有」。
//
// 还多一条反向的眼睛：探针跑完之后，标准输出里不该出现程序打印的那一句。它出现了，
// 就说明平台口没接住 —— 那三条路其实是在往控制台说话，而「同一个出口」这句话是假的。
//
// 四节：一、编得通；二、三条路同答案（含出口）；三、反向（截断要被拒，而且进程要活着）；
// 四、守门（两个空参数各返回 1）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CC, CC_ARGS, 有C编译器 } from "../src/cc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "sources-"));

let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 有gcc = (() => {
  try { return 有C编译器(); } catch { return false; }
})();

// 行尾的 \r 要剥掉：Windows 上 printf("\n") 落成 CRLF，不剥的话每一样都「看起来一样而对不上」。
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

// 夹具：一份会打印、也会返回一个数的小程序。两样都要，因为判据要分开看
// 「执行对了」与「出口对了」—— 只打印不返回，出口对了也说明不了调用对了。
const 源码 = 'fn main() -> Int {\n  print("从字节来")\n  print(chr(10))\n  return 7\n}\n';
const 期望出口 = Buffer.from("从字节来\n", "utf8").toString("hex");

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 clang —— 三条入口那一条不运行");
} else {
  console.log("一、编得通");
  const 目标 = path.join(TMP, "probe-sources");
  const 编 = spawnSync(CC, [...CC_ARGS, "-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "vm"), "-DHMYR_NO_MAIN",
      path.join(ROOT, "vm", "hmyr.c"),
      path.join(ROOT, "test", "probe-sources.c"),
      "-o", 目标, "-lm"],
    { encoding: "utf8", timeout: 120000 });
  ok("clang -std=c11 编得通（hmyr.c 带 -DHMYR_NO_MAIN，加 probe-sources.c）",
    !编.error && 编.status === 0,
    String(编.error || 编.stderr || "").slice(0, 600));

  // 夹具用仓库自己的编译器编：这一份不验编译，它只需要一份真的字节码。
  const 源码路 = path.join(TMP, "three.hmoca");
  const 码路 = path.join(TMP, "three.hmoks");
  fs.writeFileSync(源码路, 源码, "utf8");
  const 编程序 = spawnSync(process.execPath, [path.join(ROOT, "tools", "emit-code.mjs"), 源码路, 码路],
    { encoding: "utf8", timeout: 120000 });
  const 有夹具 = 编程序.status === 0 && fs.existsSync(码路);

  if (!编.error && 编.status === 0 && 有夹具) {
    console.log("二、三条路对同一段字节给同一个答案");
    const 跑 = spawnSync(目标, [码路], { cwd: TMP, encoding: "utf8", timeout: 120000 });
    const 答 = 解(跑.stdout);
    ok("探针跑完了", 跑.status === 0 && 答.done === "1", JSON.stringify(答).slice(0, 240));
    ok("壳那一路装载成功", 答.shell_load === "0", "shell_load=" + 答.shell_load);
    ok("资源那一路装载成功（原件已被释放，字节只能来自表）", 答.res_load === "0", "res_load=" + 答.res_load);
    ok("组件那一路装载成功（字节在别人中间）", 答.comp_load === "0", "comp_load=" + 答.comp_load);
    ok("三路的装载返回码相同", 答.same_load === "1", "shell=" + 答.shell_load + " res=" + 答.res_load + " comp=" + 答.comp_load);
    ok("三路的调用返回码相同", 答.same_call === "1", "shell=" + 答.shell_call + " res=" + 答.res_call + " comp=" + 答.comp_call);
    ok("三路算出的数相同", 答.same_num === "1", "shell=" + 答.shell_num + " res=" + 答.res_num + " comp=" + 答.comp_num);
    ok("三路算出的数是 7（不是「三路都失败所以都一样」）", 答.shell_num === "7", "shell_num=" + 答.shell_num);
    ok("三路的出口字节相同", 答.same_out === "1",
      "shell=" + String(答.shell_out || "").slice(0, 40) + " res=" + String(答.res_out || "").slice(0, 40) + " comp=" + String(答.comp_out || "").slice(0, 40));
    ok("出口收到的那一段正是程序打印的那一句", 答.shell_out === 期望出口,
      "拿到 " + String(答.shell_out || "").slice(0, 80) + " · 期望 " + 期望出口);
    ok("出口不是空的（否则「三路都空」也算一样）", Number(答.shell_outn) > 0, "shell_outn=" + 答.shell_outn);
    ok("程序打印的那一句没有漏到控制台（它走的是被装上的出口）",
      !String(跑.stdout || "").includes("从字节来"),
      JSON.stringify(String(跑.stdout || "").slice(0, 120)));

    console.log("三、反向：截断的字节要被拒，而且宿主进程要活着");
    // 这一条现在能红两次：一是装载返回 0（把半份字节当成完整程序），
    // 二是探针整个死掉（装载器 exit(2)）—— 后者曾经是真的：hmyr-api.h 承诺
    // 「载入失败」用返回值区分，而 need() 那时是 exit。宿主交进来一段截断的字节
    // 就整个进程消失，在安卓上那是「应用被杀掉」。2026-12-03 改成 longjmp 回返回值。
    ok("截断的字节被拒，返回 1", 答.short_load === "1", "short_load=" + 答.short_load);
    ok("探针活着走完了全部输出（装载失败没有变成进程死亡）",
      跑.status === 0 && 答.done === "1" && 答.short_load !== undefined,
      "status=" + 跑.status + " done=" + 答.done + " short_load=" + 答.short_load);

    console.log("四、守门：空字节与零长度要被拒");
    const 守 = spawnSync(目标, ["--guard"], { cwd: TMP, encoding: "utf8", timeout: 30000 });
    const 守答 = 解(守.stdout);
    ok("空字节返回 1", 守答.guard_null === "1", JSON.stringify(守答).slice(0, 160));
    ok("零长度返回 1", 守答.guard_zero === "1", JSON.stringify(守答).slice(0, 160));
  } else if (!有夹具) {
    console.log("  跳过比对：夹具编不出来 —— " + String(编程序.stderr || "").slice(0, 200));
  }
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 删不掉就留着 */ }
console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
