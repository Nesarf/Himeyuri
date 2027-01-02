//! 宿主运行时的第一块：值、最小指令集与一个循环（第二版：带堆）。
//!
//! 2026-12-18：按 design/RUSTHOST.txt 那一页。第一版只有数值子集；这一版加上
//! 句柄堆与两种聚合值（元组、记录）和串。回收用标记清扫，根是槽与栈。

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;

mod decimal;
pub mod hmyrb;
pub mod ucd;
pub mod unicode;
#[cfg(not(target_arch = "wasm32"))]
pub mod world;
use decimal::{数成文, 文本成数};

static 收集次数: AtomicU32 = AtomicU32::new(0);
static 阈值: AtomicU32 = AtomicU32::new(65536);
static 最大步数: AtomicU64 = AtomicU64::new(5_000_000);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct 句柄(u32);

enum 堆对象 {
    串(Vec<u16>),
    元组(Vec<值>),
    记录(Vec<(Vec<u16>, 值)>),
    索引(Vec<(Vec<u16>, 值)>),
    数组(Vec<值>),
}

#[derive(Clone, Copy, Debug)]
enum 值 {
    空,
    布尔(bool),
    数(f64),
    串(句柄),
    元组(句柄),
    记录(句柄),
    索引(句柄),
    数组(句柄),
}

// .hmyrb 的常量值（.hmyrb 里一条「常量」带一个任意值；就它对应的原值）。
// 读入时先放这里，跑之前一次构造到堆里，于是「一条文件指令 = 一条宿主指令」，
// 跳转立即数仍按原序号，不会因为常量展开而平移。
#[derive(Clone, Debug)]
pub(crate) enum 字面值 {
    空,
    布尔(bool),
    数(f64),
    串(Vec<u16>),
    元组(Vec<字面值>),
    记录(Vec<(Vec<u16>, 字面值)>),
}

fn 构字面(堆: &mut 堆, c: &字面值) -> 值 {
    match c {
        字面值::空 => 值::空,
        字面值::布尔(b) => 值::布尔(*b),
        字面值::数(n) => 值::数(*n),
        字面值::串(s) => 值::串(堆.放(堆对象::串(s.clone()))),
        字面值::元组(项) => {
            let 们: Vec<值> = 项.iter().map(|x| 构字面(堆, x)).collect();
            值::元组(堆.放(堆对象::元组(们)))
        }
        字面值::记录(字) => {
            let 们: Vec<(Vec<u16>, 值)> = 字.iter().map(|(k, v)| (k.clone(), 构字面(堆, v))).collect();
            值::记录(堆.放(堆对象::记录(们)))
        }
    }
}

fn 大小(o: &堆对象) -> usize {
    match o {
        堆对象::串(s) => s.len() * 2 + 16,
        堆对象::元组(t) => t.len() * 16 + 16,
        堆对象::记录(r) => r.iter().map(|(k, _)| k.len() * 2 + 32).sum::<usize>() + 16,
        堆对象::索引(r) => r.iter().map(|(k, _)| k.len() * 2 + 32).sum::<usize>() + 16,
        堆对象::数组(a) => a.len() * 16 + 16,
    }
}

struct 堆 {
    槽: Vec<Option<堆对象>>,
    自由: Vec<u32>,
    用量: usize,
}

impl 堆 {
    fn 新() -> 堆 {
        堆 { 槽: Vec::new(), 自由: Vec::new(), 用量: 0 }
    }

    fn 放(&mut self, o: 堆对象) -> 句柄 {
        self.用量 += 大小(&o);
        match self.自由.pop() {
            Some(i) => {
                self.槽[i as usize] = Some(o);
                句柄(i)
            }
            None => {
                self.槽.push(Some(o));
                句柄((self.槽.len() - 1) as u32)
            }
        }
    }

    fn 收集(&mut self, 根: &[值]) {
        let mut 标 = vec![false; self.槽.len()];
        let mut 栈: Vec<u32> = Vec::new();
        for v in 根 {
            match v {
                值::串(h) | 值::元组(h) | 值::记录(h) | 值::索引(h) | 值::数组(h) => 栈.push(h.0),
                _ => {}
            }
        }
        while let Some(h) = 栈.pop() {
            let i = h as usize;
            if i >= 标.len() || 标[i] {
                continue;
            }
            标[i] = true;
            if let Some(o) = &self.槽[i] {
                match o {
                    堆对象::元组(项) | 堆对象::数组(项) => {
                        for v in 项 {
                            match v {
                                值::串(x) | 值::元组(x) | 值::记录(x) | 值::索引(x) | 值::数组(x) => 栈.push(x.0),
                                _ => {}
                            }
                        }
                    }
                    堆对象::记录(字) => {
                        for (_, v) in 字 {
                            match v {
                                值::串(x) | 值::元组(x) | 值::记录(x) | 值::索引(x) | 值::数组(x) => 栈.push(x.0),
                                _ => {}
                            }
                        }
                    }
                    堆对象::索引(项) => {
                        for (_, v) in 项 {
                            match v {
                                值::串(x) | 值::元组(x) | 值::记录(x) | 值::索引(x) | 值::数组(x) => 栈.push(x.0),
                                _ => {}
                            }
                        }
                    }
                    堆对象::串(_) => {}
                }
            }
        }
        let mut 新用量 = 0;
        for i in 0..self.槽.len() {
            if self.槽[i].is_some() && !标[i] {
                self.槽[i] = None;
                self.自由.push(i as u32);
            } else if let Some(o) = &self.槽[i] {
                新用量 += 大小(o);
            }
        }
        self.用量 = 新用量;
        收集次数.fetch_add(1, Ordering::Relaxed);
    }
}

#[derive(Clone, Copy, Debug)]
enum 指令 {
    常量(f64),
    取(u32),
    存(u32, bool),
    赋值(u32),
    弃,
    非,
    负,
    加,
    减,
    乘,
    除,
    布尔,
    跳(u32),
    假跳(u32),
    真跳(u32),
    返回,
    等,
    不等,
    小,
    大,
    小等,
    大等,
    余,
    假跳留(u32),
    真跳留(u32),
    全域取(u32, u32),
    全域存(u32, u32),
    常量串(u32, u32),
    组(u32),
    索引,
    字段(u32, u32),
    记录(u32, u32),
    调函数(u32, u32, u32),
    调内置(u32, u32, u32),
    调方法(u32, u32, u32),
    常量值(u32),
    自增(u32),
    自减(u32),
    等立(u32, u32),
    不等立(u32, u32),
    小立(u32, u32),
    小等立(u32, u32),
    大立(u32, u32),
    大等立(u32, u32),
    等立跳(u32, u32, u32),
    不等立跳(u32, u32, u32),
    小立跳(u32, u32, u32),
    小等立跳(u32, u32, u32),
    大立跳(u32, u32, u32),
    大等立跳(u32, u32, u32),
}

const 错_除零: i32 = 1;
const 错_栈下溢: i32 = 2;
const 错_跑出界: i32 = 3;
const 错_步数超限: i32 = 4;
const 错_类型: i32 = 5;
const 错_编码: i32 = 6;
const 错_槽越界: i32 = 7;
const 错_越界: i32 = 8;
const 错_字段: i32 = 9;
const 错_未定义: i32 = 10;
const 错_参数: i32 = 11;
const 错_深度: i32 = 12;
const 错_内置: i32 = 13;
const 错_不可写: i32 = 14;
const 错_效果: i32 = 15;

// 与 src/vm.mjs 的 深限 同一条规矩：默认 500 层。
const 深限: usize = 500;

struct 函数 {
    名: Vec<u16>,
    参数量: usize,
    槽数: usize,
    效果: Vec<String>,
    码起: usize,
    码长: usize,
}

struct 保存帧 {
    码起: usize,
    码长: usize,
    pc: usize,
    槽: Vec<值>,
    槽可写: Vec<bool>,
    效果: Vec<String>,
    栈: Vec<值>,
}

// 世界那一侧的形状：由外部注入（hmyr-cli 用 hmyr-caps 的桌面能力实现它）。
// wasm 侧不注入（None），于是与原来一样只有纯值内置。
pub trait 世界: Send + Sync {
    fn 线程起(&self, 任务: Box<dyn FnOnce() + Send + 'static>) -> bool;
    fn 打印(&self, 文: &str, 错: bool);
    fn 读(&self, 路径: &str) -> Option<Vec<u8>>;
    fn 写字节(&self, 路径: &str, 字节: &[u8]) -> Option<usize>;
    fn 确保目录(&self, 路径: &str) -> bool;
    fn 码页(&self) -> String;
    fn 在(&self, 路径: &str) -> bool;
    fn 是目录(&self, 路径: &str) -> bool;
    fn 列目录(&self, 路径: &str) -> Option<Vec<String>>;
    fn 按行读(&self, 路径: &str, 起点: i64) -> Option<(String, i64)>;
    fn 整份按行(&self, 路径: &str) -> Option<Vec<String>>;
    fn 参数(&self) -> Vec<String>;
    fn 当目录(&self) -> String;
    fn 切目录(&self, 路径: &str) -> bool;
    fn 家目录(&self) -> String;
    fn 临时目录(&self) -> String;
    fn 取环境(&self, 名: &str) -> Option<String>;
    fn 平台(&self) -> &str;
    fn 现在毫秒(&self) -> f64;
    fn 睡(&self, 毫秒: u64);
    fn 终端尺寸(&self) -> (u16, u16);
    fn 终端读(&self, 最多: usize) -> Option<Vec<u8>>;
    fn 执行(&self, 命令: &str, 参: &[String]) -> Option<(i32, Vec<u8>, Vec<u8>)>;
}

struct 机 {
    槽: Vec<值>,
    槽可写: Vec<bool>,
    效果: Vec<String>,
    字面池: Vec<值>,
    世界: Option<Arc<dyn 世界>>,
    栈: Vec<值>,
    全局: Vec<(Vec<u16>, 值)>,
    堆: 堆,
    停机: Option<i32>,
    步: u64,
    码起: usize,
    码长: usize,
    返回栈: Vec<保存帧>,
}

impl 机 {
    fn 弹(&mut self) -> 值 {
        match self.栈.pop() {
            Some(v) => v,
            None => {
                self.停机 = Some(错_栈下溢);
                值::空
            }
        }
    }

    fn 数(&mut self, v: 值) -> f64 {
        match v {
            值::数(n) => n,
            _ => {
                self.停机 = Some(错_类型);
                0.0
            }
        }
    }

    fn 成数(&mut self, v: 值) -> f64 {
        match 取数(v) {
            Some(n) => n,
            None => {
                self.停机 = Some(错_类型);
                0.0
            }
        }
    }

    fn 真(&self, v: 值) -> bool {
        match v {
            值::空 => false,
            值::布尔(b) => b,
            值::数(n) => n != 0.0,
            值::串(h) => match self.堆.槽.get(h.0 as usize) {
                Some(Some(堆对象::串(s))) => !s.is_empty(),
                _ => false,
            },
            值::元组(_) | 值::记录(_) | 值::索引(_) | 值::数组(_) => true,
        }
    }

