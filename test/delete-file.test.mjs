// delete_file：删得掉、删完不在、没声明 file 效果时被拒绝、删不存在的路径会失败。
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadUnit } from "../src/loader.mjs";
import { 最小运行 } from "../src/minimal-eval.mjs";
import { 本机能力 } from "../src/capabilities.mjs";
import { 临时目录, 临时mkdtempSync, 临时文件 } from "./scratch.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 路 = 临时文件("hmyr-delete-file.txt");

console.log("一、最小求值器：删得掉");
{
  fs.writeFileSync(路, "删得掉", "utf8");
  const 层 = loadUnit(path.join(ROOT, "conformance/delete-file.hmoca"));
  ok("程序读得进", 层.ok, JSON.stringify(层.diagnostics.errors.slice(0, 2).map((e) => e.code)));
  if (层.ok) {
    let 码 = null, 错 = "";
    try {
      const rt = 最小运行(层, { write: () => {}, capabilities: 本机能力() });
      rt.argv = ["conformance/delete-file.hmoca", 路];
      码 = rt.callFunction(rt.functions.get("main"), [], null);
    } catch (e) { 错 = (e.code || "") + " " + e.message; }
    ok("main 交回零", 码 === 0, String(码) + " " + 错.slice(0, 80));
  }
  ok("文件真的没了", !fs.existsSync(路));
}

console.log("二、效果那一层：要 file 才能删");
{
  const 临 = 临时mkdtempSync("hmyr-del-");
  const p = path.join(临, "x.txt");
  const 程序 = path.join(临, "noeffect.hmoca");
  fs.writeFileSync(p, "还在", "utf8");
  fs.writeFileSync(程序, 'fn main() -> Int {\n  delete_file("' + p.replace(/\\/g, "/") + '")\n  return 0\n}\n', "utf8");
  const 层 = loadUnit(程序);
  let 码 = null, 错 = "";
  try {
    const rt = 最小运行(层, { write: () => {}, capabilities: 本机能力() });
    码 = rt.callFunction(rt.functions.get("main"), [], null);
  } catch (e) { 错 = (e.code || "") + " " + e.message; }
  ok("没声明效果时被拒绝（HMYR-內-001）", String(错).includes("HMYR-內-001"), String(错).slice(0, 80));
  ok("而被拒绝时文件还在", fs.existsSync(p));
  fs.rmSync(临, { recursive: true, force: true });
}

console.log("三、字节码 VM：同一条路也删得掉，删不存在的路径会失败");
{
  fs.writeFileSync(路, "给字节码机删", "utf8");
  const 成 = spawnSync(process.execPath, [path.join(ROOT, "bin", "hmyr.mjs"), "--compile", path.join(ROOT, "conformance/delete-file.hmoca"), 路], {
    cwd: ROOT, encoding: "utf8", timeout: 120000,
  });
  ok("--compile 退出零", 成.status === 0, "退出 " + 成.status + " " + String(成.stderr || "").slice(0, 120));
  ok("文件被字节码机删掉", !fs.existsSync(路));
  const 缺 = path.join(临时目录(), "hmyr-missing-" + Date.now() + ".txt");
  const 败 = spawnSync(process.execPath, [path.join(ROOT, "bin", "hmyr.mjs"), "--compile", path.join(ROOT, "conformance/delete-file.hmoca"), 缺], {
    cwd: ROOT, encoding: "utf8", timeout: 120000,
  });
  const 输出 = String(败.stdout || "") + String(败.stderr || "");
  ok("删不存在的路径以非零退出并给出带编号的失败", 败.status !== 0 && /HMYR-內-012|cannot delete/.test(输出),
    "退出 " + 败.status + " " + 输出.slice(0, 160));
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
