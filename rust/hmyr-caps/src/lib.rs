//! 能力层（Rust 那一侧的八组）：与 src/capabilities.mjs 和 caps/caps.h 同一张契约。
//!
//! 三条规矩照 caps：声明是能力自己说的；错误编号不在这一层编；形状可以不同，行为要相同。
//! 这里只做桌面实现（std）。Unicode 的算法借 hmyr-host 的 unicode 模块（同一份 UCD 表）。

use std::io::{IsTerminal, Read};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const 类表: &[(&str, &[(&str, &str)])] = &[
    ("io.file.read_write", &[("file", "read"), ("file", "write")]),
    ("io.file.exists", &[("file", "exists")]),
    ("io.file.directories", &[("file", "ensureDir"), ("file", "listDir"), ("file", "isDir")]),
    ("process.spawn", &[("process", "exec")]),
    ("process.argv", &[("process", "argv")]),
    ("process.directory", &[("process", "chdir")]),
    ("time.wall_clock", &[("time", "now")]),
    ("time.sleep", &[("time", "sleep")]),
    ("env.locations", &[("env", "home"), ("env", "temp")]),
    ("env.variables", &[("env", "get")]),
    ("path.manipulate", &[("path", "join")]),
    ("terminal.size", &[("terminal", "size")]),
    ("terminal.escape", &[("terminal", "escape")]),
    ("terminal.raw_input", &[("terminal", "setRaw")]),
    ("terminal.read", &[("terminal", "readSync")]),
    ("text.unicode.normalize", &[("unicode", "normalize")]),
    ("text.unicode.properties", &[("unicode", "isLetter")]),
    ("text.unicode.case", &[("unicode", "upper"), ("unicode", "lower")]),
    ("thread.spawn", &[("thread", "spawn")]),
];

pub trait 文件能力 {
    fn 声明(&self) -> &'static [&'static str];
    fn 读(&self, 路径: &str) -> Option<Vec<u8>>;
    fn 在(&self, 路径: &str) -> bool;
    fn 是目录(&self, 路径: &str) -> bool;
    fn 确保目录(&self, 路径: &str) -> bool;
    fn 写字节(&self, 路径: &str, 字节: &[u8]) -> Option<usize>;
    fn 写文(&self, 路径: &str, 文: &str) -> Option<usize>;
    fn 列目录(&self, 路径: &str) -> Option<Vec<String>>;
    fn 删(&self, 路径: &str) -> bool;
    fn 按行读(&self, 路径: &str, 起点: i64) -> Option<(String, i64)>;
    fn 整份按行(&self, 路径: &str) -> Option<Vec<String>>;
}

pub trait 环境能力 {
    fn 声明(&self) -> &'static [&'static str];
    fn 家(&self) -> Option<String>;
    fn 临时(&self) -> Option<String>;
    fn 取(&self, 名: &str) -> Option<String>;
    fn 平台(&self) -> &'static str;
    fn 码页(&self) -> String {
        "utf8".to_string()
    }
}

pub trait 时间能力 {
    fn 声明(&self) -> &'static [&'static str];
    fn 现在(&self) -> f64;
    fn 睡(&self, 毫秒: u64) -> u64;
}

pub trait 路径能力 {
    fn 声明(&self) -> &'static [&'static str];
    fn 拼(&self, 段: &[&str]) -> String;
    fn 解析(&self, 基: &str, 相对: &str) -> String;
    fn 目录名(&self, 路径: &str) -> String;
    fn 基底名(&self, 路径: &str) -> String;
    fn 绝对(&self, 路径: &str) -> bool;
}

pub trait 终端能力 {
    fn 声明(&self) -> &'static [&'static str];
    fn 尺寸(&self) -> (u16, u16);
    fn 清屏(&self) -> String;
    fn 逃逸(&self, 体: &str) -> String;
    fn 颜色(&self, 前景: i64, 背景: i64) -> String;
    fn 隐藏(&self) -> String;
    fn 显示(&self) -> String;
    fn 是终端(&self) -> bool;
    fn 设原始(&self, 开: bool) -> bool;
    fn 同步读(&self, 最多: usize) -> Option<Vec<u8>>;
}