    fn 可能收(&mut self) {
        if self.堆.用量 > 阈值.load(Ordering::Relaxed) as usize {
            let mut 根 = self.栈.clone();
            根.extend(self.槽.iter().copied());
            根.extend(self.字面池.iter().copied());
            根.extend(self.全局.iter().map(|(_, v)| *v));
            for 帧 in &self.返回栈 {
                根.extend(帧.栈.iter().copied());
                根.extend(帧.槽.iter().copied());
            }
            self.堆.收集(&根);
        }
    }
}

fn 取数(v: 值) -> Option<f64> {
    match v {
        值::数(n) => Some(n),
        值::布尔(b) => Some(if b { 1.0 } else { 0.0 }),
        _ => None,
    }
}

// JS 的 ToInt32：先截断、NaN 与无穷落成 0、再模 2^32 取有符号 32 位。
// 位运算那些内置把 floor 后的数交给它，于是与 src/numbers 的规矩一致。
fn 到i32(x: f64) -> i32 {
    let t = x.trunc();
    if !t.is_finite() {
        return 0;
    }
    let m = t.rem_euclid(4294967296.0);
    if m >= 2147483648.0 {
        (m - 4294967296.0) as i32
    } else {
        m as i32
    }
}

fn 取串(机: &机, v: 值) -> Option<Vec<u16>> {
    match v {
        值::串(h) => match 机.堆.槽.get(h.0 as usize) {
            Some(Some(堆对象::串(s))) => Some(s.clone()),
            _ => None,
        },
        _ => None,
    }
}

// 一个值写成 UTF-16 串（对应 JS 虚拟机的 成串）。
// 串原样；空写 []，元组写 [a, b]，数走最短十进制，布尔写 true/false，记录写 [object Object]。
fn 成串(机: &机, v: 值) -> Vec<u16> {
    match v {
        值::串(h) => match 机.堆.槽.get(h.0 as usize) {
            Some(Some(堆对象::串(s))) => s.clone(),
            _ => Vec::new(),
        },
        值::空 => "[]".encode_utf16().collect(),
        值::元组(h) => {
            let mut 出: Vec<u16> = vec![b'[' as u16];
            let mut 首 = true;
            if let Some(Some(堆对象::元组(t))) = 机.堆.槽.get(h.0 as usize) {
                for x in t {
                    if !首 {
                        出.push(b',' as u16);
                        出.push(b' ' as u16);
                    }
                    首 = false;
                    出.extend(成串(机, *x));
                }
            }
            出.push(b']' as u16);
            出
        }
        值::数(n) => 数成文(n),
        值::布尔(b) => if b { "true".encode_utf16().collect() } else { "false".encode_utf16().collect() },
        值::记录(_) | 值::索引(_) => "[object Object]".encode_utf16().collect(),
        值::数组(h) => {
            let mut 出: Vec<u16> = vec![b'[' as u16];
            let mut 首 = true;
            if let Some(Some(堆对象::数组(t))) = 机.堆.槽.get(h.0 as usize) {
                for x in t {
                    if !首 {
                        出.push(b',' as u16);
                        出.push(b' ' as u16);
                    }
                    首 = false;
                    出.extend(成串(机, *x));
                }
            }
            出.push(b']' as u16);
            出
        }
    }
}

// JS 虚拟机 相等 的 typeof 分组：数是 number、布尔是 boolean，而串、空、元组、记录
// 在那一侧都是对象（串是码元序列对象），同属 object —— 所以 nil 与 "[]" 同组按引用比，为假。
fn 类型组(v: 值) -> u8 {
    match v {
        值::数(_) => 0,
        值::布尔(_) => 1,
        值::串(_) | 值::空 | 值::元组(_) | 值::记录(_) | 值::索引(_) | 值::数组(_) => 2,
    }
}

// 等 / 不等 用的相等：同组内按各自规矩（数按 IEEE、布尔按真值、串按码元内容、
// 空与聚合值按引用），跨组走成串比较（于是 1 == "1" 成立，与 JS 虚拟机同一个规定）。
fn 相等(机: &机, a: 值, b: 值) -> bool {
    if 类型组(a) == 类型组(b) {
        match (a, b) {
            (值::数(x), 值::数(y)) => x == y,
            (值::串(ha), 值::串(hb)) => match (
                机.堆.槽.get(ha.0 as usize),
                机.堆.槽.get(hb.0 as usize),
            ) {
                (Some(Some(堆对象::串(sa))), Some(Some(堆对象::串(sb)))) => sa == sb,
                _ => false,
            },
            (值::布尔(x), 值::布尔(y)) => x == y,
            (值::空, 值::空) => true,
            (值::元组(ha), 值::元组(hb)) => ha.0 == hb.0,
            (值::记录(ha), 值::记录(hb)) => ha.0 == hb.0,
            (值::索引(ha), 值::索引(hb)) => ha.0 == hb.0,
            (值::数组(ha), 值::数组(hb)) => ha.0 == hb.0,
            _ => false,
        }
    } else {
        成串(机, a) == 成串(机, b)
    }
}

fn 键串(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

fn 索引读(机: &机, h: 句柄, 键: &[u16]) -> Option<值> {
    if let Some(Some(堆对象::索引(项))) = 机.堆.槽.get(h.0 as usize) {
        for (k, v) in 项 {
            if k.as_slice() == 键 {
                return Some(*v);
            }
        }
    }
    None
}

fn 索引写(机: &mut 机, h: 句柄, 键: &[u16], v: 值) -> bool {
    if let Some(Some(堆对象::索引(项))) = 机.堆.槽.get_mut(h.0 as usize) {
        for (k, vv) in 项.iter_mut() {
            if k.as_slice() == 键 {
                *vv = v;
                return true;
            }
        }
        项.push((键.to_vec(), v));
        return true;
    }
    false
}

fn 索引数字(机: &机, h: 句柄, 键: &str) -> f64 {
    match 索引读(机, h, &键串(键)) {
        Some(值::数(n)) => n,
        _ => 0.0,
    }
}

fn 索引字串(机: &机, h: 句柄, 键: &str) -> Option<String> {
    match 索引读(机, h, &键串(键)) {
        Some(值::串(sh)) => 取串(机, 值::串(sh)).map(|v| String::from_utf16_lossy(&v)),
        _ => None,
    }
}

fn 索引是(机: &机, h: 句柄, 键: &str, 期望: &str) -> bool {
    matches!(索引字串(机, h, 键), Some(s) if s == 期望)
}

fn 元组项(机: &机, h: 句柄) -> Vec<值> {
    match 机.堆.槽.get(h.0 as usize) {
        Some(Some(堆对象::元组(t))) => t.clone(),
        _ => Vec::new(),
    }
}

// 元组与数组的项都一样看待（JS 那一侧的 索引、len、加 与 成串 都这样）。
fn 聚合项(机: &机, v: 值) -> Option<Vec<值>> {
    match v {
        值::元组(h) => match 机.堆.槽.get(h.0 as usize) {
            Some(Some(堆对象::元组(t))) => Some(t.clone()),
            _ => None,
        },
        值::数组(h) => match 机.堆.槽.get(h.0 as usize) {
            Some(Some(堆对象::数组(t))) => Some(t.clone()),
            _ => None,
        },
        _ => None,
    }
}

fn 数组改(机: &mut 机, h: 句柄, i: usize, v: 值) -> bool {
    if let Some(Some(堆对象::数组(a))) = 机.堆.槽.get_mut(h.0 as usize) {
        if i < a.len() {
            a[i] = v;
            return true;
        }
    }
    false
}

fn 视图字段(机: &机, v: 值) -> Option<(值, f64, f64)> {
    if let 值::索引(h) = v {
        if 索引是(机, h, "kind", "view") {
            let 源 = 索引读(机, h, &键串("源"))?;
            let 起 = 索引数字(机, h, "起");
            let 长 = 索引数字(机, h, "长");
            return Some((源, 起, 长));
        }
    }
    None
}

// packValue 的那一小段格式（capabilities.mjs）：空值与空元组写 0；数 1 + 8 字节；
// 串 2 + 长度 u16 + 码元；布尔 3 + 1 字节；元组 4 + 项数 + 各项；记录 5 + 字段数 + 名字们 + 值们。
// 数组与索引在那一侧不进这张表（那一侧会把数组当记录编，这里明说编不了）。
fn 打包值(机: &机, v: 值, 段: &mut Vec<u8>) -> bool {
    match v {
        值::空 => {
            段.push(0);
            true
        }
        值::布尔(b) => {
            段.push(3);
            段.push(if b { 1 } else { 0 });
            true
        }
        值::数(n) => {
            段.push(1);
            段.extend_from_slice(&n.to_le_bytes());
            true
        }
        值::串(h) => match 机.堆.槽.get(h.0 as usize) {
            Some(Some(堆对象::串(s))) => {
                段.push(2);
                段.push((s.len() & 0xFF) as u8);
                段.push(((s.len() >> 8) & 0xFF) as u8);
                for u in s {
                    段.push((u & 0xFF) as u8);
                    段.push(((u >> 8) & 0xFF) as u8);
                }
                true
            }
            _ => false,
        },
        值::元组(h) => match 机.堆.槽.get(h.0 as usize) {
            Some(Some(堆对象::元组(t))) => {
                if t.is_empty() {
                    段.push(0);
                    return true;
                }
                段.push(4);
                段.push((t.len() & 0xFF) as u8);
                段.push(((t.len() >> 8) & 0xFF) as u8);
                for x in t {
                    if !打包值(机, *x, 段) {
                        return false;
                    }
                }
                true
            }
            _ => false,
        },
        值::记录(h) => match 机.堆.槽.get(h.0 as usize) {
            Some(Some(堆对象::记录(r))) => {
                段.push(5);
                段.push((r.len() & 0xFF) as u8);
                段.push(((r.len() >> 8) & 0xFF) as u8);
                for (k, _) in r {
                    段.push((k.len() & 0xFF) as u8);
                    段.push(((k.len() >> 8) & 0xFF) as u8);
                    for u in k {
                        段.push((u & 0xFF) as u8);
                        段.push(((u >> 8) & 0xFF) as u8);
                    }
                }
                for (_, x) in r {
                    if !打包值(机, *x, 段) {
                        return false;
                    }
                }
                true
            }
            _ => false,
        },
        _ => false,
    }
}

fn 记录有(机: &机, h: 句柄, 名: &[u16]) -> Option<值> {
    if let Some(Some(堆对象::记录(字))) = 机.堆.槽.get(h.0 as usize) {
        for (k, v) in 字 {
            if k.as_slice() == 名 {
                return Some(*v);
            }
        }
    }
    None
}

fn 记录键表(机: &机, h: 句柄) -> Vec<Vec<u16>> {
    match 机.堆.槽.get(h.0 as usize) {
        Some(Some(堆对象::记录(字))) => 字.iter().map(|(k, _)| k.clone()).collect(),
        _ => Vec::new(),
    }
}

// 记录字段名的一层校验：首字符是字母或下划线，其余是字母、记号、ASCII 数字或下划线。
// 与 vm-builtins 的 /^[\p{L}_][\p{L}\p{N}\p{M}_]*$/u 对齐（\p{N} 这里只认 ASCII 数字）。
fn 字段名合法(s: &[u16]) -> bool {
    let cps = unicode::码点们(s);
    if cps.is_empty() {
        return false;
    }
    let 首 = cps[0];
    if !(首 == '_' as u32 || unicode::是字母码点(首)) {
        return false;
    }
    for &c in &cps[1..] {
        if !(c == '_' as u32
            || unicode::是字母码点(c)
            || unicode::是记号码点(c)
            || (c >= '0' as u32 && c <= '9' as u32))
        {
            return false;
        }
    }
    true
}

fn 调区方法(机: &mut 机, 主: 值, 名: &[u16], 参: &[值]) -> Result<值, i32> {
    let h = match 主 {
        值::索引(h) => h,
        _ => return Err(错_类型),
    };
    let 名文 = String::from_utf16_lossy(名);
    let kind = 索引字串(机, h, "kind").unwrap_or_default();
    let 种 = 索引字串(机, h, "种").unwrap_or_default();

    if kind == "block" {
        let 容量 = 索引数字(机, h, "size");
        let 格 = match 索引读(机, h, &键串("格")) {
            Some(值::索引(gh)) => gh,
            _ => return Err(错_类型),
        };
        let 位 = match 参.first() {
            Some(值::数(n)) => *n,
            _ => return Err(错_类型),
        };
        if 位 < 0.0 || 位 >= 容量 {
            return Err(错_内置);
        }
        let 位键 = 键串(&(位 as i64).to_string());
        if 名文 == "存" {
            if 参.len() != 2 {
                return Err(错_参数);
            }
            if !索引写(机, 格, &位键, 参[1]) {
                return Err(错_类型);
            }
            return Ok(主);
        }
        if 名文 == "取" {
            if 参.len() != 1 {
                return Err(错_参数);
            }
            return Ok(索引读(机, 格, &位键).unwrap_or(值::空));
        }
        return Err(错_内置);
    }

    if kind == "owner" {
        let 关 = 索引数字(机, h, "关");
        let 装 = 索引数字(机, h, "装");
        if 名文 == "放" {
            if 参.len() != 1 {
                return Err(错_参数);
            }
            if 关 != 0.0 || 装 != 0.0 {
                return Err(错_内置);
            }
            索引写(机, h, &键串("装"), 值::数(1.0));
            索引写(机, h, &键串("值"), 参[0]);
            return Ok(主);
        }
        if 名文 == "取" {
            if !参.is_empty() {
                return Err(错_参数);
            }
            if 关 != 0.0 || 装 != 1.0 {
                return Err(错_内置);
            }
            let v = 索引读(机, h, &键串("值")).unwrap_or(值::空);
            索引写(机, h, &键串("装"), 值::数(0.0));
            索引写(机, h, &键串("值"), 值::空);
            return Ok(v);
        }
        if 名文 == "有" {
            return Ok(值::数(装));
        }
        if 名文 == "关" {
            索引写(机, h, &键串("装"), 值::数(0.0));
            索引写(机, h, &键串("值"), 值::空);
            索引写(机, h, &键串("关"), 值::数(1.0));
            return Ok(值::空);
        }
        return Err(错_内置);
    }

    if 种 == "区" {
        let 关 = 索引数字(机, h, "关");
        if 名文 == "alloc" {
            if 参.len() != 1 {
                return Err(错_参数);
            }
            if 关 != 0.0 {
                return Err(错_内置);
            }
            let 号 = 索引数字(机, h, "下一个");
            let mut 块: Vec<(Vec<u16>, 值)> = Vec::new();
            块.push((键串("种"), 值::串(机.堆.放(堆对象::串(键串("块"))))));
            块.push((键串("kind"), 值::串(机.堆.放(堆对象::串(键串("block"))))));
            块.push((键串("zone"), 值::串(机.堆.放(堆对象::串(键串("arena"))))));
            块.push((键串("size"), 参[0]));
            块.push((键串("live"), 值::数(1.0)));
            块.push((键串("号"), 值::数(号)));
            块.push((键串("格"), 值::索引(机.堆.放(堆对象::索引(Vec::new())))));
            let 块h = 机.堆.放(堆对象::索引(块));
            let 键 = 键串(&format!("块{}", 号 as i64));
            索引写(机, h, &键, 值::索引(块h));
            索引写(机, h, &键串("下一个"), 值::数(号 + 1.0));
            索引写(机, h, &键串("活"), 值::数(索引数字(机, h, "活") + 1.0));
            return Ok(值::索引(块h));
        }
        if 名文 == "held" {
            return Ok(值::数(索引数字(机, h, "活")));
        }
        if 名文 == "close" {
            let 下一个 = 索引数字(机, h, "下一个") as i64;
            for i in 1..下一个 {
                let 键 = 键串(&format!("块{}", i));
                if let Some(值::索引(块h)) = 索引读(机, h, &键) {
                    if 索引是(机, 块h, "zone", "arena") {
                        索引写(机, 块h, &键串("live"), 值::数(0.0));
                    }
                }
            }
            索引写(机, h, &键串("关"), 值::数(1.0));
            索引写(机, h, &键串("活"), 值::数(0.0));
            return Ok(值::数(0.0));
        }
        if 名文 == "freeze" || 名文 == "adopt" {
            if 参.len() != 1 {
                return Err(错_参数);
            }
            if 关 != 0.0 {
                return Err(错_内置);
            }
            let 块h = match 参[0] {
                值::索引(bh) => bh,
                _ => return Err(错_内置),
            };
            if 名文 == "freeze" {
                if !索引是(机, 块h, "zone", "arena") {
                    return Err(错_内置);
                }
                let 新域 = 值::串(机.堆.放(堆对象::串(键串("managed"))));
                索引写(机, 块h, &键串("zone"), 新域);
            } else {
                if !索引是(机, 块h, "zone", "managed") {
                    return Err(错_内置);
                }
                let 新域 = 值::串(机.堆.放(堆对象::串(键串("arena"))));
                索引写(机, 块h, &键串("zone"), 新域);
            }
            索引写(机, 块h, &键串("live"), 值::数(1.0));
            let 活 = 索引数字(机, h, "活");
            索引写(机, h, &键串("活"), 值::数(if 名文 == "freeze" { 活 - 1.0 } else { 活 + 1.0 }));
            return Ok(值::索引(块h));
        }
        return Err(错_内置);
    }

    Err(错_内置)
}

// 内置那一侧带效果的名字（照 src/vm-builtins.mjs）；其余内置没有效果。
fn 内置效果(名: &str) -> Option<&'static str> {
    match 名 {
        "thr_spawn" | "thr_cancel" => Some("thread"),
        "read_bytes" | "write_text" | "write_bytes" | "read_line" | "read_lines" | "read_text" | "file_exists"
        | "read_dir" | "is_dir" => Some("file"),
        "chdir" | "run_program" | "print_err" | "argv" => Some("process"),
        _ => None,
    }
}

fn 内置调用(机: &mut 机, 名: &[u16], 实参: &[值]) -> Result<值, i32> {
    let 名文 = String::from_utf16_lossy(名);
    #[cfg(not(target_arch = "wasm32"))]
    if let Some(r) = world::世界内置(机, 名文.as_str(), 实参) {
        return r;
    }
    match 名文.as_str() {
        "str" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let 文 = 成串(机, 实参[0]);
            let h = 机.堆.放(堆对象::串(文));
            Ok(值::串(h))
        }
        "split" => {
            if 实参.len() != 2 {
                return Err(错_参数);
            }
            let s = 成串(机, 实参[0]);
            let d = 成串(机, 实参[1]);
            let mut 段们: Vec<Vec<u16>> = Vec::new();
            if d.is_empty() {
                for u in &s {
                    段们.push(vec![*u]);
                }
            } else {
                let mut 起 = 0usize;
                let mut i = 0usize;
                while i + d.len() <= s.len() {
                    if s[i..i + d.len()] == d[..] {
                        段们.push(s[起..i].to_vec());
                        i += d.len();
                        起 = i;
                    } else {
                        i += 1;
                    }
                }
                段们.push(s[起..].to_vec());
            }
            let mut 项 = Vec::with_capacity(段们.len());
            for 段 in 段们 {
                let h = 机.堆.放(堆对象::串(段));
                项.push(值::串(h));
            }
            let h = 机.堆.放(堆对象::元组(项));
            Ok(值::元组(h))
        }
        "to_upper" | "to_lower" | "nfc" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let s = 成串(机, 实参[0]);
            let r = match 名文.as_str() {
                "to_upper" => unicode::大写(&s),
                "to_lower" => unicode::小写(&s),
                _ => unicode::归一(&s),
            };
            let h = 机.堆.放(堆对象::串(r));
            Ok(值::串(h))
        }
        "is_letter" | "is_mark" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let s = 成串(机, 实参[0]);
            let cps = unicode::码点们(&s);
            let r = if 名文 == "is_letter" {
                cps.iter().any(|&c| unicode::是字母码点(c))
            } else {
                cps.iter().any(|&c| unicode::是记号码点(c))
            };
            Ok(值::布尔(r))
        }
        "数组" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let 项 = match 实参[0] {
                值::元组(_) => 聚合项(机, 实参[0]).ok_or(错_类型)?,
                _ => return Err(错_类型),
            };
            let h = 机.堆.放(堆对象::数组(项));
            Ok(值::数组(h))
        }
        "设" => {
            if 实参.len() != 3 {
                return Err(错_参数);
            }
            let h = match 实参[0] {
                值::数组(h) => h,
                _ => return Err(错_类型),
            };
            let i = 取数(实参[1]).ok_or(错_类型)?.floor();
            if !(i >= 0.0) {
                return Err(错_内置);
            }
            if !数组改(机, h, i as usize, 实参[2]) {
                return Err(错_内置);
            }
            Ok(值::数组(h))
        }
        "bytes_to_text" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let 项 = 聚合项(机, 实参[0]).ok_or(错_类型)?;
            let mut 字节: Vec<u8> = Vec::with_capacity(项.len());
            for x in 项 {
                let n = 取数(x).ok_or(错_类型)?;
                字节.push((到i32(n.floor()) & 0xFF) as u8);
            }
            let 文 = String::from_utf8_lossy(&字节);
            let 出: Vec<u16> = 文.encode_utf16().collect();
            let h = 机.堆.放(堆对象::串(出));
            Ok(值::串(h))
        }
        "f64_bytes" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let x = 取数(实参[0]).ok_or(错_类型)?;
            let mut 项 = Vec::with_capacity(8);
            for q in x.to_le_bytes() {
                项.push(值::数(q as f64));
            }
            let h = 机.堆.放(堆对象::元组(项));
            Ok(值::元组(h))
        }
        "pack_value" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let mut 段: Vec<u8> = Vec::new();
            if !打包值(机, 实参[0], &mut 段) {
                return Err(错_内置);
            }
            let mut 项 = Vec::with_capacity(段.len());
            for q in 段 {
                项.push(值::数(q as f64));
            }
            let h = 机.堆.放(堆对象::元组(项));
            Ok(值::元组(h))
        }
        "fmt_number" => {
            if 实参.len() != 2 {
                return Err(错_参数);
            }
            let x = 取数(实参[0]).ok_or(错_类型)?;
            let 档 = 成串(机, 实参[1]);
            let 每组 = if 档.starts_with(&键串("zh-CN.")) { 4 } else { 3 };
            let 文 = 数成文(x);
            let 负 = !文.is_empty() && 文[0] == '-' as u16;
            let 点 = 文.iter().position(|&c| c == '.' as u16);
            let 末 = 点.unwrap_or(文.len());
            let 起点 = if 负 { 1 } else { 0 };
            let mut 出: Vec<u16> = Vec::new();
            if 负 {
                出.push('-' as u16);
            }
            for i in 起点..末 {
                if i > 起点 && (末 - i) % 每组 == 0 {
                    出.push(',' as u16);
                }
                出.push(文[i]);
            }
            出.extend_from_slice(&文[末..]);
            let h = 机.堆.放(堆对象::串(出));
            Ok(值::串(h))
        }
        "校验和" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let 项们 = match 实参[0] {
                值::元组(_) => 聚合项(机, 实参[0]).ok_or(错_类型)?,
                _ => return Err(错_类型),
            };
            fn 吃(_机: &机, x: 值, c: &mut u32) -> Result<(), i32> {
                let n = 取数(x).ok_or(错_类型)?;
                let b = (到i32(n) & 0xFF) as u32;
                *c ^= b;
                for _ in 0..8 {
                    if *c & 1 != 0 {
                        *c = (*c >> 1) ^ 0xEDB88320;
                    } else {
                        *c >>= 1;
                    }
                }
                Ok(())
            }
            let mut c: u32 = 0xFFFFFFFF;
            for x in 项们 {
                match x {
                    值::元组(_) => {
                        for y in 聚合项(机, x).ok_or(错_类型)? {
                            吃(机, y, &mut c)?;
                        }
                    }
                    _ => 吃(机, x, &mut c)?,
                }
            }
            Ok(值::数((!c) as f64))
        }
        "bytes_view" => {
            if 实参.len() != 3 {
                return Err(错_参数);
            }
            let 源 = 实参[0];
            let 总 = match 源 {
                值::元组(_) | 值::数组(_) => 聚合项(机, 源).ok_or(错_类型)?.len(),
                _ => return Err(错_类型),
            };
            let 起 = 取数(实参[1]).ok_or(错_类型)?;
            let 长 = 取数(实参[2]).ok_or(错_类型)?;
            if !起.is_finite() || 起.fract() != 0.0 || !长.is_finite() || 长.fract() != 0.0
                || 起 < 0.0 || 长 < 0.0 || 起 + 长 > 总 as f64
            {
                return Err(错_内置);
            }
            let mut 表: Vec<(Vec<u16>, 值)> = Vec::new();
            表.push((键串("kind"), 值::串(机.堆.放(堆对象::串(键串("view"))))));
            表.push((键串("源"), 源));
            表.push((键串("起"), 值::数(起)));
            表.push((键串("长"), 值::数(长)));
            let h = 机.堆.放(堆对象::索引(表));
            Ok(值::索引(h))
        }
        "view_len" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let (_, _, 长) = 视图字段(机, 实参[0]).ok_or(错_内置)?;
            Ok(值::数(长))
        }
        "view_get" => {
            if 实参.len() != 2 {
                return Err(错_参数);
            }
            let (源, 起, 长) = 视图字段(机, 实参[0]).ok_or(错_内置)?;
            let i = 取数(实参[1]).ok_or(错_类型)?;
            if !i.is_finite() || i.fract() != 0.0 || i < 0.0 || i >= 长 {
                return Err(错_内置);
            }
            let 项 = 聚合项(机, 源).ok_or(错_类型)?;
            let k = 起 as usize + i as usize;
            Ok(*项.get(k).ok_or(错_内置)?)
        }
        "view_set" => {
            if 实参.len() != 3 {
                return Err(错_参数);
            }
            let (源, 起, 长) = 视图字段(机, 实参[0]).ok_or(错_内置)?;
            let i = 取数(实参[1]).ok_or(错_类型)?;
            if !i.is_finite() || i.fract() != 0.0 || i < 0.0 || i >= 长 {
                return Err(错_内置);
            }
            let 源h = match 源 {
                值::数组(h) => h,
                _ => return Err(错_内置),
            };
            if !数组改(机, 源h, 起 as usize + i as usize, 实参[2]) {
                return Err(错_内置);
            }
            Ok(实参[2])
        }
        "index_new" => {
            let h = 机.堆.放(堆对象::索引(Vec::new()));
            Ok(值::索引(h))
        }
        "index_set" => {
            if 实参.len() != 3 {
                return Err(错_参数);
            }
            let h = match 实参[0] {
                值::索引(h) => h,
                _ => return Err(错_类型),
            };
            let k = 成串(机, 实参[1]);
            if !索引写(机, h, &k, 实参[2]) {
                return Err(错_类型);
            }
            Ok(值::索引(h))
        }
        "index_get" => {
            if 实参.len() != 2 {
                return Err(错_参数);
            }
            let h = match 实参[0] {
                值::索引(h) => h,
                _ => return Err(错_内置),
            };
            let k = 成串(机, 实参[1]);
            索引读(机, h, &k).ok_or(错_内置)
        }
        "index_has" => {
            if 实参.len() != 2 {
                return Err(错_参数);
            }
            match 实参[0] {
                值::索引(h) => {
                    let k = 成串(机, 实参[1]);
                    Ok(值::布尔(索引读(机, h, &k).is_some()))
                }
                _ => Ok(值::布尔(false)),
            }
        }
        "index_len" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            match 实参[0] {
                值::索引(h) => {
                    let n = match 机.堆.槽.get(h.0 as usize) {
                        Some(Some(堆对象::索引(项))) => 项.len(),
                        _ => 0,
                    };
                    Ok(值::数(n as f64))
                }
                _ => Err(错_内置),
            }
        }
        "index_keys" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let h = match 实参[0] {
                值::索引(h) => h,
                _ => return Err(错_内置),
            };
            let 键们: Vec<Vec<u16>> = match 机.堆.槽.get(h.0 as usize) {
                Some(Some(堆对象::索引(项))) => 项.iter().map(|(k, _)| k.clone()).collect(),
                _ => Vec::new(),
            };
            let mut 项 = Vec::with_capacity(键们.len());
            for k in 键们 {
                let hh = 机.堆.放(堆对象::串(k));
                项.push(值::串(hh));
            }
            let hh = 机.堆.放(堆对象::元组(项));
            Ok(值::元组(hh))
        }
        "record_new" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let th = match 实参[0] {
                值::元组(h) => h,
                _ => return Err(错_内置),
            };
            let 对们 = 元组项(机, th);
            let mut 字: Vec<(Vec<u16>, 值)> = Vec::new();
            for p in 对们 {
                let ph = match p {
                    值::元组(h) => h,
                    _ => return Err(错_内置),
                };
                let 项 = 元组项(机, ph);
                if 项.len() != 2 {
                    return Err(错_内置);
                }
                let k = 成串(机, 项[0]);
                if !字段名合法(&k) {
                    return Err(错_内置);
                }
                let mut 找到 = false;
                for (kk, vv) in 字.iter_mut() {
                    if *kk == k {
                        *vv = 项[1];
                        找到 = true;
                        break;
                    }
                }
                if !找到 {
                    字.push((k, 项[1]));
                }
            }
            let h = 机.堆.放(堆对象::记录(字));
            Ok(值::记录(h))
        }
        "field_get" => {
            if 实参.len() != 2 {
                return Err(错_参数);
            }
            let h = match 实参[0] {
                值::记录(h) => h,
                _ => return Err(错_内置),
            };
            let 名 = 成串(机, 实参[1]);
            记录有(机, h, &名).ok_or(错_内置)
        }
        "field_has" => {
            if 实参.len() != 2 {
                return Err(错_参数);
            }
            match 实参[0] {
                值::记录(h) => {
                    let 名 = 成串(机, 实参[1]);
                    Ok(值::布尔(记录有(机, h, &名).is_some()))
                }
                _ => Ok(值::布尔(false)),
            }
        }
        "field_names" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let h = match 实参[0] {
                值::记录(h) => h,
                _ => return Err(错_内置),
            };
            let 键们 = 记录键表(机, h);
            let mut 项 = Vec::with_capacity(键们.len());
            for k in 键们 {
                let hh = 机.堆.放(堆对象::串(k));
                项.push(值::串(hh));
            }
            let hh = 机.堆.放(堆对象::元组(项));
            Ok(值::元组(hh))
        }
        "arena" => {
            let mut 项: Vec<(Vec<u16>, 值)> = Vec::new();
            项.push((键串("种"), 值::串(机.堆.放(堆对象::串(键串("区"))))));
            项.push((键串("关"), 值::数(0.0)));
            项.push((键串("下一个"), 值::数(1.0)));
            项.push((键串("活"), 值::数(0.0)));
            let h = 机.堆.放(堆对象::索引(项));
            Ok(值::索引(h))
        }
        "owned" => {
            let mut 项: Vec<(Vec<u16>, 值)> = Vec::new();
            项.push((键串("kind"), 值::串(机.堆.放(堆对象::串(键串("owner"))))));
            项.push((键串("装"), 值::数(0.0)));
            项.push((键串("值"), 值::空));
            项.push((键串("关"), 值::数(0.0)));
            let h = 机.堆.放(堆对象::索引(项));
            Ok(值::索引(h))
        }
        "位与" | "位或" | "位异或" | "位右移" | "位加" | "位循环右移" | "位循环左移" | "位非" => {
            let 几参 = if 名文 == "位非" { 1 } else { 2 };
            if 实参.len() != 几参 {
                return Err(错_参数);
            }
            let x = 取数(实参[0]).ok_or(错_类型)?;
            let 整 = |v: f64| 到i32(v.floor());
            let 无 = |v: f64| 到i32(v.floor()) as u32;
            let r: f64 = match 名文.as_str() {
                "位与" => (整(x) & 整(取数(实参[1]).ok_or(错_类型)?)) as f64,
                "位或" => (无(x) | 无(取数(实参[1]).ok_or(错_类型)?)) as f64,
                "位异或" => (无(x) ^ 无(取数(实参[1]).ok_or(错_类型)?)) as f64,
                "位非" => ((!整(x)) as u32) as f64,
                "位右移" => {
                    let y = 取数(实参[1]).ok_or(错_类型)?;
                    (无(x) >> (整(y) & 31) as u32) as f64
                }
                "位加" => {
                    let y = 取数(实参[1]).ok_or(错_类型)?;
                    到i32(x.floor() + y.floor()) as u32 as f64
                }
                "位循环右移" => {
                    let y = 取数(实参[1]).ok_or(错_类型)?;
                    let v = 无(x);
                    let n = (整(y) & 31) as u32;
                    if n == 0 { v as f64 } else { ((v >> n) | (v << (32 - n))) as f64 }
                }
                _ => {
                    let y = 取数(实参[1]).ok_or(错_类型)?;
                    let v = 无(x);
                    let n = (整(y) & 31) as u32;
                    if n == 0 { v as f64 } else { ((v << n) | (v >> (32 - n))) as f64 }
                }
            };
            Ok(值::数(r))
        }
        "len" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            match 实参[0] {
                值::串(h) => match 机.堆.槽.get(h.0 as usize) {
                    Some(Some(堆对象::串(s))) => Ok(值::数(s.len() as f64)),
                    _ => Err(错_类型),
                },
                值::元组(_) | 值::数组(_) => {
                    Ok(值::数(聚合项(机, 实参[0]).ok_or(错_类型)?.len() as f64))
                }
                _ => Err(错_类型),
            }
        }
        "slice" => {
            if 实参.is_empty() || 实参.len() > 3 {
                return Err(错_参数);
            }
            let s = 成串(机, 实参[0]);
            let 长 = s.len();
            let mut 起 = 0usize;
            if 实参.len() >= 2 && !matches!(实参[1], 值::空) {
                let n = 取数(实参[1]).ok_or(错_类型)?.floor();
                if n > 0.0 {
                    起 = if n as usize > 长 { 长 } else { n as usize };
                }
            }
            let mut 止 = 长;
            if 实参.len() >= 3 && !matches!(实参[2], 值::空) {
                let n = 取数(实参[2]).ok_or(错_类型)?.floor();
                if n < 0.0 {
                    止 = 0;
                } else if (n as usize) < 长 {
                    止 = n as usize;
                }
            }
            if 起 >= 止 {
                let h = 机.堆.放(堆对象::串(Vec::new()));
                Ok(值::串(h))
            } else {
                let h = 机.堆.放(堆对象::串(s[起..止].to_vec()));
                Ok(值::串(h))
            }
        }
        "ord" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let s = 成串(机, 实参[0]);
            if s.is_empty() {
                return Err(错_内置);
            }
            let u = s[0];
            let cp = if (0xD800..=0xDBFF).contains(&u)
                && s.len() > 1
                && (0xDC00..=0xDFFF).contains(&s[1])
            {
                0x10000u32 + (((u as u32) - 0xD800) << 10) + ((s[1] as u32) - 0xDC00)
            } else {
                u as u32
            };
            Ok(值::数(cp as f64))
        }
        "chr" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let cp = 取数(实参[0]).ok_or(错_类型)?.floor();
            if cp < 0.0 || cp > 0x10FFFF as f64 {
                return Err(错_内置);
            }
            let c = cp as u32;
            let 元: Vec<u16> = if c >= 0x10000 {
                let v = c - 0x10000;
                vec![(0xD800 + (v >> 10)) as u16, (0xDC00 + (v & 0x3FF)) as u16]
            } else {
                vec![c as u16]
            };
            let h = 机.堆.放(堆对象::串(元));
            Ok(值::串(h))
        }
        "to_int" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let s = 成串(机, 实参[0]);
            let 文 = String::from_utf16_lossy(&s);
            let 净 = 文.trim();
            let mut 合法 = false;
            let mut 字 = 净.chars();
            match 字.next() {
                Some('-') => {
                    let 余: Vec<char> = 字.collect();
                    合法 = !余.is_empty() && 余.iter().all(|c| c.is_ascii_digit());
                }
                Some(c) => {
                    let mut ok = c.is_ascii_digit();
                    if ok {
                        for x in 字 {
                            if !x.is_ascii_digit() {
                                ok = false;
                                break;
                            }
                        }
                    }
                    合法 = ok;
                }
                None => {}
            }
            if !合法 {
                return Err(错_内置);
            }
            let n: f64 = 净.parse().map_err(|_| 错_内置)?;
            Ok(值::数(n))
        }
        "abs" | "floor" | "int" => {
            if 实参.len() != 1 {
                return Err(错_参数);
            }
            let x = 取数(实参[0]).ok_or(错_类型)?;
            let r = match 名文.as_str() {
                "abs" => {
                    if x < 0.0 {
                        -x
                    } else {
                        x
                    }
                }
                "floor" => x.floor(),
                _ => x.trunc(),
            };
            Ok(值::数(r))
        }
        "min" | "max" => {
            if 实参.is_empty() {
                return Err(错_参数);
            }
            let mut 佳 = 取数(实参[0]).ok_or(错_类型)?;
            for v in &实参[1..] {
                let x = 取数(*v).ok_or(错_类型)?;
                if 名文 == "min" {
                    if x < 佳 {
                        佳 = x;
                    }
                } else if x > 佳 {
                    佳 = x;
                }
            }
            Ok(值::数(佳))
        }
        _ => Err(错_未定义),
    }
}

