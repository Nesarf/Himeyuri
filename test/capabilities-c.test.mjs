// capabilities 的 C 侧判据：两台机器对同一批操作给出同一个答案。
//
// 为什么判据长成「比对」而不是「各测各的」：design/CAPABILITIES.txt 开头写着
// 「换宿主时对着这一份逐组实现，同一份 .hmoca 的行为就该一致；不一致就是契约
// 没写清」。所以这一份的每一项都是 C 那张单子与 JS 那张单子并排看，任何一项
// 对不上都是契约缺了一块 —— 而不是「某一侧写错了」这种可以各让一步的话。
//
// 形状可以不同，行为必须相同。形状那部分先写下来，免得读的人以为漏了：
//   JS 有 GC，C 没有 —— 所以 caps.h 多出三条 释放；JS 的 write 不返回值，
//   C 的写交回字节数。这三处都不与契约条文对应，判据也不比对它们。
//
// 结构照 test/baselib.test.mjs：一、编得通；二、按形状干活；三、反向（必须红）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { 本机能力 } from "../src/capabilities.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "caps-c-"));

let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 有gcc = (() => {
  try { return spawnSync("gcc", ["--version"], { encoding: "utf8" }).status === 0; } catch { return false; }
})();

// 输出解析：每行 键=值。
//
// 行尾的 \r 要剥掉。Windows 上 printf("\n") 落成 CRLF，按 \n 切分之后每个值的
// 末尾都挂着一个回车 —— 不剥的话两台机器的答案明明一样，比对却全红。第一次跑
// 这一份时正是这样：23 项里 22 项「两边一致」不通过，而打印出来的值看起来一模
// 一样。这一条注释留着，因为「看起来一样而对不上」是最费时间的那一种。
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

// 夹具：C 与 JS 读的是同一批文件，所以准备一次、两边都看它。
const 夹具 = path.join(TMP, "fix");
fs.mkdirSync(path.join(夹具, "dir1"), { recursive: true });
fs.writeFileSync(path.join(夹具, "hi.txt"), "hello", "utf8");
fs.writeFileSync(path.join(夹具, "lines.txt"), "hi\nthere\n", "utf8");
fs.writeFileSync(path.join(夹具, "empty.txt"), "", "utf8");
fs.writeFileSync(path.join(夹具, "trail.txt"), "a\n", "utf8");
fs.writeFileSync(path.join(夹具, "dir1", "a.txt"), "1", "utf8");
fs.writeFileSync(path.join(夹具, "dir1", "b.txt"), "2", "utf8");
fs.mkdirSync(path.join(夹具, "dir1", "sub"), { recursive: true });

const hex = (buf) => Buffer.from(buf).toString("hex");
// 与 probe-caps.c 同一个形状：十六进制 | 下一处。
const 行形 = (r) => Buffer.from(r.行, "utf8").toString("hex") + "|" + r.下一起点;

const 能力 = 本机能力();

// JS 那一侧的答案。写成函数而不是常量：反向那一节要拿它跟「坏的 C」比。
const JS侧 = () => {
  const f = 能力.file;
  const 出 = {};
  出.read = hex(f.read(path.join(夹具, "hi.txt")));
  出.read_missing = (() => { try { f.read(path.join(夹具, "no-such-file.txt")); return 1; } catch { return 0; } })();
  出.exists_file = f.exists(path.join(夹具, "hi.txt")) ? 1 : 0;
  出.exists_missing = f.exists(path.join(夹具, "no-such-file.txt")) ? 1 : 0;
  出.exists_dir = f.exists(path.join(夹具, "dir1")) ? 1 : 0;
  出.isdir_file = f.isDir(path.join(夹具, "hi.txt")) ? 1 : 0;
  出.isdir_missing = f.isDir(path.join(夹具, "no-such-file.txt")) ? 1 : 0;
  出.isdir_dir = f.isDir(path.join(夹具, "dir1")) ? 1 : 0;
  // 写：这一侧不比对返回值（形状不同），只比对写完之后读回来的字节。
  f.write(path.join(夹具, "js-out.bin"), Buffer.from([0x00, 0x01, 0xfe, 0xff, 0x7f]));
  出.readback = hex(f.read(path.join(夹具, "js-out.bin")));
  f.writeText(path.join(夹具, "js-out.txt"), "中文");
  出.readback_text = hex(f.read(path.join(夹具, "js-out.txt")));
  出.list = f.listDir(path.join(夹具, "dir1")).join(",");
  出.list_count = String(f.listDir(path.join(夹具, "dir1")).length);
  // ensureDir：契约要求递归（JS 那边是 mkdirSync(p, {recursive:true})），而 C 侧
  // 2026-12-04 才补上这一格。四问与探针一一对应，其中「再来一次」与「拿文件当目录」
  // 各是一条合同条文，不是顺带的边角。
  {
    const 深 = path.join(夹具, "out", "deep", "nested");
    const 试 = (p) => { try { f.ensureDir(p); return "1"; } catch { return "0"; } };
    出.mkdir_deep = 试(深);
    出.mkdir_deep_isdir = f.isDir(深) ? "1" : "0";
    出.mkdir_again = 试(深);
    出.mkdir_over_file = 试(path.join(夹具, "hi.txt"));
  }
  {
    let 起 = 0, 第 = 0;
    while (起 >= 0 && 第 < 8) {
      const r = f.readLine(path.join(夹具, "lines.txt"), 起);
      出["line" + 第] = 行形(r);
      起 = r.下一起点;
      第++;
    }
  }
  出.empty = 行形(f.readLine(path.join(夹具, "empty.txt"), 0));
  {
    let 起 = 0, 第 = 0;
    while (起 >= 0 && 第 < 4) {
      const r = f.readLine(path.join(夹具, "trail.txt"), 起);
      出["trail" + 第] = 行形(r);
      起 = r.下一起点;
      第++;
    }
  }
  return 出;
};