pub trait 进程能力 {
    fn 声明(&self) -> &'static [&'static str];
    fn 参数(&self) -> Vec<String>;
    fn 切目录(&self, 路径: &str) -> bool;
    fn 当目录(&self) -> String;
    fn 执行(&self, 程序: &str, 参数: &[&str], 目录: Option<&str>, 超时毫秒: Option<u64>) -> Option<(i32, Vec<u8>, Vec<u8>)>;
}

pub trait 线程能力 {
    fn 声明(&self) -> &'static [&'static str];
    fn 信号(&self) -> Arc<AtomicI32>;
    fn 载(&self, 信号: &AtomicI32) -> i32;
    fn 存(&self, 信号: &AtomicI32, 值: i32);
    fn 等(&self, 信号: &AtomicI32, 毫秒: u64) -> i32;
    fn 启动(&self, 活: Box<dyn FnOnce() + Send + 'static>) -> Option<u64>;
}

pub trait Unicode能力 {
    fn 声明(&self) -> &'static [&'static str];
    fn 归一(&self, s: &str) -> String;
    fn 大写(&self, s: &str) -> String;
    fn 小写(&self, s: &str) -> String;
    fn 是字母(&self, s: &str) -> bool;
    fn 是记号(&self, s: &str) -> bool;
}

fn 文到单元(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

fn 单元到文(u: &[u16]) -> String {
    String::from_utf16_lossy(u)
}

/* ---------- 桌面实现 ---------- */

pub struct 桌面能力 {
    pub 参数册: Vec<String>,
}

impl Default for 桌面能力 {
    fn default() -> Self {
        桌面能力::新()
    }
}

impl 桌面能力 {
    pub fn 新() -> Self {
        桌面能力 { 参数册: std::env::args().collect() }
    }
}

impl 文件能力 for 桌面能力 {
    fn 声明(&self) -> &'static [&'static str] {
        &["io.file.read_write", "io.file.exists", "io.file.directories"]
    }
    fn 读(&self, 路径: &str) -> Option<Vec<u8>> {
        std::fs::read(路径).ok()
    }
    fn 在(&self, 路径: &str) -> bool {
        Path::new(路径).exists()
    }
    fn 是目录(&self, 路径: &str) -> bool {
        Path::new(路径).is_dir()
    }
    fn 确保目录(&self, 路径: &str) -> bool {
        if Path::new(路径).is_dir() {
            return true;
        }
        if Path::new(路径).exists() {
            return false;
        }
        std::fs::create_dir_all(路径).is_ok()
    }
    fn 写字节(&self, 路径: &str, 字节: &[u8]) -> Option<usize> {
        std::fs::write(路径, 字节).ok().map(|_| 字节.len())
    }
    fn 写文(&self, 路径: &str, 文: &str) -> Option<usize> {
        self.写字节(路径, 文.as_bytes())
    }
    fn 列目录(&self, 路径: &str) -> Option<Vec<String>> {
        let 读 = std::fs::read_dir(路径).ok()?;
        let mut 名册: Vec<String> = 读
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        名册.sort();
        Some(名册)
    }
    fn 删(&self, 路径: &str) -> bool {
        let p = Path::new(路径);
        if p.is_dir() {
            std::fs::remove_dir_all(p).is_ok()
        } else {
            std::fs::remove_file(p).is_ok()
        }
    }
    fn 按行读(&self, 路径: &str, 起点: i64) -> Option<(String, i64)> {
        let 全 = std::fs::read(路径).ok()?;
        let 起 = if 起点 < 0 { 0usize } else { 起点 as usize };
        if 起 >= 全.len() {
            return Some((String::new(), -1));
        }
        let 末 = 全[起..].iter().position(|&b| b == b'\n').map(|i| 起 + i).unwrap_or(全.len());
        let mut 行 = String::from_utf8_lossy(&全[起..末]).into_owned();
        if 行.ends_with('\r') {
            行.pop();
        }
        let 下 = if 末 >= 全.len() { -1 } else { (末 + 1) as i64 };
        Some((行, 下))
    }
    fn 整份按行(&self, 路径: &str) -> Option<Vec<String>> {
        let 文 = std::fs::read_to_string(路径).ok()?;
        if 文.is_empty() {
            return Some(Vec::new());
        }
        let mut 行批: Vec<String> = 文.split('\n').map(|s| s.strip_suffix('\r').unwrap_or(s).to_string()).collect();
        if 行批.last().map(|s| s.is_empty()).unwrap_or(false) {
            行批.pop();
        }
        Some(行批)
    }
}