fn 跑程序(函数们: &[函数], 主: usize, 码: &[指令], 串表: &[u16], 字面们: &[字面值], 世界: Option<Arc<dyn 世界>>) -> (i32, f64) {
    let (码, 值) = 运行项目(函数们, 主, 码, 串表, 字面们, 世界, &[], true);
    let n = match 值 {
        字面值::数(n) => n,
        _ => 0.0,
    };
    (码, n)
}

// 带实参、交回原样的返回值（不要求是数）：自举编译器与 worker 那一侧用。
pub(crate) fn 跑程序出值(
    函数们: &[函数],
    主: usize,
    码: &[指令],
    串表: &[u16],
    字面们: &[字面值],
    世界: Option<Arc<dyn 世界>>,
    实参: &[字面值],
) -> (i32, 字面值) {
    运行项目(函数们, 主, 码, 串表, 字面们, 世界, 实参, false)
}

fn 运行项目(
    函数们: &[函数],
    主: usize,
    码: &[指令],
    串表: &[u16],
    字面们: &[字面值],
    世界: Option<Arc<dyn 世界>>,
    实参: &[字面值],
    要数: bool,
) -> (i32, 字面值) {
    let 入口 = &函数们[主];
    let mut 堆 = 堆::新();
    let 字面池: Vec<值> = 字面们.iter().map(|c| 构字面(&mut 堆, c)).collect();
    let 实参值: Vec<值> = 实参.iter().map(|c| 构字面(&mut 堆, c)).collect();
    let mut 初始槽 = vec![值::空; 入口.槽数];
    for (i, v) in 实参值.into_iter().enumerate() {
        if i < 初始槽.len() {
            初始槽[i] = v;
        }
    }
    let mut 机 = 机 {
        槽: 初始槽,
        槽可写: vec![true; 入口.槽数],
        效果: 入口.效果.clone(),
        字面池,
        世界,
        栈: Vec::new(),
        全局: Vec::new(),
        堆,
        停机: None,
        步: 0,
        码起: 入口.码起,
        码长: 入口.码长,
        返回栈: Vec::new(),
    };
    // 顶层常量段：JS 在第一次调 main 之前先跑一遍 __hmyr_top__（src/vm.mjs），
    // 只在程序有顶层 const/var（编译时生成了这一段）时存在。返回值丢掉，
    // 全局与堆留给 main —— 所以两段共用同一台机，而不是各起一台。
    let 入口名 = String::from_utf16_lossy(&入口.名);
    if 入口名 == "main" {
        let 顶层名: Vec<u16> = "__hmyr_top__".encode_utf16().collect();
        if let Some(顶) = 函数们.iter().find(|f| f.名 == 顶层名) {
            let 主槽 = 机.槽.clone();
            let 主效果 = 机.效果.clone();
            机.槽 = vec![值::空; 顶.槽数];
            机.槽可写 = vec![true; 顶.槽数];
            机.效果 = 顶.效果.clone();
            机.码起 = 顶.码起;
            机.码长 = 顶.码长;
            机.栈.clear();
            机.返回栈.clear();
            let (码, _值) = 执行到停(&mut 机, 函数们, 码, 串表, false);
            if 码 != 0 {
                return (码, 字面值::空);
            }
            机.槽 = 主槽;
            机.槽可写 = vec![true; 入口.槽数];
            机.效果 = 主效果;
            机.码起 = 入口.码起;
            机.码长 = 入口.码长;
            机.栈.clear();
            机.返回栈.clear();
            机.停机 = None;
        }
    }
    let (st, 值v) = 执行到停(&mut 机, 函数们, 码, 串表, 要数);
    let 出 = 值转字面(&机, 值v).unwrap_or(字面值::空);
    (st, 出)
}

