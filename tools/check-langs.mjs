// 语言分层门禁：src/ 下每一个 .mjs 都要在 design/LANGS.txt 的清单里登记，并且写着它属于哪一层。
//
// 为什么这一条值得有：design/LANGS.txt 立了一句规矩 ——「核心语义那一层不许再以 .mjs
// 新建」。一句话在文档里不会红，于是它只在评审时存在，而评审会忘。写成这张表的对账之后，
// 往核心加一个文件的第一步是先在表上写一个词，而那个词要说清它属于哪一层。
//
// 语言总量行：2026-12-31 基础库从 C++ 换成 C 后，C++（.cpp）那一行删去，总量行由六条
// 变五条（JS / HMYR / C / Rust / Python）；两种语言都是 C 之后，C 的件数里含 baselib/ 两份。
//
// 两个方向都要查，理由不同：
//   盘上有而清单里没有   新文件没登记 —— 这条门禁的全部意义
//   清单里有而盘上没有   清单过时 —— 一个记录过的路径不等于一个还存在的路径
//
// 层不是 tools/runtime-path.mjs 那个「工具册」的同一把尺。工具册问的是「它会不会出现在
// 跑程序的路徑上」，这张表问的是「它属于哪一层」。adapter.mjs 两边都在：它不在运行时
// 路径上（所以进工具册），而它是「宿主与自举对同一个数」那条语义的实现（所以层是 core）。
// 两个问题各有各的答案，合表就会有一个答错。
//
// 用法：node tools/check-langs.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIST = path.join(ROOT, "design", "LANGS.txt");
const SRC = path.join(ROOT, "src");
const LAYERS = new Set(["core", "tool"]);

let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

// 清单行长这样，两个空格、一个全角中点（U+30FB）、名字、层，core 后面跟一个批号，
// 或者跟「不迁」（那一件留在 JS，理由写在正文里）：
//   ・lexer.mjs core 3      ・vm-values.mjs core 不迁
const listed = new Map();
const 批 = new Map();
const 不迁 = new Set();
for (const line of fs.readFileSync(LIST, "utf8").split("\n")) {
  const m = line.match(/^ {2}\u30fb(\S+\.mjs)\s+(\S+)(?:\s+(\d+|不迁))?\s*$/);
  if (m) {
    listed.set(m[1], m[2]);
    if (m[3] === "不迁") 不迁.add(m[1]);
    else if (m[3] !== undefined) 批.set(m[1], Number(m[3]));
  }
}
const onDisk = fs.readdirSync(SRC).filter((n) => n.endsWith(".mjs")).sort();

console.log("一、清单读得动");
ok("design/LANGS.txt 里有清单", listed.size > 0, String(listed.size));
{
  const 坏层 = [...listed].filter(([, layer]) => !LAYERS.has(layer));
  ok("每一项的层名只有 core 与 tool", 坏层.length === 0, 坏层.map(([f, l]) => f + "=" + l).join(" "));
}

console.log("二、盘上每一个 .mjs 都登记了");
{
  const 未登记 = onDisk.filter((f) => !listed.has(f));
  ok("src/ 下 " + onDisk.length + " 个 .mjs 全在清单里", 未登记.length === 0, 未登记.join(" "));
}

console.log("三、清单里每一个都还在盘上");
{
  const 已消失 = [...listed.keys()].filter((f) => !onDisk.includes(f));
  ok("清单里 " + listed.size + " 项都指向存在的文件", 已消失.length === 0, 已消失.join(" "));
}

