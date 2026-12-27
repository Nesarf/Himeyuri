//! 码元序列（UTF-16）算法的 Rust 实现：切、拼、比、码点。
//!
//! 2026-12-18 从 src/units.mjs 迁来（批 1 里第二件实际迁移的件）。
//! 输入输出都走 wasm 线性内存里的一段 `u16`：JS 那一侧负责把数组放进来、
//! 把结果读出去，这一侧只管算法本身。
//!
//! 分配用 `Box<[u16]>`：长度精确，`free` 时用同一长度还原，不欠不多。

#[no_mangle]
pub extern "C" fn alloc(n: u32) -> *mut u16 {
    let b: Box<[u16]> = vec![0u16; n as usize].into_boxed_slice();
    Box::leak(b).as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn free(p: *mut u16, n: u32) {
    if p.is_null() {
        return;
    }
    unsafe {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, n as usize)));
    }
}

/// 切：起止先夹到合法区间，再抄那一段。
#[no_mangle]
pub extern "C" fn units_slice(a: *const u16, n: u32, start: i32, end: i32, out: *mut u16) -> u32 {
    let src = unsafe { std::slice::from_raw_parts(a, n as usize) };
    let len = n as i32;
    let s = if start < 0 { 0 } else if start > len { len } else { start };
    let e = if end < s { s } else if end > len { len } else { end };
    let count = (e - s) as usize;
    unsafe {
        std::ptr::copy_nonoverlapping(src.as_ptr().add(s as usize), out, count);
    }
    count as u32
}

/// 拼：两段各抄一遍。
#[no_mangle]
pub extern "C" fn units_concat(
    a: *const u16,
    an: u32,
    b: *const u16,
    bn: u32,
    out: *mut u16,
) -> u32 {
    let sa = unsafe { std::slice::from_raw_parts(a, an as usize) };
    let sb = unsafe { std::slice::from_raw_parts(b, bn as usize) };
    unsafe {
        std::ptr::copy_nonoverlapping(sa.as_ptr(), out, an as usize);
        std::ptr::copy_nonoverlapping(sb.as_ptr(), out.add(an as usize), bn as usize);
    }
    an + bn
}

/// 比：按码元序，交回 -1 / 0 / 1。前缀相同的短的那个更小。
#[no_mangle]
pub extern "C" fn units_compare(a: *const u16, an: u32, b: *const u16, bn: u32) -> i32 {
    let sa = unsafe { std::slice::from_raw_parts(a, an as usize) };
    let sb = unsafe { std::slice::from_raw_parts(b, bn as usize) };
    let n = (an.min(bn)) as usize;
    for i in 0..n {
        if sa[i] < sb[i] {
            return -1;
        }
        if sa[i] > sb[i] {
            return 1;
        }
    }
    if an < bn {
        -1
    } else if an > bn {
        1
    } else {
        0
    }
}

/// 码点 → 一个或两个码元。超出范围交回 0（JS 那一侧交回 null）。
#[no_mangle]
pub extern "C" fn units_codepoint(cp: i32, out: *mut u16) -> u32 {
    if cp < 0 || cp > 0x10FFFF {
        return 0;
    }
    let c = cp as u32;
    unsafe {
        if c >= 0x10000 {
            let v = c - 0x10000;
            *out = (0xD800 + (v >> 10)) as u16;
            *out.add(1) = (0xDC00 + (v & 0x3FF)) as u16;
            2
        } else {
            *out = c as u16;
            1
        }
    }
}
