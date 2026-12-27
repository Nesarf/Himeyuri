//! Unicode 的五个操作：to_upper / to_lower / nfc / is_letter / is_mark 的底层。
//! 算法照 caps/caps-unicode.c 移植；数据来自 ucd.rs（由 tools/ucd-rust.mjs 生成）。

use crate::ucd::*;

fn 在区间(ranges: &[u32], cp: u32) -> bool {
    let mut lo = 0usize;
    let mut hi = ranges.len() / 2;
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        let 起 = ranges[mid * 2];
        let 止 = ranges[mid * 2 + 1];
        if cp < 起 {
            hi = mid;
        } else if cp > 止 {
            lo = mid + 1;
        } else {
            return true;
        }
    }
    false
}

pub fn 是字母码点(cp: u32) -> bool {
    在区间(UCD_LETTER_RANGES, cp)
}

pub fn 是记号码点(cp: u32) -> bool {
    在区间(UCD_MARK_RANGES, cp)
}

fn 有大小写(cp: u32) -> bool {
    在区间(UCD_CASED_RANGES, cp)
}

fn 大小写可忽略(cp: u32) -> bool {
    在区间(UCD_CASE_IGNORABLE_RANGES, cp)
}

pub fn 码点们(s: &[u16]) -> Vec<u32> {
    let mut 出 = Vec::with_capacity(s.len());
    let mut i = 0usize;
    while i < s.len() {
        let u = s[i];
        if (0xD800..=0xDBFF).contains(&u)
            && i + 1 < s.len()
            && (0xDC00..=0xDFFF).contains(&s[i + 1])
        {
            let cp = 0x10000 + (((u as u32) - 0xD800) << 10) + ((s[i + 1] as u32) - 0xDC00);
            出.push(cp);
            i += 2;
        } else {
            出.push(u as u32);
            i += 1;
        }
    }
    出
}

fn 添码点(出: &mut Vec<u16>, cp: u32) {
    if cp >= 0x10000 {
        let v = cp - 0x10000;
        出.push((0xD800 + (v >> 10)) as u16);
        出.push((0xDC00 + (v & 0x3FF)) as u16);
    } else {
        出.push(cp as u16);
    }
}

fn 查映射(表: &[(u32, u8, [u16; 3])], cp: u32) -> Option<(u8, [u16; 3])> {
    let mut lo = 0usize;
    let mut hi = 表.len();
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if cp < 表[mid].0 {
            hi = mid;
        } else if cp > 表[mid].0 {
            lo = mid + 1;
        } else {
            return Some((表[mid].1, 表[mid].2));
        }
    }
    None
}

fn 词尾sigma(cps: &[u32], at: usize) -> bool {
    let mut 前面有 = false;
    let mut i = at;
    while i > 0 {
        i -= 1;
        let cp = cps[i];
        if 大小写可忽略(cp) {
            continue;
        }
        if 有大小写(cp) {
            前面有 = true;
        }
        break;
    }
    if !前面有 {
        return false;
    }
    let mut j = at + 1;
    while j < cps.len() {
        let cp = cps[j];
        if 大小写可忽略(cp) {
            j += 1;
            continue;
        }
        if 有大小写(cp) {
            return false;
        }
        break;
    }
    true
}

pub fn 大写(s: &[u16]) -> Vec<u16> {
    let mut 出 = Vec::new();
    for cp in 码点们(s) {
        match 查映射(UCD_UPPER, cp) {
            Some((n, u)) => {
                for k in 0..n as usize {
                    出.push(u[k]);
                }
            }
            None => 添码点(&mut 出, cp),
        }
    }
    出
}

pub fn 小写(s: &[u16]) -> Vec<u16> {
    let cps = 码点们(s);
    let mut 出 = Vec::new();
    for (i, &cp) in cps.iter().enumerate() {
        if cp == 0x03A3 && 词尾sigma(&cps, i) {
            添码点(&mut 出, 0x03C2);
        } else {
            match 查映射(UCD_LOWER, cp) {
                Some((n, u)) => {
                    for k in 0..n as usize {
                        出.push(u[k]);
                    }
                }
                None => 添码点(&mut 出, cp),
            }
        }
    }
    出
}

const CP_HANGUL_S_BASE: u32 = 0xAC00;
const CP_HANGUL_L_BASE: u32 = 0x1100;
const CP_HANGUL_V_BASE: u32 = 0x1161;
const CP_HANGUL_T_BASE: u32 = 0x11A7;
const HANGUL_L_COUNT: u32 = 19;
const HANGUL_V_COUNT: u32 = 21;
const HANGUL_T_COUNT: u32 = 28;
const HANGUL_N_COUNT: u32 = HANGUL_V_COUNT * HANGUL_T_COUNT;
const HANGUL_S_COUNT: u32 = HANGUL_L_COUNT * HANGUL_N_COUNT;

