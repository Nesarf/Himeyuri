/* 终端组的能力面：标准 C 的实现（纯字符串那六格）。
 *
 * 与 capabilities.mjs 的 terminal 组对应：size、clear、escape、color、hide、show。
 * 输入那三格（isTTY、setRaw、readSync）要真的有一个终端在场，留给下一块砖。
 *
 * 这一组一个字都不写出去 —— CAPABILITIES.txt 第七组的原话：「把终端控制序列当作
 * 值交回，由调用者决定写给谁」。所以这里既不碰 stdout，也不问系统窗口大小。
 *
 * 交回 malloc 出来的字符串：与 file 组一样，所以也有一条 释放。
 */
#include "caps.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *const 终端声明[] = {
  "terminal.size",
  "terminal.escape",
};

/* 终端尺寸：与 JS 那一侧同一个默认值（options 没给时 80x24）。 */
static int 尺寸实现(int *列, int *行) {
  if (!列 || !行) return 0;
  *列 = 80;
  *行 = 24;
  return 1;
}

/* 一个 ESC[ 前缀加一段。调用方交出要跟在前缀后面的那截。 */
static char *带前缀(const char *尾) {
  size_t n = strlen(尾);
  char *s = (char *)malloc(2 + n + 1);
  if (!s) return NULL;
  s[0] = 0x1b;
  s[1] = '[';
  if (n) memcpy(s + 2, 尾, n);
  s[2 + n] = '\0';
  return s;
}

/* 清屏：与 JS 那一侧的 转义("2J") + 转义("H") 同一串。 */
static char *清除实现(void) {
  return 带前缀("2J\x1b[H");
}

static char *转义实现(const char *s) {
  if (!s) return NULL;
  return 带前缀(s);
}

/* 颜色：ESC[ + 数字 + m。与 JS 那一侧的 转义(String(n) + "m") 同一串。 */
static char *颜色实现(int n) {
  char 数字[32];
  snprintf(数字, sizeof(数字), "%dm", n);
  return 带前缀(数字);
}

static char *隐藏实现(void) {
  return 带前缀("?25l");
}

static char *显示实现(void) {
  return 带前缀("?25h");
}

static void 释放实现(char *s) {
  free(s);
}

static const Hmyr终端能力 桌面终端能力 = {
  .声明 = 终端声明,
  .声明数 = (int)(sizeof(终端声明) / sizeof(终端声明[0])),
  .尺寸 = 尺寸实现,
  .清除 = 清除实现,
  .转义 = 转义实现,
  .颜色 = 颜色实现,
  .隐藏 = 隐藏实现,
  .显示 = 显示实现,
  .释放 = 释放实现,
};

const Hmyr终端能力 *hmyr_默认终端能力(void) {
  return &桌面终端能力;
}

/* --- 空实现 ---
 *
 * 尺寸交回 0（出参不动），五个字符串交回 NULL。声明是空的，所以报告说它什么
 * 都不会 —— 而六格都有真函数，靠「有没有那个函数」会猜错。 */
static int 空尺寸(int *列, int *行) { (void)列; (void)行; return 0; }
static char *空清除(void) { return NULL; }
static char *空转义(const char *s) { (void)s; return NULL; }
static char *空颜色(int n) { (void)n; return NULL; }
static char *空隐藏(void) { return NULL; }
static char *空显示(void) { return NULL; }
static void 空释放(char *s) { (void)s; }

static const Hmyr终端能力 空终端能力 = {
  .声明 = NULL,
  .声明数 = 0,
  .尺寸 = 空尺寸,
  .清除 = 空清除,
  .转义 = 空转义,
  .颜色 = 空颜色,
  .隐藏 = 空隐藏,
  .显示 = 空显示,
  .释放 = 空释放,
};

const Hmyr终端能力 *hmyr_空终端能力(void) {
  return &空终端能力;
}

size_t hmyr_终端成员表(const Hmyr终端能力 *能力, Hmyr能力成员 *出, size_t 容量) {
  static const char *const 名[] = { "size", "clear", "escape", "color", "hide", "show" };
  size_t i;
  if (!出 || 容量 < 6) return 0;
  for (i = 0; i < 6; i++) {
    出[i].组 = "terminal";
    出[i].员 = 名[i];
    出[i].在 = 0;
  }
  if (能力) {
    出[0].在 = 能力->尺寸 ? 1 : 0;
    出[1].在 = 能力->清除 ? 1 : 0;
    出[2].在 = 能力->转义 ? 1 : 0;
    出[3].在 = 能力->颜色 ? 1 : 0;
    出[4].在 = 能力->隐藏 ? 1 : 0;
    出[5].在 = 能力->显示 ? 1 : 0;
  }
  return 6;
}