impl 环境能力 for 桌面能力 {
    fn 声明(&self) -> &'static [&'static str] {
        &["env.locations", "env.variables"]
    }
    fn 家(&self) -> Option<String> {
        std::env::var("HOME").ok().or_else(|| std::env::var("USERPROFILE").ok())
    }
    fn 临时(&self) -> Option<String> {
        Some(std::env::temp_dir().to_string_lossy().into_owned())
    }
    fn 取(&self, 名: &str) -> Option<String> {
        std::env::var(名).ok()
    }
    fn 平台(&self) -> &'static str {
        std::env::consts::OS
    }
    fn 码页(&self) -> String {
        if !cfg!(target_os = "windows") {
            return "utf8".to_string();
        }
        if let Ok(o) = std::process::Command::new("cmd").args(["/c", "chcp"]).output() {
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
    }
}

impl 时间能力 for 桌面能力 {
    fn 声明(&self) -> &'static [&'static str] {
        &["time.wall_clock", "time.sleep"]
    }
    fn 现在(&self) -> f64 {
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
    }
    fn 睡(&self, 毫秒: u64) -> u64 {
        let 起 = std::time::Instant::now();
        std::thread::sleep(Duration::from_millis(毫秒));
        起.elapsed().as_millis() as u64
    }
}

impl 路径能力 for 桌面能力 {
    fn 声明(&self) -> &'static [&'static str] {
        &["path.manipulate"]
    }
    fn 拼(&self, 段: &[&str]) -> String {
        let mut b = PathBuf::new();
        for s in 段 {
            b.push(s);
        }
        b.to_string_lossy().into_owned()
    }
    fn 解析(&self, 基: &str, 相对: &str) -> String {
        let p = Path::new(相对);
        if p.is_absolute() {
            p.to_string_lossy().into_owned()
        } else {
            let 基p = if 基.is_empty() { std::env::current_dir().map(|q| q.to_string_lossy().into_owned()).unwrap_or_default() } else { 基.to_string() };
            Path::new(&基p).join(相对).to_string_lossy().into_owned()
        }
    }
    fn 目录名(&self, 路径: &str) -> String {
        Path::new(路径).parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
    }
    fn 基底名(&self, 路径: &str) -> String {
        Path::new(路径).file_name().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
    }
    fn 绝对(&self, 路径: &str) -> bool {
        Path::new(路径).is_absolute()
    }
}

fn 转义(s: &str) -> String {
    format!("\u{1b}[{}", s)
}

impl 终端能力 for 桌面能力 {
    fn 声明(&self) -> &'static [&'static str] {
        &["terminal.size", "terminal.escape"]
    }
    fn 尺寸(&self) -> (u16, u16) {
        (80, 24)
    }
    fn 清屏(&self) -> String {
        "\u{1b}[2J".to_string()
    }
    fn 逃逸(&self, 体: &str) -> String {
        转义(体)
    }
    fn 颜色(&self, 前景: i64, 背景: i64) -> String {
        if 背景 < 0 {
            format!("\u{1b}[38;5;{}m", 前景)
        } else {
            format!("\u{1b}[38;5;{};48;5;{}m", 前景, 背景)
        }
    }
    fn 隐藏(&self) -> String {
        "\u{1b}[?25l".to_string()
    }
    fn 显示(&self) -> String {
        "\u{1b}[?25h".to_string()
    }
    fn 是终端(&self) -> bool {
        std::io::stdin().is_terminal()
    }
    fn 设原始(&self, _开: bool) -> bool {
        false
    }
    fn 同步读(&self, 最多: usize) -> Option<Vec<u8>> {
        let mut 缓冲 = vec![0u8; 最多];
        let n = std::io::stdin().read(&mut 缓冲).ok()?;
        if n == 0 { None } else { 缓冲.truncate(n); Some(缓冲) }
    }
}

