//! 世界内置（原生那一侧）：print、文件、环境、时间、终端、输入、locale、进程。
//!
//! 这些是 hmyr-host 里的「世界」那一半，语义照 src/vm-builtins.mjs。
//! wasm32 上不编译（lib.rs 里按 cfg 挡掉），于是 wasm 导出保持原样。
//! 等 hmyr-cli 把 hmyr-caps 的对象递进来之后，这一份可以换成 trait 注入。

#![allow(non_upper_case_globals)]
use super::*;
use std::io::{Read, Write};
use std::sync::{Mutex, OnceLock};

static 给定参数: OnceLock<Mutex<Vec<String>>> = OnceLock::new();
static 当前locale: Mutex<String> = Mutex::new(String::new());
static 键队列: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub fn 设参数(v: Vec<String>) {
    let _ = 给定参数.set(Mutex::new(v));
}

fn 取参数() -> Vec<String> {
    if let Some(m) = 给定参数.get() {
        if let Ok(g) = m.lock() {
            return g.clone();
        }
    }
    std::env::args().collect()
}

fn 字(机: &mut 机, v: 值) -> String {
    String::from_utf16_lossy(&成串(机, v))
}

fn 新串(机: &mut 机, s: &str) -> 值 {
    值::串(机.堆.放(堆对象::串(s.encode_utf16().collect())))
}

fn 新元组(机: &mut 机, 项: Vec<值>) -> 值 {
    值::元组(机.堆.放(堆对象::元组(项)))
}

fn 新记录(机: &mut 机, 字们: Vec<(Vec<u16>, 值)>) -> 值 {
    值::记录(机.堆.放(堆对象::记录(字们)))
}

fn 取串实参(机: &mut 机, 实参: &[值], i: usize) -> String {
    match 实参.get(i) {
        Some(v) => 字(机, *v),
        None => String::new(),
    }
}

fn 家目录() -> String {
    std::env::var("HOME").ok().or_else(|| std::env::var("USERPROFILE").ok()).unwrap_or_default()
}

fn 码页() -> String {
    if cfg!(target_os = "windows") {
        let r = std::process::Command::new("cmd").args(["/c", "chcp"]).output();
        if let Ok(o) = r {
            let s = String::from_utf8_lossy(&o.stdout).into_owned();
            let mut 数 = String::new();
            for c in s.chars() {
                if c.is_ascii_digit() {
                    数.push(c);
                } else if 数.len() >= 3 {
                    break;
                } else if !数.is_empty() {
                    数.clear();
                }
            }
            if 数.len() >= 3 {
                return 数;
            }
        }
        "unknown".to_string()
    } else {
        "utf8".to_string()
    }
}

fn 目录号() -> String {
    std::env::var("HMYR_TMP").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| std::env::temp_dir().to_string_lossy().into_owned())
}