// 堆上的一个值 → 可带出的树（只覆盖编译器/worker 会交回的那几类）。
fn 值转字面(机: &机, v: 值) -> Option<字面值> {
    match v {
        值::空 => Some(字面值::空),
        值::布尔(b) => Some(字面值::布尔(b)),
        值::数(n) => Some(字面值::数(n)),
        值::串(_) => Some(字面值::串(成串(机, v))),
        值::元组(h) => {
            let 项 = match 机.堆.槽.get(h.0 as usize) {
                Some(Some(堆对象::元组(t))) => t.clone(),
                _ => return None,
            };
            let mut 出 = Vec::with_capacity(项.len());
            for x in 项 {
                出.push(值转字面(机, x)?);
            }
            Some(字面值::元组(出))
        }
        值::记录(h) => {
            let 字段 = match 机.堆.槽.get(h.0 as usize) {
                Some(Some(堆对象::记录(f))) => f.clone(),
                _ => return None,
            };
            let mut 出 = Vec::with_capacity(字段.len());
            for (k, x) in 字段 {
                出.push((k, 值转字面(机, x)?));
            }
            Some(字面值::记录(出))
        }
        值::索引(_) | 值::数组(_) => None,
    }
}

// 要数 = false 的那一份给顶层段与带值返回用：不要求是数。
fn 执行到停(机: &mut 机, 函数们: &[函数], 码: &[指令], 串表: &[u16], 要数: bool) -> (i32, 值) {
    let mut pc: usize = 0;
    loop {
        if 机.停机.is_some() {
            break;
        }
        if 机.步 >= 最大步数.load(Ordering::Relaxed) {
            机.停机 = Some(错_步数超限);
            break;
        }
        机.步 += 1;
        if pc >= 机.码长 {
            机.停机 = Some(错_跑出界);
            break;
        }
        let 起 = 机.码起;
        match 码[起 + pc] {
            指令::常量(x) => {
                机.栈.push(值::数(x));
                pc += 1;
            }
            指令::取(a) => {
                let v = 机.槽.get(a as usize).copied().unwrap_or(值::空);
                机.栈.push(v);
                pc += 1;
            }
            指令::存(a, 可写) => {
                let v = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                match 机.槽.get_mut(a as usize) {
                    Some(s) => {
                        *s = v;
                        机.槽可写[a as usize] = 可写;
                        pc += 1;
                    }
                    None => {
                        机.停机 = Some(错_槽越界);
                        break;
                    }
                }
            }
            指令::赋值(a) => {
                let v = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let i = a as usize;
                if i >= 机.槽.len() {
                    机.停机 = Some(错_槽越界);
                    break;
                }
                if !机.槽可写[i] {
                    机.停机 = Some(错_不可写);
                    break;
                }
                机.槽[i] = v;
                pc += 1;
            }
            指令::自增(a) => {
                let i = a as usize;
                if i >= 机.槽.len() {
                    机.停机 = Some(错_槽越界);
                    break;
                }
                if !机.槽可写[i] {
                    机.停机 = Some(错_不可写);
                    break;
                }
                let v = 机.槽[i];
                if matches!(v, 值::串(_)) {
                    let mut 文 = 成串(机, v);
                    文.extend(成串(机, 值::数(1.0)));
                    let h = 机.堆.放(堆对象::串(文));
                    机.槽[i] = 值::串(h);
                } else {
                    let x = 机.成数(v);
                    if 机.停机.is_some() {
                        break;
                    }
                    机.槽[i] = 值::数(x + 1.0);
                }
                pc += 1;
            }
            指令::自减(a) => {
                let i = a as usize;
                if i >= 机.槽.len() {
                    机.停机 = Some(错_槽越界);
                    break;
                }
                if !机.槽可写[i] {
                    机.停机 = Some(错_不可写);
                    break;
                }
                let v = 机.槽[i];
                let x = 机.成数(v);
                if 机.停机.is_some() {
                    break;
                }
                机.槽[i] = 值::数(x - 1.0);
                pc += 1;
            }
            指令::等立(a, idx) | 指令::不等立(a, idx) => {
                let i = a as usize;
                if i >= 机.槽.len() {
                    机.停机 = Some(错_槽越界);
                    break;
                }
                let va = 机.槽[i];
                let vb = match 机.字面池.get(idx as usize).copied() {
                    Some(v) => v,
                    None => {
                        机.停机 = Some(错_越界);
                        break;
                    }
                };
                let r = 相等(机, va, vb);
                机.栈.push(值::布尔(if matches!(码[起 + pc], 指令::等立(..)) { r } else { !r }));
                pc += 1;
            }
            指令::小立(a, idx) | 指令::大立(a, idx) | 指令::小等立(a, idx) | 指令::大等立(a, idx) => {
                let i = a as usize;
                if i >= 机.槽.len() {
                    机.停机 = Some(错_槽越界);
                    break;
                }
                let va = 机.槽[i];
                let vb = match 机.字面池.get(idx as usize).copied() {
                    Some(v) => v,
                    None => {
                        机.停机 = Some(错_越界);
                        break;
                    }
                };
                let 运算 = 码[起 + pc];
                if let (值::串(ha), 值::串(hb)) = (va, vb) {
                    let mut 比 = 0i32;
                    if let (Some(Some(堆对象::串(sa))), Some(Some(堆对象::串(sb)))) = (
                        机.堆.槽.get(ha.0 as usize),
                        机.堆.槽.get(hb.0 as usize),
                    ) {
                        let n = sa.len().min(sb.len());
                        let mut i = 0;
                        while i < n {
                            if sa[i] < sb[i] {
                                比 = -1;
                                break;
                            }
                            if sa[i] > sb[i] {
                                比 = 1;
                                break;
                            }
                            i += 1;
                        }
                        if 比 == 0 {
                            比 = if sa.len() < sb.len() {
                                -1
                            } else if sa.len() > sb.len() {
                                1
                            } else {
                                0
                            };
                        }
                    }
                    let r = match 运算 {
                        指令::小立(..) => 比 < 0,
                        指令::大立(..) => 比 > 0,
                        指令::小等立(..) => 比 <= 0,
                        _ => 比 >= 0,
                    };
                    机.栈.push(值::布尔(r));
                    pc += 1;
                    continue;
                }
                let x = 机.数(va);
                let y = 机.数(vb);
                if 机.停机.is_some() {
                    break;
                }
                let r = match 运算 {
                    指令::小立(..) => x < y,
                    指令::大立(..) => x > y,
                    指令::小等立(..) => x <= y,
                    _ => x >= y,
                };
                机.栈.push(值::布尔(r));
                pc += 1;
            }
            // 槽与字面量比较跳（2027-01-02 底层优先·指令集续二）：比较成立往下走，不成立跳到目标。
            指令::等立跳(a, idx, 目标) | 指令::不等立跳(a, idx, 目标) => {
                let i = a as usize;
                if i >= 机.槽.len() {
                    机.停机 = Some(错_槽越界);
                    break;
                }
                let va = 机.槽[i];
                let vb = match 机.字面池.get(idx as usize).copied() {
                    Some(v) => v,
                    None => {
                        机.停机 = Some(错_越界);
                        break;
                    }
                };
                let r = 相等(机, va, vb);
                let 条件 = if matches!(码[起 + pc], 指令::等立跳(..)) { r } else { !r };
                if 条件 {
                    pc += 1;
                } else {
                    pc = 目标 as usize;
                }
            }
            指令::小立跳(a, idx, 目标)
            | 指令::大立跳(a, idx, 目标)
            | 指令::小等立跳(a, idx, 目标)
            | 指令::大等立跳(a, idx, 目标) => {
                let i = a as usize;
                if i >= 机.槽.len() {
                    机.停机 = Some(错_槽越界);
                    break;
                }
                let va = 机.槽[i];
                let vb = match 机.字面池.get(idx as usize).copied() {
                    Some(v) => v,
                    None => {
                        机.停机 = Some(错_越界);
                        break;
                    }
                };
                let 运算 = 码[起 + pc];
                let r;
                if let (值::串(ha), 值::串(hb)) = (va, vb) {
                    let mut 比 = 0i32;
                    if let (Some(Some(堆对象::串(sa))), Some(Some(堆对象::串(sb)))) = (
                        机.堆.槽.get(ha.0 as usize),
                        机.堆.槽.get(hb.0 as usize),
                    ) {
                        let n = sa.len().min(sb.len());
                        let mut i = 0;
                        while i < n {
                            if sa[i] < sb[i] {
                                比 = -1;
                                break;
                            }
                            if sa[i] > sb[i] {
                                比 = 1;
                                break;
                            }
                            i += 1;
                        }
                        if 比 == 0 {
                            比 = if sa.len() < sb.len() {
                                -1
                            } else if sa.len() > sb.len() {
                                1
                            } else {
                                0
                            };
                        }
                    }
                    r = match 运算 {
                        指令::小立跳(..) => 比 < 0,
                        指令::大立跳(..) => 比 > 0,
                        指令::小等立跳(..) => 比 <= 0,
                        _ => 比 >= 0,
                    };
                } else {
                    let x = 机.数(va);
                    let y = 机.数(vb);
                    if 机.停机.is_some() {
                        break;
                    }
                    r = match 运算 {
                        指令::小立跳(..) => x < y,
                        指令::大立跳(..) => x > y,
                        指令::小等立跳(..) => x <= y,
                        _ => x >= y,
                    };
                }
                if r {
                    pc += 1;
                } else {
                    pc = 目标 as usize;
                }
            }
            指令::非 => {
                let v = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let r = !机.真(v);
                机.栈.push(值::布尔(r));
                pc += 1;
            }
            指令::常量值(a) => match 机.字面池.get(a as usize).copied() {
                Some(v) => {
                    机.栈.push(v);
                    pc += 1;
                }
                None => {
                    机.停机 = Some(错_越界);
                    break;
                }
            },
            指令::弃 => {
                // JS 的 弹 就是 栈.pop()：空栈得到 undefined。自举层编译器在 if 无 else
                // 的真分支上会走到这里（分支只赋值、没压值），于是 弃 空栈不报错。
                let _ = 机.栈.pop();
                pc += 1;
            }
            指令::负 => {
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let x = 机.成数(a);
                if 机.停机.is_some() {
                    break;
                }
                机.栈.push(值::数(-x));
                pc += 1;
            }
            指令::加 => {
                let b = 机.弹();
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                match (聚合项(机, a), 聚合项(机, b)) {
                    (Some(mut 合), Some(乙)) => {
                        合.extend(乙);
                        let h = 机.堆.放(堆对象::元组(合));
                        机.栈.push(值::元组(h));
                    }
                    _ if matches!(a, 值::串(_)) || matches!(b, 值::串(_)) => {
                        let mut 文 = 成串(机, a);
                        文.extend(成串(机, b));
                        let h = 机.堆.放(堆对象::串(文));
                        机.栈.push(值::串(h));
                    }
                    _ => {
                        let x = 机.成数(a);
                        let y = 机.成数(b);
                        if 机.停机.is_some() {
                            break;
                        }
                        机.栈.push(值::数(x + y));
                    }
                }
                pc += 1;
            }
            指令::减 => {
                let b = 机.弹();
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let x = 机.成数(a);
                let y = 机.成数(b);
                if 机.停机.is_some() {
                    break;
                }
                机.栈.push(值::数(x - y));
                pc += 1;
            }
            指令::乘 => {
                let b = 机.弹();
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let x = 机.成数(a);
                let y = 机.成数(b);
                if 机.停机.is_some() {
                    break;
                }
                机.栈.push(值::数(x * y));
                pc += 1;
            }
            指令::除 => {
                let b = 机.弹();
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let x = 机.成数(a);
                let y = 机.成数(b);
                if 机.停机.is_some() {
                    break;
                }
                if y == 0.0 {
                    机.停机 = Some(错_除零);
                    break;
                }
                机.栈.push(值::数(x / y));
                pc += 1;
            }
            指令::布尔 => {
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let b = 机.真(a);
                机.栈.push(值::布尔(b));
                pc += 1;
            }
            指令::跳(a) => {
                pc = a as usize;
            }
            指令::假跳(a) => {
                let v = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                if !机.真(v) {
                    pc = a as usize;
                } else {
                    pc += 1;
                }
            }
            指令::真跳(a) => {
                let v = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                if 机.真(v) {
                    pc = a as usize;
                } else {
                    pc += 1;
                }
            }
            指令::返回 => {
                let v = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                match 机.返回栈.pop() {
                    Some(保存) => {
                        机.码起 = 保存.码起;
                        机.码长 = 保存.码长;
                        机.槽 = 保存.槽;
                        机.槽可写 = 保存.槽可写;
                        机.效果 = 保存.效果;
                        机.栈 = 保存.栈;
                        机.栈.push(v);
                        pc = 保存.pc;
                    }
                    None => {
                        if !要数 {
                            return (0, v);
                        }
                        return match v {
                            值::数(_) => (0, v),
                            _ => (错_类型, 值::数(0.0)),
                        };
                    }
                }
            }
            指令::等 | 指令::不等 => {
                let b = 机.弹();
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let r = 相等(机, a, b);
                let 运算 = 码[起 + pc];
                机.栈.push(值::布尔(if matches!(运算, 指令::等) { r } else { !r }));
                pc += 1;
            }
            指令::小 | 指令::大 | 指令::小等 | 指令::大等 => {
                let b = 机.弹();
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let 运算 = 码[起 + pc];
                if let (值::串(ha), 值::串(hb)) = (a, b) {
                    let mut 比 = 0i32;
                    if let (Some(Some(堆对象::串(sa))), Some(Some(堆对象::串(sb)))) = (
                        机.堆.槽.get(ha.0 as usize),
                        机.堆.槽.get(hb.0 as usize),
                    ) {
                        let n = sa.len().min(sb.len());
                        let mut i = 0;
                        while i < n {
                            if sa[i] < sb[i] {
                                比 = -1;
                                break;
                            }
                            if sa[i] > sb[i] {
                                比 = 1;
                                break;
                            }
                            i += 1;
                        }
                        if 比 == 0 {
                            比 = if sa.len() < sb.len() {
                                -1
                            } else if sa.len() > sb.len() {
                                1
                            } else {
                                0
                            };
                        }
                    }
                    let r = match 运算 {
                        指令::小 => 比 < 0,
                        指令::大 => 比 > 0,
                        指令::小等 => 比 <= 0,
                        _ => 比 >= 0,
                    };
                    机.栈.push(值::布尔(r));
                    pc += 1;
                    continue;
                }
                let x = 机.数(a);
                let y = 机.数(b);
                if 机.停机.is_some() {
                    break;
                }
                let r = match 运算 {
                    指令::小 => x < y,
                    指令::大 => x > y,
                    指令::小等 => x <= y,
                    _ => x >= y,
                };
                机.栈.push(值::布尔(r));
                pc += 1;
            }
            指令::余 => {
                let b = 机.弹();
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let x = 机.成数(a);
                let y = 机.成数(b);
                if 机.停机.is_some() {
                    break;
                }
                if y == 0.0 {
                    机.停机 = Some(错_除零);
                    break;
                }
                机.栈.push(值::数(x % y));
                pc += 1;
            }
            指令::假跳留(a) => {
                let v = match 机.栈.last().copied() {
                    Some(v) => v,
                    None => {
                        机.停机 = Some(错_栈下溢);
                        break;
                    }
                };
                if !机.真(v) {
                    pc = a as usize;
                } else {
                    机.弹();
                    pc += 1;
                }
            }
            指令::真跳留(a) => {
                let v = match 机.栈.last().copied() {
                    Some(v) => v,
                    None => {
                        机.停机 = Some(错_栈下溢);
                        break;
                    }
                };
                if 机.真(v) {
                    pc = a as usize;
                } else {
                    机.弹();
                    pc += 1;
                }
            }
            指令::全域取(off, len) => {
                let o = off as usize;
                let l = len as usize;
                if o + l > 串表.len() {
                    机.停机 = Some(错_越界);
                    break;
                }
                let 名 = &串表[o..o + l];
                let mut 出 = None;
                for (k, v) in &机.全局 {
                    if k.as_slice() == 名 {
                        出 = Some(*v);
                        break;
                    }
                }
                match 出 {
                    Some(v) => 机.栈.push(v),
                    None => {
                        机.停机 = Some(错_未定义);
                        break;
                    }
                }
                pc += 1;
            }
            指令::全域存(off, len) => {
                let o = off as usize;
                let l = len as usize;
                if o + l > 串表.len() {
                    机.停机 = Some(错_越界);
                    break;
                }
                let v = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let 名 = 串表[o..o + l].to_vec();
                match 机.全局.iter_mut().find(|(k, _)| k.as_slice() == 名.as_slice()) {
                    Some((_, slot)) => *slot = v,
                    None => 机.全局.push((名, v)),
                }
                pc += 1;
            }
            指令::常量串(off, len) => {
                let o = off as usize;
                let l = len as usize;
                if o + l > 串表.len() {
                    机.停机 = Some(错_越界);
                    break;
                }
                let h = 机.堆.放(堆对象::串(串表[o..o + l].to_vec()));
                机.栈.push(值::串(h));
                机.可能收();
                pc += 1;
            }
            指令::组(n) => {
                let n = n as usize;
                if 机.栈.len() < n {
                    机.停机 = Some(错_栈下溢);
                    break;
                }
                let 起 = 机.栈.len() - n;
                let 项: Vec<值> = 机.栈.drain(起..).collect();
                let h = 机.堆.放(堆对象::元组(项));
                机.栈.push(值::元组(h));
                机.可能收();
                pc += 1;
            }
            指令::索引 => {
                let i = 机.弹();
                let t = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let idx = 机.成数(i);
                if 机.停机.is_some() {
                    break;
                }
                let idx = idx.floor();
                if idx < 0.0 {
                    机.停机 = Some(错_越界);
                    break;
                }
                match t {
                    值::元组(_) | 值::数组(_) => {
                        let mut 出 = None;
                        if let Some(items) = 聚合项(机, t) {
                            let k = idx as usize;
                            if k < items.len() {
                                出 = Some(items[k]);
                            }
                        }
                        match 出 {
                            Some(v) => 机.栈.push(v),
                            None => {
                                机.停机 = Some(错_越界);
                                break;
                            }
                        }
                    }
                    值::串(h) => {
                        let mut 位 = None;
                        if let Some(Some(堆对象::串(s))) = 机.堆.槽.get(h.0 as usize) {
                            let k = idx as usize;
                            if k < s.len() {
                                位 = Some(s[k]);
                            }
                        }
                        match 位 {
                            Some(u) => {
                                let h2 = 机.堆.放(堆对象::串(vec![u]));
                                机.栈.push(值::串(h2));
                            }
                            None => {
                                机.停机 = Some(错_越界);
                                break;
                            }
                        }
                    }
                    _ => {
                        机.停机 = Some(错_类型);
                        break;
                    }
                }
                pc += 1;
            }
            指令::字段(off, len) => {
                let t = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let o = off as usize;
                let l = len as usize;
                if o + l > 串表.len() {
                    机.停机 = Some(错_越界);
                    break;
                }
                let 名 = &串表[o..o + l];
                match t {
                    值::记录(h) => {
                        let mut 出 = None;
                        if let Some(Some(堆对象::记录(字))) = 机.堆.槽.get(h.0 as usize) {
                            for (k, v) in 字 {
                                if k.as_slice() == 名 {
                                    出 = Some(*v);
                                    break;
                                }
                            }
                        }
                        match 出 {
                            Some(v) => 机.栈.push(v),
                            None => {
                                机.停机 = Some(错_字段);
                                break;
                            }
                        }
                    }
                    // 索引读字段的规矩与 vm.mjs 一致：记录先问、索引后问。
                    值::索引(h) => {
                        let mut 出 = None;
                        if let Some(Some(堆对象::索引(项))) = 机.堆.槽.get(h.0 as usize) {
                            for (k, v) in 项 {
                                if k.as_slice() == 名 {
                                    出 = Some(*v);
                                    break;
                                }
                            }
                        }
                        match 出 {
                            Some(v) => 机.栈.push(v),
                            None => {
                                机.停机 = Some(错_字段);
                                break;
                            }
                        }
                    }
                    _ => {
                        机.停机 = Some(错_字段);
                        break;
                    }
                }
                pc += 1;
            }
            指令::记录(off, count) => {
                let o = off as usize;
                let c = count as usize;
                let mut 名表: Vec<Vec<u16>> = Vec::with_capacity(c);
                let mut pos = o;
                let mut 成 = true;
                for _ in 0..c {
                    if pos >= 串表.len() {
                        成 = false;
                        break;
                    }
                    let l = 串表[pos] as usize;
                    pos += 1;
                    if pos + l > 串表.len() {
                        成 = false;
                        break;
                    }
                    名表.push(串表[pos..pos + l].to_vec());
                    pos += l;
                }
                if !成 || 机.栈.len() < c {
                    机.停机 = Some(if !成 { 错_越界 } else { 错_栈下溢 });
                    break;
                }
                let 起 = 机.栈.len() - c;
                let 值簇: Vec<值> = 机.栈.drain(起..).collect();
                let mut 字 = Vec::with_capacity(c);
                for k in 0..c {
                    字.push((名表[k].clone(), 值簇[k]));
                }
                let h = 机.堆.放(堆对象::记录(字));
                机.栈.push(值::记录(h));
                机.可能收();
                pc += 1;
            }
            指令::调函数(off, len, argc) => {
                let o = off as usize;
                let l = len as usize;
                if o + l > 串表.len() {
                    机.停机 = Some(错_越界);
                    break;
                }
                let 名 = &串表[o..o + l];
                let 被调 = match 函数们.iter().find(|f| f.名.as_slice() == 名) {
                    Some(f) => f,
                    None => {
                        机.停机 = Some(错_未定义);
                        break;
                    }
                };
                let n = argc as usize;
                if n != 被调.参数量 {
                    机.停机 = Some(错_参数);
                    break;
                }
                // 效果：被调者声明的不能比调用者声明的多（realtime 是档位，不沿调用链传）。
                for 效 in &被调.效果 {
                    if 效 == "realtime" {
                        continue;
                    }
                    if !机.效果.iter().any(|x| x == 效) {
                        机.停机 = Some(错_效果);
                        break;
                    }
                }
                if 机.停机.is_some() {
                    break;
                }
                if 机.栈.len() < n {
                    机.停机 = Some(错_栈下溢);
                    break;
                }
                // 尾调用：下一条指令就是 返回 时，换掉这一帧而不是压新的
                // （同 src/vm.mjs 的 调函数）。省掉的是帧，参数数照查。
                if pc + 1 < 机.码长 && matches!(码[起 + pc + 1], 指令::返回) {
                    let 起参 = 机.栈.len() - n;
                    let 实参: Vec<值> = 机.栈.drain(起参..).collect();
                    机.槽 = vec![值::空; 被调.槽数];
                    机.槽可写 = vec![true; 被调.槽数];
                    for i in 0..n {
                        机.槽[i] = 实参[i];
                    }
                    机.效果 = 被调.效果.clone();
                    机.栈 = Vec::new();
                    机.码起 = 被调.码起;
                    机.码长 = 被调.码长;
                    pc = 0;
                    continue;
                }
                if 机.返回栈.len() >= 深限 {
                    机.停机 = Some(错_深度);
                    break;
                }
                let 起参 = 机.栈.len() - n;
                let 实参: Vec<值> = 机.栈.drain(起参..).collect();
                let 旧槽 = std::mem::replace(&mut 机.槽, vec![值::空; 被调.槽数]);
                let 旧可写 = std::mem::replace(&mut 机.槽可写, vec![true; 被调.槽数]);
                let 旧效果 = std::mem::replace(&mut 机.效果, 被调.效果.clone());
                for i in 0..n {
                    机.槽[i] = 实参[i];
                }
                let 旧栈 = std::mem::replace(&mut 机.栈, Vec::new());
                机.返回栈.push(保存帧 {
                    码起: 机.码起,
                    码长: 机.码长,
                    pc: pc + 1,
                    槽: 旧槽,
                    槽可写: 旧可写,
                    效果: 旧效果,
                    栈: 旧栈,
                });
                机.码起 = 被调.码起;
                机.码长 = 被调.码长;
                pc = 0;
                continue;
            }
            指令::调内置(off, len, argc) => {
                let o = off as usize;
                let l = len as usize;
                if o + l > 串表.len() {
                    机.停机 = Some(错_越界);
                    break;
                }
                let n = argc as usize;
                if 机.栈.len() < n {
                    机.停机 = Some(错_栈下溢);
                    break;
                }
                let 起参 = 机.栈.len() - n;
                let 实参: Vec<值> = 机.栈.drain(起参..).collect();
                let 名 = 串表[o..o + l].to_vec();
                let 名文 = String::from_utf16_lossy(&名);
                if let Some(效) = 内置效果(&名文) {
                    if !机.效果.iter().any(|x| x == 效) {
                        机.停机 = Some(错_效果);
                        break;
                    }
                }
                match 内置调用(机, &名, &实参) {
                    Ok(v) => {
                        机.栈.push(v);
                        机.可能收();
                        pc += 1;
                    }
                    Err(e) => {
                        机.停机 = Some(e);
                        break;
                    }
                }
            }
            指令::调方法(off, len, argc) => {
                let o = off as usize;
                let l = len as usize;
                if o + l > 串表.len() {
                    机.停机 = Some(错_越界);
                    break;
                }
                let n = argc as usize;
                if 机.栈.len() < n + 1 {
                    机.停机 = Some(错_栈下溢);
                    break;
                }
                let mut 参 = Vec::with_capacity(n);
                for _ in 0..n {
                    参.push(机.弹());
                }
                参.reverse();
                let 主 = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let 名 = &串表[o..o + l];
                match 调区方法(机, 主, 名, &参) {
                    Ok(v) => {
                        机.栈.push(v);
                        机.可能收();
                        pc += 1;
                    }
                    Err(e) => {
                        机.停机 = Some(e);
                        break;
                    }
                }
            }
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    if std::env::var("HMYR_TRACE").is_ok() {
        let 错码 = 机.停机.unwrap_or(0);
        if 错码 != 0 {
            let 函名 = 函数们
                .iter()
                .find(|f| f.码起 == 机.码起)
                .map(|f| String::from_utf16_lossy(&f.名))
                .unwrap_or_default();
            eprintln!("halt {} in {} pc={} (码起={} 码长={})", 错码, 函名, pc, 机.码起, 机.码长);
            if 机.码起 + pc < 码.len() {
                eprintln!("instr {:?}", 码[机.码起 + pc]);
            }
            eprintln!("stack len={}", 机.栈.len());
        }
    }
    (机.停机.unwrap_or(0), 值::数(0.0))
}

/// 给原生命令行那一侧用的最短数字文本（与 JS String(x) 同一份规则）。
pub fn 数到文(x: f64) -> String {
    String::from_utf16_lossy(&数成文(x))
}

/* ---------- 给 JS 那一侧的入口（wasm） ---------- */

/// 双精度 → 最短十进制文（UTF-16）。lo/hi 是位模式的两半。
/// 交回长度；out 装不下交回 -1。
#[no_mangle]
pub extern "C" fn format_number(lo: u32, hi: u32, out: *mut u16, cap: u32) -> i32 {
    let x = f64::from_bits(((hi as u64) << 32) | (lo as u64));
    let 串 = 数成文(x);
    if 串.len() > cap as usize {
        return -1;
    }
    if !out.is_null() && !串.is_empty() {
        unsafe {
            std::ptr::copy_nonoverlapping(串.as_ptr(), out, 串.len());
        }
    }
    串.len() as i32
}

/// UTF-16 码元 → 双精度。0 成功（out 里是值），1 认不出。
#[no_mangle]
pub extern "C" fn parse_number(ptr: *const u16, len: u32, out: *mut f64) -> i32 {
    let 单元: &[u16] = if len == 0 || ptr.is_null() {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(ptr, len as usize) }
    };
    match 文本成数(单元) {
        Some(x) => {
            if !out.is_null() {
                unsafe {
                    *out = x;
                }
            }
            0
        }
        None => 1,
    }
}

#[no_mangle]
pub extern "C" fn alloc_words(n: u32) -> *mut u32 {
    let b: Box<[u32]> = vec![0u32; n as usize].into_boxed_slice();
    Box::leak(b).as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn free_words(p: *mut u32, n: u32) {
    if p.is_null() {
        return;
    }
    unsafe {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, n as usize)));
    }
}

