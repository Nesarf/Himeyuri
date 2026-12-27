//! 世界内置（原生那一侧）：print、文件、环境、时间、终端、输入、locale、进程。
//!
//! 世界操作全部走注入的 世界 trait 对象（hmyr-cli 用 hmyr-caps 的桌面能力实现它）；
//! 纯串与队列那几格（term_clear/escape/color、locale_*、key_*）留在这里。
//! wasm32 上不编译（lib.rs 里按 cfg 挡掉），于是 wasm 导出保持原样。

#![allow(non_upper_case_globals)]
use super::*;
use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

static 当前locale: Mutex<String> = Mutex::new(String::new());
static 键队列: Mutex<Vec<String>> = Mutex::new(Vec::new());

// 自举编译器（self/compile.hmoca 编成的 .hmyrb）由 hmyr-cli 在启动时交进来。
static 编译器字节: OnceLock<&'static [u8]> = OnceLock::new();

pub fn 设编译器(字节: &'static [u8]) {
    let _ = 编译器字节.set(字节);
}

struct 线程完成 {
    完成: Arc<(Mutex<Option<String>>, Condvar)>,
}

static 线程表: OnceLock<Mutex<HashMap<i64, Arc<线程完成>>>> = OnceLock::new();
static 下号: AtomicI64 = AtomicI64::new(1);

fn 线程册() -> &'static Mutex<HashMap<i64, Arc<线程完成>>> {
    线程表.get_or_init(|| Mutex::new(HashMap::new()))
}

// 源码 → .hmyrb 字节（在调用线程里编译，结果交给 worker / 命令行）。
pub fn 编译源码文本(源: &str, 世界: Arc<dyn 世界>) -> Option<Vec<u8>> {
    let 编 = 编译器字节.get()?;
    let (st, 果) = hmyrb::跑hmyrb出值带参(
        编,
        "编源码",
        Some(世界),
        &[字面值::串(键串(源)), 字面值::数(0.0)],
    );
    if st != 0 {
        return None;
    }
    hmyrb::写hmyrb(&果).ok()
}

// 从一行源码里认出 引入/import 的相对路径（引号内那一段）。
fn 引入路径(行: &str) -> Option<String> {
    let 行 = 行.trim();
    let 余 = if let Some(r) = 行.strip_prefix("引入") {
        r
    } else if let Some(r) = 行.strip_prefix("import") {
        r
    } else {
        return None;
    };
    let 余 = 余.trim_start();
    let 引 = 余.chars().next()?;
    if 引 != '"' && 引 != '\'' {
        return None;
    }
    let 闭 = if 引 == '"' { '"' } else { '\'' };
    let 内 = &余[引.len_utf8()..];
    let 尾 = 内.find(闭)?;
    Some(内[..尾].to_string())
}

// 递归收集 入口文件 的 引入 链：依赖在前，入口在后（同 src/loader.mjs 的顺序）。
fn 收集源(路径: &std::path::Path, 世: &dyn 世界, 已访: &mut Vec<std::path::PathBuf>, 出: &mut String) -> bool {
    let 规范 = match std::fs::canonicalize(路径) {
        Ok(p) => p,
        Err(_) => 路径.to_path_buf(),
    };
    if 已访.iter().any(|p| p == &规范) {
        return false; // 环：照 loader 的规矩报错，不递归。
    }
    已访.push(规范);
    let 字节 = match 世.读(&路径.to_string_lossy()) {
        Some(b) => b,
        None => return false,
    };
    let 文 = String::from_utf8_lossy(&字节).into_owned();
    let 目录 = 路径.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    for 行 in 文.split('\n') {
        if let Some(相对) = 引入路径(行) {
            let 子 = 目录.join(&相对);
            if !收集源(&子, 世, 已访, 出) {
                return false;
            }
        }
    }
    出.push_str(&文);
    if !出.ends_with('\n') {
        出.push('\n');
    }
    true
}

// 源码入口：入口路径 → 拼好的源码 → .hmyrb 字节。读文件与编译都走同一 世界。
pub fn 编译入口文件(路径: &str, 世界: Arc<dyn 世界>) -> Option<Vec<u8>> {
    let mut 源 = String::new();
    let mut 已访 = Vec::new();
    if !收集源(std::path::Path::new(路径), &*世界, &mut 已访, &mut 源) {
        return None;
    }
    编译源码文本(&源, 世界)
}

