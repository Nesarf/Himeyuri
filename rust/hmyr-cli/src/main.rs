// 启动器：读一份 .hmyrb 字节码文件，跑它的入口函数，把数值结果打在标准输出。
//
// 用法：hmyr-cli <文件.hmyrb> [入口名]
// 入口默认是 main；自举层的入口是 命令行入口。
// 成功：标准输出是结果（最短数字文本），退出码 0。
// 失败：标准错误是 "error <码>"，退出码是错码。

fn main() {
    let 参数: Vec<String> = std::env::args().collect();
    if 参数.len() < 2 {
        eprintln!("usage: hmyr-cli <file.hmyrb> [entry]");
        std::process::exit(2);
    }
    let 路径 = &参数[1];
    let 入口 = 参数.get(2).map(|s| s.as_str()).unwrap_or("main");
    let 额外: Vec<String> = 参数.iter().skip(3).cloned().collect();
    let mut 程参: Vec<String> = vec!["hmyr".to_string()];
    程参.extend(额外);
    hmyr_host::world::设参数(程参);
    let 字节 = match std::fs::read(路径) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("error: cannot read {}: {}", 路径, e);
            std::process::exit(2);
        }
    };
    let (码, 值) = hmyr_host::hmyrb::跑hmyrb(&字节, 入口);
    if 码 == 0 {
        println!("{}", hmyr_host::数到文(值));
    } else {
        eprintln!("error {}", 码);
        std::process::exit(码);
    }
}