fn 查分解(cp: u32) -> Option<(u8, [u32; 4])> {
    let mut lo = 0usize;
    let mut hi = UCD_DECOMP.len();
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if cp < UCD_DECOMP[mid].0 {
            hi = mid;
        } else if cp > UCD_DECOMP[mid].0 {
            lo = mid + 1;
        } else {
            return Some((UCD_DECOMP[mid].1, UCD_DECOMP[mid].2));
        }
    }
    None
}

fn ccc(cp: u32) -> u8 {
    let mut lo = 0usize;
    let mut hi = UCD_CCC.len();
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if cp < UCD_CCC[mid].0 {
            hi = mid;
        } else if cp > UCD_CCC[mid].0 {
            lo = mid + 1;
        } else {
            return UCD_CCC[mid].1;
        }
    }
    0
}

fn 查合成(a: u32, b: u32) -> Option<u32> {
    let mut lo = 0usize;
    let mut hi = UCD_COMP.len();
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        let e = UCD_COMP[mid];
        if a < e.0 || (a == e.0 && b < e.1) {
            hi = mid;
        } else if a > e.0 || (a == e.0 && b > e.1) {
            lo = mid + 1;
        } else {
            return Some(e.2);
        }
    }
    None
}

fn 分解入(出: &mut Vec<u32>, cp: u32) {
    if (CP_HANGUL_S_BASE..CP_HANGUL_S_BASE + HANGUL_S_COUNT).contains(&cp) {
        let s = cp - CP_HANGUL_S_BASE;
        出.push(CP_HANGUL_L_BASE + s / HANGUL_N_COUNT);
        出.push(CP_HANGUL_V_BASE + (s % HANGUL_N_COUNT) / HANGUL_T_COUNT);
        if s % HANGUL_T_COUNT != 0 {
            出.push(CP_HANGUL_T_BASE + (s % HANGUL_T_COUNT));
        }
        return;
    }
    match 查分解(cp) {
        Some((n, u)) => {
            for k in 0..n as usize {
                出.push(u[k]);
            }
        }
        None => 出.push(cp),
    }
}

fn 规范序(b: &mut [u32]) {
    let mut i = 1usize;
    while i < b.len() {
        let c = ccc(b[i]);
        if c != 0 {
            let mut j = i;
            while j > 0 {
                let prev = ccc(b[j - 1]);
                if prev <= c {
                    break;
                }
                b.swap(j - 1, j);
                j -= 1;
            }
        }
        i += 1;
    }
}

fn 合成韩文(a: u32, b: u32) -> Option<u32> {
    if (CP_HANGUL_L_BASE..CP_HANGUL_L_BASE + HANGUL_L_COUNT).contains(&a)
        && (CP_HANGUL_V_BASE..CP_HANGUL_V_BASE + HANGUL_V_COUNT).contains(&b)
    {
        return Some(
            CP_HANGUL_S_BASE
                + ((a - CP_HANGUL_L_BASE) * HANGUL_V_COUNT + (b - CP_HANGUL_V_BASE))
                    * HANGUL_T_COUNT,
        );
    }
    if (CP_HANGUL_S_BASE..CP_HANGUL_S_BASE + HANGUL_S_COUNT).contains(&a)
        && (a - CP_HANGUL_S_BASE) % HANGUL_T_COUNT == 0
        && b > CP_HANGUL_T_BASE
        && b < CP_HANGUL_T_BASE + HANGUL_T_COUNT
    {
        return Some(a + (b - CP_HANGUL_T_BASE));
    }
    None
}

fn 合成全(b: &mut Vec<u32>) {
    if b.is_empty() {
        return;
    }
    let mut starter = 0usize;
    let mut 有起头 = ccc(b[0]) == 0;
    let mut last_cc = if 有起头 { 0 } else { ccc(b[0]) };
    let mut i = 1usize;
    while i < b.len() {
        let cc = ccc(b[i]);
        let 可合 = 有起头 && (last_cc == 0 || last_cc < cc);
        if 可合 {
            if let Some(合) = 合成韩文(b[starter], b[i]).or_else(|| 查合成(b[starter], b[i])) {
                b[starter] = 合;
                if i + 1 < b.len() {
                    b.remove(i);
                } else {
                    b.pop();
                }
                last_cc = 0;
                continue;
            }
        }
        if cc == 0 {
            starter = i;
            有起头 = true;
        }
        last_cc = cc;
        i += 1;
    }
}

pub fn 归一(s: &[u16]) -> Vec<u16> {
    let mut b: Vec<u32> = Vec::new();
    for cp in 码点们(s) {
        分解入(&mut b, cp);
    }
    规范序(&mut b);
    合成全(&mut b);
    let mut 出 = Vec::new();
    for cp in b {
        添码点(&mut 出, cp);
    }
    出
}
