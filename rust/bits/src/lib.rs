//! HMYR 的位模式那一对：宿主双精度与 64 位整数之间的桥。
//!
//! 2026-12-18 从 src/bits.mjs 迁来（批 1 的第一件）。Rust 的 f64::to_bits /
//! f64::from_bits 就是那件事：不需要 DataView，也不必自己拆字节。
//!
//! 交到 JS 那一侧时 u64 在 wasm 里是 i64，于是 BigInt 进出 —— 与原来的
//! getBigUint64 / setBigUint64 同一个类型。
//!
//! 导出名用 ASCII（#[no_mangle] 只许 ASCII 标识符），中文那两个名字留在
//! JS 壳 src/bits.mjs 里。

#[no_mangle]
pub extern "C" fn value_to_bits(v: f64) -> u64 {
    v.to_bits()
}

#[no_mangle]
pub extern "C" fn bits_to_value(b: u64) -> f64 {
    f64::from_bits(b)
}