if (!有gcc) {
  console.log("  跳过全部：这台机器上没有 gcc —— C 侧能力面那一套不运行");
} else {
  const 编 = (宏 = []) => {
    const 目标 = path.join(TMP, 宏.length ? "probe-bad" : "probe");
    const 果 = spawnSync("gcc",
      ["-std=c11", "-O2", "-Wall", "-I", path.join(ROOT, "caps"), ...宏,
        path.join(ROOT, "caps", "caps-file.c"),
        path.join(ROOT, "test", "probe-caps.c"),
        "-o", 目标],
      { encoding: "utf8" });
    return { 果, 目标 };
  };

  console.log("一、编得通");
  const 正常 = 编();
  ok("gcc -std=c11 编得通（caps-file.c + probe-caps.c）",
    正常.果.status === 0,
    String(正常.果.stderr).slice(0, 400));

  if (正常.果.status === 0) {
    const 跑 = spawnSync(正常.目标, [夹具], { cwd: TMP, encoding: "utf8", timeout: 30000 });
    const C侧 = 解(跑.stdout);
    const J = JS侧();

    console.log("二、两台机器对同一批操作给出同一个答案");
    ok("C 侧的探针跑完了", 跑.status === 0 && C侧.done === "1",
       "退出 " + 跑.status + " · " + String(跑.stderr).slice(0, 200));

    // 逐项比对。每一项单列，因为「哪一项对不上」比「有一项对不上」有用得多。
    for (const 键 of ["read", "read_missing", "exists_file", "exists_missing", "exists_dir",
      "isdir_file", "isdir_missing", "isdir_dir"]) {
      ok(键 + " 两边一致", C侧[键] === String(J[键]),
        "C=" + C侧[键] + " · JS=" + String(J[键]));
    }

    ok("写进去的字节读回来一样（两台机器同一串字节）",
      C侧.readback === J.readback && C侧.readback === "0001feff7f",
      "C=" + C侧.readback + " · JS=" + J.readback);
    ok("写文本走的是同一批字节（UTF-8，六字节）",
      C侧.readback_text === J.readback_text,
      "C=" + C侧.readback_text + " · JS=" + J.readback_text);

    ok("列目录的名字与顺序一致（排序是这一条的重点）",
      C侧.list === J.list,
      "C=" + C侧.list + " · JS=" + J.list);
    ok("列目录的个数一致", C侧.list_count === J.list_count,
      "C=" + C侧.list_count + " · JS=" + J.list_count);

    for (const 键 of ["mkdir_deep", "mkdir_deep_isdir", "mkdir_again", "mkdir_over_file"]) {
      ok(键 + " 两边一致", C侧[键] === String(J[键]),
        "C=" + C侧[键] + " · JS=" + String(J[键]));
    }
    // 光「两边一致」不够：两边都不建也一致。这一条要的是那三层真的落了地。
    ok("三层路径真的建出来了（最里层两台机器都说是个目录）",
      C侧.mkdir_deep_isdir === "1" && J.mkdir_deep_isdir === "1",
      "C=" + C侧.mkdir_deep_isdir + " · JS=" + J.mkdir_deep_isdir);

    for (const 键 of ["line0", "line1", "line2", "empty", "trail0", "trail1"]) {
      ok(键 + " 两边一致", C侧[键] === String(J[键]),
        "C=" + C侧[键] + " · JS=" + String(J[键]));
    }

    console.log("三、声明单是 JS 那张的子集，且恰好是 file 的三类");
    {
      const C声明 = Object.keys(C侧).filter((k) => k.startsWith("decl_") && k !== "decl_count")
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .map((k) => C侧[k]);
      const JS声明 = 能力.声明;
      const 都在 = C声明.every((名) => JS声明.includes(名));
      const 是file = C声明.every((名) => 名.startsWith("io.file."));
      ok("C 的声明里每一项都在 JS 的声明里", 都在, "C 声明：" + C声明.join(" · "));
      ok("C 的声明只覆盖 file 组（第一块砖的范围）", 是file && C声明.length === 3,
        "C 声明：" + C声明.join(" · ") + "（" + C声明.length + " 项）");
      ok("C 的声明数与它自己报的一致",
        String(C声明.length) === String(C侧.decl_count),
        "decl_count=" + C侧.decl_count + " · 实读 " + C声明.length);
    }

    console.log("四、反向：把 C 侧的列目录顺序弄反，这一套必须红");
    const 坏 = 编(["-DPROBE_BAD"]);
    if (坏.果.status !== 0) {
      ok("坏探针编得通", false, String(坏.果.stderr).slice(0, 300));
    } else {
      const 跑坏 = spawnSync(坏.目标, [夹具], { cwd: TMP, encoding: "utf8", timeout: 30000 });
      const 坏侧 = 解(跑坏.stdout);
      const 顺序真的反了 = 坏侧.list_bad === [...J.list.split(",")].reverse().join(",");
      const 比对会红 = 坏侧.list_bad !== J.list;
      ok("坏探针的列目录确实是反的（这是「红」的前提）", 顺序真的反了,
        "list_bad=" + 坏侧.list_bad + " · 反过来的 JS 序=" + [...J.list.split(",")].reverse().join(","));
      ok("若拿它去比对，列目录那一条会红", 比对会红,
        "list_bad=" + 坏侧.list_bad + " · JS=" + J.list);
    }
  }
}

fs.rmSync(TMP, { recursive: true, force: true });

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
