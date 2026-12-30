// path 组的 C 侧判据：两台机器对同一批路径给出同一串字节。
//
// 与 capabilities-c.test.mjs 同一个理由：这一份每一项都是 C 那张单子与 JS 那张单子
// 并排看。路径里有反斜杠，所以一律走 hex 比。
//
// 五节：一、编得通；二、join 六形；三、dirname/basename 七形；四、isAbsolute 与 resolve；
// 五、声明、成员、空能力与反向。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { 本机能力 } from "../src/capabilities.mjs";
import { CC, CC_ARGS, 有C编译器 } from "../src/cc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "caps-path-"));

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
const p = 能力.path;

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 clang —— C 侧 path 能力那一套不运行");
} else {
  const 编 = (宏 = []) => {
    const 目标 = path.join(TMP, 宏.length ? "probe-path-bad" : "probe-path");
    const 果 = spawnSync(CC, [...CC_ARGS, "-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "caps"), ...宏,
        path.join(ROOT, "caps", "caps-path.c"),
        path.join(ROOT, "test", "probe-path.c"),
        "-o", 目标],
      { encoding: "utf8" });
    return { 果, 目标 };
  };

  console.log("一、编得通");
  const 正常 = 编();
  ok("clang -std=c11 编得通（caps-path.c + probe-path.c）",
    正常.果.status === 0,
    String(正常.果.stderr).slice(0, 400));

  if (正常.果.status === 0) {
    const cwd = "C:\\x";
    const 跑 = spawnSync(正常.目标, [cwd], { cwd: TMP, encoding: "utf8", timeout: 30000 });
    const C侧 = 解(跑.stdout);

    console.log("二、join 六形");
    ok("C 侧的探针跑完了", 跑.status === 0 && C侧.done === "1",
       "退出 " + 跑.status + " · " + String(跑.stderr).slice(0, 200));

    ok("join(a,b)", C侧.join_ab === hex(p.join("a", "b")),
       "C=" + C侧.join_ab + " · JS=" + hex(p.join("a", "b")));
    ok("join(a,b,c)", C侧.join_abc === hex(p.join("a", "b", "c")),
       "C=" + C侧.join_abc + " · JS=" + hex(p.join("a", "b", "c")));
    ok("join(a,..,b)", C侧.join_dotdot === hex(p.join("a", "..", "b")),
       "C=" + C侧.join_dotdot + " · JS=" + hex(p.join("a", "..", "b")));
    ok("join(a,\"\",b) 空串被跳过", C侧.join_empty === hex(p.join("a", "", "b")),
       "C=" + C侧.join_empty + " · JS=" + hex(p.join("a", "", "b")));
    ok("join(/a,b) 保留根", C侧.join_abs === hex(p.join("/a", "b")),
       "C=" + C侧.join_abs + " · JS=" + hex(p.join("/a", "b")));
    ok("join(a,b/) 保留尾分隔符", C侧.join_slash === hex(p.join("a", "b/")),
       "C=" + C侧.join_slash + " · JS=" + hex(p.join("a", "b/")));

    console.log("三、dirname/basename");
    ok("dirname(/a/b)", C侧.dirname_abs === hex(p.dirname("/a/b")),
       "C=" + C侧.dirname_abs + " · JS=" + hex(p.dirname("/a/b")));
    ok("dirname(a)", C侧.dirname_rel === hex(p.dirname("a")),
       "C=" + C侧.dirname_rel + " · JS=" + hex(p.dirname("a")));
    ok("dirname(/)", C侧.dirname_root === hex(p.dirname("/")),
       "C=" + C侧.dirname_root + " · JS=" + hex(p.dirname("/")));
    ok("dirname(a/b/)", C侧.dirname_trail === hex(p.dirname("a/b/")),
       "C=" + C侧.dirname_trail + " · JS=" + hex(p.dirname("a/b/")));
    ok("basename(/a/b)", C侧.basename_abs === hex(p.basename("/a/b")),
       "C=" + C侧.basename_abs + " · JS=" + hex(p.basename("/a/b")));
    ok("basename(a)", C侧.basename_rel === hex(p.basename("a")),
       "C=" + C侧.basename_rel + " · JS=" + hex(p.basename("a")));
    ok("basename(a/b/)", C侧.basename_trail === hex(p.basename("a/b/")),
       "C=" + C侧.basename_trail + " · JS=" + hex(p.basename("a/b/")));

    console.log("四、isAbsolute 与 resolve");
    ok("isAbsolute(/a)", C侧.isabs_abs === String(p.isAbsolute("/a") ? 1 : 0),
       "C=" + C侧.isabs_abs + " · JS=" + (p.isAbsolute("/a") ? 1 : 0));
    ok("isAbsolute(a)", C侧.isabs_rel === String(p.isAbsolute("a") ? 1 : 0),
       "C=" + C侧.isabs_rel + " · JS=" + (p.isAbsolute("a") ? 1 : 0));
    ok("isAbsolute(\"\")", C侧.isabs_empty === String(p.isAbsolute("") ? 1 : 0),
       "C=" + C侧.isabs_empty + " · JS=" + (p.isAbsolute("") ? 1 : 0));
    ok("resolve(a) 接上 cwd", C侧.resolve_rel === hex(p.resolve(cwd, "b")),
       "C=" + C侧.resolve_rel + " · JS=" + hex(p.resolve(cwd, "b")));
    ok("resolve(/a,b) 绝对段优先", C侧.resolve_abs === hex(p.resolve(cwd, "/a", "b")),
       "C=" + C侧.resolve_abs + " · JS=" + hex(p.resolve(cwd, "/a", "b")));

    console.log("五、声明、成员与空能力");
    {
      const C声明 = Object.keys(C侧).filter((k) => k.startsWith("decl_") && k !== "decl_count")
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .map((k) => C侧[k]);
      ok("C 的声明里每一项都在 JS 的声明里",
         C声明.every((名) => 能力.声明.includes(名)),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明只有 path.manipulate 一项",
         C声明.length === 1 && C声明[0] === "path.manipulate",
         "C 声明：" + C声明.join(" · "));
      const 成员 = [0, 1, 2, 3, 4].map((i) => C侧["member_" + i]);
      ok("成员表交出五格且都指向真函数",
         C侧.member_count === "5" && 成员.every((s) => s && s.endsWith(":1")),
         "成员：" + 成员.join(" · "));
      ok("成员名是 join/resolve/dirname/basename/isAbsolute",
         成员.join(",") === "path.join:1,path.resolve:1,path.dirname:1,path.basename:1,path.isAbsolute:1",
         "成员：" + 成员.join(" · "));
    }
    ok("空能力的声明是空的", C侧.empty_decl_count === "0", "empty_decl_count=" + C侧.empty_decl_count);
    ok("空能力的 join 与 dirname 交回 NULL",
       C侧.empty_join_null === "1" && C侧.empty_dirname_null === "1",
       "join=" + C侧.empty_join_null + " · dirname=" + C侧.empty_dirname_null);
    ok("空能力的 isAbsolute 交回 0", C侧.empty_isabs === "0", "empty_isabs=" + C侧.empty_isabs);
    ok("空能力的五格都有函数", C侧.empty_members_present === "5",
       "empty_members_present=" + C侧.empty_members_present);
  }
}

fs.rmSync(TMP, { recursive: true, force: true });

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
