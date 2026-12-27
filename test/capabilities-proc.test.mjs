// process 组能力面的 C 侧判据（三格：argv、chdir、cwd）。
//
// 与 capabilities-c.test.mjs 同一个理由：这一份每一项都是 C 那张单子与 JS 那张单子
// 并排看。exec 那一格没有做，判据里也钉住「成员表说它不在」。
//
// 五节：一、编得通；二、argv 收到什么；三、cwd 与 chdir；四、声明与成员；五、空能力。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { 本机能力 } from "../src/capabilities.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "caps-proc-"));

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

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 gcc —— C 侧 process 能力那一套不运行");
} else {
  const 编 = (宏 = []) => {
    const 目标 = path.join(TMP, 宏.length ? "probe-proc-bad" : "probe-proc");
    const 果 = spawnSync("gcc",
      ["-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "caps"), ...宏,
        path.join(ROOT, "caps", "caps-proc.c"),
        path.join(ROOT, "test", "probe-proc.c"),
        "-o", 目标],
      { encoding: "utf8" });
    return { 果, 目标 };
  };

  console.log("一、编得通");
  const 正常 = 编();
  ok("gcc -std=c11 编得通（caps-proc.c + probe-proc.c）",
    正常.果.status === 0,
    String(正常.果.stderr).slice(0, 400));

  if (正常.果.status === 0) {
    const 子目录 = path.join(TMP, "sub");
    fs.mkdirSync(子目录, { recursive: true });
    const 跑 = spawnSync(正常.目标, [子目录, "alpha", "beta"],
      { cwd: TMP, encoding: "utf8", timeout: 30000 });
    const C侧 = 解(跑.stdout);

    console.log("二、argv 收到什么");
    ok("C 侧的探针跑完了", 跑.status === 0 && C侧.done === "1",
       "退出 " + 跑.status + " · " + String(跑.stderr).slice(0, 200));
    ok("arg_ok 交回 1（参数表登记过）", C侧.arg_ok === "1", "arg_ok=" + C侧.arg_ok);
    ok("argc 是 4（探针名 + 目录 + 两个参数）", C侧.arg_count === "4", "arg_count=" + C侧.arg_count);
    ok("arg_1 是要切的目录",
       C侧.arg_1 === hex(子目录), "C=" + C侧.arg_1 + " · 期望=" + hex(子目录));
    ok("arg_2 与 arg_3 分别是 alpha 与 beta",
       C侧.arg_2 === hex("alpha") && C侧.arg_3 === hex("beta"),
       "C=" + C侧.arg_2 + " · " + C侧.arg_3);

    console.log("三、cwd 与 chdir");
    {
      const 旧 = process.cwd();
      process.chdir(TMP);
      const jsCwd = 能力.process.cwd();
      process.chdir(旧);
      ok("cwd 两边一致", C侧.cwd_before === hex(jsCwd),
         "C=" + C侧.cwd_before + " · JS=" + hex(jsCwd));
    }
    ok("chdir 成功交回 1", C侧.chdir_ok === "1", "chdir_ok=" + C侧.chdir_ok);
    ok("切进去之后 cwd 变了",
       C侧.cwd_after === hex(子目录),
       "C=" + C侧.cwd_after + " · 期望=" + hex(子目录));
    ok("切到不存在的目录交回 0", C侧.chdir_missing === "0", "chdir_missing=" + C侧.chdir_missing);

    console.log("四、声明与成员");
    {
      const C声明 = Object.keys(C侧).filter((k) => k.startsWith("decl_") && k !== "decl_count")
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .map((k) => C侧[k]);
      ok("C 的声明里每一项都在 JS 的声明里",
         C声明.every((名) => 能力.声明.includes(名)),
         "C 声明：" + C声明.join(" · "));
      ok("C 的声明只有 process.argv 与 process.directory（没写 process.spawn）",
         C声明.length === 2 &&
         C声明.includes("process.argv") && C声明.includes("process.directory"),
         "C 声明：" + C声明.join(" · "));
      const 成员 = [0, 1, 2, 3].map((i) => C侧["member_" + i]);
      ok("成员表交出四格", C侧.member_count === "4", "member_count=" + C侧.member_count);
      ok("argv、chdir、cwd 三格在，exec 那一格不在",
         成员.join(",") === "process.argv:1,process.exec:0,process.chdir:1,process.cwd:1",
         "成员：" + 成员.join(" · "));
    }

    console.log("五、空能力不靠猜");
    ok("空能力的声明是空的", C侧.empty_decl_count === "0", "empty_decl_count=" + C侧.empty_decl_count);
    ok("空能力的参数交回 0 并把出参清空",
       C侧.empty_args_ret === "0" && C侧.empty_args_empty === "1",
       "ret=" + C侧.empty_args_ret + " · empty=" + C侧.empty_args_empty);
    ok("空能力的 cwd 交回 NULL", C侧.empty_cwd_null === "1", "empty_cwd_null=" + C侧.empty_cwd_null);
    ok("空能力的 chdir 交回 0", C侧.empty_chdir === "0", "empty_chdir=" + C侧.empty_chdir);
    ok("空能力的三格都有函数，exec 那一格报不在",
       C侧.empty_members_present === "3", "empty_members_present=" + C侧.empty_members_present);
  }
}

fs.rmSync(TMP, { recursive: true, force: true });

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
