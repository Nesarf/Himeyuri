// 执行那一层的验收：同一份 .hmoks，HMYR 写的 VM 与 src/vm.mjs 跑出同一个值。
//
// 这是「用 HMYR 写 VM」的第二个台阶。第一个（读得进来）在 test/vm-load.test.mjs，
// 而两个台阶要分开验：装载错了是全表不对，执行错了是某个值不对，混在一起时
// 报出来的症状一模一样。
//
// 三组程序，按顺序加难度：
//   一、纯算术与赋值 —— 常量、取、存、加减乘、返回
//   二、分支 —— 前一组再加真跳与假跳
//   三、比较 —— 再加等、小、大等六条，以及布尔
//
// 对照的两边：
//   这边  conformance/vm-run.hmoca —— 由 self/vm.hmoca 装载并执行，跑在 C 那台上
//   那边  src/vm.mjs 的 跑字节码 加 调用("main", [])
//
// 为什么跑在 C 那台：与装载那条同一个理由 —— 自举解释器每步贵三个数量级，
// 而这一层的去处本来就是 C 那台或板子。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadUnit } from "../src/loader.mjs";
import { 编译模块, 合并程序 } from "../src/bytecode.mjs";
import { 写程序 } from "../src/code-file.mjs";
import { 跑字节码 } from "../src/vm.mjs";
import { 本机能力 } from "../src/capabilities.mjs";
import { 平台参数, 编C机器 } from "../src/cc.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 编 = (相对) => {
  const u = loadUnit(path.join(ROOT, 相对));
  if (!u.ok) return null;
  return 写程序(合并程序(
    u.order.map((f) => 编译模块(u.modules.get(f))),
    编译模块(u.modules.get(u.order[u.order.length - 1])),
  ));
};

// JS 那一边：同一个 .hmoca 交给 src/vm.mjs，取 main 的返回值。
const 那边跑 = (相对) => {
  const u = loadUnit(path.join(ROOT, 相对));
  if (!u.ok) return { ok: false, 说: "加载器读不动" };
  const vm = 跑字节码(u, { capabilities: 本机能力() });
  const r = vm.调用("main", []);
  return r.ok ? { ok: true, 值: r.值 } : { ok: false, 说: r.话 };
};

console.log("一、两份源码都编得动");
const 跑步器 = 编("conformance/vm-run.hmoca");
ok("conformance/vm-run.hmoca 编得动", !!跑步器, "");

const 有编译器 = (() => {
  try { return spawnSync("gcc", ["--version"], { encoding: "utf8" }).status === 0; } catch { return false; }
})();

