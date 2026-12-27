// 位模式那一对搬进 Rust 之后的判据：批 1 的第一件（bits.mjs → rust/bits/）。
//
// 这一份盯三件事：产物在、答案与宿主 DataView 逐位一致、以及换语言时最容易
// 掉的那一格 —— wasm 的 i64 进出 JS 是有符号 BigInt，不折 64 位就会在符号位上错。
//
// 四节：一、产物与导出；二、位模式与宿主一致（含往返）；三、反向：不折 BigInt 的那一格
// 确实是错的（所以壳里那一步不是摆设）；四、cargo 在的话从源码重编一遍。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { 位, 由位 } from "../src/bits.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WASM = path.join(ROOT, "rust", "bits", "bits.wasm");

let passed = 0, failed = 0;
const ok = (label, condition, detail = "") => {
  if (condition) { passed++; console.log("  通过  " + label); }
  else { failed++; console.log("  不通过  " + label + (detail ? "  " + detail : "")); }
};

const 例 = [0.1, 1, 0, -0, Infinity, -Infinity, 5e-324, 1.7976931348623157e308, NaN];
const 宿主位 = (n) => {
  const b = new ArrayBuffer(8);
  new DataView(b).setFloat64(0, n);
  return new DataView(b).getBigUint64(0);
};

console.log("一、产物在，导出对");
ok("rust/bits/bits.wasm 在盘上", fs.existsSync(WASM), WASM);
const 模块 = new WebAssembly.Module(fs.readFileSync(WASM));
const 导出 = new WebAssembly.Instance(模块).exports;
ok("导出 value_to_bits 与 bits_to_value",
   typeof 导出.value_to_bits === "function" && typeof 导出.bits_to_value === "function",
   Object.keys(导出).join(" "));

console.log("二、位模式与宿主一致，且往返回来");
{
  let 全同 = true, 错 = "";
  for (const n of 例) {
    if (位(n) !== 宿主位(n)) { 全同 = false; 错 = String(n) + " 位模式不同"; break; }
    if (!Object.is(由位(位(n)), n)) { 全同 = false; 错 = String(n) + " 往返不回来"; break; }
  }
  ok("九个位置（含负零、无穷、次正规、NaN）都对得上", 全同, 错);
  ok("位(0.1) 是那一个已知常数", 位(0.1) === 0x3fb999999999999an, 位(0.1).toString(16));
  ok("负零的符号位在最高位", 位(-0) === 0x8000000000000000n, 位(-0).toString(16));
}

console.log("三、反向：不折 BigInt 的那一格确实是错的");
{
  // 直接看 wasm 的原始返回值：i64 到 JS 是有符号 BigInt。
  const 原 = 导出.value_to_bits(-0);
  ok("wasm 原始返回值是有符号 BigInt（负的）", 原 < 0n, 原.toString());
  ok("所以壳里那一步 asUintN 不是摆设：折之前与宿主不同", 原 !== 宿主位(-0), 原.toString(16));
  ok("折之后才对得上：位(-0) === 宿主位(-0)", 位(-0) === 宿主位(-0));
}

console.log("四、cargo 在的话从源码重编一遍");
{
  const 有cargo = (() => {
    try { return spawnSync("cargo", ["--version"], { encoding: "utf8" }).status === 0; } catch { return false; }
  })();
  const 有目标 = (() => {
    try {
      const r = spawnSync("rustup", ["target", "list", "--installed"], { encoding: "utf8" });
      return r.status === 0 && String(r.stdout).includes("wasm32-unknown-unknown");
    } catch { return false; }
  })();
  if (!有cargo || !有目标) {
    console.log("  跳过：没有 cargo 或没有 wasm32-unknown-unknown 目标");
  } else {
    const r = spawnSync("cargo",
      ["build", "--release", "--target", "wasm32-unknown-unknown", "--manifest-path",
        path.join(ROOT, "rust", "bits", "Cargo.toml")],
      { encoding: "utf8", timeout: 300000 });
    ok("cargo build 成功", r.status === 0, String(r.stderr).slice(0, 300));
    if (r.status === 0) {
      const 产物 = path.join(ROOT, "rust", "bits", "target", "wasm32-unknown-unknown", "release", "hmyr_bits.wasm");
      ok("重编的产物在", fs.existsSync(产物));
      if (fs.existsSync(产物)) {
        const i2 = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(产物))).exports;
        ok("重编的那一份对同一批数给出同样的位模式",
          例.every((n) => BigInt.asUintN(64, i2.value_to_bits(n)) === 宿主位(n)));
      }
    }
  }
}

console.log("");
console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
