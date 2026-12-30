// 能力报告的判据：一份能力说自己会什么，与它真的会什么，两件事要分得开。
//
// 这一条是 Yunooka 的 design/HOSTDOOR.txt 第十节「现在就能验的一半」的第三条：
// 「process 组收缩成 launch、terminal 组空掉，这两件事可以在桌面上写出空实现，
// 而判据是『声明是空的，报告不说它会』—— 与 capabilities.mjs 里那份空能力同一个
// 态度」。
//
// 而在写这一条的时候，报告第一次真的读了 Hmyr文件能力 的 声明 那一栏，它立刻交出
// 一件挂在那里很久的事：文件组的声明里有 "io.file.directories"，而 C 侧七个动作里
// 没有 ensureDir。那是一条过宣称，从 2026-12-03 之前就在，因为没有任何东西问过它。
//
// 所以这一份的第二节钉住的是**当前的事实**（两件齐、一件缺），而不是理想。它红的时候
// 有两种意思，两种都要人回来看：要么声明变了，要么成员补上了。两个方向都不是顺手能
// 改的 —— 补 确保目录 要跨平台的 mkdir，改声明要让 up 那一层知道文件名那组能力少了
// 一件 —— 所以它先如实地红着，而不是在这一轮里被一句话抹平。
//
// 六节：一、编得通；二、桌面那份的报告是「两件齐、一件缺」；三、空那份不靠猜
// （七格都有函数，报告仍然两个栏都空）；四、人造那份（成员全齐、声明空）同样空；
// 五、过宣称与怪名各进缺，而拒的时候不动出参；六、C 侧类表与 JS 侧类表逐条相同。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { 类表 } from "../src/capabilities.mjs";
import { CC, CC_ARGS, 有C编译器 } from "../src/cc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "caps-report-"));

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

