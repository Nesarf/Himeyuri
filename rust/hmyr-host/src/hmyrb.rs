//! 读 .hmyrb 字节码文件（格式见 src/code-file.mjs）。
//!
//! 操作码表按名字排过序：0 加、1 赋值、2 布尔、3 调内置、4 调函数、5 常量、6 除、
//! 7 等、8 字段、9 大等、10 全域取、11 大、12 索引、13 跳、14 假跳、15 假跳留、
//! 16 真跳、17 真跳留、18 小等、19 取、20 小、21 余、22 乘、23 不等、24 负、25 非、
//! 26 弃、27 记录、28 返回、29 存、30 减、31 组、32 调方法、33 全域存。

use super::{函数, 指令, 跑程序, 字面值};

struct 读<'a> {
    b: &'a [u8],
    at: usize,
}

impl<'a> 读<'a> {
    fn u8(&mut self) -> Result<u8, i32> {
        if self.at + 1 > self.b.len() {
            return Err(super::错_编码);
        }
        let v = self.b[self.at];
        self.at += 1;
        Ok(v)
    }
    fn u16(&mut self) -> Result<u16, i32> {
        if self.at + 2 > self.b.len() {
            return Err(super::错_编码);
        }
        let v = u16::from_le_bytes([self.b[self.at], self.b[self.at + 1]]);
        self.at += 2;
        Ok(v)
    }
    fn u32(&mut self) -> Result<u32, i32> {
        if self.at + 4 > self.b.len() {
            return Err(super::错_编码);
        }
        let v = u32::from_le_bytes([self.b[self.at], self.b[self.at + 1], self.b[self.at + 2], self.b[self.at + 3]]);
        self.at += 4;
        Ok(v)
    }
    fn f64(&mut self) -> Result<f64, i32> {
        if self.at + 8 > self.b.len() {
            return Err(super::错_编码);
        }
        let mut b = [0u8; 8];
        b.copy_from_slice(&self.b[self.at..self.at + 8]);
        self.at += 8;
        Ok(f64::from_le_bytes(b))
    }
    fn 串(&mut self) -> Result<Vec<u16>, i32> {
        let n = self.u16()? as usize;
        let mut s = Vec::with_capacity(n);
        for _ in 0..n {
            s.push(self.u16()?);
        }
        Ok(s)
    }
}

fn 添串(表: &mut Vec<u16>, s: &[u16]) -> (u32, u32) {
    let off = 表.len() as u32;
    表.extend_from_slice(s);
    (off, s.len() as u32)
}

fn 添记录名表(表: &mut Vec<u16>, 名们: &[Vec<u16>]) -> u32 {
    let off = 表.len() as u32;
    for nm in 名们 {
        表.push(nm.len() as u16);
        表.extend_from_slice(nm);
    }
    off
}

// .hmyrb 的一个常量值（一条「常量」指令带一个任意值）。
// 它进字面表，宿主那一条 常量值(idx) 指令仍与文件里的这一条一一对应。
fn 读字面(r: &mut 读) -> Result<字面值, i32> {
    let t = r.u8()?;
    Ok(match t {
        0x00 => 字面值::空,
        0x01 => 字面值::数(r.f64()?),
        0x02 => 字面值::串(r.串()?),
        0x03 => 字面值::布尔(r.u8()? != 0),
        0x04 => {
            let n = r.u16()? as usize;
            let mut 项 = Vec::with_capacity(n);
            for _ in 0..n {
                项.push(读字面(r)?);
            }
            字面值::元组(项)
        }
        0x05 => {
            let n = r.u16()? as usize;
            let mut 字 = Vec::with_capacity(n);
            for _ in 0..n {
                let nm = r.串()?;
                字.push((nm, 读字面(r)?));
            }
            字面值::记录(字)
        }
        _ => return Err(super::错_编码),
    })
}