pub fn 世界内置(机: &mut 机, 名: &str, 实参: &[值]) -> Option<Result<值, i32>> {
    Some(match 名 {
        "print" | "print_err" => {
            let mut 文 = Vec::new();
            for v in 实参 {
                文.extend(成串(机, *v));
            }
            let s = String::from_utf16_lossy(&文);
            if 名 == "print" {
                let _ = std::io::stdout().write_all(s.as_bytes());
                let _ = std::io::stdout().flush();
            } else {
                let _ = std::io::stderr().write_all(s.as_bytes());
                let _ = std::io::stderr().flush();
            }
            Ok(值::空)
        }
        "argv" => {
            let 参 = 取参数();
            let mut 项 = Vec::with_capacity(参.len());
            for s in 参 {
                let h = 机.堆.放(堆对象::串(键串(&s)));
                项.push(值::串(h));
            }
            let h = 机.堆.放(堆对象::元组(项));
            Ok(值::元组(h))
        }
        "cwd" => {
            let s = std::env::current_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
            Ok(新串(机, &s))
        }
        "chdir" => {
            let 目标 = 取串实参(机, 实参, 0);
            if std::env::set_current_dir(&目标).is_err() {
                return Some(Err(错_内置));
            }
            let s = std::env::current_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
            Ok(新串(机, &s))
        }
        "home_dir" => Ok(新串(机, &家目录())),
        "temp_path" => {
            let 目录 = 目录号();
            let _ = std::fs::create_dir_all(&目录);
            let 名s = 取串实参(机, 实参, 0);
            let p = std::path::Path::new(&目录).join(format!("hmyr-{}", 名s));
            Ok(新串(机, &p.to_string_lossy()))
        }
        "repo_path" => {
            let 根 = std::env::current_dir().unwrap_or_default();
            let 相对 = 取串实参(机, 实参, 0);
            let p = 根.join(相对);
            Ok(新串(机, &p.to_string_lossy()))
        }
        "python_path" => {
            let v = std::env::var("HMYR_PYTHON").ok().unwrap_or_else(|| "python".to_string());
            Ok(新串(机, &v))
        }
        "file_exists" => {
            let p = 取串实参(机, 实参, 0);
            Ok(值::布尔(std::path::Path::new(&p).exists()))
        }
        "is_dir" => {
            let p = 取串实参(机, 实参, 0);
            Ok(值::布尔(std::path::Path::new(&p).is_dir()))
        }
        "read_text" => {
            let p = 取串实参(机, 实参, 0);
            match std::fs::read(&p) {
                Ok(b) => {
                    let s = String::from_utf8_lossy(&b).into_owned();
                    Ok(新串(机, &s))
                }
                Err(_) => Err(错_内置),
            }
        }
        "write_text" => {
            let p = 取串实参(机, 实参, 0);
            let 文 = 取串实参(机, 实参, 1);
            match std::fs::write(&p, 文.as_bytes()) {
                Ok(_) => Ok(值::数(文.len() as f64)),
                Err(_) => Err(错_内置),
            }
        }
        "read_bytes" => {
            let p = 取串实参(机, 实参, 0);
            match std::fs::read(&p) {
                Ok(b) => {
                    let mut 项 = Vec::with_capacity(b.len());
                    for q in b {
                        项.push(值::数(q as f64));
                    }
                    let h = 机.堆.放(堆对象::元组(项));
                    Ok(值::元组(h))
                }
                Err(_) => Err(错_内置),
            }
        }
        "write_bytes" => {
            let p = 取串实参(机, 实参, 0);
            let 项 = 聚合项(机, 实参[1]).unwrap_or_default();
            let mut 字节: Vec<u8> = Vec::new();
            for x in 项 {
                match x {
                    值::元组(_) | 值::数组(_) => {
                        if let Some(内) = 聚合项(机, x) {
                            for y in 内 {
                                if let Some(n) = 取数(y) {
                                    字节.push((到i32(n) & 0xFF) as u8);
                                }
                            }
                        }
                    }
                    _ => {
                        if let Some(n) = 取数(x) {
                            字节.push((到i32(n) & 0xFF) as u8);
                        }
                    }
                }
            }
            match std::fs::write(&p, &字节) {
                Ok(_) => Ok(值::数(字节.len() as f64)),
                Err(_) => Err(错_内置),
            }
        }
        "read_dir" => {
            let p = 取串实参(机, 实参, 0);
            match std::fs::read_dir(&p) {
                Ok(rd) => {
                    let mut 名们: Vec<String> = rd.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
                    名们.sort();
                    let mut 项 = Vec::with_capacity(名们.len());
                    for s in 名们 {
                        let h = 机.堆.放(堆对象::串(键串(&s)));
                        项.push(值::串(h));
                    }
                    let h = 机.堆.放(堆对象::元组(项));
                    Ok(值::元组(h))
                }
                Err(_) => Err(错_内置),
            }
        }
        "read_line" => {
            let p = 取串实参(机, 实参, 0);
            let 起 = match 实参.get(1) {
                Some(v) => 取数(*v).map(|x| x.floor() as i64).unwrap_or(0),
                None => 0,
            };
            let 全 = match std::fs::read(&p) {
                Ok(b) => b,
                Err(_) => return Some(Err(错_内置)),
            };
            let 起 = if 起 < 0 { 0usize } else { 起 as usize };
            let (行, 下) = if 起 >= 全.len() {
                (String::new(), -1i64)
            } else {
                let 末 = 全[起..].iter().position(|&b| b == b'\n').map(|i| 起 + i).unwrap_or(全.len());
                let mut s = String::from_utf8_lossy(&全[起..末]).into_owned();
                if s.ends_with('\r') {
                    s.pop();
                }
                let 下 = if 末 >= 全.len() { -1 } else { (末 + 1) as i64 };
                (s, 下)
            };
            let mut 字们: Vec<(Vec<u16>, 值)> = Vec::new();
            字们.push((键串("行"), 新串(机, &行)));
            字们.push((键串("下一起点"), 值::数(下 as f64)));
            Ok(新记录(机, 字们))
        }
        "read_lines" => {
            let p = 取串实参(机, 实参, 0);
             let 文 = match std::fs::read(&p) {
                Ok(b) => String::from_utf8_lossy(&b).into_owned(),
                Err(_) => return Some(Err(错_内置)),
            };
            let mut 行批: Vec<String> = if 文.is_empty() {
                Vec::new()
            } else {
                let mut v: Vec<String> = 文.split('\n').map(|s| s.strip_suffix('\r').unwrap_or(s).to_string()).collect();
                if v.last().map(|s| s.is_empty()).unwrap_or(false) {
                    v.pop();
                }
                v
            };
            let mut 项 = Vec::with_capacity(行批.len());
            for s in 行批.drain(..) {
                let h = 机.堆.放(堆对象::串(键串(&s)));
                项.push(值::串(h));
            }
            let h = 机.堆.放(堆对象::元组(项));
            Ok(值::元组(h))
        }
        "locale_current" => {
            let s = 当前locale.lock().map(|g| g.clone()).unwrap_or_default();
            Ok(新串(机, &s))
        }
        "locale_set" => {
            let 名s = 取串实参(机, 实参, 0);
            if !["zh-CN.gbk", "zh-CN.utf8", "ja-JP.shift_jis", "en-US.utf8"].contains(&名s.as_str()) {
                return Some(Err(错_内置));
            }
            if let Ok(mut g) = 当前locale.lock() {
                *g = 名s.clone();
            }
            Ok(新串(机, &名s))
        }
        "locale_env" => Ok(新串(机, "")),
        "console_codepage" => Ok(新串(机, &码页())),
        "now_ms" => {
            let t = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs_f64() * 1000.0)
                .unwrap_or(0.0);
            Ok(值::数(t))
        }
        "sleep_ms" => {
            let n = match 实参.get(0) {
                Some(v) => 取数(*v).map(|x| x.floor() as i64).unwrap_or(0),
                None => 0,
            };
            let ms = if n < 0 { 0 } else { n as u64 };
            if ms > 0 {
                std::thread::sleep(std::time::Duration::from_millis(ms));
            }
            Ok(值::数(ms as f64))
        }
        "term_size" => {
            let h = 机.堆.放(堆对象::元组(vec![值::数(24.0), 值::数(80.0)]));
            Ok(值::元组(h))
        }
        "term_clear" => Ok(新串(机, "\u{1b}[2J")),
        "term_hide" => Ok(新串(机, "\u{1b}[?25l")),
        "term_show" => Ok(新串(机, "\u{1b}[?25h")),
        "term_escape" => {
            let 取 = |v: 值| -> i64 {
                match 取数(v) {
                    Some(x) => {
                        let n = x.floor() as i64;
                        if n < 1 { 1 } else { n }
                    }
                    None => 1,
                }
            };
            let a = 实参.get(0).map(|v| 取(*v)).unwrap_or(1);
            let b = 实参.get(1).map(|v| 取(*v)).unwrap_or(1);
            Ok(新串(机, &format!("\u{1b}[{};{}H", a, b)))
        }
        "term_color" => {
            let fg = 实参.get(0).and_then(|v| 取数(*v)).map(|x| x.floor() as i64).unwrap_or(-1);
            let 串 = if fg < 0 {
                "\u{1b}[0m".to_string()
            } else {
                let bg = match 实参.get(1) {
                    Some(v) if !matches!(v, 值::空) => 取数(*v).map(|x| x.floor() as i64).unwrap_or(-1),
                    _ => -1,
                };
                if bg < 0 {
                    format!("\u{1b}[38;5;{}m", fg)
                } else {
                    format!("\u{1b}[38;5;{};48;5;{}m", fg, bg)
                }
            };
            Ok(新串(机, &串))
        }
        "key_push" => {
            let s = 取串实参(机, 实参, 0);
            let n = match 键队列.lock() {
                Ok(mut g) => {
                    g.push(s);
                    g.len()
                }
                Err(_) => 0,
            };
            Ok(值::数(n as f64))
        }
        "key_available" => {
            let b = 键队列.lock().map(|g| !g.is_empty()).unwrap_or(false);
            Ok(值::布尔(b))
        }
        "key_read" => {
            let s = match 键队列.lock() {
                Ok(mut g) => {
                    if g.is_empty() {
                        String::new()
                    } else {
                        g.remove(0)
                    }
                }
                Err(_) => String::new(),
            };
            Ok(新串(机, &s))
        }
        "key_start" => Ok(值::布尔(false)),
        "read_stdin_bytes" => {
            let n = 实参.get(0).and_then(|v| 取数(*v)).map(|x| x.floor() as i64).unwrap_or(0);
            let 要 = if n < 0 { 0 } else { n as usize };
            let mut 字节: Vec<u8> = Vec::new();
            let mut stdin = std::io::stdin();
            let mut 缓 = [0u8; 256];
            while 字节.len() < 要 {
                let 余 = 要 - 字节.len();
                let 读 = match stdin.read(&mut 缓[..余.min(256)]) {
                    Ok(0) => break,
                    Ok(n) => n,
                    Err(_) => break,
                };
                字节.extend_from_slice(&缓[..读]);
            }
            let 结束 = 字节.len() < 要;
            let mut 项 = Vec::with_capacity(字节.len());
            for b in 字节 {
                项.push(值::数(b as f64));
            }
            let 字节值 = 新元组(机, 项);
            let mut 字们: Vec<(Vec<u16>, 值)> = Vec::new();
            字们.push((键串("字节串"), 字节值));
            字们.push((键串("结束"), 值::布尔(结束)));
            Ok(新记录(机, 字们))
        }
        "read_stdin_line" => {
            let mut 字节: Vec<u8> = Vec::new();
            let mut 结束 = false;
            let mut stdin = std::io::stdin();
            loop {
                let mut 一 = [0u8; 1];
                match stdin.read(&mut 一) {
                    Ok(0) => {
                        结束 = true;
                        break;
                    }
                    Ok(_) => {
                        if 一[0] == b'\n' {
                            break;
                        }
                        字节.push(一[0]);
                    }
                    Err(_) => {
                        结束 = true;
                        break;
                    }
                }
            }
            if 字节.last() == Some(&b'\r') {
                字节.pop();
            }
            let 行 = String::from_utf8_lossy(&字节).into_owned();
            let mut 字们: Vec<(Vec<u16>, 值)> = Vec::new();
            字们.push((键串("行"), 新串(机, &行)));
            字们.push((键串("结束"), 值::布尔(结束)));
            Ok(新记录(机, 字们))
        }
        "thr_spawn" => {
            // Rust 这一侧还没有源码解释器来跑 worker 的源脚本，于是线程起不来：
            // 交回 -1（一个无效句柄），与 JS 那里 spawn 失败同一个选择。
            Ok(值::数(-1.0))
        }
        "thr_join" | "thr_cancel" => Err(错_内置),
        "thr_count" => Ok(值::数(0.0)),
        "run_program" => {
            let 命令 = 取串实参(机, 实参, 0);
            if 命令.is_empty() {
                return Some(Err(错_内置));
            }
            let 参们: Vec<String> = match 实参.get(1) {
                Some(v) => 聚合项(机, *v).unwrap_or_default().iter().map(|x| 字(机, *x)).collect(),
                None => Vec::new(),
            };
            let 出 = std::process::Command::new(&命令).args(&参们).output();
            let (码, out, err, 结错) = match 出 {
                Ok(o) => (
                    o.status.code().unwrap_or(-1) as f64,
                    String::from_utf8_lossy(&o.stdout).into_owned(),
                    String::from_utf8_lossy(&o.stderr).into_owned(),
                    值::空,
                ),
                Err(e) => (-1.0, String::new(), String::new(), 新串(机, &format!("{}", e))),
            };
            let 去尾 = |s: &str| -> String { s.trim_end_matches(|c: char| c == ' ' || c == '\t' || c == '\r' || c == '\n').to_string() };
            let mut 字们: Vec<(Vec<u16>, 值)> = Vec::new();
            字们.push((键串("code"), 值::数(码)));
            字们.push((键串("stdout"), 新串(机, &去尾(&out))));
            字们.push((键串("stderr"), 新串(机, &去尾(&err))));
            字们.push((键串("timedOut"), 值::布尔(false)));
            字们.push((键串("error"), 结错));
            Ok(新记录(机, 字们))
        }
        _ => return None,
    })
}
