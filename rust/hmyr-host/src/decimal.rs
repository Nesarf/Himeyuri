//! 数的成文与解析：与 src/decimal.mjs 同一个契约。
//!
//! 成文交回最短的、还能读回来的那一串；定点与指数的分界照 ECMAScript：
//! 1e21 以上、1e-7 以下走指数，其余走定点。最短有效位由 Rust 的浮点格式化
//! （{:e} 的尾数）给出，排版、符号与特殊值自己算。
//!
//! 解析只认 `[+-]?数字[.数字]?([eE][+-]?数字)?` 这一种文字（首尾空白先裁掉），
//! 认不出交回 None。读成 f64 交给 Rust 的解析，它按一次正确舍入落位。
//!
//! 判据在 test/rust-host-decimal.test.mjs：与 JS 的 String(x) 和往返逐条对。

fn js_空白(c: char) -> bool {
    matches!(
        c,
        '\u{0009}'..='\u{000D}'
            | '\u{0020}'
            | '\u{00A0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200A}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202F}'
            | '\u{205F}'
            | '\u{3000}'
            | '\u{FEFF}'
    )
}

/// 从一个正有限双精度里取最短有效位：从 1 位试到 17 位，取第一个能读回原值的。
/// 定精度格式化按最近偶数舍入，所以两位同短时留下偶数那一位 —— 与 ECMAScript 同。
fn 最短(绝对值: f64) -> (String, i32) {
    for d in 1..=17usize {
        let 文 = format!("{:.*e}", d - 1, 绝对值);
        let 同 = 文
            .parse::<f64>()
            .map(|v| v.to_bits() == 绝对值.to_bits())
            .unwrap_or(false);
        if 同 {
            let (尾, 指) = match 文.split_once('e') {
                Some(对) => 对,
                None => break,
            };
            let mut 数字: String = 尾.chars().filter(|c| *c != '.').collect();
            let 指数: i32 = 指.parse().unwrap_or(0);
            while 数字.len() > 1 && 数字.ends_with('0') {
                数字.pop();
            }
            return (数字, 指数);
        }
    }
    let 文 = format!("{:e}", 绝对值);
    match 文.split_once('e') {
        Some((尾, 指)) => (
            尾.chars().filter(|c| *c != '.').collect(),
            指.parse().unwrap_or(0),
        ),
        None => (String::from("0"), 0),
    }
}

/// 双精度 → 最短的、还能读回来的那串 UTF-16 码元（与 JS 的 String(x) 同形）。
pub fn 数成文(x: f64) -> Vec<u16> {
    if x.is_nan() {
        return "NaN".encode_utf16().collect();
    }
    if x.is_infinite() {
        return (if x < 0.0 { "-Infinity" } else { "Infinity" })
            .encode_utf16()
            .collect();
    }
    if x == 0.0 {
        return "0".encode_utf16().collect();
    }
    let 负 = x < 0.0;
    let 绝对值 = if 负 { -x } else { x };
    let (数字, 指数) = 最短(绝对值);
    let k = 数字.len() as i32;
    let n = 指数 + 1;
    let 体 = if k <= n && n <= 21 {
        let mut s = 数字.clone();
        s.extend(std::iter::repeat('0').take((n - k) as usize));
        s
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &数字[..n as usize], &数字[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{}", "0".repeat((-n) as usize), 数字)
    } else {
        let e = n - 1;
        let 号 = if e >= 0 { "+" } else { "-" };
        let 幅 = e.abs();
        if k == 1 {
            format!("{}e{}{}", 数字, 号, 幅)
        } else {
            format!("{}.{}e{}{}", &数字[..1], &数字[1..], 号, 幅)
        }
    };
    let 文 = if 负 { format!("-{}", 体) } else { 体 };
    文.encode_utf16().collect()
}

fn 文合法(文: &str) -> bool {
    let b = 文.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let mut 数位 = 0;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
        数位 += 1;
    }
    if i < b.len() && b[i] == b'.' {
        i += 1;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
            数位 += 1;
        }
    }
    if 数位 == 0 {
        return false;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        let mut 指位 = 0;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
            指位 += 1;
        }
        if 指位 == 0 {
            return false;
        }
    }
    i == b.len()
}

/// UTF-16 码元 → 双精度。文法之外、或者读不成数，交回 None。
pub fn 文本成数(单元: &[u16]) -> Option<f64> {
    let 原 = String::from_utf16_lossy(单元);
    let 净 = 原.trim_matches(js_空白);
    if !文合法(净) {
        return None;
    }
    净.parse::<f64>().ok()
}