console.log("四、第二节那张账与盘上对得上");
// 口径与表共用：只数参与构建与验收的十三个目录。表里第二节开头写着这句话，判据照同一份清单走，
// 所以两边不会各自漂 —— 上一版那张表就是口径与写法各一份，于是每一个数都偏小而没人发现。
const DIRS = ["src", "tools", "test", "self", "lib", "kpb", "bench", "conformance", "vm", "port", "deps", "bin", "bootstrap", "baselib", "caps", "rust"];
const 计 = new Map();
const 记 = (key, top, n) => {
  if (!计.has(key)) 计.set(key, { files: 0, lines: 0, byTop: new Map() });
  const 桶 = 计.get(key);
  桶.files++; 桶.lines += n;
  桶.byTop.set(top, (桶.byTop.get(top) || 0) + n);
};
const 走 = (dir, top) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { 走(p, top); continue; }
    const key = { ".mjs": "mjs", ".hmoca": "hmoca", ".c": "c", ".cpp": "cpp", ".hpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".py": "py", ".rs": "rs" }[path.extname(e.name)];
    if (key) 记(key, top, fs.readFileSync(p, "utf8").split("\n").length - 1);
  }
};
for (const d of DIRS) { const p = path.join(ROOT, d); if (fs.existsSync(p)) 走(p, d); }

const 表 = new Map();
for (const line of fs.readFileSync(LIST, "utf8").split("\n")) {
  const m = line.match(/^ {2,6}(JS（\.mjs）|HMYR（\.hmoca）|C\+\+（\.cpp）|C|Rust（\.rs）|Python)\s+(\d+) 个文件\s+([\d,]+) 行/);
  if (m) 表.set(m[1], { files: Number(m[2]), lines: Number(m[3].split(",").join("")) });
}
ok("表里五种语言各有一条总量行（C++ 那一行已随基础库换 C 删去）", 表.size === 5, [...表.keys()].join(" "));

// 文件数是结构，变一个就该动表；行数每天都在动，所以给一成。两档都是刻意的：
// 精确对行数会让每一次小改都要改文档，而文档一烦就会被改成一句「见代码」—— 那等于删了这张表。
for (const [label, key] of Object.entries({ "JS（.mjs）": "mjs", "HMYR（.hmoca）": "hmoca", "C": "c", "Rust（.rs）": "rs", "Python": "py" })) {
  const 表值 = 表.get(label);
  const 实 = 计.get(key) || { files: 0, lines: 0 };
  if (!表值) continue;
  ok(label + " 的文件数与表一致", 表值.files === 实.files, "表 " + 表值.files + " / 盘上 " + 实.files);
  const 差 = 表值.lines ? Math.abs(实.lines - 表值.lines) / 表值.lines : 1;
  ok(label + " 的行数在表的一成以内", 差 <= 0.10, "表 " + 表值.lines + " / 盘上 " + 实.lines + "，差 " + Math.round(差 * 100) + "%");
}

// 五、每一张账的分项加起来要等于它的总量。
//
// 这一条是补的，理由是一次真实的漏账：caps/ 那两件 C 进来时，表里第二节的总量从
// 7,579 改成了 7,992，而分项那三行没动 —— 于是 vm 6,780 加 port 756 加 test 43
// 只有 7,579，比它自己上面那行少 413。上面第四节只对总量，所以这个错一句话都不说。
// JS 那边是另一种漂法：测试与工具各加了几个文件，总量与分项各手动改了一次，两边
// 差三件二百行，同样没人说话。
//
// 件数精确，因为它仍然是结构（加一个测试文件就是一件）；行数给一成，与上面同一个
// 理由。没有分项的语言（Python 只有一行）跳过 —— 没有分项可查，不是漏查。
console.log("五、每张账的分项加起来等于它的总量");
{
  const 段 = [];
  let 当前 = null;
  for (const line of fs.readFileSync(LIST, "utf8").split("\n")) {
    const 头 = line.match(/^ {2,6}(JS（\.mjs）|HMYR（\.hmoca）|C\+\+（\.cpp）|C|Rust（\.rs）|Python)\s+(\d+) 个文件\s+([\d,]+) 行/);
    if (头) {
      当前 = { 名: 头[1], files: Number(头[2]), lines: Number(头[3].split(",").join("")), 件: 0, 行: 0, 项: 0 };
      段.push(当前);
      continue;
    }
    const 分 = line.match(/^ {6}(\S+)\s+(\d+)\s+([\d,]+)/);
    if (分 && 当前) {
      当前.件 += Number(分[2]);
      当前.行 += Number(分[3].split(",").join(""));
      当前.项 += 1;
    }
  }
  for (const g of 段) {
    if (g.项 === 0) continue;
    ok(g.名 + " 的分项件数加起来等于总量", g.件 === g.files, "分项 " + g.件 + " / 总量 " + g.files + "（" + g.项 + " 项）");
    const 偏 = g.lines ? Math.abs(g.行 - g.lines) / g.lines : 1;
    ok(g.名 + " 的分项行数在总量的一成以内", 偏 <= 0.10, "分项 " + g.行 + " / 总量 " + g.lines + "，差 " + Math.round(偏 * 100) + "%");
  }
}

