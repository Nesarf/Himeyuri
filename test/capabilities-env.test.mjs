// env 组能力的 C 侧判据：两台机器对同一批问题给出同一个答案。
//
// 与 test/capabilities-c.test.mjs 同一个理由（那里第 1-11 行写得很细，不重复）：
// 每一项都是 C 那张单子与 JS 那张单子并排看。env 组是第二个落地的组，它与 file 组
// 同形 —— 只读世界、不需要效果，所以它能照 file 组的形状长出来。
//
// 四节：一、编得通；二、两台机器同一个答案；三、声明与成员表；四、空能力不靠猜。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { 本机能力 } from "../src/capabilities.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "caps-env-"));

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

const 能力 = 本机能力();
const 测试变量 = "HMYR_CAPS_ENV_TEST";
const 测试值 = "hello-env";
const 环境 = { ...process.env, [测试变量]: 测试值 };

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 gcc —— C 侧 env 能力那一套不运行");
} else {
  const 编 = (宏 = []) => {
    const 目标 = path.join(TMP, 宏.length ? "probe-env-bad" : "probe-env");
    const 果 = spawnSync("gcc",
      ["-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "caps"), ...宏,
        path.join(ROOT, "caps", "caps-env.c"),
        path.join(ROOT, "test", "probe-env.c"),
        "-o", 目标],
      { encoding: "utf8" });
    return { 果, 目标 };
  };

  console.log("一、编得通");
  const 正常 = 编();
  ok("gcc -std=c11 编得通（caps-env.c + probe-env.c）",
    正常.果.status === 0,
    String(正常.果.stderr).slice(0, 400));

  if (正常.果.status === 0) {
    const 跑 = spawnSync(正常.目标, [测试变量], { cwd: TMP, encoding: "utf8", timeout: 30000, env: 环境 });
    const C侧 = 解(跑.stdout);

    console.log("二、两台机器对同一批问题给出同一个答案");
    ok("C 侧的探针跑完了", 跑.status === 0 && C侧.done === "1",
       "退出 " + 跑.status + " · " + String(跑.stderr).slice(0, 200));

    ok("家目录两边一致",
       C侧.home === os.homedir(),
       "C=" + C侧.home + " · JS=" + os.homedir());
    ok("临时目录两边一致",
       C侧.temp === os.tmpdir(),
       "C=" + C侧.temp + " · JS=" + os.tmpdir());
    ok("平台两边一致",
       C侧.platform === process.platform,
       "C=" + C侧.platform + " · JS=" + process.platform);
    ok("现场设的变量两边都读得到",
       C侧.get_present === "1" && C侧.get_value === 测试值,
       "C=" + C侧.get_present + "/" + C侧.get_value + " · 期望=" + 测试值);
    ok("没有的变量两边都交回「没有」",
       C侧.get_missing === "0",
       "C=" + C侧.get_missing);

    console.log("三、声明与成员表");
    {
      const C声明 = Object.keys(C侧).filter((k) => k.startsWith("decl_") && k !== "decl_count")
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .map((k) => C侧[k]);
      const JS声明 = 能力.声明;
      ok("C 的声明里每一项都在 JS 的声明里",
         C声明.every((名) => JS声明.includes(名)),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明恰好是 env 的两类",
         C声明.length === 2 && C声明.every((名) => 名.startsWith("env.")),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明数与它自己报的一致",
         String(C声明.length) === C侧.decl_count,
         "decl_count=" + C侧.decl_count + " · 实读 " + C声明.length);

      const 成员 = [C侧.member_0, C侧.member_1, C侧.member_2, C侧.member_3];
      ok("成员表交出四格", C侧.member_count === "4", "member_count=" + C侧.member_count);
      ok("四格都指向真函数（在 = 1）",
         成员.every((s) => s.endsWith(":1")),
         "成员：" + 成员.join(" · "));
      ok("成员名是 env.home/env.temp/env.get/env.platform",
         成员.join(",") === "env.home:1,env.temp:1,env.get:1,env.platform:1",
         "成员：" + 成员.join(" · "));
    }

    console.log("四、空能力不靠猜");
    ok("空能力的声明是空的", C侧.empty_decl_count === "0", "empty_decl_count=" + C侧.empty_decl_count);
    ok("空能力的家与临时都交回 NULL",
       C侧.empty_home === "0" && C侧.empty_temp === "0",
       "home=" + C侧.empty_home + " · temp=" + C侧.empty_temp);
    ok("空能力的取交回 NULL", C侧.empty_get === "0", "empty_get=" + C侧.empty_get);
    ok("空能力的平台是空串", C侧.empty_platform_is_str === "0", "empty_platform_is_str=" + C侧.empty_platform_is_str);
    ok("空能力的四格都有函数（所以靠「有没有那个函数」会猜错）",
       C侧.empty_members_present === "4", "empty_members_present=" + C侧.empty_members_present);

    console.log("五、反向：把平台硬写成 bogus，这一套必须红");
    const 坏 = 编(["-DPROBE_ENV_BAD"]);
    if (坏.果.status !== 0) {
      ok("坏探针编得通", false, String(坏.果.stderr).slice(0, 300));
    } else {
      const 跑坏 = spawnSync(坏.目标, [测试变量], { cwd: TMP, encoding: "utf8", timeout: 30000, env: 环境 });
      const 坏侧 = 解(跑坏.stdout);
      ok("坏探针的平台确实是 bogus（这是「红」的前提）",
         坏侧.platform === "bogus", "platform=" + 坏侧.platform);
      ok("若拿它去比对，平台那一条会红",
         坏侧.platform !== process.platform,
         "C=" + 坏侧.platform + " · JS=" + process.platform);
    }
  }
}

fs.rmSync(TMP, { recursive: true, force: true });

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