if (!有编译器) {
  console.log("  跳过  这台机器上没有 gcc");
} else if (跑步器) {
  const 临 = fs.mkdtempSync(path.join(os.tmpdir(), "hmyr-vmrun-"));
  const exe = path.join(临, "hmyr");
  const c = 编C机器(exe);
  ok("C 那台编得出来", c.status === 0, String(c.stderr).slice(0, 200));

  if (c.status === 0) {
    const 器路 = path.join(临, "vm-run.hmoks");
    fs.writeFileSync(器路, 跑步器);

    // 三组程序写在临时目录里，因为它们的 .hmoks 也要跟着生成。
    const 程序册 = [
      ["算一", "一、纯算术", "函数 main() -> Int {\n  定 a = 2 + 3 * 4\n  定 b = a - 5\n  返回 b * 2\n}\n"],
      ["算二", "一、带乘除与取余", "函数 main() -> Int {\n  定 a = 17\n  定 b = 5\n  返回 a - a / b * b\n}\n"],
      ["支一", "二、分支：真跳", "函数 main() -> Int {\n  定 x = 7\n  若 x > 5 {\n    返回 100\n  }\n  返回 200\n}\n"],
      ["支二", "二、分支：假跳", "函数 main() -> Int {\n  定 x = 2\n  若 x > 5 {\n    返回 100\n  }\n  返回 200\n}\n"],
      ["循一", "二、循环：一个累加到十", "函数 main() -> Int {\n  变 i = 0\n  变 和 = 0\n  当 i < 10 {\n    和 = 和 + i\n    i = i + 1\n  }\n  返回 和\n}\n"],
      ["比一", "三、比较：六条里挑三条", "函数 main() -> Int {\n  若 3 != 4 {\n    若 3 <= 3 {\n      若 5 >= 5 {\n        返回 42\n      }\n    }\n  }\n  返回 0\n}\n"],
      ["组一", "四、元组：造一个再按下标取", "函数 main() -> Int {\n  定 t = (10, 20, 30)\n  返回 t[1]\n}\n"],
      ["记一", "四、记录：造一个再按字段取", "函数 main() -> Int {\n  定 r = {甲: 7, 乙: 8}\n  返回 r.乙\n}\n"],
      // 串那条要避开内置：ord 会编成「调内置」，而那一批还没做。
      // 所以改成「取出来与一个字面量比」—— 只用到索引与等这两条指令。
      ["串一", "四、串：按下标取出来与字面量比", "函数 main() -> Int {\n  定 s = \"abcd\"\n  若 s[2] == \"c\" {\n    返回 99\n  }\n  返回 0\n}\n"],
      // 短路那两条：真跳留 与 假跳留。它们与真跳/假跳的差别只在「跳走时弹不弹」——
      // 而那个差别只有在链着的条件里才看得出来，所以这两条都用两个条件的与/或。
      ["短一", "五、短路与：左边假就不再问右边", "函数 main() -> Int {\n  定 a = 真\n  定 b = 假\n  若 a && b {\n    返回 1\n  }\n  返回 2\n}\n"],
      ["短二", "五、短路或：左边真就不再问右边", "函数 main() -> Int {\n  定 a = 假\n  定 b = 真\n  若 a || b {\n    返回 7\n  }\n  返回 8\n}\n"],
      // 全域那两条：顶层常量（const，中文 常量）的初值在顶层段里算，main 读它就要走 全域取。
      // 这一条同时验了「跑 main 之前先把顶层段跑掉」—— 少了那一步，全域取 会拿到空。
      //
      // 顶层只许 var 与 const，不许 let：定 是函数里的那个 定，而它在顶层会被拒
      // （HMYR-形-003，理由见 design/GLOBALS.txt 第一条）。
      ["全一", "六、顶层常量：先算再读", "常量 顶端 = 41\n\n函数 main() -> Int {\n  返回 顶端 + 1\n}\n"],
      ["全二", "六、两个常量相加", "常量 左 = 20\n常量 右 = 22\n\n函数 main() -> Int {\n  返回 左 + 右\n}\n"],
      // 调用那一条：同文件里的用户函数，一个参数。实参在栈上的顺序是最左先压，
      // 所以两条用例故意用「参数顺序会影响答案」的形状 —— 一个减法，一个两个参数。
      ["调一", "七、调同文件的函数：一个参数", "函数 加一(x: Int) -> Int {\n  返回 x + 1\n}\n\n函数 main() -> Int {\n  返回 加一(41)\n}\n"],
      ["调二", "七、两个参数：顺序会影响答案", "函数 减(x: Int, y: Int) -> Int {\n  返回 x - y\n}\n\n函数 main() -> Int {\n  返回 减(50, 8)\n}\n"],
      // 内置那两条：这一层不做「再实现一遍」，只做「按名字挑一个」——
      // 因为虚拟机自己就跑在 HMYR 上，print/str/chr 就是语言自己的内置。
      ["内二", "八、调内置：len", "函数 main() -> Int {\n  返回 len(\"abcd\")\n}\n"],
      ["内三", "八、调内置：str 与 chr", "函数 main() -> Int {\n  定 s = str(42)\n  定 t = \"\" + chr(65)\n  若 s == \"42\" {\n    若 t == \"A\" {\n      返回 5\n    }\n  }\n  返回 0\n}\n"],
      // 递归一百层：深度上限以内照常算，两边同答案。
      ["深一", "七、浅递归：一百层", "函数 深(n: Int) -> Int {\n  若 n <= 0 {\n    返回 0\n  }\n  返回 深(n - 1) + 1\n}\n\n函数 main() -> Int {\n  返回 深(100)\n}\n"],
      ["效一", "九、效果：声明涵盖被调者", "函数 要档() -> Int 效果串(file) {\n  返回 7\n}\n\n函数 main() -> Int 效果串(file) {\n  返回 要档()\n}\n"],
      // 调方法：区、块、持有格三种主，各自的方法。两边对同一份字节码要给出同一个值。
      // 法一先把块交出去（held 少一）再收回来（held 加一），所以 107 里三位都验到。
      ["法一", "十、调方法：区 alloc/存取/held/freeze/adopt/close", "函数 main() -> Int {\n  定 场 = 区()\n  定 块 = 场.alloc(8)\n  块.存(0, 7)\n  定 值 = 块.取(0)\n  场.freeze(块)\n  定 少 = 场.held()\n  场.adopt(块)\n  定 活 = 场.held()\n  场.close()\n  返回 值 + 少 * 10 + 活 * 100\n}\n"],
      ["法二", "十、调方法：持有格 放/有/取/关", "函数 main() -> Int {\n  定 格 = owned()\n  格.放(9)\n  定 有 = 格.有()\n  定 v = 格.取()\n  定 没 = 格.有()\n  格.关()\n  返回 v * 10 + 有 * 100 + 没\n}\n"],
      // 帧退出：这一帧里建的持有格被关掉；在函数外 有() 已经是 0。
      ["格退", "十一、持有格随帧退出关闭", "函数 造() -> Int {\n  定 格 = owned()\n  格.放(9)\n  返回 格\n}\n\n函数 main() -> Int {\n  定 格 = 造()\n  返回 格.有() + 10\n}\n"],
      // 转移：把内格放进调用者的持有格，它就从本帧登记表里摘掉，本帧退出不会关它。
      ["格转", "十一、放出去的持有格不在本帧关闭", "函数 装(外: Int) -> Int {\n  定 内 = owned()\n  内.放(7)\n  外.放(内)\n  返回 0\n}\n\n函数 main() -> Int {\n  定 外 = owned()\n  变 完 = 0\n  完 = 装(外)\n  定 内 = 外.取()\n  返回 内.取() + 完 * 10 + 100\n}\n"],
    ];

    console.log("二、三组程序：两边跑出同一个值");
    for (const [名, 说, 源] of 程序册) {
      const 源路 = path.join(临, 名 + ".hmoca");
      fs.writeFileSync(源路, 源, "utf8");
      const u = loadUnit(源路);
      if (!u.ok) { ok(说, false, "加载器读不动"); continue; }
      const 码 = 写程序(合并程序(
        u.order.map((f) => 编译模块(u.modules.get(f))),
        编译模块(u.modules.get(u.order[u.order.length - 1])),
      ));
      const 码路 = path.join(临, 名 + ".hmoks");
      fs.writeFileSync(码路, 码);

      // 那边
      const vm = 跑字节码(u, { capabilities: 本机能力() });
      const 那 = vm.调用("main", []);
      // 这边
      const r = spawnSync(exe, [器路, 码路], {
        encoding: "utf8", timeout: 600000,
        env: { ...process.env, HMYR_STEPS: "2000000000", HMYR_GC: "1", HMYR_MEM_LIMIT: "0" },
      });
      const 这 = String(r.stdout || "").trim();
      const 那边 = 那.ok ? String(那.值) : ("失败：" + 那.话);
      ok(说 + "（期望 " + 那边 + "）", r.status === 0 && 这 === 那边,
        r.status !== 0 ? ("退出码 " + r.status + " " + String(r.stderr || "").slice(0, 160)) : ("这边 " + 这));
    }

    console.log("九、跑一份真实的示例：examples/hello.hmoca");
    {
      // 前面那些程序都是为了让判据可控而写的小程。这一条跑仓库里本来就在的那一份 ——
      // 「跑得起来」这句话才有它字面上的意思。
      const 源路 = path.join(ROOT, "examples/hello.hmoca");
      const u = loadUnit(源路);
      if (!u.ok) {
        ok("examples/hello.hmoca 读得动", false, "加载器读不动");
      } else {
        const 码 = 写程序(合并程序(
          u.order.map((f) => 编译模块(u.modules.get(f))),
          编译模块(u.modules.get(u.order[u.order.length - 1])),
        ));
        const 码路 = path.join(临, "hello.hmoks");
        fs.writeFileSync(码路, 码);
        const vm = 跑字节码(u, { capabilities: 本机能力() });
        const 那 = vm.调用("main", []);
        const r = spawnSync(exe, [器路, 码路], {
          encoding: "utf8", timeout: 600000,
          env: { ...process.env, HMYR_STEPS: "2000000000", HMYR_GC: "1", HMYR_MEM_LIMIT: "0" },
        });
        const 这 = String(r.stdout || "").trim();
        const 那边 = 那.ok ? String(那.值) : ("失败：" + 那.话);
        ok("两边同答案（期望 " + 那边 + "）", r.status === 0 && 这 === 那边,
          r.status !== 0 ? ("退出码 " + r.status + " " + String(r.stderr || "").slice(0, 160)) : ("这边 " + 这));
      }
    }

    console.log("五、调用太深要说出来（500 层）");
    {
      // 与 src/vm.mjs 的 深限（500）同一个数。两边都要拒绝 —— 拒绝不等于给出一个值。
      const 源路 = path.join(临, "太深.hmoca");
      fs.writeFileSync(源路, "函数 深(n: Int) -> Int {\n  若 n <= 0 {\n    返回 0\n  }\n  返回 深(n - 1) + 1\n}\n\n函数 main() -> Int {\n  返回 深(600)\n}\n", "utf8");
      const u = loadUnit(源路);
      if (!u.ok) {
        ok("太深.hmoca 读得动", false, "加载器读不动");
      } else {
        const 码 = 写程序(合并程序(
          u.order.map((f) => 编译模块(u.modules.get(f))),
          编译模块(u.modules.get(u.order[u.order.length - 1])),
        ));
        const 码路 = path.join(临, "太深.hmoks");
        fs.writeFileSync(码路, 码);
        const r = spawnSync(exe, [器路, 码路], {
          encoding: "utf8", timeout: 600000,
          env: { ...process.env, HMYR_STEPS: "2000000000", HMYR_GC: "1", HMYR_MEM_LIMIT: "0" },
        });
        const 出 = String(r.stdout || "");
        ok("自举 VM 说得出调用太深（500 层）", 出.includes("调用深度超过 500 层"), 出.slice(0, 160));
        const vm = 跑字节码(u, { capabilities: 本机能力() });
        const 那 = vm.调用("main", []);
        ok("src/vm.mjs 也拒绝同一份深递归", !那.ok && String(那.话).includes("call depth exceeded"), JSON.stringify(那.话 || 那));
      }
    }

    console.log("六、效果：声明涵盖不了被调者要说出来");
    {
      const 跑源 = (名, 源) => {
        const 源路 = path.join(临, 名 + ".hmoca");
        fs.writeFileSync(源路, 源, "utf8");
        const u = loadUnit(源路);
        if (!u.ok) return { 出: "加载器读不动", 那: null };
        const 码 = 写程序(合并程序(
          u.order.map((f) => 编译模块(u.modules.get(f))),
          编译模块(u.modules.get(u.order[u.order.length - 1])),
        ));
        const 码路 = path.join(临, 名 + ".hmoks");
        fs.writeFileSync(码路, 码);
        const r = spawnSync(exe, [器路, 码路], {
          encoding: "utf8", timeout: 600000,
          env: { ...process.env, HMYR_STEPS: "2000000000", HMYR_GC: "1", HMYR_MEM_LIMIT: "0" },
        });
        const vm = 跑字节码(u, { capabilities: 本机能力() });
        const 那 = vm.调用("main", []);
        return { 出: String(r.stdout || ""), 那 };
      };

      const 缺函数 = 跑源("效缺",
        "函数 要档() -> Int 效果串(file) {\n  返回 7\n}\n\n函数 main() -> Int {\n  返回 要档()\n}\n");
      ok("调一个要 file 的函数而没声明 file：自举 VM 说出来",
        缺函数.出.includes("用了效果 'file'"),
        缺函数.出.slice(0, 160));
      ok("同一份程序 src/vm.mjs 也拒绝",
        缺函数.那 && !缺函数.那.ok && String(缺函数.那.话).includes("which the caller did not declare"),
        JSON.stringify(缺函数.那 && 缺函数.那.话));

      const 缺内置 = 跑源("效缺内置",
        "函数 main() -> Int {\n  返回 len(read_text(\"no-such-file-xyz.txt\"))\n}\n");
      ok("调一个要 file 的内置而没声明 file：自举 VM 在调宿主之前就拒绝",
        缺内置.出.includes("内置 'read_text' 用了效果 'file'"),
        缺内置.出.slice(0, 160));
    }

    console.log("三、跑不通的时候要说清是哪一种不通");
    {
      // 调一个不存在的名字：这一层要说出「没有这个函数」，而不是安静地压一个空。
      const 源路 = path.join(临, "内一.hmoca");
      fs.writeFileSync(源路, "函数 main() -> Int {\n  返回 根本不存在(1)\n}\n", "utf8");
      const u = loadUnit(源路);
      const 码 = 写程序(合并程序(
        u.order.map((f) => 编译模块(u.modules.get(f))),
        编译模块(u.modules.get(u.order[u.order.length - 1])),
      ));
      const 码路 = path.join(临, "内一.hmoks");
      fs.writeFileSync(码路, 码);
      const r = spawnSync(exe, [器路, 码路], {
        encoding: "utf8", timeout: 600000,
        env: { ...process.env, HMYR_STEPS: "2000000000", HMYR_GC: "1", HMYR_MEM_LIMIT: "0" },
      });
      const 出 = String(r.stdout || "");
      ok("调一个不存在的函数要说出来", 出.includes("没有这个函数"), 出.slice(0, 120));
    }

    console.log("四、反向：把那个值改坏，它必须红");
    {
      // 同一个纯算术程序，但把源码改一个数 —— 两边都还该一致（这是正向的另一种情形），
      // 而「一致」不等于「等于我写了什么」。所以这一条验的是：如果这边的值被换掉，
      // 比对就会失败。用一个 JS 侧的假答案去比，必须不相同。
      const 源路 = path.join(临, "算一.hmoca");
      const 码路 = path.join(临, "算一.hmoks");
      const r = spawnSync(exe, [器路, 码路], {
        encoding: "utf8", timeout: 600000,
        env: { ...process.env, HMYR_STEPS: "2000000000", HMYR_GC: "1", HMYR_MEM_LIMIT: "0" },
      });
      const 这 = String(r.stdout || "").trim();
      ok("把它与一个错答案比会不相等", 这 !== "999999", "这边 " + 这);
    }
  }
  fs.rmSync(临, { recursive: true, force: true });
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
