// 线程组（上限、spawn、signal、load、store、wait）的 C 侧判据。
//
// 线程这一组对不住 JS（Node 的 Worker 收的是脚本地址），所以这一份验的是
// C 侧自己的语义：信号初值、存与载、等一个已经置起来的信号、起一个线程并等它、
// 超时，以及声明、成员与空能力。
//
// 六节：一、编得通；二、信号与等；三、起线程并等它；四、声明与成员；五、空能力；
// 六、反向：把 wait_thread 改成 0，这一套必须红。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "caps-thread-"));

let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 有gcc = (() => {
  try { return spawnSync("gcc", ["--version"], { encoding: "utf8" }).status === 0; } catch { return false; }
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

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 gcc —— C 侧 thread 能力那一套不运行");
} else {
  const 编 = (宏 = []) => {
    const 目标 = path.join(TMP, 宏.length ? "probe-thread-bad" : "probe-thread");
    const 果 = spawnSync("gcc",
      ["-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "caps"), ...宏,
        path.join(ROOT, "caps", "caps-thread.c"),
        path.join(ROOT, "test", "probe-thread.c"),
        "-o", 目标],
      { encoding: "utf8" });
    return { 果, 目标 };
  };

  console.log("一、编得通");
  const 正常 = 编();
  ok("gcc -std=c11 编得通（caps-thread.c + probe-thread.c）",
    正常.果.status === 0,
    String(正常.果.stderr).slice(0, 400));

  if (正常.果.status === 0) {
    const 跑 = spawnSync(正常.目标, [], { cwd: TMP, encoding: "utf8", timeout: 30000 });
    const C侧 = 解(跑.stdout);

    console.log("二、信号与等");
    ok("C 侧的探针跑完了", 跑.status === 0 && C侧.done === "1",
       "退出 " + 跑.status + " · " + String(跑.stderr).slice(0, 200));
    ok("上限是 0（不设限）", C侧.limit === "0", "limit=" + C侧.limit);
    ok("信号初值是 0", C侧.signal_initial === "0", "signal_initial=" + C侧.signal_initial);
    ok("存 5 之后载回来是 5", C侧.signal_after_store === "5", "signal_after_store=" + C侧.signal_after_store);
    ok("等一个已经置起来的信号，立刻交回 1", C侧.wait_now === "1", "wait_now=" + C侧.wait_now);
    ok("等一个没置起来的信号，超时交回 0", C侧.wait_timeout === "0", "wait_timeout=" + C侧.wait_timeout);

    console.log("三、起线程并等它");
    ok("spawn 交回 1（线程起来了）", C侧.spawn_ok === "1", "spawn_ok=" + C侧.spawn_ok);
    ok("等线程置起来的信号，等到了（1）", C侧.wait_thread === "1", "wait_thread=" + C侧.wait_thread);
    ok("线程置的是 1", C侧.signal_thread === "1", "signal_thread=" + C侧.signal_thread);

    console.log("四、声明与成员");
    ok("C 的声明只有 thread.spawn", C侧.decl_0 === "thread.spawn" && C侧.decl_count === "1",
       "decl_count=" + C侧.decl_count + " · decl_0=" + C侧.decl_0);
    {
      const 成员 = [0, 1, 2, 3, 4].map((i) => C侧["member_" + i]);
      ok("成员表交出五格", C侧.member_count === "5", "member_count=" + C侧.member_count);
      ok("五格都指向真函数（在 = 1）",
         成员.every((s) => s && s.endsWith(":1")),
         "成员：" + 成员.join(" · "));
      ok("成员名是 spawn/signal/load/store/wait",
         成员.join(",") ===
         "thread.spawn:1,thread.signal:1,thread.load:1,thread.store:1,thread.wait:1",
         "成员：" + 成员.join(" · "));
    }

    console.log("五、空能力不靠猜");
    ok("空能力的声明是空的", C侧.empty_decl_count === "0", "empty_decl_count=" + C侧.empty_decl_count);
    ok("空能力的上限是 0", C侧.empty_limit === "0", "empty_limit=" + C侧.empty_limit);
    ok("空能力的 spawn 交回 0", C侧.empty_spawn === "0", "empty_spawn=" + C侧.empty_spawn);
    ok("空能力的 signal 交回 NULL", C侧.empty_signal_null === "1", "empty_signal_null=" + C侧.empty_signal_null);
    ok("空能力的 load 交回 0、wait 交回 0",
       C侧.empty_load === "0" && C侧.empty_wait === "0",
       "load=" + C侧.empty_load + " · wait=" + C侧.empty_wait);
    ok("空能力的五格都有函数（所以靠「有没有那个函数」会猜错）",
       C侧.empty_members_present === "5", "empty_members_present=" + C侧.empty_members_present);

    console.log("六、反向：把 wait_thread 改成 0，这一套必须红");
    const 坏 = 编(["-DPROBE_THREAD_BAD"]);
    if (坏.果.status !== 0) {
      ok("坏探针编得通", false, String(坏.果.stderr).slice(0, 300));
    } else {
      const 跑坏 = spawnSync(坏.目标, [], { cwd: TMP, encoding: "utf8", timeout: 30000 });
      const 坏侧 = 解(跑坏.stdout);
      ok("坏探针的 wait_thread 确实变成了 0（这是「红」的前提）",
         坏侧.wait_thread !== "1", "坏侧=" + 坏侧.wait_thread);
    }
  }
}

fs.rmSync(TMP, { recursive: true, force: true });

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
