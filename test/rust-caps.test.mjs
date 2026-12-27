// 能力层（Rust 那一侧）：rust/hmyr-caps 的八组 trait 与桌面实现跑得通。
//
// 判据要的是「编译 + 六条单元测试全过」这一件事；cargo 不在的话照例跳过。
// 临时文件由 HMYR_TEST_TMP 指到 cache 的 tmp 下面（不写 C 盘）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const 工棚 = path.join(ROOT, "rust", "hmyr-caps", "Cargo.toml");
let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 有cargo = (() => {
  try { return spawnSync("cargo", ["--version"], { encoding: "utf8" }).status === 0; } catch { return false; }
})();
ok("rust/hmyr-caps/Cargo.toml 在盘上", fs.existsSync(工棚));

if (!有cargo) {
  console.log("  跳过：没有 cargo");
} else {
  const 临 = path.join(ROOT, "rust", "hmyr-caps", "target", "caps-test-out");
  fs.mkdirSync(临, { recursive: true });
  const r = spawnSync("cargo", ["test", "--manifest-path", 工棚], {
    encoding: "utf8", timeout: 300000,
    env: { ...process.env, HMYR_TEST_TMP: 临 },
  });
  const 出 = String(r.stdout || "") + String(r.stderr || "");
  ok("cargo test 成功", r.status === 0, 出.slice(-400));
  const m = 出.match(/test result: ok\. (\d+) passed; 0 failed/);
  ok("六条单元测试全过", !!m && Number(m[1]) === 6, m ? m[0] : 出.slice(-300));
  fs.rmSync(临, { recursive: true, force: true });
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
