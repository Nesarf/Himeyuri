//! 宿主运行时的第一块：值、最小指令集与一个循环（第二版：带堆）。
//!
//! 2026-12-18：按 design/RUSTHOST.txt 那一页。第一版只有数值子集；这一版加上
//! 句柄堆与两种聚合值（元组、记录）和串。回收用标记清扫，根是槽与栈。

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};

static 收集次数: AtomicU32 = AtomicU32::new(0);
static 阈值: AtomicU32 = AtomicU32::new(65536);
static 最大步数: AtomicU64 = AtomicU64::new(5_000_000);

#[derive(Clone, Copy, PartialEq, Eq)]
struct 句柄(u32);

enum 堆对象 {
    串(Vec<u16>),
    元组(Vec<值>),
    记录(Vec<(Vec<u16>, 值)>),
}

#[derive(Clone, Copy)]
enum 值 {
    空,
    布尔(bool),
    数(f64),
    串(句柄),
    元组(句柄),
    记录(句柄),
}

fn 大小(o: &堆对象) -> usize {
    match o {
        堆对象::串(s) => s.len() * 2 + 16,
        堆对象::元组(t) => t.len() * 16 + 16,
        堆对象::记录(r) => r.iter().map(|(k, _)| k.len() * 2 + 32).sum::<usize>() + 16,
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
                值::串(h) | 值::元组(h) | 值::记录(h) => 栈.push(h.0),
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
                    堆对象::元组(项) => {
                        for v in 项 {
                            match v {
                                值::串(x) | 值::元组(x) | 值::记录(x) => 栈.push(x.0),
                                _ => {}
                            }
                        }
                    }
                    堆对象::记录(字) => {
                        for (_, v) in 字 {
                            match v {
                                值::串(x) | 值::元组(x) | 值::记录(x) => 栈.push(x.0),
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

#[derive(Clone, Copy)]
enum 指令 {
    常量(f64),
    取(u32),
    存(u32, bool),
    弃,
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

struct 机 {
    槽: Vec<值>,
    栈: Vec<值>,
    全局: Vec<(Vec<u16>, 值)>,
    堆: 堆,
    停机: Option<i32>,
    步: u64,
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

    fn 真(&self, v: 值) -> bool {
        match v {
            值::空 => false,
            值::布尔(b) => b,
            值::数(n) => n != 0.0,
            值::串(h) => match self.堆.槽.get(h.0 as usize) {
                Some(Some(堆对象::串(s))) => !s.is_empty(),
                _ => false,
            },
            值::元组(_) | 值::记录(_) => true,
        }
    }

    fn 可能收(&mut self) {
        if self.堆.用量 > 阈值.load(Ordering::Relaxed) as usize {
            let mut 根 = self.栈.clone();
            根.extend(self.槽.iter().copied());
            根.extend(self.全局.iter().map(|(_, v)| *v));
            self.堆.收集(&根);
        }
    }
}

fn 跑(码: &[指令], 槽数: usize, 串表: &[u16]) -> (i32, f64) {
    let mut 机 = 机 {
        槽: vec![值::空; 槽数],
        栈: Vec::new(),
        全局: Vec::new(),
        堆: 堆::新(),
        停机: None,
        步: 0,
    };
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
        if pc >= 码.len() {
            机.停机 = Some(错_跑出界);
            break;
        }
        match 码[pc] {
            指令::常量(x) => {
                机.栈.push(值::数(x));
                pc += 1;
            }
            指令::取(a) => {
                let v = 机.槽.get(a as usize).copied().unwrap_or(值::空);
                机.栈.push(v);
                pc += 1;
            }
            指令::存(a, _可写) => {
                let v = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                match 机.槽.get_mut(a as usize) {
                    Some(s) => {
                        *s = v;
                        pc += 1;
                    }
                    None => {
                        机.停机 = Some(错_槽越界);
                        break;
                    }
                }
            }
            指令::弃 => {
                机.弹();
                if 机.停机.is_some() {
                    break;
                }
                pc += 1;
            }
            指令::负 => {
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let x = 机.数(a);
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
                match (a, b) {
                    (值::数(x), 值::数(y)) => 机.栈.push(值::数(x + y)),
                    (值::元组(ha), 值::元组(hb)) => {
                        let mut 合 = Vec::new();
                        if let Some(Some(堆对象::元组(x))) = 机.堆.槽.get(ha.0 as usize) {
                            合.extend(x.iter().copied());
                        }
                        if let Some(Some(堆对象::元组(y))) = 机.堆.槽.get(hb.0 as usize) {
                            合.extend(y.iter().copied());
                        }
                        let h = 机.堆.放(堆对象::元组(合));
                        机.栈.push(值::元组(h));
                    }
                    _ => {
                        机.停机 = Some(错_类型);
                        break;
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
                let x = 机.数(a);
                let y = 机.数(b);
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
                let x = 机.数(a);
                let y = 机.数(b);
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
                let x = 机.数(a);
                let y = 机.数(b);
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
                return match v {
                    值::数(n) => (0, n),
                    _ => (错_类型, 0.0),
                };
            }
            指令::等 | 指令::不等 | 指令::小 | 指令::大 | 指令::小等 | 指令::大等 => {
                let b = 机.弹();
                let a = 机.弹();
                if 机.停机.is_some() {
                    break;
                }
                let 运算 = 码[pc];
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
                        指令::等 => 比 == 0,
                        指令::不等 => 比 != 0,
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
                    指令::等 => x == y,
                    指令::不等 => x != y,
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
                let x = 机.数(a);
                let y = 机.数(b);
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
                let idx = 机.数(i);
                if 机.停机.is_some() {
                    break;
                }
                let idx = idx.floor();
                if idx < 0.0 {
                    机.停机 = Some(错_越界);
                    break;
                }
                match t {
                    值::元组(h) => {
                        let mut 出 = None;
                        if let Some(Some(堆对象::元组(items))) = 机.堆.槽.get(h.0 as usize) {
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
        }
    }
    (机.停机.unwrap_or(0), 0.0)
}

/* ---------- 给 JS 那一侧的入口（wasm） ---------- */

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

/// 每条指令五个 u32：[op, a, b, f64 低 32, f64 高 32]。串表是另一块 u16 内存。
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
        let a = b[1];
        let bb = b[2];
        let val = f64::from_bits(((b[4] as u64) << 32) | (b[3] as u64));
        let instr = match b[0] {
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
            _ => return 错_编码,
        };
        码.push(instr);
        k += 1;
    }
    let (st, v) = 跑(&码, slots as usize, 串表);
    if st == 0 && !out.is_null() {
        unsafe {
            *out = v;
        }
    }
    st
}
