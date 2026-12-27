// hmyr-js：给 JS 启动器（bin/hmyr.mjs）包一个原生外壳。
//
// 这一份钉住三件事：与 node bin/hmyr.mjs 输出逐字节相同；在语言仓库之外的
// 当前目录里也找得到脚本（按 exe 的上级目录找）；找不到时退出 2 并说清设哪个
// 环境变量。图标资源（.rsrc）也顺带查一下，它至少得在 exe 里。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 有cargo = (() => {
  try { return spawnSync("cargo", ["--version"], { encoding: "utf8" }).status === 0; } catch { return false; }
})();
const 清单 = path.join(ROOT, "rust", "hmyr-cli", "Cargo.toml");
const 可执行 = path.join(ROOT, "rust", "hmyr-cli", "target", "release", process.platform === "win32" ? "hmyr-js.exe" : "hmyr-js");

ok("rust/hmyr-cli/Cargo.toml 在盘上", fs.existsSync(清单));

if (!有cargo) {
  console.log("  跳过：没有 cargo");
} else {
  const 编 = spawnSync("cargo", ["build", "--release", "--manifest-path", 清单], { encoding: "utf8", timeout: 300000 });
  ok("cargo build 成功", 编.status === 0, String(编.stderr || "").slice(-400));
  ok("release/hmyr-js 在盘上", fs.existsSync(可执行), 可执行);

  const 临 = path.join(os.tmpdir(), "hmyr-js-test-" + process.pid);
  fs.rmSync(临, { recursive: true, force: true });
  fs.mkdirSync(临, { recursive: true });
  const 例 = path.join(临, "hello.hmoca");
  fs.writeFileSync(例, 'fn main() -> Int {\n  print("hmyr-js ready" + chr(10))\n  return 7\n}\n');
  const 脚本 = path.join(ROOT, "bin", "hmyr.mjs");

  const 直接 = spawnSync(process.execPath, [脚本, 例], { encoding: "utf8", cwd: 临 });
  const 外壳 = spawnSync(可执行, [例], { encoding: "utf8", cwd: 临 });
  ok("在仓库外的 cwd 也找得到脚本", 外壳.status === 0, "status=" + 外壳.status + " err=" + JSON.stringify(String(外壳.stderr || "").slice(0, 200)));
  ok("与 node bin/hmyr.mjs 输出相同",
     外壳.status === 直接.status && 外壳.stdout === 直接.stdout && 外壳.stderr === 直接.stderr,
     "直接=" + JSON.stringify(直接.stdout) + " 外壳=" + JSON.stringify(外壳.stdout));
  ok("第一行是临时程序打的那句", String(外壳.stdout || "").split(/\r?\n/)[0].trim() === "hmyr-js ready",
     JSON.stringify(String(外壳.stdout || "").slice(0, 120)));

  const 直接编 = spawnSync(process.execPath, [脚本, "--compile", 例], { encoding: "utf8", cwd: 临 });
  const 外壳编 = spawnSync(可执行, ["--compile", 例], { encoding: "utf8", cwd: 临 });
  ok("--compile 与 node 那条路相同",
     外壳编.status === 直接编.status && 外壳编.stdout === 直接编.stdout && 外壳编.stderr === 直接编.stderr,
     "status=" + 外壳编.status + " out=" + JSON.stringify(String(外壳编.stdout || "")));
  ok("--compile 只打那一句", String(外壳编.stdout || "").trim() === "hmyr-js ready",
     JSON.stringify(String(外壳编.stdout || "").trim()));

  // 把 exe 单独挪到一个没有祖先带着 bin/hmyr.mjs 的地方，脚本就找不到了。
  const 孤 = path.join(临, "solitude");
  fs.mkdirSync(孤, { recursive: true });
  const 单 = path.join(孤, path.basename(可执行));
  fs.copyFileSync(可执行, 单);
  const 环境 = { ...process.env, HMYR_HOME: path.join(临, "no-such-home") };
  delete 环境.HMYR_JS_ENTRY;
  const 缺 = spawnSync(单, [例], { encoding: "utf8", cwd: 临, env: 环境 });
  ok("找不到脚本时退出 2 并提到 HMYR_HOME",
     缺.status === 2 && /HMYR_HOME/.test(String(缺.stderr || "")),
     "status=" + 缺.status + " err=" + JSON.stringify(String(缺.stderr || "").slice(0, 200)));

  if (process.platform === "win32") {
    const 字节 = fs.readFileSync(可执行);
    ok("exe 里有 .rsrc 图标资源", 字节.includes(Buffer.from(".rsrc")));
  }
}
console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
