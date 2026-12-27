// owned 的状态机：四个状态、三个动作、一张转移表。
//
// 这一份是唯一真相 —— src/owned-check.mjs 的判定从这里来，而 tools/owned-state.hmoca
// 是它的 HMYR 镜像。两份对同一批输入必须给出同一份判定，test/owned-state.test.mjs 验那件事。
//
// 为什么值得单独抽出来：这套转移是 owned 那四层里唯一「有固定答案」的部分，
// 其余三层都在走树与看名字。而把它抽出来之后，「自举」这句话才有了一个可验的形状 ——
// 不是「把整个检查器用 HMYR 重写」，而是「把它的判定用 HMYR 写一遍，两份对答案」。
//
// 2026-12-18：转移表搬进 rust/owned-state/（wasm，439 字节）。这里留下状态与动作的
// 名字、错句的对照表，以及 合并 那一条（两个路径的状态汇合，纯字符串相等）。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const 空 = "empty";
export const 满 = "full";
export const 关 = "closed";
export const 移 = "moved";

const 根 = path.dirname(fileURLToPath(import.meta.url));
const 模块 = new WebAssembly.Module(fs.readFileSync(path.join(根, "..", "rust", "owned-state", "owned_state.wasm")));
const 导出 = new WebAssembly.Instance(模块).exports;

const 态码 = new Map([[空, 1], [满, 2], [关, 3], [移, 4]]);
const 码态 = [null, 空, 满, 关, 移];
const 错表 = [
  null,
  "was moved into another function earlier",
  "was closed before this point",
  "already holds a value here",
  "is empty here",
  "unknown action",
];
const 动作码 = (动作) => (动作 === "关" ? 1 : 动作 === "放" ? 2 : 动作 === "取" ? 3 : 0);

// 一次动作之后的判定。交回 { 态, 错 }：错是 null 或者一句英文（与检查器里的消息同源）。
export function 转移(态, 动作) {
  const r = 导出.transition(态码.get(态) ?? 0, 动作码(动作));
  const 态号 = r >> 8;
  const 错号 = r & 0xFF;
  return { 态: 态号 === 0 ? 态 : 码态[态号], 错: 错表[错号] };
}

// 两个路径的状态汇合：只有完全相同时才保得住，其余一律说不清（交回 null）。
export function 合并(甲, 乙) {
  if (甲 === undefined || 乙 === undefined) return null;
  return 甲 === 乙 ? 甲 : null;
}
