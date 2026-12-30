// time 组能力的 C 侧判据：不比「值」，比「关系」。
//
// 为什么这一份与 capabilities-c.test.mjs 的写法不同：墙钟在两个进程里本来就不是同一个数，
// 硬比「C=JS」会永远红。所以判据钉的是关系 —— now 在合理范围（不是一个乱的值）、
// 第二次调用不减、睡了多久确实过了一段、sleep 的返回值与 JS 那一侧一致。
//
// 这正是 CAPABILITIES.txt 第六组那句「要可复现的程序不该用 now_ms」的另一面：
// 这一组不参与「同一份源码同一个答案」，它参与的是「两台机器都按同一份契约活着」。
//
// 五节：一、编得通；二、now 的关系；三、sleep 的语义与两侧一致；四、声明与成员；
// 五、反向：把 now 硬写成 0，「在合理范围」那一条必须红。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { 本机能力 } from "../src/capabilities.mjs";
import { CC, CC_ARGS, 有C编译器 } from "../src/cc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "caps-time-"));

let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 有gcc = (() => {
  try { return 有C编译器(); } catch { return false; }
})();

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

const 能力 = 本机能力();

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 clang —— C 侧 time 能力那一套不运行");
} else {
  const 编 = (宏 = []) => {
    const 目标 = path.join(TMP, 宏.length ? "probe-time-bad" : "probe-time");
    const 果 = spawnSync(CC, [...CC_ARGS, "-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "caps"), ...宏,
        path.join(ROOT, "caps", "caps-time.c"),
        path.join(ROOT, "test", "probe-time.c"),
        "-o", 目标, "-lm"],
      { encoding: "utf8" });
    return { 果, 目标 };
  };

  console.log("一、编得通");
  const 正常 = 编();
  ok("clang -std=c11 编得通（caps-time.c + probe-time.c，带 -lm）",
    正常.果.status === 0,
    String(正常.果.stderr).slice(0, 400));

  if (正常.果.status === 0) {
    const 跑 = spawnSync(正常.目标, [], { cwd: TMP, encoding: "utf8", timeout: 30000 });
    const C侧 = 解(跑.stdout);

    console.log("二、now 的关系");
    ok("C 侧的探针跑完了", 跑.status === 0 && C侧.done === "1",
       "退出 " + 跑.status + " · " + String(跑.stderr).slice(0, 200));

    const n1 = Number(C侧.now1);
    const n2 = Number(C侧.now2);
    ok("now 是一个数", Number.isFinite(n1) && Number.isFinite(n2), "now1=" + C侧.now1);
    ok("now 在合理范围（2020 年之后、2096 年之前）",
       n1 > 1.6e12 && n1 < 4.2e12, "now1=" + n1);
    ok("第二次不减（钟不会倒着走）", n2 >= n1, "now1=" + n1 + " · now2=" + n2);
    ok("睡了 50ms 之后确实过了一段（>= 40ms）",
       n2 - n1 >= 40, "差 " + (n2 - n1) + " ms");

    console.log("三、sleep 的语义，两侧一致");
    ok("sleep(50) 交回 50（与 JS 那一侧同一个返回值）",
       C侧.sleep_ret === "50" && 能力.time.sleep(50) === 50,
       "C=" + C侧.sleep_ret + " · JS 期望=50");
    ok("sleep(0) 交回 0", C侧.sleep_zero === "0", "sleep_zero=" + C侧.sleep_zero);
    ok("sleep(-5) 交回 0（负的按 0 算）", C侧.sleep_neg === "0", "sleep_neg=" + C侧.sleep_neg);

    console.log("四、声明与成员");
    {
      const C声明 = Object.keys(C侧).filter((k) => k.startsWith("decl_") && k !== "decl_count")
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .map((k) => C侧[k]);
      const JS声明 = 能力.声明;
      ok("C 的声明里每一项都在 JS 的声明里",
         C声明.every((名) => JS声明.includes(名)),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明恰好是 time 的两类",
         C声明.length === 2 && C声明.every((名) => 名.startsWith("time.")),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明数与它自己报的一致",
         String(C声明.length) === C侧.decl_count,
         "decl_count=" + C侧.decl_count + " · 实读 " + C声明.length);

      const 成员 = [C侧.member_0, C侧.member_1];
      ok("成员表交出两格", C侧.member_count === "2", "member_count=" + C侧.member_count);
      ok("两格都指向真函数（在 = 1）",
         成员.every((s) => s.endsWith(":1")),
         "成员：" + 成员.join(" · "));
      ok("成员名是 time.now 与 time.sleep",
         成员.join(",") === "time.now:1,time.sleep:1",
         "成员：" + 成员.join(" · "));
    }

    console.log("五、空能力不靠猜");
    ok("空能力的声明是空的", C侧.empty_decl_count === "0", "empty_decl_count=" + C侧.empty_decl_count);
    ok("空能力的 now 是 NaN（0 是一个合法的时间）",
       C侧.empty_now_is_nan === "1", "empty_now_is_nan=" + C侧.empty_now_is_nan);
    ok("空能力的 sleep 交回 -1",
       C侧.empty_sleep_ret === "-1", "empty_sleep_ret=" + C侧.empty_sleep_ret);
    ok("空能力的两格都有函数（所以靠「有没有那个函数」会猜错）",
       C侧.empty_members_present === "2", "empty_members_present=" + C侧.empty_members_present);

    console.log("六、反向：把 now 硬写成 0，这一套必须红");
    const 坏 = 编(["-DPROBE_TIME_BAD"]);
    if (坏.果.status !== 0) {
      ok("坏探针编得通", false, String(坏.果.stderr).slice(0, 300));
    } else {
      const 跑坏 = spawnSync(坏.目标, [], { cwd: TMP, encoding: "utf8", timeout: 30000 });
      const 坏侧 = 解(跑坏.stdout);
      ok("坏探针的 now 确实是 0（这是「红」的前提）",
         坏侧.now1 === "0", "now1=" + 坏侧.now1);
      ok("若拿它去比对，「在合理范围」那一条会红",
         !(Number(坏侧.now1) > 1.6e12 && Number(坏侧.now1) < 4.2e12),
         "now1=" + 坏侧.now1);
    }
  }
}

fs.rmSync(TMP, { recursive: true, force: true });

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
