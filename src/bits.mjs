// 位模式：宿主的一个双精度与六十四位整数之间的那一座桥。
//
// 2026-12-18 起这一份只是一层壳（迁移批 1 的第一件：bits.mjs → Rust）：
// 真正的实现住在 rust/bits/（Rust 的 f64::to_bits / f64::from_bits，编成
// wasm 放在同目录的 bits.wasm）。导出的名字还是 位 与 由位 —— 上面那些
// import 一行都没动。
//
// 为什么走 wasm：Node 不必装任何附加件，同步读、同步实例化，一次加载常驻。
// 换一个 Rust 版本重编时，把 target/wasm32-unknown-unknown/release/hmyr_bits.wasm
// 拷成 rust/bits/bits.wasm 就行。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const 根 = path.dirname(fileURLToPath(import.meta.url));
const 模块 = new WebAssembly.Module(fs.readFileSync(path.join(根, "..", "rust", "bits", "bits.wasm")));
const 导出 = new WebAssembly.Instance(模块).exports;

// wasm 的 i64 进出 JS 用的是有符号 BigInt，而原来 getBigUint64 给的是无符号 ——
// 所以两头各按 64 位折一次：出来按无符号，进去按有符号。
export const 位 = (n) => BigInt.asUintN(64, 导出.value_to_bits(n));
export const 由位 = (b) => 导出.bits_to_value(BigInt.asIntN(64, b));
