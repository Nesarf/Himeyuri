// terminal 组（纯字符串六格 + 输入三格）的 C 侧判据：两台机器对同一批问题交出同一串字节。
//
// 前六格一个字都不写出去 —— 所以判据不比屏幕，只比交回来的字符串；
// 控制序列里有 0x1b 这样的不可见字节，一律走 hex 比。
// 输入三格（isTTY、setRaw、readSync）读标准输入：C 探针与 JS 那侧都从同一个
// pipe 喂同样的一串字节（spawnSync 的 input: "hello"），于是两边都在非终端条件下答。
//
// 六节：一、编得通；二、六格逐句与 JS 一致；三、输入三格与 JS 一致；四、声明与成员；
// 五、空能力；六、反向：把 color 的尾巴少写一个 m，比对必须红。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { 本机能力 } from "../src/capabilities.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "caps-term-"));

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

const hex = (s) => Buffer.from(String(s), "utf8").toString("hex");
const 能力 = 本机能力();
const t = 能力.terminal;

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 clang —— C 侧 terminal 能力那一套不运行");
} else {
  const 编 = (宏 = []) => {
    const 目标 = path.join(TMP, 宏.length ? "probe-term-bad" : "probe-term");
    const 果 = spawnSync(CC, [...CC_ARGS, "-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "caps"), ...宏,
        path.join(ROOT, "caps", "caps-term.c"),
        path.join(ROOT, "test", "probe-term.c"),
        "-o", 目标],
      { encoding: "utf8" });
    return { 果, 目标 };
  };

  // JS 那侧的同题脚本：在同一个 pipe 条件下跑 isTTY / setRaw / readSync。
  const JS脚本 = path.join(TMP, "js-term-input.mjs");
  fs.writeFileSync(JS脚本, `
import { 本机能力 } from ${JSON.stringify(pathToFileURL(path.join(ROOT, "src", "capabilities.mjs")).href)};
import { CC, CC_ARGS, 有C编译器 } from "../src/cc.mjs";
const t = 本机能力().terminal;
const out = [];
out.push("tty=" + (t.isTTY() ? 1 : 0));
out.push("raw_on=" + (t.setRaw(true) ? 1 : 0));
out.push("raw_off=" + (t.setRaw(false) ? 1 : 0));
const b = t.readSync(16);
out.push("read=" + (b ? Buffer.from(b).toString("hex") : "-"));
const b2 = t.readSync(16);
out.push("read2=" + (b2 ? Buffer.from(b2).toString("hex") : "-"));
process.stdout.write(out.join("\\n") + "\\n");
`, "utf8");

  console.log("一、编得通");
  const 正常 = 编();
  ok("clang -std=c11 编得通（caps-term.c + probe-term.c）",
    正常.果.status === 0,
    String(正常.果.stderr).slice(0, 400));

  if (正常.果.status === 0) {
    const 输入 = "hello";
    const 跑 = spawnSync(正常.目标, [], { cwd: TMP, encoding: "utf8", timeout: 30000, input: 输入 });
    const C侧 = 解(跑.stdout);
    const 跑JS = spawnSync(process.execPath, [JS脚本], { encoding: "utf8", timeout: 30000, input: 输入 });
    const JS侧 = 解(跑JS.stdout);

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

    console.log("三、输入三格与 JS 一致（同一个 pipe，同一串字节）");
    ok("JS 那侧的同题脚本跑完了", 跑JS.status === 0,
       "退出 " + 跑JS.status + " · 错误 " + String(跑JS.stderr).slice(0, 200));
    ok("isTTY 两边一致（pipe 下都是 0）",
       C侧.tty === JS侧.tty && C侧.tty === "0",
       "C=" + C侧.tty + " · JS=" + JS侧.tty);
    ok("setRaw(1) 两边一致（非终端都是 0）",
       C侧.raw_on === JS侧.raw_on && C侧.raw_on === "0",
       "C=" + C侧.raw_on + " · JS=" + JS侧.raw_on);
    ok("setRaw(0) 两边一致（非终端都是 0）",
       C侧.raw_off === JS侧.raw_off && C侧.raw_off === "0",
       "C=" + C侧.raw_off + " · JS=" + JS侧.raw_off);
    ok("readSync 第一次读出同样的字节（hello）",
       C侧.read === JS侧.read && C侧.read === "68656c6c6f",
       "C=" + C侧.read + " · JS=" + JS侧.read);
    ok("readSync 第二次没有可读的了（两边都是 -）",
       C侧.read2 === JS侧.read2 && C侧.read2 === "-",
       "C=" + C侧.read2 + " · JS=" + JS侧.read2);

    console.log("四、声明与成员");
    {
      const C声明 = Object.keys(C侧).filter((k) => k.startsWith("decl_") && k !== "decl_count")
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .map((k) => C侧[k]);
      const JS声明 = 能力.声明;
      ok("C 的声明里每一项都在 JS 的声明里",
         C声明.every((名) => JS声明.includes(名)),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明恰好是 terminal 的四类（只声明做到了的那四格）",
         C声明.length === 4 && C声明.every((名) => 名.startsWith("terminal.")),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明数与它自己报的一致",
         String(C声明.length) === C侧.decl_count,
         "decl_count=" + C侧.decl_count + " · 实读 " + C声明.length);

      const 成员 = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => C侧["member_" + i]);
      ok("成员表交出九格", C侧.member_count === "9", "member_count=" + C侧.member_count);
      ok("九格都指向真函数（在 = 1）",
         成员.every((s) => s && s.endsWith(":1")),
         "成员：" + 成员.join(" · "));
      ok("成员名是 size/clear/escape/color/hide/show/isTTY/setRaw/readSync",
         成员.join(",") ===
         "terminal.size:1,terminal.clear:1,terminal.escape:1,terminal.color:1,terminal.hide:1," +
         "terminal.show:1,terminal.isTTY:1,terminal.setRaw:1,terminal.readSync:1",
         "成员：" + 成员.join(" · "));
    }

    console.log("五、空能力不靠猜");
    ok("空能力的声明是空的", C侧.empty_decl_count === "0", "empty_decl_count=" + C侧.empty_decl_count);
    ok("空能力的尺寸交回 0 且出参不动",
       C侧.empty_size_ret === "0" && C侧.empty_size_untouched === "1",
       "ret=" + C侧.empty_size_ret + " · untouched=" + C侧.empty_size_untouched);
    ok("空能力的五个字符串交回 NULL",
       C侧.empty_clear_null === "1" && C侧.empty_escape_null === "1" &&
       C侧.empty_color_null === "1" && C侧.empty_hide_null === "1" && C侧.empty_show_null === "1",
       "五个都应是 1");
    ok("空能力的输入三格交回「不是」",
       C侧.empty_tty_ret === "0" && C侧.empty_raw_ret === "0" && C侧.empty_read_ret === "-1",
       "tty=" + C侧.empty_tty_ret + " · raw=" + C侧.empty_raw_ret + " · read=" + C侧.empty_read_ret);
    ok("空能力的九格都有函数（所以靠「有没有那个函数」会猜错）",
       C侧.empty_members_present === "9", "empty_members_present=" + C侧.empty_members_present);

    console.log("六、反向：把 color 的尾巴少写一个 m，这一套必须红");
    const 坏 = 编(["-DPROBE_TERM_BAD"]);
    if (坏.果.status !== 0) {
      ok("坏探针编得通", false, String(坏.果.stderr).slice(0, 300));
    } else {
      const 跑坏 = spawnSync(坏.目标, [], { cwd: TMP, encoding: "utf8", timeout: 30000, input: 输入 });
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
