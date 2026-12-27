// terminal 组（纯字符串六格）的 C 侧判据：两台机器对同一批问题交出同一串字节。
//
// 这一组一个字都不写出去 —— 所以判据也不比屏幕，只比交回来的字符串。
// 控制序列里有 0x1b 这样的不可见字节，一律走 hex 比。
//
// 五节：一、编得通；二、六格逐句与 JS 一致；三、声明与成员；四、空能力；
// 五、反向：把 color 的尾巴少写一个 m，比对必须红。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { 本机能力 } from "../src/capabilities.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "caps-term-"));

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

const hex = (s) => Buffer.from(String(s), "utf8").toString("hex");
const 能力 = 本机能力();
const t = 能力.terminal;

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 gcc —— C 侧 terminal 能力那一套不运行");
} else {
  const 编 = (宏 = []) => {
    const 目标 = path.join(TMP, 宏.length ? "probe-term-bad" : "probe-term");
    const 果 = spawnSync("gcc",
      ["-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "caps"), ...宏,
        path.join(ROOT, "caps", "caps-term.c"),
        path.join(ROOT, "test", "probe-term.c"),
        "-o", 目标],
      { encoding: "utf8" });
    return { 果, 目标 };
  };

  console.log("一、编得通");
  const 正常 = 编();
  ok("gcc -std=c11 编得通（caps-term.c + probe-term.c）",
    正常.果.status === 0,
    String(正常.果.stderr).slice(0, 400));

  if (正常.果.status === 0) {
    const 跑 = spawnSync(正常.目标, [], { cwd: TMP, encoding: "utf8", timeout: 30000 });
    const C侧 = 解(跑.stdout);

    console.log("二、六格逐句与 JS 一致");
    ok("C 侧的探针跑完了", 跑.status === 0 && C侧.done === "1",
       "退出 " + 跑.status + " · " + String(跑.stderr).slice(0, 200));

    {
      const sz = t.size();
      ok("size 两边一致（80x24）",
         C侧.columns === String(sz.columns) && C侧.rows === String(sz.rows),
         "C=" + C侧.columns + "x" + C侧.rows + " · JS=" + sz.columns + "x" + sz.rows);
    }
    ok("clear 两边一致", C侧.clear === hex(t.clear()),
       "C=" + C侧.clear + " · JS=" + hex(t.clear()));
    ok("escape(\"hello\") 两边一致", C侧.escape === hex(t.escape("hello")),
       "C=" + C侧.escape + " · JS=" + hex(t.escape("hello")));
    ok("color(31) 两边一致", C侧.color31 === hex(t.color(31)),
       "C=" + C侧.color31 + " · JS=" + hex(t.color(31)));
    ok("hide 两边一致", C侧.hide === hex(t.hide()),
       "C=" + C侧.hide + " · JS=" + hex(t.hide()));
    ok("show 两边一致", C侧.show === hex(t.show()),
       "C=" + C侧.show + " · JS=" + hex(t.show()));

    console.log("三、声明与成员");
    {
      const C声明 = Object.keys(C侧).filter((k) => k.startsWith("decl_") && k !== "decl_count")
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .map((k) => C侧[k]);
      const JS声明 = 能力.声明;
      ok("C 的声明里每一项都在 JS 的声明里",
         C声明.every((名) => JS声明.includes(名)),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明恰好是 terminal 的两类（只声明做到了的那两格）",
         C声明.length === 2 && C声明.every((名) => 名.startsWith("terminal.")),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明数与它自己报的一致",
         String(C声明.length) === C侧.decl_count,
         "decl_count=" + C侧.decl_count + " · 实读 " + C声明.length);

      const 成员 = [0, 1, 2, 3, 4, 5].map((i) => C侧["member_" + i]);
      ok("成员表交出六格", C侧.member_count === "6", "member_count=" + C侧.member_count);
      ok("六格都指向真函数（在 = 1）",
         成员.every((s) => s && s.endsWith(":1")),
         "成员：" + 成员.join(" · "));
      ok("成员名是 size/clear/escape/color/hide/show",
         成员.join(",") === "terminal.size:1,terminal.clear:1,terminal.escape:1,terminal.color:1,terminal.hide:1,terminal.show:1",
         "成员：" + 成员.join(" · "));
    }

    console.log("四、空能力不靠猜");
    ok("空能力的声明是空的", C侧.empty_decl_count === "0", "empty_decl_count=" + C侧.empty_decl_count);
    ok("空能力的尺寸交回 0 且出参不动",
       C侧.empty_size_ret === "0" && C侧.empty_size_untouched === "1",
       "ret=" + C侧.empty_size_ret + " · untouched=" + C侧.empty_size_untouched);
    ok("空能力的五个字符串交回 NULL",
       C侧.empty_clear_null === "1" && C侧.empty_escape_null === "1" &&
       C侧.empty_color_null === "1" && C侧.empty_hide_null === "1" && C侧.empty_show_null === "1",
       "五个都应是 1");
    ok("空能力的六格都有函数（所以靠「有没有那个函数」会猜错）",
       C侧.empty_members_present === "6", "empty_members_present=" + C侧.empty_members_present);

    console.log("五、反向：把 color 的尾巴少写一个 m，这一套必须红");
    const 坏 = 编(["-DPROBE_TERM_BAD"]);
    if (坏.果.status !== 0) {
      ok("坏探针编得通", false, String(坏.果.stderr).slice(0, 300));
    } else {
      const 跑坏 = spawnSync(坏.目标, [], { cwd: TMP, encoding: "utf8", timeout: 30000 });
      const 坏侧 = 解(跑坏.stdout);
      ok("坏探针的 color 确实少了那一个 m（这是「红」的前提）",
         坏侧.color31 !== hex(t.color(31)), "坏侧=" + 坏侧.color31);
      ok("若拿它去比对，color 那一条会红",
         坏侧.color31 !== hex(t.color(31)),
         "C=" + 坏侧.color31 + " · JS=" + hex(t.color(31)));
    }
  }
}

fs.rmSync(TMP, { recursive: true, force: true });

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