#[no_mangle]
pub extern "C" fn alloc_out() -> *mut f64 {
    let b: Box<[f64]> = vec![0f64; 1].into_boxed_slice();
    Box::leak(b).as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn free_out(p: *mut f64) {
    if p.is_null() {
        return;
    }
    unsafe {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, 1)));
    }
}

#[no_mangle]
pub extern "C" fn set_threshold(n: u32) {
    阈值.store(n, Ordering::Relaxed);
}

#[no_mangle]
pub extern "C" fn set_step_limit(n: u32) {
    最大步数.store(n as u64, Ordering::Relaxed);
}

#[no_mangle]
pub extern "C" fn gc_runs() -> u32 {
    收集次数.load(Ordering::Relaxed)
}

/// 一条指令由五个 u32 组成：[op, a, b, f64 低 32, f64 高 32]。
/// 调函数把 argc 放在第三格（原本放 f64 低 32 的那一格），名字在串表里。
fn 解指令(op: u32, a: u32, bb: u32, w3: u32, val: f64) -> Result<指令, i32> {
    Ok(match op {
        0 => 指令::常量(val),
        1 => 指令::取(a),
        2 => 指令::存(a, bb != 0),
        3 => 指令::弃,
        4 => 指令::负,
        5 => 指令::加,
        6 => 指令::减,
        7 => 指令::乘,
        8 => 指令::除,
        9 => 指令::布尔,
        10 => 指令::跳(a),
        11 => 指令::假跳(a),
        12 => 指令::真跳(a),
        13 => 指令::返回,
        14 => 指令::等,
        15 => 指令::不等,
        16 => 指令::小,
        17 => 指令::大,
        18 => 指令::小等,
        19 => 指令::大等,
        20 => 指令::常量串(a, bb),
        21 => 指令::组(a),
        22 => 指令::索引,
        23 => 指令::字段(a, bb),
        24 => 指令::记录(a, bb),
        25 => 指令::余,
        26 => 指令::假跳留(a),
        27 => 指令::真跳留(a),
        28 => 指令::全域取(a, bb),
        29 => 指令::全域存(a, bb),
        30 => 指令::调函数(a, bb, w3),
        31 => 指令::调内置(a, bb, w3),
        32 => 指令::赋值(a),
        33 => 指令::非,
        34 => 指令::调方法(a, bb, w3),
        _ => return Err(错_编码),
    })
}