fn 读指令(r: &mut 读, op: u8, 码: &mut Vec<指令>, 表: &mut Vec<u16>, 字面们: &mut Vec<字面值>) -> Result<(), i32> {
    let 命 = |r: &mut 读, 表: &mut Vec<u16>| -> Result<(u32, u32), i32> {
        let s = r.串()?;
        Ok(添串(表, &s))
    };
    match op {
        0 => 码.push(指令::加),
        1 => 码.push(指令::赋值(r.u16()? as u32)),
        2 => 码.push(指令::布尔),
        3 => {
            let (off, len) = 命(r, 表)?;
            let argc = r.u16()? as u32;
            码.push(指令::调内置(off, len, argc));
        }
        4 => {
            let (off, len) = 命(r, 表)?;
            let argc = r.u16()? as u32;
            码.push(指令::调函数(off, len, argc));
        }
        5 => {
            let c = 读字面(r)?;
            let idx = 字面们.len() as u32;
            字面们.push(c);
            码.push(指令::常量值(idx));
        }
        6 => 码.push(指令::除),
        7 => 码.push(指令::等),
        8 => {
            let (off, len) = 命(r, 表)?;
            码.push(指令::字段(off, len));
        }
        9 => 码.push(指令::大等),
        10 => {
            let (off, len) = 命(r, 表)?;
            码.push(指令::全域取(off, len));
        }
        11 => 码.push(指令::大),
        12 => 码.push(指令::索引),
        13 => 码.push(指令::跳(r.u32()?)),
        14 => 码.push(指令::假跳(r.u32()?)),
        15 => 码.push(指令::假跳留(r.u32()?)),
        16 => 码.push(指令::真跳(r.u32()?)),
        17 => 码.push(指令::真跳留(r.u32()?)),
        18 => 码.push(指令::小等),
        19 => 码.push(指令::取(r.u16()? as u32)),
        20 => 码.push(指令::小),
        21 => 码.push(指令::余),
        22 => 码.push(指令::乘),
        23 => 码.push(指令::不等),
        24 => 码.push(指令::负),
        25 => 码.push(指令::非),
        26 => 码.push(指令::弃),
        27 => {
            let n = r.u16()? as usize;
            let mut 名们 = Vec::with_capacity(n);
            for _ in 0..n {
                名们.push(r.串()?);
            }
            let off = 添记录名表(表, &名们);
            码.push(指令::记录(off, n as u32));
        }
        28 => 码.push(指令::返回),
        29 => {
            let a = r.u16()? as u32;
            let 可写 = r.u8()? != 0;
            码.push(指令::存(a, 可写));
        }
        30 => 码.push(指令::减),
        31 => 码.push(指令::组(r.u16()? as u32)),
        32 => {
            let (off, len) = 命(r, 表)?;
            let argc = r.u16()? as u32;
            码.push(指令::调方法(off, len, argc));
        }
        33 => {
            let (off, len) = 命(r, 表)?;
            码.push(指令::全域存(off, len));
        }
        _ => return Err(super::错_编码),
    }
    Ok(())
}

pub struct 程序 {
    函数们: Vec<函数>,
    主: usize,
    码: Vec<指令>,
    串表: Vec<u16>,
    字面们: Vec<字面值>,
}

pub fn 读hmyrb(字节: &[u8], 入口名: &str) -> Result<程序, i32> {
    let mut r = 读 { b: 字节, at: 0 };
    for b in [0x48u8, 0x4d, 0x59, 0x52, 0x42] {
        if r.u8()? != b {
            return Err(super::错_编码);
        }
    }
    if r.u16()? != 1 {
        return Err(super::错_编码);
    }
    let 函数数 = r.u16()? as usize;
    let mut 函数们 = Vec::with_capacity(函数数);
    let mut 码: Vec<指令> = Vec::new();
    let mut 串表: Vec<u16> = Vec::new();
    let mut 字面们: Vec<字面值> = Vec::new();
    for _ in 0..函数数 {
        let 名 = r.串()?;
        let 参数量 = r.u16()? as usize;
        let 槽数 = r.u16()? as usize;
        let 效果数 = r.u16()? as usize;
        let mut 效果: Vec<String> = Vec::with_capacity(效果数);
        for _ in 0..效果数 {
            效果.push(String::from_utf16_lossy(&r.串()?));
        }
        let 条数 = r.u32()? as usize;
        let 码起 = 码.len();
        for _ in 0..条数 {
            let op = r.u8()?;
            读指令(&mut r, op, &mut 码, &mut 串表, &mut 字面们)?;
        }
        let 码长 = 码.len() - 码起;
        函数们.push(函数 { 名, 参数量, 槽数, 效果, 码起, 码长 });
    }
    let 全局数 = r.u16()? as usize;
    for _ in 0..全局数 {
        let _ = r.串()?;
    }
    let 入口: Vec<u16> = 入口名.encode_utf16().collect();
    let 主 = match 函数们.iter().position(|f| f.名 == 入口) {
        Some(i) => i,
        None => return Err(super::错_未定义),
    };
    Ok(程序 { 函数们, 主, 码, 串表, 字面们 })
}

/// 读一份 .hmyrb 并跑它，入口默认 main（交给调用方给名字）。世界那侧不注入。
pub fn 跑hmyrb(字节: &[u8], 入口名: &str) -> (i32, f64) {
    跑hmyrb带世界(字节, 入口名, None)
}

/// 带世界对象的那一份：hmyr-cli 把 hmyr-caps 的桌面能力适配后传进来。
pub fn 跑hmyrb带世界(字节: &[u8], 入口名: &str, 世界: Option<std::rc::Rc<dyn super::世界>>) -> (i32, f64) {
    match 读hmyrb(字节, 入口名) {
        Ok(p) => 跑程序(&p.函数们, p.主, &p.码, &p.串表, &p.字面们, 世界),
        Err(e) => (e, 0.0),
    }
}
