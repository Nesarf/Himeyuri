// Unicode 组（normalize、upper、lower、isLetter、isMark）的 C 侧判据。
//
// 与 capabilities-term.test.mjs 同一套形状：C 探针只打印，JS 那侧用同一批输入问
// 本机能力，两边逐字节（hex）比。字符串里有组合记号与汉字，一律走 hex。
//
// 五节：一、编得通；二、五格逐句与 JS 一致；三、声明与成员；四、空能力；
// 五、反向：把 isLetter 的方向反了，比对必须红。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { 本机能力 } from "../src/capabilities.mjs";
import { CC, CC_ARGS, 有C编译器 } from "../src/cc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "caps-unicode-"));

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
const u = 能力.unicode;

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 clang —— C 侧 Unicode 能力那一套不运行");
} else {
  const 编 = (宏 = []) => {
    const 目标 = path.join(TMP, 宏.length ? "probe-unicode-bad" : "probe-unicode");
    const 果 = spawnSync(CC, [...CC_ARGS, "-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "caps"), ...宏,
        path.join(ROOT, "caps", "caps-unicode.c"),
        path.join(ROOT, "test", "probe-unicode.c"),
        "-o", 目标],
      { encoding: "utf8" });
    return { 果, 目标 };
  };

  console.log("一、编得通");
  const 正常 = 编();
  ok("clang -std=c11 编得通（caps-unicode.c + probe-unicode.c）",
    正常.果.status === 0,
    String(正常.果.stderr).slice(0, 400));

  if (正常.果.status === 0) {
    const 跑 = spawnSync(正常.目标, [], { cwd: TMP, encoding: "utf8", timeout: 30000 });
    const C侧 = 解(跑.stdout);

    console.log("二、五格逐句与 JS 一致");
    ok("C 侧的探针跑完了", 跑.status === 0 && C侧.done === "1",
       "退出 " + 跑.status + " · " + String(跑.stderr).slice(0, 200));

    ok("normalize：e 加组合尖音符 → 预组合",
       C侧.norm_e_acute === hex(u.normalize("e\u0301")),
       "C=" + C侧.norm_e_acute + " · JS=" + hex(u.normalize("e\u0301")));
    ok("upper(\"Hello\") 两边一致",
       C侧.upper_hello === hex(u.upper("Hello")),
       "C=" + C侧.upper_hello + " · JS=" + hex(u.upper("Hello")));
    ok("lower(\"Hello\") 两边一致",
       C侧.lower_hello === hex(u.lower("Hello")),
       "C=" + C侧.lower_hello + " · JS=" + hex(u.lower("Hello")));
    ok("lower 的词尾 sigma 两边一致",
       C侧.lower_sigma === hex(u.lower("\u039F\u03A3")),
       "C=" + C侧.lower_sigma + " · JS=" + hex(u.lower("\u039F\u03A3")));
    ok("upper 的双写映射两边一致",
       C侧.upper_eszett === hex(u.upper("stra\u00DFe")),
       "C=" + C侧.upper_eszett + " · JS=" + hex(u.upper("stra\u00DFe")));

    ok("isLetter(\"A\") 两边一致", C侧.is_letter_A === (u.isLetter("A") ? "1" : "0"),
       "C=" + C侧.is_letter_A);
    ok("isLetter(\"1\") 两边一致", C侧.is_letter_digit === (u.isLetter("1") ? "1" : "0"),
       "C=" + C侧.is_letter_digit);
    ok("isLetter(\"中\") 两边一致", C侧.is_letter_zh === (u.isLetter("\u4E2D") ? "1" : "0"),
       "C=" + C侧.is_letter_zh);
    ok("isMark(组合尖音符) 两边一致",
       C侧.is_mark_acute === (u.isMark("\u0301") ? "1" : "0"),
       "C=" + C侧.is_mark_acute);
    ok("isMark(\"a\") 两边一致", C侧.is_mark_a === (u.isMark("a") ? "1" : "0"),
       "C=" + C侧.is_mark_a);

    console.log("三、声明与成员");
    {
      const C声明 = Object.keys(C侧).filter((k) => k.startsWith("decl_") && k !== "decl_count")
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .map((k) => C侧[k]);
      ok("C 的声明里每一项都在 JS 的声明里",
         C声明.every((名) => 能力.声明.includes(名)),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明恰好是 Unicode 的三类",
         C声明.length === 3 && C声明.every((名) => 名.startsWith("text.unicode.")),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明数与它自己报的一致",
         String(C声明.length) === C侧.decl_count,
         "decl_count=" + C侧.decl_count + " · 实读 " + C声明.length);

      const 成员 = [0, 1, 2, 3, 4].map((i) => C侧["member_" + i]);
      ok("成员表交出五格", C侧.member_count === "5", "member_count=" + C侧.member_count);
      ok("五格都指向真函数（在 = 1）",
         成员.every((s) => s && s.endsWith(":1")),
         "成员：" + 成员.join(" · "));
      ok("成员名是 normalize/upper/lower/isLetter/isMark",
         成员.join(",") ===
         "unicode.normalize:1,unicode.upper:1,unicode.lower:1,unicode.isLetter:1,unicode.isMark:1",
         "成员：" + 成员.join(" · "));
    }

    console.log("四、空能力不靠猜");
    ok("空能力的声明是空的", C侧.empty_decl_count === "0", "empty_decl_count=" + C侧.empty_decl_count);
    ok("空能力的 normalize/upper/lower 交回 NULL",
       C侧.empty_normalize_null === "1" && C侧.empty_upper_null === "1" && C侧.empty_lower_null === "1",
       "三个都应是 1");
    ok("空能力的 isLetter/isMark 交回 0",
       C侧.empty_letter === "0" && C侧.empty_mark === "0",
       "letter=" + C侧.empty_letter + " · mark=" + C侧.empty_mark);
    ok("空能力的五格都有函数（所以靠「有没有那个函数」会猜错）",
       C侧.empty_members_present === "5", "empty_members_present=" + C侧.empty_members_present);

    console.log("五、反向：把 isLetter 的方向反了，这一套必须红");
    const 坏 = 编(["-DPROBE_UNICODE_BAD"]);
    if (坏.果.status !== 0) {
      ok("坏探针编得通", false, String(坏.果.stderr).slice(0, 300));
    } else {
      const 跑坏 = spawnSync(坏.目标, [], { cwd: TMP, encoding: "utf8", timeout: 30000 });
      const 坏侧 = 解(跑坏.stdout);
      ok("坏探针的 isLetter(A) 确实变成了 0（这是「红」的前提）",
         坏侧.is_letter_A !== "1", "坏侧=" + 坏侧.is_letter_A);
    }
  }
}

fs.rmSync(TMP, { recursive: true, force: true });

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