// 一张报告打成了 前缀_class_n / 前缀_class_i / 前缀_miss_n / 前缀_miss_i 这样的行。
const 取表 = (答, 前缀, 栏) => {
  const 数 = Number(答[前缀 + "_" + 栏 + "_n"]);
  const 出 = [];
  for (let i = 0; i < 数; i++) 出.push(答[前缀 + "_" + 栏 + "_" + i]);
  return 出;
};

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 clang —— 能力报告那一条不运行");
} else {
  console.log("一、编得通");
  const 目标 = path.join(TMP, "probe-report");
  const 编 = spawnSync(CC, [...CC_ARGS, "-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "caps"),
      path.join(ROOT, "test", "probe-report.c"),
      path.join(ROOT, "caps", "caps-report.c"),
      path.join(ROOT, "caps", "caps-file.c"),
      "-o", 目标],
    { encoding: "utf8", timeout: 120000 });
  ok("clang -std=c11 编得通（三份 C，加 -I caps）",
    !编.error && 编.status === 0,
    String(编.error || 编.stderr || "").slice(0, 600));

  if (!编.error && 编.status === 0) {
    const 跑 = spawnSync(目标, [], { cwd: TMP, encoding: "utf8", timeout: 60000 });
    const 答 = 解(跑.stdout);
    ok("探针跑完了", 跑.status === 0 && 答.done === "1", JSON.stringify(答).slice(0, 200));

    console.log("二、桌面那份：三件齐、一件不缺（目录那一件是 2026-12-04 补齐 ensureDir 之后成立的）");
    ok("说会三件", 取表(答, "desk", "class").length === 3, JSON.stringify(取表(答, "desk", "class")));
    ok("读写那一件算会了", 取表(答, "desk", "class").includes("io.file.read_write"), JSON.stringify(取表(答, "desk", "class")));
    ok("存在那一件算会了", 取表(答, "desk", "class").includes("io.file.exists"), JSON.stringify(取表(答, "desk", "class")));
    ok("目录那一件算会了（声明与动作第一次对齐）",
      取表(答, "desk", "class").includes("io.file.directories"),
      JSON.stringify(取表(答, "desk", "class")));
    ok("缺的零件", 取表(答, "desk", "miss").length === 0, JSON.stringify(取表(答, "desk", "miss")));

    console.log("三、空那份不靠猜：七格都有函数，报告仍然说它什么都不会");
    ok("声明是空的", 答.empty_decl_n === "0", "empty_decl_n=" + 答.empty_decl_n);
    ok("八格成员都在（所以靠「有没有那个函数」去猜一定会猜错）",
      答.empty_members_present === "8" && 答.empty_members_n === "8",
      "present=" + 答.empty_members_present + " n=" + 答.empty_members_n);
    ok("报告说它会零类", 取表(答, "empty", "class").length === 0, JSON.stringify(取表(答, "empty", "class")));
    ok("报告说它缺零件（声明空不是缺声明）", 取表(答, "empty", "miss").length === 0, JSON.stringify(取表(答, "empty", "miss")));

    console.log("四、人造那份（成员全齐、指向真的实现，声明空）同样两个栏都空");
    ok("八格成员都在", 答.crafted_members_present === "8", "present=" + 答.crafted_members_present);
    ok("报告说它会零类", 取表(答, "crafted", "class").length === 0, JSON.stringify(取表(答, "crafted", "class")));
    ok("报告说它缺零件", 取表(答, "crafted", "miss").length === 0, JSON.stringify(取表(答, "crafted", "miss")));

    console.log("五、过宣称进缺；拒的时候不动出参");
    ok("声明会读写而 写 是 NULL → 进缺", 取表(答, "over", "miss").includes("io.file.read_write"),
      JSON.stringify(取表(答, "over", "miss")));
    ok("而且不算它会", !取表(答, "over", "class").includes("io.file.read_write"),
      JSON.stringify(取表(答, "over", "class")));
    ok("不认得的名字也进缺", 取表(答, "weird", "miss").includes("io.teleport"),
      JSON.stringify(取表(答, "weird", "miss")));
    ok("同一次报告里，认得且齐的那件仍然算会", 取表(答, "weird", "class").includes("io.file.exists"),
      JSON.stringify(取表(答, "weird", "class")));
    // 尾栏那个 0 是「出参还是哨兵」。读与列目录交回结构体，所以它们额外要说这一句。
    ok("读被拒，且出参没动", 答.guard_read === "0,1", "guard_read=" + 答.guard_read);
    ok("存在被拒", 答.guard_exists === "0", "guard_exists=" + 答.guard_exists);
    ok("是目录被拒", 答.guard_isdir === "0", "guard_isdir=" + 答.guard_isdir);
    ok("确保目录被拒（一份空能力不能声称建得出目录）", 答.guard_mkdir === "0", "guard_mkdir=" + 答.guard_mkdir);
    ok("写交回 -1（不是 0 —— 0 是一个合法的写入字节数）", 答.guard_write === "-1", "guard_write=" + 答.guard_write);
    ok("写文交回 -1", 答.guard_writetext === "-1", "guard_writetext=" + 答.guard_writetext);
    ok("列目录被拒，且出参没动", 答.guard_listdir === "0,1", "guard_listdir=" + 答.guard_listdir);
    ok("按行读被拒，且出参没动", 答.guard_readline === "0,1", "guard_readline=" + 答.guard_readline);

    console.log("六、C 侧类表与 JS 侧类表逐条相同");
    const C类 = [];
    for (let i = 0; i < Number(答.kind_n); i++) C类.push(答["kind_" + i]);
    const JS类 = Object.entries(类表).map(([名, 成员]) => 名 + "|" + 成员.map(([组, 员]) => 组 + "." + 员).join(","));
    ok("条数相同", C类.length === JS类.length, "C=" + C类.length + " JS=" + JS类.length);
    const 都同 = C类.length === JS类.length && C类.every((行, i) => 行 === JS类[i]);
    ok("而且每一条的名字与它要的成员都相同", 都同,
      JSON.stringify(C类.filter((行, i) => 行 !== JS类[i]).slice(0, 3)));
  }
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 删不掉就留着 */ }
console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
