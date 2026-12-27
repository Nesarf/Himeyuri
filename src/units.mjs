// 码元序列：字符串的另一种实现，用定长整数数组存十六位的码元。
//
// 它还没有接进执行器。src/text.mjs 定义的是「一个字符串怎么算长短、怎么切、怎么比」，
// 而它现在的实现仍是宿主那份字符串。这一份要把同一套规矩落在码元序列上，
// 证明两件事能对上，再谈换掉。
//
// 与 src/f64.mjs 当初的位置一样：先证明自己与宿主给同一个答案，再谈接。
//
// 借的只有两样，都很薄：
//   一块能放十六位整数的内存（Uint16Array 就是它）
//   一个「这个整数是哪个字符」的原语（String.fromCharCode）
// 长度、下标、界内、切片、拼接、比较、码点拆代理对，全在这份里。
//
// 规矩照 src/text.mjs：长度按码元数、下标取一个码元、比较按码元序。
// 这一份不另立一套，它只是同一套规矩换了一个底。
//
// 2026-12-18：批 1 里第二件真迁走的 —— 切、拼、比、码点四个算法搬进 rust/units/
// （wasm）。这里留下薄壳：宿主串与码元序列的桥、长度与下标那几条直读、以及「述」。
// 每次调 wasm 前把数组放进线性内存，出来再读成新的 Uint16Array。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const 根 = path.dirname(fileURLToPath(import.meta.url));
const 模块 = new WebAssembly.Module(fs.readFileSync(path.join(根, "..", "rust", "units", "units.wasm")));
const 导出 = new WebAssembly.Instance(模块).exports;
const 内存 = 导出.memory;

const 视 = (ptr, len) => new Uint16Array(内存.buffer, ptr, len);

const 放入 = (a) => {
  const n = a.length > 0 ? a.length : 1;
  const p = 导出.alloc(n);
  if (a.length) 视(p, a.length).set(a);
  return p;
};

export const 是码元序列 = (v) => v instanceof Uint16Array;

// 宿主串与码元序列之间，各一个方向。这两个函数就是「桥」，别处不该出现。
export const 由宿主 = (s) => {
  const a = new Uint16Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
};
export const 成宿主 = (a) => {
  let s = "";
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return s;
};

// 一、长度：码元数。这里它就是数组的长度，而那正是规矩本来的意思。
export const 长 = (a) => a.length;

// 二、界内与取一个码元。
export const 在界内 = (a, i) => i >= 0 && i < a.length;
export const 元 = (a, i) => a[i];

// 三、切片。起止的夹取在 Rust 那一侧（范围与原来同一个规矩）。
export const 切 = (a, 起, 止) => {
  const n = a.length > 0 ? a.length : 1;
  const 入 = 放入(a);
  const 出区 = 导出.alloc(n);
  const 数 = 导出.units_slice(入, a.length, 起, 止, 出区);
  const 出 = new Uint16Array(数);
  if (数) 出.set(视(出区, 数));
  导出.free(入, n);
  导出.free(出区, n);
  return 出;
};

// 拼接：新建一块，两段各抄一遍。
export const 拼 = (a, b) => {
  const 共 = a.length + b.length;
  const 容 = 共 > 0 ? 共 : 1;
  const 入甲 = 放入(a);
  const 入乙 = 放入(b);
  const 出区 = 导出.alloc(容);
  const 数 = 导出.units_concat(入甲, a.length, 入乙, b.length, 出区);
  const 出 = new Uint16Array(数);
  if (数) 出.set(视(出区, 数));
  导出.free(入甲, a.length > 0 ? a.length : 1);
  导出.free(入乙, b.length > 0 ? b.length : 1);
  导出.free(出区, 容);
  return 出;
};

// 比较：按码元序，交回 -1 / 0 / 1。前缀相同的短的那个更小。
export const 比 = (a, b) => {
  const 入甲 = 放入(a);
  const 入乙 = 放入(b);
  const r = 导出.units_compare(入甲, a.length, 入乙, b.length);
  导出.free(入甲, a.length > 0 ? a.length : 1);
  导出.free(入乙, b.length > 0 ? b.length : 1);
  return r;
};

// 码点 → 一个或两个码元的序列。超出范围交回 null，调用处报哪一个编号是它的事。
export const 码点 = (cp) => {
  const 出区 = 导出.alloc(2);
  const 数 = 导出.units_codepoint(cp, 出区);
  let 出 = null;
  if (数 > 0) {
    出 = new Uint16Array(数);
    出.set(视(出区, 数));
  }
  导出.free(出区, 2);
  return 出;
};

// 用于报错与比较的那一层：码元序列要能写进一句话里。
// 它不走 成宿主（那会借字符），而是把每个码元按十六进制写出来。
export const 述 = (a) => {
  let s = "u16[";
  for (let i = 0; i < a.length; i++) {
    if (i) s += " ";
    s += a[i].toString(16).padStart(4, "0");
  }
  return s + "]";
};
