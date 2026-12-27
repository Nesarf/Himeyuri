// 从 vm/ucd-*.h 生成 rust/hmyr-host/src/ucd.rs 的常量表。
// 数据只认那四个头（C 那一侧与 Rust 这一侧共用同一份），不在这里另造一份。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const 读 = (名) => fs.readFileSync(path.join(ROOT, "vm", 名), "utf8");

const 取块 = (文本, 名) => {
  const i = 文本.indexOf(名 + "[] = {");
  if (i < 0) throw new Error("没有数组 " + 名);
  const 起 = 文本.indexOf("{", i) + 1;
  const 止 = 文本.indexOf("};", 起);
  return 文本.slice(起, 止);
};

const 数表 = (块) => [...块.matchAll(/0x([0-9A-Fa-f]+)u/g)].map((m) => parseInt(m[1], 16));
const 十六 = (n) => "0x" + n.toString(16);

const 区间 = (块) => {
  const 数 = 数表(块);
  if (数.length % 2 !== 0) throw new Error("区间表不是偶数");
  const 段 = [];
  for (let i = 0; i < 数.length; i += 2) 段.push(十六(数[i]) + ", " + 十六(数[i + 1]));
  return 段;
};

const 大小写表 = (块) => {
  const 条目 = [];
  const 式 = /{\s*0x([0-9A-Fa-f]+)u\s*,\s*(\d+)u\s*,\s*{\s*0x([0-9A-Fa-f]+)u,\s*0x([0-9A-Fa-f]+)u,\s*0x([0-9A-Fa-f]+)u\s*}\s*}/g;
  for (const m of 块.matchAll(式)) {
    条目.push("(" + 十六(parseInt(m[1], 16)) + ", " + m[2]
      + ", [" + 十六(parseInt(m[3], 16)) + ", " + 十六(parseInt(m[4], 16)) + ", " + 十六(parseInt(m[5], 16)) + "])");
  }
  return 条目;
};

const 分解表 = (块) => {
  const 条目 = [];
  const 式 = /{\s*0x([0-9A-Fa-f]+)u\s*,\s*(\d+)u\s*,\s*{([^}]*)}/g;
  for (const m of 块.matchAll(式)) {
    const 数 = [...m[3].matchAll(/0x([0-9A-Fa-f]+)u/g)].map((x) => 十六(parseInt(x[1], 16)));
    if (数.length !== 4) throw new Error("分解项不是四个单元: " + m[0]);
    条目.push("(" + 十六(parseInt(m[1], 16)) + ", " + m[2] + ", [" + 数.join(", ") + "])");
  }
  return 条目;
};

const 三列 = (块, 列) => {
  const 条目 = [];
  let 式;
  if (列 === 2) 式 = /{\s*0x([0-9A-Fa-f]+)u\s*,\s*(\d+)u\s*}/g;
  else 式 = /{\s*0x([0-9A-Fa-f]+)u\s*,\s*0x([0-9A-Fa-f]+)u\s*,\s*0x([0-9A-Fa-f]+)u\s*}/g;
  for (const m of 块.matchAll(式)) {
    const 项 = [];
    for (let k = 1; k <= 列; k++) 项.push(k === 2 && 列 === 2 ? m[2] : 十六(parseInt(m[k], 16)));
    条目.push("(" + 项.join(", ") + ")");
  }
  return 条目;
};

const 字 = 读("ucd-letter.h");
const 记 = 读("ucd-mark.h");
const 案 = 读("ucd-case.h");
const 归 = 读("ucd-nfc.h");

const 段落 = [];
const 加 = (名, 型, 行们) => {
  段落.push("pub const " + 名 + ": &[" + 型 + "] = &[");
  for (const 行 of 行们) 段落.push("    " + 行 + ",");
  段落.push("];");
  段落.push("");
};

加("UCD_LETTER_RANGES", "u32", 区间(取块(字, "ucd_letter_ranges")));
加("UCD_MARK_RANGES", "u32", 区间(取块(记, "ucd_mark_ranges")));
加("UCD_UPPER", "(u32, u8, [u16; 3])", 大小写表(取块(案, "ucd_upper_map")));
加("UCD_LOWER", "(u32, u8, [u16; 3])", 大小写表(取块(案, "ucd_lower_map")));
加("UCD_CASED_RANGES", "u32", 区间(取块(案, "ucd_cased_ranges")));
加("UCD_CASE_IGNORABLE_RANGES", "u32", 区间(取块(案, "ucd_case_ignorable_ranges")));
加("UCD_DECOMP", "(u32, u8, [u32; 4])", 分解表(取块(归, "ucd_decomp")));
加("UCD_CCC", "(u32, u8)", 三列(取块(归, "ucd_ccc"), 2));
加("UCD_COMP", "(u32, u32, u32)", 三列(取块(归, "ucd_comp"), 3));

const 出 = "// 由 tools/ucd-rust.mjs 从 vm/ucd-*.h 生成，别手改。\n\n" + 段落.join("\n");
fs.writeFileSync(path.join(ROOT, "rust", "hmyr-host", "src", "ucd.rs"), 出);
console.log("已写出 rust/hmyr-host/src/ucd.rs");
