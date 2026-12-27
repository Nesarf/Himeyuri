// 启动器：读一份 .hmyrb 字节码文件，跑它的入口函数，把数值结果打在标准输出。
//
// 用法：hmyr-cli <文件.hmyrb> [入口名] [本机程序参数...]
// 入口默认是 main；自举层的入口是 命令行入口。argv 为 ["hmyr"] + 第 3 个参数之后。
// 世界那一侧由 hmyr-caps 的桌面能力经 适配 实现 hmyr_host::世界 注入。
// 成功：标准输出是结果（最短数字文本），退出码 0。
// 失败：标准错误是 "error <码>"，退出码是错码。

use std::sync::Arc;
use hmyr_caps::{文件能力, 进程能力, 环境能力, 时间能力, 终端能力, 线程能力};
use hmyr_host::世界;

struct 适配(hmyr_caps::桌面能力);

impl 世界 for 适配 {
    fn 线程起(&self, 任务: Box<dyn FnOnce() + Send + 'static>) -> bool {
        线程能力::启动(&self.0, 任务).is_some()
    }
    fn 打印(&self, 文: &str, 错: bool) {
        use std::io::Write;
        if 错 {
            let _ = std::io::stderr().write_all(文.as_bytes());
            let _ = std::io::stderr().flush();
        } else {
            let _ = std::io::stdout().write_all(文.as_bytes());
            let _ = std::io::stdout().flush();
        }
    }
    fn 读(&self, 路径: &str) -> Option<Vec<u8>> {
        文件能力::读(&self.0, 路径)
    }
    fn 写字节(&self, 路径: &str, 字节: &[u8]) -> Option<usize> {
        文件能力::写字节(&self.0, 路径, 字节)
    }
    fn 确保目录(&self, 路径: &str) -> bool {
        文件能力::确保目录(&self.0, 路径)
    }
    fn 码页(&self) -> String {
        环境能力::码页(&self.0)
    }
    fn 在(&self, 路径: &str) -> bool {
        文件能力::在(&self.0, 路径)
    }
    fn 是目录(&self, 路径: &str) -> bool {
        文件能力::是目录(&self.0, 路径)
    }
    fn 列目录(&self, 路径: &str) -> Option<Vec<String>> {
        文件能力::列目录(&self.0, 路径)
    }
    fn 按行读(&self, 路径: &str, 起点: i64) -> Option<(String, i64)> {
        文件能力::按行读(&self.0, 路径, 起点)
    }
    fn 整份按行(&self, 路径: &str) -> Option<Vec<String>> {
        文件能力::整份按行(&self.0, 路径)
    }
    fn 参数(&self) -> Vec<String> {
        进程能力::参数(&self.0)
    }
    fn 当目录(&self) -> String {
        进程能力::当目录(&self.0)
    }
    fn 切目录(&self, 路径: &str) -> bool {
        进程能力::切目录(&self.0, 路径)
    }
    fn 家目录(&self) -> String {
        环境能力::家(&self.0).unwrap_or_default()
    }
    fn 临时目录(&self) -> String {
        环境能力::临时(&self.0).unwrap_or_default()
    }
    fn 取环境(&self, 名: &str) -> Option<String> {
        环境能力::取(&self.0, 名)
    }
    fn 平台(&self) -> &str {
        环境能力::平台(&self.0)
    }
    fn 现在毫秒(&self) -> f64 {
        时间能力::现在(&self.0)
    }
    fn 睡(&self, 毫秒: u64) {
        let _ = 时间能力::睡(&self.0, 毫秒);
    }
    fn 终端尺寸(&self) -> (u16, u16) {
        终端能力::尺寸(&self.0)
    }
    fn 终端读(&self, 最多: usize) -> Option<Vec<u8>> {
        终端能力::同步读(&self.0, 最多)
    }
    fn 执行(&self, 命令: &str, 参: &[String]) -> Option<(i32, Vec<u8>, Vec<u8>)> {
        let 引用: Vec<&str> = 参.iter().map(|s| s.as_str()).collect();
        进程能力::执行(&self.0, 命令, &引用, None, None)
    }
}

fn main() {
    let 参数: Vec<String> = std::env::args().collect();
    if 参数.len() < 2 {
        eprintln!("usage: hmyr-cli <file.hmyrb> [entry]");
        std::process::exit(2);
    }
    let 路径 = &参数[1];
    let 入口 = 参数.get(2).map(|s| s.as_str()).unwrap_or("main");
    let 额外: Vec<String> = 参数.iter().skip(3).cloned().collect();
    let mut 桌 = hmyr_caps::桌面能力::新();
    let mut 程参: Vec<String> = vec!["hmyr".to_string()];
    程参.extend(额外);
    桌.参数册 = 程参;
    let 原始 = match std::fs::read(路径) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("error: cannot read {}: {}", 路径, e);
            std::process::exit(2);
        }
    };
    hmyr_host::world::设编译器(include_bytes!("../assets/compile.hmyrb"));
    // 字节码文件以 HMYRB 魔数开头（或 .hmyrb 后缀，坏文件也照旧报编码错）；
    // 其余当源码：经嵌入的自举编译器 (self/compile.hmoca) 编成 .hmyrb 再跑。
    let 是字节码 = 原始.starts_with(b"HMYRB")
        || 路径.ends_with(".hmyrb")
        || 路径.ends_with(".hmyrb".to_uppercase().as_str());
    let 字节 = if 是字节码 {
        原始
    } else {
        let 编译世: Arc<dyn 世界> = Arc::new(适配(hmyr_caps::桌面能力::新()));
        match hmyr_host::world::编译入口文件(路径, 编译世) {
            Some(b) => b,
            None => {
                eprintln!("error 6");
                std::process::exit(6);
            }
        }
    };
    let (码, 值) = hmyr_host::hmyrb::跑hmyrb带世界(&字节, 入口, Some(Arc::new(适配(桌))));
    if 码 == 0 {
        println!("{}", hmyr_host::数到文(值));
    } else {
        eprintln!("error {}", 码);
        std::process::exit(码);
    }
}