impl 进程能力 for 桌面能力 {
    fn 声明(&self) -> &'static [&'static str] {
        &["process.argv", "process.directory"]
    }
    fn 参数(&self) -> Vec<String> {
        self.参数册.clone()
    }
    fn 切目录(&self, 路径: &str) -> bool {
        std::env::set_current_dir(路径).is_ok()
    }
    fn 当目录(&self) -> String {
        std::env::current_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
    }
    fn 执行(&self, 程序: &str, 参数: &[&str], 目录: Option<&str>, _超时毫秒: Option<u64>) -> Option<(i32, Vec<u8>, Vec<u8>)> {
        let mut 命 = Command::new(程序);
        命.args(参数);
        if let Some(d) = 目录 {
            命.current_dir(d);
        }
        let 出 = 命.output().ok()?;
        Some((出.status.code().unwrap_or(-1), 出.stdout, 出.stderr))
    }
}

impl 线程能力 for 桌面能力 {
    fn 声明(&self) -> &'static [&'static str] {
        &[]
    }
    fn 信号(&self) -> Arc<AtomicI32> {
        Arc::new(AtomicI32::new(0))
    }
    fn 载(&self, 信号: &AtomicI32) -> i32 {
        信号.load(Ordering::SeqCst)
    }
    fn 存(&self, 信号: &AtomicI32, 值: i32) {
        信号.store(值, Ordering::SeqCst);
    }
    fn 等(&self, 信号: &AtomicI32, 毫秒: u64) -> i32 {
        let 止 = std::time::Instant::now() + Duration::from_millis(毫秒);
        loop {
            if 信号.load(Ordering::SeqCst) != 0 {
                return 1;
            }
            if std::time::Instant::now() >= 止 {
                return 0;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }
    fn 启动(&self, 活: Box<dyn FnOnce() + Send + 'static>) -> Option<u64> {
        std::thread::spawn(活);
        Some(1)
    }
}

impl Unicode能力 for 桌面能力 {
    fn 声明(&self) -> &'static [&'static str] {
        &["text.unicode.normalize", "text.unicode.properties", "text.unicode.case"]
    }
    fn 归一(&self, s: &str) -> String {
        单元到文(&hmyr_host::unicode::归一(&文到单元(s)))
    }
    fn 大写(&self, s: &str) -> String {
        单元到文(&hmyr_host::unicode::大写(&文到单元(s)))
    }
    fn 小写(&self, s: &str) -> String {
        单元到文(&hmyr_host::unicode::小写(&文到单元(s)))
    }
    fn 是字母(&self, s: &str) -> bool {
        hmyr_host::unicode::码点们(&文到单元(s)).iter().any(|&c| hmyr_host::unicode::是字母码点(c))
    }
    fn 是记号(&self, s: &str) -> bool {
        hmyr_host::unicode::码点们(&文到单元(s)).iter().any(|&c| hmyr_host::unicode::是记号码点(c))
    }
}

/* ---------- 报告 ---------- */

pub struct 报告结果 {
    pub 类: Vec<String>,
    pub 缺: Vec<String>,
}

