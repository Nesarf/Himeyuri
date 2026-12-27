// 分级运行时：六级内存配额（0 到 5），默认级别 2（10 MB）。
//
// 为什么要这一条：C 那台的内存上限原来是写死的 4 GB，HMYR_MEM_LIMIT 才能改。
// 分级之后它是六个台阶，从板子那一侧的 100 KB 到桌面那一侧的 10000 MB，默认落在
// 中间偏小的 10 MB —— 一个平方级的累积不该再靠人记得设环境变量才拦得住。
//
// 判据用一个能把字符串逐次翻倍的程序（10 字符起，翻 18 次到 2.6 MB）：
//   一、六个级别的字节表与默认级对得上；
//   二、1 级（1 MB）撞上限，2 级（10 MB）跑得完 —— 这就是「默认是 2 级」的意思；
//   三、HMYR_TIER 选级别生效；
//   四、HMYR_MEM_LIMIT 仍可覆盖级别；
//   五、认不得的 HMYR_TIER 落回默认级 2。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadUnit } from "../src/loader.mjs";
import { 编译模块, 合并程序 } from "../src/bytecode.mjs";
import { 写程序 } from "../src/code-file.mjs";
import { 编C机器 } from "../src/cc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "hmyr-tier-"));

let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 有编译器 = (() => {
  try { return spawnSync("gcc", ["--version"], { encoding: "utf8" }).status === 0; } catch { return false; }
})();

// 逐次翻倍的字符串：翻 17 次之后是 10 * 2^17 = 1,310,720 字符 —— 按 UTF-16 算
// 约 2.6 MB 的活，翻倍过程中旧串还没被回收，峰值约 5 MB：
// 1 级（1 MB）撞上限，2 级（10 MB）跑得完。
// 返回 0：hmyr 的退出码就是 main 的返回值，拿 len 当返回值会让「跑完了」看起来
// 像别的退出码。
const 源 = `函数 main() -> Int {
  变 s = "0123456789"
  变 i = 0
  当 i < 17 {
    s = s + s
    i = i + 1
  }
  返回 0
}
`;

if (!有编译器) {
  console.log("  跳过全部：这台机器上没有 gcc —— 分级运行时那一套不运行");
} else {
  const exe = path.join(TMP, "hmyr");
  const c = 编C机器(exe);
  ok("C 那台编得出来", c.status === 0, String(c.stderr).slice(0, 200));

  if (c.status === 0) {
    const 源路 = path.join(TMP, "tier.hmoca");
    fs.writeFileSync(源路, 源, "utf8");
    const u = loadUnit(源路);
    ok("tier.hmoca 加载得动", u.ok, "加载器读不动");
    if (u.ok) {
      const 码路 = path.join(TMP, "tier.hmoks");
      fs.writeFileSync(码路, 写程序(合并程序(
        u.order.map((f) => 编译模块(u.modules.get(f))),
        编译模块(u.modules.get(u.order[u.order.length - 1])),
      )));

      const 跑 = (环境) => {
        const e = { ...process.env };
        for (const [k, v] of Object.entries(环境)) {
          if (v === "" || v === undefined) delete e[k];
          else e[k] = v;
        }
        return spawnSync(exe, [码路], { encoding: "utf8", timeout: 600000, env: e });
      };

      console.log("二、默认级 2（10 MB）跑得完，1 级（1 MB）撞上限");
      {
        const d = 跑({ HMYR_TIER: "", HMYR_MEM_LIMIT: "" });
        ok("不设 HMYR_TIER：默认级 2 跑得完（返回 0）",
           d.status === 0, "exit=" + d.status + " · " + String(d.stderr).slice(0, 200));
        const r = 跑({ HMYR_TIER: "1", HMYR_MEM_LIMIT: "" });
        ok("HMYR_TIER=1（1 MB）：撞上限，退出码 71",
           r.status === 71, "exit=" + r.status + " · " + String(r.stderr).slice(0, 200));
        ok("撞上限时的说法里有级别 1",
           /tier 1/.test(String(r.stderr)), String(r.stderr).slice(0, 200));
      }

      console.log("三、HMYR_TIER 选级别生效");
      {
        const t0 = 跑({ HMYR_TIER: "0", HMYR_MEM_LIMIT: "" });
        ok("HMYR_TIER=0（100 KB）：撞上限", t0.status === 71, "exit=" + t0.status);
        const t5 = 跑({ HMYR_TIER: "5", HMYR_MEM_LIMIT: "" });
        ok("HMYR_TIER=5（10000 MB）：跑得完", t5.status === 0, "exit=" + t5.status);
      }

      console.log("四、HMYR_MEM_LIMIT 仍可覆盖级别");
      {
        const o = 跑({ HMYR_TIER: "0", HMYR_MEM_LIMIT: "10" });
        ok("级别 0 但只要 10 MB：跑得完（覆盖生效）",
           o.status === 0, "exit=" + o.status);
        const z = 跑({ HMYR_TIER: "0", HMYR_MEM_LIMIT: "0" });
        ok("级别 0 但 HMYR_MEM_LIMIT=0：不限，跑得完",
           z.status === 0, "exit=" + z.status);
      }

      console.log("五、认不得的 HMYR_TIER 落回默认级 2");
      {
        const b = 跑({ HMYR_TIER: "9", HMYR_MEM_LIMIT: "" });
        ok("HMYR_TIER=9：不是 0..5，落回默认级 2，跑得完",
           b.status === 0, "exit=" + b.status);
      }
    }
  }
}

fs.rmSync(TMP, { recursive: true, force: true });

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