fn 字面到文(v: &字面值) -> String {
    match v {
        字面值::数(n) => 数到文(*n),
        字面值::串(s) => String::from_utf16_lossy(s),
        字面值::布尔(b) => if *b { "true".to_string() } else { "false".to_string() },
        字面值::空 => "null".to_string(),
        _ => String::new(),
    }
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

fn 取世界(机: &机) -> Option<Arc<dyn 世界>> {
    机.世界.clone()
}

pub(crate) fn 世界内置(机: &mut 机, 名: &str, 实参: &[值]) -> Option<Result<值, i32>> {
    Some(match 名 {
        "print" | "print_err" => {
            let w = 取世界(机)?;
            let mut 文 = Vec::new();
            for v in 实参 {
                文.extend(成串(机, *v));
            }
            let s = String::from_utf16_lossy(&文);
            w.打印(&s, 名 == "print_err");
            Ok(值::空)
        }
        "argv" => {
            let w = 取世界(机)?;
            let 参 = w.参数();
            let mut 项 = Vec::with_capacity(参.len());
            for s in 参 {
                let h = 机.堆.放(堆对象::串(键串(&s)));
                项.push(值::串(h));
            }
            let h = 机.堆.放(堆对象::元组(项));
            Ok(值::元组(h))
        }
        "cwd" => {
            let w = 取世界(机)?;
            let s = w.当目录();
            Ok(新串(机, &s))
        }
        "chdir" => {
            let w = 取世界(机)?;
            let 目标 = 取串实参(机, 实参, 0);
            if !w.切目录(&目标) {
                return Some(Err(错_内置));
            }
            let s = w.当目录();
            Ok(新串(机, &s))
        }
        "home_dir" => {
            let w = 取世界(机)?;
            let s = w.家目录();
            Ok(新串(机, &s))
        }
        "temp_path" => {
            let w = 取世界(机)?;
            let 目录 = w.取环境("HMYR_TMP").filter(|s| !s.is_empty()).unwrap_or_else(|| w.临时目录());
            let _ = w.确保目录(&目录);
            let 名s = 取串实参(机, 实参, 0);
            let p = std::path::Path::new(&目录).join(format!("hmyr-{}", 名s));
            Ok(新串(机, &p.to_string_lossy()))
        }
        "repo_path" => {
            let w = 取世界(机)?;
            let 根 = w.当目录();
            let 相对 = 取串实参(机, 实参, 0);
            let p = std::path::Path::new(&根).join(相对);
            Ok(新串(机, &p.to_string_lossy()))
        }
        "python_path" => {
            let w = 取世界(机)?;
            let v = w.取环境("HMYR_PYTHON").unwrap_or_else(|| "python".to_string());
            Ok(新串(机, &v))
        }
        "file_exists" => {
            let w = 取世界(机)?;
            let p = 取串实参(机, 实参, 0);
            Ok(值::布尔(w.在(&p)))
        }
        "is_dir" => {
            let w = 取世界(机)?;
            let p = 取串实参(机, 实参, 0);
            Ok(值::布尔(w.是目录(&p)))
        }
        "read_text" => {
            let w = 取世界(机)?;
            let p = 取串实参(机, 实参, 0);
            match w.读(&p) {
                Some(b) => {
                    let s = String::from_utf8_lossy(&b).into_owned();
                    Ok(新串(机, &s))
                }
                None => Err(错_内置),
            }
        }
        "write_text" => {
            let w = 取世界(机)?;
            let p = 取串实参(机, 实参, 0);
            let 文 = 取串实参(机, 实参, 1);
            match w.写字节(&p, 文.as_bytes()) {
                Some(n) => Ok(值::数(n as f64)),
                None => Err(错_内置),
            }
        }
        "read_bytes" => {
            let w = 取世界(机)?;
            let p = 取串实参(机, 实参, 0);
            match w.读(&p) {
                Some(b) => {
                    let mut 项 = Vec::with_capacity(b.len());
                    for q in b {
                        项.push(值::数(q as f64));
                    }
                    let h = 机.堆.放(堆对象::元组(项));
                    Ok(值::元组(h))
                }
                None => Err(错_内置),
            }
        }
        "write_bytes" => {
            let w = 取世界(机)?;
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
            match w.写字节(&p, &字节) {
                Some(n) => Ok(值::数(n as f64)),
                None => Err(错_内置),
            }
        }
        "read_dir" => {
            let w = 取世界(机)?;
            let p = 取串实参(机, 实参, 0);
            match w.列目录(&p) {
                Some(mut 名们) => {
                    名们.sort();
                    let mut 项 = Vec::with_capacity(名们.len());
                    for s in 名们 {
                        let h = 机.堆.放(堆对象::串(键串(&s)));
                        项.push(值::串(h));
                    }
                    let h = 机.堆.放(堆对象::元组(项));
                    Ok(值::元组(h))
                }
                None => Err(错_内置),
            }
        }
        "read_line" => {
            let w = 取世界(机)?;
            let p = 取串实参(机, 实参, 0);
            let 起 = match 实参.get(1) {
                Some(v) => 取数(*v).map(|x| x.floor() as i64).unwrap_or(0),
                None => 0,
            };
            match w.按行读(&p, 起) {
                Some((行, 下)) => {
                    let mut 字们: Vec<(Vec<u16>, 值)> = Vec::new();
                    字们.push((键串("行"), 新串(机, &行)));
                    字们.push((键串("下一起点"), 值::数(下 as f64)));
                    Ok(新记录(机, 字们))
                }
                None => Err(错_内置),
            }
        }
        "read_lines" => {
            let w = 取世界(机)?;
            let p = 取串实参(机, 实参, 0);
            match w.整份按行(&p) {
                Some(行批) => {
                    let mut 项 = Vec::with_capacity(行批.len());
                    for s in 行批 {
                        let h = 机.堆.放(堆对象::串(键串(&s)));
                        项.push(值::串(h));
                    }
                    let h = 机.堆.放(堆对象::元组(项));
                    Ok(值::元组(h))
                }
                None => Err(错_内置),
            }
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
        "console_codepage" => {
            let w = 取世界(机)?;
            let s = w.码页();
            Ok(新串(机, &s))
        }
        "now_ms" => {
            let w = 取世界(机)?;
            Ok(值::数(w.现在毫秒()))
        }
        "sleep_ms" => {
            let w = 取世界(机)?;
            let n = match 实参.get(0) {
                Some(v) => 取数(*v).map(|x| x.floor() as i64).unwrap_or(0),
                None => 0,
            };
            let ms = if n < 0 { 0 } else { n as u64 };
            if ms > 0 {
                w.睡(ms);
            }
            Ok(值::数(ms as f64))
        }
        "term_size" => {
            let w = 取世界(机)?;
            let (行, 列) = w.终端尺寸();
            let h = 机.堆.放(堆对象::元组(vec![值::数(行 as f64), 值::数(列 as f64)]));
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
            let w = 取世界(机)?;
            let n = 实参.get(0).and_then(|v| 取数(*v)).map(|x| x.floor() as i64).unwrap_or(0);
            let 要 = if n < 0 { 0 } else { n as usize };
            let mut 字节: Vec<u8> = Vec::new();
            while 字节.len() < 要 {
                let 余 = 要 - 字节.len();
                match w.终端读(余) {
                    Some(b) if !b.is_empty() => 字节.extend(b),
                    _ => break,
                }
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
            let w = 取世界(机)?;
            let mut 字节: Vec<u8> = Vec::new();
            let mut 结束 = false;
            loop {
                match w.终端读(1) {
                    Some(b) if !b.is_empty() => {
                        if b[0] == b'\n' {
                            break;
                        }
                        字节.push(b[0]);
                    }
                    _ => {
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
            // 一个 worker 一个线程：先用自举编译器把源脚本编成 .hmyrb，再在子线程里
            // 开一台独立虚拟机跑入口。结果经 句柄 交给 thr_join（失败交空串，同 JS）。
            let w = 取世界(机)?;
            let 源 = 取串实参(机, 实参, 0);
            let 入口 = 取串实参(机, 实参, 1);
            let id = 下号.fetch_add(1, Ordering::SeqCst);
            let 完成对: Arc<(Mutex<Option<String>>, Condvar)> = Arc::new((Mutex::new(None), Condvar::new()));
            let 编译后 = 编译源码文本(&源, w.clone());
            let 字节 = match 编译后 {
                Some(b) => b,
                None => {
                    // 编译失败：线程照 JS 的语义算一个失败的 worker（join 得空串）。
                    if let Ok(mut g) = 完成对.0.lock() {
                        *g = Some(String::new());
                    }
                    if let Ok(mut m) = 线程册().lock() {
                        m.insert(id, Arc::new(线程完成 { 完成: 完成对 }));
                    }
                    return Some(Ok(值::数(id as f64)));
                }
            };
            if hmyrb::读hmyrb(&字节, &入口).is_err() {
                if let Ok(mut g) = 完成对.0.lock() {
                    *g = Some(String::new());
                }
                if let Ok(mut m) = 线程册().lock() {
                    m.insert(id, Arc::new(线程完成 { 完成: 完成对 }));
                }
                return Some(Ok(值::数(id as f64)));
            }
            let 完成 = 完成对.clone();
            let 世 = w.clone();
            let 入 = 入口.clone();
            let 起 = w.线程起(Box::new(move || {
                let (st, v) = hmyrb::跑hmyrb出值带参(&字节, &入, Some(世), &[]);
                let 文本 = if st != 0 { String::new() } else { 字面到文(&v) };
                let (锁, 条) = &*完成;
                if let Ok(mut g) = 锁.lock() {
                    *g = Some(文本);
                }
                条.notify_all();
            }));
            if !起 {
                return Some(Ok(值::数(-1.0)));
            }
            if let Ok(mut m) = 线程册().lock() {
                m.insert(id, Arc::new(线程完成 { 完成: 完成对 }));
            }
            Ok(值::数(id as f64))
        }
        "thr_join" => {
            let id = match 实参.get(0) {
                Some(v) => 取数(*v).map(|x| x.floor() as i64).unwrap_or(-1),
                None => -1,
            };
            let 限 = match 实参.get(1) {
                Some(v) => 取数(*v).map(|x| if x < 0.0 { 0.0 } else { x }).unwrap_or(30000.0),
                None => 30000.0,
            };
            let 句 = match 线程册().lock() {
                Ok(g) => g.get(&id).cloned(),
                Err(_) => None,
            };
            let 句 = match 句 {
                Some(x) => x,
                None => return Some(Err(错_内置)),
            };
            let (锁, 条) = &*句.完成;
            let 止 = Instant::now() + Duration::from_millis(限 as u64);
            let mut 值 = match 锁.lock() {
                Ok(g) => g,
                Err(_) => return Some(Err(错_内置)),
            };
            loop {
                if 值.is_some() {
                    break;
                }
                let 现 = Instant::now();
                if 现 >= 止 {
                    return Some(Err(错_内置));
                }
                let 剩 = 止.duration_since(现);
                let 段 = if 剩 < Duration::from_millis(50) { 剩 } else { Duration::from_millis(50) };
                match 条.wait_timeout(值, 段) {
                    Ok((g, _)) => 值 = g,
                    Err(_) => return Some(Err(错_内置)),
                }
            }
            let 文本 = 值.take().unwrap_or_default();
            drop(值);
            if let Ok(mut g) = 线程册().lock() {
                g.remove(&id);
            }
            Ok(新串(机, &文本))
        }
        "thr_cancel" => {
            let id = match 实参.get(0) {
                Some(v) => 取数(*v).map(|x| x.floor() as i64).unwrap_or(-1),
                None => -1,
            };
            let 有 = match 线程册().lock() {
                Ok(mut g) => g.remove(&id).is_some(),
                Err(_) => false,
            };
            if !有 {
                return Some(Err(错_内置));
            }
            Ok(值::数(id as f64))
        }
        "thr_count" => {
            let mut n = 0i64;
            if let Ok(g) = 线程册().lock() {
                for 句 in g.values() {
                    if let Ok(l) = 句.完成.0.lock() {
                        if l.is_none() {
                            n += 1;
                        }
                    }
                }
            }
            Ok(值::数(n as f64))
        }
        "run_program" => {
            let w = 取世界(机)?;
            let 命令 = 取串实参(机, 实参, 0);
            if 命令.is_empty() {
                return Some(Err(错_内置));
            }
            let 参们: Vec<String> = match 实参.get(1) {
                Some(v) => 聚合项(机, *v).unwrap_or_default().iter().map(|x| 字(机, *x)).collect(),
                None => Vec::new(),
            };
            let 出 = w.执行(&命令, &参们);
            let (码, out, err, 结错) = match 出 {
                Some((码, out, err)) => (
                    码 as f64,
                    String::from_utf8_lossy(&out).into_owned(),
                    String::from_utf8_lossy(&err).into_owned(),
                    值::空,
                ),
                None => (-1.0, String::new(), String::new(), 新串(机, "spawn failed")),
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