// 一份能力的自述：声明 + 成员表。报告只读这两样，不从有没有某个函数去猜。
pub fn 报告(声明: &[&str], 成员: &[(&str, &str)]) -> 报告结果 {
    let mut 类 = Vec::new();
    let mut 缺 = Vec::new();
    for 名 in 声明 {
        match 类表.iter().find(|(k, _)| k == 名) {
            Some((_, 需)) => {
                if 需.iter().all(|(组, 员)| 成员.contains(&(组, 员))) {
                    类.push((*名).to_string());
                } else {
                    缺.push((*名).to_string());
                }
            }
            None => 缺.push(format!("{}（没有这样一类）", 名)),
        }
    }
    报告结果 { 类, 缺 }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn 临时目录() -> PathBuf {
        let 基 = std::env::var("HMYR_TEST_TMP").map(PathBuf::from).unwrap_or_else(|_| std::env::current_dir().unwrap().join("target").join("caps-test"));
        let 目录 = 基.join(format!("{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&目录);
        std::fs::create_dir_all(&目录).unwrap();
        目录
    }

    #[test]
    fn 文件读写与目录() {
        let 能力 = 桌面能力::新();
        let 目录 = 临时目录();
        let p = 目录.join("a.txt");
        let ps = p.to_string_lossy().into_owned();
        assert_eq!(能力.写文(&ps, "hello\nworld\n"), Some(12));
        assert!(能力.在(&ps));
        assert_eq!(能力.读(&ps), Some(b"hello\nworld\n".to_vec()));
        assert_eq!(能力.按行读(&ps, 0), Some(("hello".to_string(), 6)));
        assert_eq!(能力.按行读(&ps, 6), Some(("world".to_string(), 12)));
        assert_eq!(能力.按行读(&ps, 12), Some(("".to_string(), -1)));
        assert_eq!(能力.整份按行(&ps), Some(vec!["hello".to_string(), "world".to_string()]));
        let 子 = 目录.join("x").join("y");
        assert!(能力.确保目录(&子.to_string_lossy()));
        assert!(能力.确保目录(&子.to_string_lossy()));
        assert!(能力.是目录(&子.to_string_lossy()));
        let 名册 = 能力.列目录(&目录.to_string_lossy()).unwrap();
        assert!(名册.contains(&"a.txt".to_string()));
        assert!(能力.删(&ps));
        assert!(!能力.在(&ps));
        let _ = std::fs::remove_dir_all(&目录);
    }

    #[test]
    fn 环境时间路径与终端() {
        let 能力 = 桌面能力::新();
        assert!(能力.家().is_some());
        assert!(!能力.平台().is_empty());
        let t = 能力.现在();
        assert!(t > 0.0);
        assert!(能力.睡(5) >= 4);
        assert!(!能力.拼(&["a", "b"]).is_empty());
        assert!(能力.拼(&["a", "b"]).contains("b"));
        assert_eq!(能力.隐藏(), "\u{1b}[?25l");
        assert_eq!(能力.清屏(), "\u{1b}[2J");
        assert_eq!(能力.逃逸("2J"), "\u{1b}[2J");
    }

    #[test]
    fn unicode五格() {
        let 能力 = 桌面能力::新();
        assert_eq!(能力.大写("straße"), "STRASSE");
        assert_eq!(能力.小写("ΑΣ"), "ας");
        assert_eq!(能力.归一("e\u{301}"), "\u{e9}");
        assert!(能力.是字母("中"));
        assert!(!能力.是字母("1"));
        assert!(能力.是记号("\u{301}"));
    }

    #[test]
    fn 信号与线程() {
        let 能力 = 桌面能力::新();
        let 信 = 能力.信号();
        assert_eq!(能力.载(&信), 0);
        let 二 = 信.clone();
        能力.启动(Box::new(move || { 二.store(1, Ordering::SeqCst); }));
        assert_eq!(能力.等(&信, 1000), 1);
        能力.存(&信, 2);
        assert_eq!(能力.载(&信), 2);
    }

    #[test]
    fn 报告读声明不猜成员() {
        let 声明 = ["io.file.read_write", "time.sleep", "io.file.directories"];
        let 成员 = [("file", "read"), ("file", "write"), ("time", "sleep"), ("file", "ensureDir"), ("file", "listDir"), ("file", "isDir")];
        let r = 报告(&声明, &成员);
        assert_eq!(r.类, vec!["io.file.read_write", "time.sleep", "io.file.directories"]);
        assert!(r.缺.is_empty());
        let 空 = 报告(&[], &成员);
        assert!(空.类.is_empty());
        let 缺一名 = 报告(&声明, &[("file", "read"), ("file", "write"), ("time", "sleep")]);
        assert_eq!(缺一名.缺, vec!["io.file.directories"]);
        let 不认识 = 报告(&["x.y"], &[]);
        assert!(不认识.缺[0].contains("没有这样一类"));
    }

    #[test]
    fn 桌面声明全在类表里() {
        let 能力 = 桌面能力::新();
        let mut 声明: Vec<&str> = Vec::new();
        声明.extend_from_slice(文件能力::声明(&能力));
        声明.extend_from_slice(环境能力::声明(&能力));
        声明.extend_from_slice(时间能力::声明(&能力));
        声明.extend_from_slice(路径能力::声明(&能力));
        声明.extend_from_slice(终端能力::声明(&能力));
        声明.extend_from_slice(进程能力::声明(&能力));
        声明.extend_from_slice(Unicode能力::声明(&能力));
        声明.extend_from_slice(线程能力::声明(&能力));
        for s in &声明 {
            assert!(类表.iter().any(|(k, _)| *k == *s), "类表里没有 {}", s);
        }
    }
}