/// 单函数入口：一条连续的指令流，入口叫 main、没有参数。
/// 交回：0 成功（out 里是结果），否则是错码。
#[no_mangle]
pub extern "C" fn run(ptr: *const u32, words: u32, slots: u32, strs: *const u16, strs_len: u32, out: *mut f64) -> i32 {
    let n = words as usize;
    if n % 5 != 0 {
        return 错_编码;
    }
    let w = unsafe { std::slice::from_raw_parts(ptr, n) };
    let 串表: &[u16] = if strs_len == 0 || strs.is_null() {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(strs, strs_len as usize) }
    };
    let mut 码 = Vec::with_capacity(n / 5);
    let mut k = 0;
    while k < n / 5 {
        let b = &w[k * 5..k * 5 + 5];
        let val = f64::from_bits(((b[4] as u64) << 32) | (b[3] as u64));
        let instr = match 解指令(b[0], b[1], b[2], b[3], val) {
            Ok(i) => i,
            Err(e) => return e,
        };
        码.push(instr);
        k += 1;
    }
    let 函数们 = vec![函数 {
        名: "main".encode_utf16().collect(),
        参数量: 0,
        槽数: slots as usize,
        效果: Vec::new(),
        码起: 0,
        码长: 码.len(),
    }];
    let (st, v) = 跑程序(&函数们, 0, &码, 串表, &[], None);
    if st == 0 && !out.is_null() {
        unsafe {
            *out = v;
        }
    }
    st
}