// 六、每一份 core 都排到了某一批，tool 不排批。
//
// 层名回答「它属于哪一层」，批号回答「它轮到哪一批」（design/LANGS.txt 第 307-310 行
// 那句：这张表现在多一个用处）。三十件 core 按依赖深度切成四批，迁的时候按批走 ——
// 一批换完，下一批依赖的件已经在上一批里换过。判据只钉住表本身：core 必须带批、
// tool 不许带批、批号从 1 起连续且没有空批；迁走一份就从表里删一行，剩下的数自然少。
console.log("六、每一份 core 都排到了某一批（或标着不迁），tool 不排批");
{
  const coreNames = [...listed].filter(([, l]) => l === "core").map(([f]) => f);
  const 无批 = coreNames.filter((f) => !批.has(f) && !不迁.has(f));
  ok("每一份 core 都写了批号，或标了不迁", 无批.length === 0, 无批.join(" "));
  const 带批的tool = [...listed].filter(([f, l]) => l === "tool" && 批.has(f)).map(([f]) => f);
  ok("tool 不带批号", 带批的tool.length === 0, 带批的tool.join(" "));
  ok("标着不迁的件不在批号里", [...不迁].every((f) => !批.has(f)), [...不迁].join(" "));
  {
    const 号们 = [...批.values()];
    const 最大 = 号们.length ? Math.max(...号们) : 0;
    const 缺 = [];
    for (let i = 1; i <= 最大; i++) if (!号们.includes(i)) 缺.push(i);
    ok("批号从 1 起连到 " + 最大 + "，中间没有空批",
       号们.length > 0 && 缺.length === 0, "缺 " + 缺.join(" "));
    if (号们.length) {
      const 计 = new Map();
      for (const [, n] of 批) 计.set(n, (计.get(n) || 0) + 1);
      const 行 = [];
      for (let i = 1; i <= 最大; i++) 行.push("批 " + i + "：" + (计.get(i) || 0) + " 件");
      console.log("    " + 行.join(" · "));
    }
  }
}

// 三条主张，是这张表存在的理由。数字会变，主张不该悄悄变弱 —— 上一版的账偏小 8%，
// 而「HMYR 是 C 的三倍」那句话在那 8% 里其实已经站不住了。
const 行数 = (key, top) => {
  const 桶 = 计.get(key);
  if (!桶) return 0;
  return top ? (桶.byTop.get(top) || 0) : 桶.lines;
};
ok("主张一：test/ 的 .mjs 行数多于 src/ 的", 行数("mjs", "test") > 行数("mjs", "src"), "test " + 行数("mjs", "test") + " / src " + 行数("mjs", "src"));
ok("主张二：HMYR 自己的行数仍是 C 的一倍半以上", 行数("hmoca") > 1.5 * 行数("c"), "hmoca " + 行数("hmoca") + " / C " + 行数("c"));
{
  const py桶 = 计.get("py") || { byTop: new Map() };
  ok("主张三：Python 那几份只在 deps/ 里", [...py桶.byTop.keys()].every((t) => t === "deps"), [...py桶.byTop.keys()].join(" "));
}

const core = [...listed.values()].filter((l) => l === "core").length;
console.log("");
console.log("core " + core + " 个 · tool " + (listed.size - core) + " 个");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
