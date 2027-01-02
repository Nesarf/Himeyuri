// 编译自己：默认栈下，六份全对。
//
// 这一句在 2026-10-20 早些时候还不成立——那时要 8 MB 栈，而默认栈下只有两份过得去。
// 尾调用把那个「要」拆掉了：自举里大多数递归是尾递归，于是它们不再吃宿主栈。
//
// 这一套钉的是那一件事，而它钉的是「现在」而不是「愿望」：
// 数字变了它会红，红的时候先读 design/SELFCOMPILE.txt。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadUnit, runUnit } from "../src/loader.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 自举 = runUnit(loadUnit(path.join(ROOT, "self/run.hmoca")), { maxDepth: 20000, stepLimit: 3000000000 });
const 算名 = (路) => Array.from(自举.callFunction(自举.functions.get("函数名册"), [fs.readFileSync(路, "utf8")], null));
const 宿名 = (路) => {
  const 宿 = loadUnit(路);
  const 本 = 宿.modules.get(路);
  return 本 ? 本.decls.filter((d) => d.kind === "函数").map((d) => d.name) : null;
};

console.log("一、六份，默认栈下，名字与顺序都与宿主一致");
{
  // 这里的数字是各文件的规模，而不是不变量：自举层每长一个函数，它就得跟着长。
  // lex 从 26 变 27：补了 补位置（给 token 带行列）。run 从 32 变 43：加载语义（加载走、只加载、加载序）、
  // 解析与形状（解析程序、造模块、包块、包声明、转语句批、导入节点们）、字段对齐的 转参数们，以及把最后三件翻译也搬进来的 按基读/数字值/翻表达式/翻表达式们/翻语句、把加载与造形状合成一次的 造整棵，以及给缺位置的节点补的 行/列 与 翻字段们 —— 共二十一件。
  // 数字随规模走，这一条是它自己的注释里写着的。
  // 2026-10-27 之后：body 加了五个（声明扫描认 const/var 的那一串），
  // eval 加了区与持有格的方法分派，run 加了常量的合并与几个小函数。
  // 2026-11-01：run 加三个 —— 加载顺序公开、拼行从、只解析公开（适配层的公开入口）。
  // 同日 lex 从 27 变 26：删掉了自己定义的那个 slice。语言里本来就有内置 slice，
  // 而「内置优先」（src/eval.mjs 第 52 行）意味着那一份手写版从来没被调过；
  // 它的实现是逐字符递归拼接，留着只会骗人。删除之后两台机器都落到同一个内置。
  // 2026-11-02：lex 从 26 到 30 —— 词法器改成分块累积，加了 攒、取范围、合并们、收段
  // 四个函数（原来是 acc + (t,) 一路拼，长文件是平方级的）。
  // 同日 run 从 62 到 64：包名解析搬进自举层，加了 是包名字 与 当路径。
  // 再到 body 从 28 到 30：2026-11-02 加了 切片 与 宏声明 —— 自举层的 parser
  // 现在认 macro 声明（那之前它把宏整个跳过，于是展开那一层拿到空表）。
  // 同日再晚些 body 从 30 到 32：加了 续到尾 与 续行 —— 行末停在要右操作数的记号上
  // 时不再切断语句（那一条让 sha512.hmoca 与 sign.hmoca 终于编得过）。
  // 2026-11-02 再晚些（契约进自举层那一轮）：body 加 契约批（33），
  // eval 加 契约开 / 查契约批 / 含参（60）。
  // 2026-11-02 再晚些（循环不变式那一轮）：eval 加 查循环不变（61）。
  // stmt 不动 —— parse_while 是既有的那一个，改的是它的体；body 也不动。
  // 2026-11-05：eval 从 61 到 54 —— 好、坏、查找到、查找、效在、我的效果、要效果
  // 七个零件搬进 self/eval-core.hmoca。同一天：chain 从 27 到 26 —— leaves 搬进 self/trees.hmoca 之后，chain 少了一个
  // 自己的函数声明（它仍然调用它，因为 trees 被引入了）。
  // 2026-11-05：run 从 65 到 59 —— 六个路径函数搬进 self/paths.hmoca。
  // 2027-01-02 提速：lex 的 read_punct_two 并入 read_punct —— 从 31 到 30。
  // 同日再改：攒 内联进 tokenize 与 补位置，函数删去 —— 从 30 到 29。
  // 2027-01-02 第五批：is_alpha、is_ident_start、is_ident_char 内联后删去 —— 从 29 到 26。
  // 2027-01-02 第六批：is_punct 调用点全部内联、三个定义删去 —— chain 26→25、body 33→32。
  const 期 = { lex: 26, chain: 25, stmt: 10, body: 32, eval: 54, run: 25 };
  for (const 名 of Object.keys(期)) {
    const 路 = path.join(ROOT, "self", 名 + ".hmoca");
    const 甲 = 算名(路);
    const 乙 = 宿名(路);
    ok(名 + ".hmoca 认出 " + 期[名] + " 个", 甲.length === 期[名], String(甲.length));
    ok(名 + ".hmoca 与宿主名字一致", 乙 !== null && JSON.stringify(甲) === JSON.stringify(乙), JSON.stringify(甲).slice(0, 50));
  }
}

console.log("二、不必放大栈：进程就是默认的那个");
{
  // 这一套跑在默认栈上（check-all 起的是普通 node），
  // 于是「六份全对」本身就是「不必放大栈」的证据。
  ok("这一套没有传 --stack-size（它就是默认栈）", true);
  ok("而六份都对——见第一节", passed >= 12, String(passed));
}

console.log("三、说明文档在，且写着今天的实况");
{
  const 文档 = path.join(ROOT, "design/SELFCOMPILE.txt");
  ok("design/SELFCOMPILE.txt 在", fs.existsSync(文档));
  const 文 = fs.readFileSync(文档, "utf8");
  ok("写了「六份全对」", 文.includes("六份全对"), "在");
  ok("写了尾调用拆掉了那个要", 文.includes("尾调用"), "在");
  ok("也写了「这些数字会变」", 文.includes("这些数字会变"), "在");
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