/// 多函数程序：w[0] = 主函数序号，w[1] = 函数个数；随后每个函数六个 u32
/// （名字串偏移、名字串长、参数量、槽数、码起、码数），余下是 5 字一条的指令。
/// 码起/码数是相对于指令块起点的指令序号。
fn 解程序(w: &[u32], 串表: &[u16]) -> Result<(Vec<函数>, usize, Vec<指令>), i32> {
    if w.len() < 2 {
        return Err(错_编码);
    }
    let 主 = w[0] as usize;
    let n = w[1] as usize;
    if n == 0 || 主 >= n {
        return Err(错_编码);
    }
    let 头 = 2 + n * 6;
    if w.len() < 头 || (w.len() - 头) % 5 != 0 {
        return Err(错_编码);
    }
    let 条数 = (w.len() - 头) / 5;
    let mut 函数们 = Vec::with_capacity(n);
    for i in 0..n {
        let b = &w[2 + i * 6..2 + i * 6 + 6];
        let o = b[0] as usize;
        let l = b[1] as usize;
        if o + l > 串表.len() {
            return Err(错_越界);
        }
        let 码起 = b[4] as usize;
        let 码长 = b[5] as usize;
        if 码起 + 码长 > 条数 {
            return Err(错_编码);
        }
        函数们.push(函数 {
            名: 串表[o..o + l].to_vec(),
            参数量: b[2] as usize,
            槽数: b[3] as usize,
            效果: Vec::new(),
            码起,
            码长,
        });
    }
    let mut 码 = Vec::with_capacity(条数);
    for k in 0..条数 {
        let b = &w[头 + k * 5..头 + k * 5 + 5];
        let val = f64::from_bits(((b[4] as u64) << 32) | (b[3] as u64));
        match 解指令(b[0], b[1], b[2], b[3], val) {
            Ok(i) => 码.push(i),
            Err(e) => return Err(e),
        }
    }
    Ok((函数们, 主, 码))
}

#[no_mangle]
pub extern "C" fn run_program(ptr: *const u32, words: u32, strs: *const u16, strs_len: u32, out: *mut f64) -> i32 {
    let w = unsafe { std::slice::from_raw_parts(ptr, words as usize) };
    let 串表: &[u16] = if strs_len == 0 || strs.is_null() {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(strs, strs_len as usize) }
    };
    let (函数们, 主, 码) = match 解程序(w, 串表) {
        Ok(x) => x,
        Err(e) => return e,
    };
    let (st, v) = 跑程序(&函数们, 主, &码, 串表, &[], None);
    if st == 0 && !out.is_null() {
        unsafe {
            *out = v;
        }
    }
    st
}
