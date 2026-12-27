//! 宿主运行时的第一块：值、最小指令集与一个循环。
//!
//! 2026-12-18：按 design/RUSTHOST.txt 那一页开写。这一块只做数值子集 ——
//! 值只有 空 / 布尔 / 数(f64)，串与两种聚合值要等堆那一件（下一步）。
//! 指令是 常量、取、存、弃、负、加、减、乘、除、布尔、跳、假跳、真跳、返回，
//! 外加数值的 等、不等、小、大、小等、大等。
//!
//! 错误按 design/RUSTHOST.txt 第二条：记停机（Option<错码>），循环每步看一眼。

#[derive(Clone, Copy)]
enum 值 {
    空,
    布尔(bool),
    数(f64),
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
}

const 最大步数: u64 = 5_000_000;

const 错_除零: i32 = 1;
const 错_栈下溢: i32 = 2;
const 错_跑出界: i32 = 3;
const 错_步数超限: i32 = 4;
const 错_类型: i32 = 5;
const 错_编码: i32 = 6;
const 错_槽越界: i32 = 7;

fn 真(v: 值) -> bool {
    match v {
        值::空 => false,
        值::布尔(b) => b,
        值::数(n) => n != 0.0,
    }
}

struct 机 {
    槽: Vec<值>,
    栈: Vec<值>,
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
}

fn 跑(码: &[指令], 槽数: usize) -> (i32, f64) {
    let mut 机 = 机 {
        槽: vec![值::空; 槽数],
        栈: Vec::new(),
        停机: None,
        步: 0,
    };
    let mut pc: usize = 0;
    loop {
        if 机.停机.is_some() {
            break;
        }
        if 机.步 >= 最大步数 {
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
                let x = 机.数(a);
                let y = 机.数(b);
                if 机.停机.is_some() {
                    break;
                }
                机.栈.push(值::数(x + y));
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
                机.栈.push(值::布尔(真(a)));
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
                if !真(v) {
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
                if 真(v) {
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
                let x = 机.数(a);
                let y = 机.数(b);
                if 机.停机.is_some() {
                    break;
                }
                let r = match 码[pc] {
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

/// 每条指令五个 u32：[op, a, b, f64 低 32, f64 高 32]。
/// 交回：0 成功（out 里是结果），否则是错码。
#[no_mangle]
pub extern "C" fn run(ptr: *const u32, words: u32, slots: u32, out: *mut f64) -> i32 {
    let n = words as usize;
    if n % 5 != 0 {
        return 错_编码;
    }
    let w = unsafe { std::slice::from_raw_parts(ptr, n) };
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
            _ => return 错_编码,
        };
        码.push(instr);
        k += 1;
    }
    let (st, v) = 跑(&码, slots as usize);
    if st == 0 && !out.is_null() {
        unsafe {
            *out = v;
        }
    }
    st
}
