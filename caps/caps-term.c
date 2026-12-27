/* 终端组的能力面：标准 C 的实现（纯字符串六格 + 输入三格）。
 *
 * 与 capabilities.mjs 的 terminal 组对应：size、clear、escape、color、hide、show
 * 六格只返回字符串；isTTY、setRaw、readSync 三格真的碰标准输入。
 *
 * 这一组六格一个字都不写出去 —— CAPABILITIES.txt 第七组的原话：「把终端控制序列
 * 当作值交回，由调用者决定写给谁」。所以这里既不碰 stdout，也不问系统窗口大小。
 *
 * 交回 malloc 出来的字符串：与 file 组一样，所以也有一条 释放。
 *
 * 输入三格在不是终端时交回「不是」而不出错：isTTY 交回 0，setRaw 交回 0，
 * 同步读仍按 fd 读（管道也是 fd，照样读得动），读不动才交回 -1。
 */
#include "caps.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#include <io.h>
#include <windows.h>
#else
#include <unistd.h>
#include <termios.h>
#endif

static const char *const 终端声明[] = {
  "terminal.size",
  "terminal.escape",
  "terminal.raw_input",
  "terminal.read",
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

/* --- 输入三格 --- */

/* 标准输入是不是一个终端。与 JS 的 process.stdin.isTTY 同一个问题。 */
static int 是终端实现(void) {
#if defined(_WIN32)
  return _isatty(_fileno(stdin)) ? 1 : 0;
#else
  return isatty(fileno(stdin)) ? 1 : 0;
#endif
}

#if defined(_WIN32)
static DWORD 原件控制台模式;
static int 有原件模式 = 0;
#endif

/* 开关原始模式：成功交回 1，不是终端或失败交回 0。
 *
 * Windows 关掉行输入、回显与 Ctrl-C 处理三样（与 Node 的 setRawMode 同一组）；
 * POSIX 把那几位按 Node 的清单清掉，VMIN/VTIME 设成 1/0。关掉时把原件还回去。 */
static int 原始模式实现(int 开) {
#if defined(_WIN32)
  HANDLE h = GetStdHandle(STD_INPUT_HANDLE);
  DWORD 模式;
  if (h == INVALID_HANDLE_VALUE || h == NULL) return 0;
  if (!GetConsoleMode(h, &模式)) return 0;
  if (开) {
    if (!有原件模式) { 原件控制台模式 = 模式; 有原件模式 = 1; }
    模式 &= ~(DWORD)(ENABLE_ECHO_INPUT | ENABLE_LINE_INPUT | ENABLE_PROCESSED_INPUT);
  } else if (有原件模式) {
    模式 = 原件控制台模式;
    有原件模式 = 0;
  }
  return SetConsoleMode(h, 模式) ? 1 : 0;
#else
  struct termios 原件, 新;
  int fd = fileno(stdin);
  if (!isatty(fd)) return 0;
  if (tcgetattr(fd, &原件) != 0) return 0;
  if (!开) return tcsetattr(fd, TCSANOW, &原件) == 0 ? 1 : 0;
  新 = 原件;
  新.c_iflag &= ~(tcflag_t)(BRKINT | ICRNL | INPCK | ISTRIP | IXON);
  新.c_oflag &= ~(tcflag_t)(OPOST);
  新.c_cflag |= (tcflag_t)(CS8);
  新.c_lflag &= ~(tcflag_t)(ECHO | ICANON | IEXTEN | ISIG);
  新.c_cc[VMIN] = 1;
  新.c_cc[VTIME] = 0;
  return tcsetattr(fd, TCSANOW, &新) == 0 ? 1 : 0;
#endif
}

/* 从标准输入同步读最多 容量 字节。交回读到的字节数；0 是「没有」；-1 是错。 */
static long 同步读实现(char *出, long 容量) {
  long n;
  if (!出 || 容量 <= 0) return -1;
#if defined(_WIN32)
  {
    int r = _read(_fileno(stdin), 出, (unsigned int)容量);
    if (r < 0) return -1;
    n = (long)r;
  }
#else
  {
    ssize_t r = read(fileno(stdin), 出, (size_t)容量);
    if (r < 0) return -1;
    n = (long)r;
  }
#endif
  return n;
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
  .是终端 = 是终端实现,
  .原始模式 = 原始模式实现,
  .同步读 = 同步读实现,
  .释放 = 释放实现,
};

const Hmyr终端能力 *hmyr_默认终端能力(void) {
  return &桌面终端能力;
}

/* --- 空实现 ---
 *
 * 尺寸交回 0（出参不动），五个字符串交回 NULL，是终端交回 0，原始模式交回 0，
 * 同步读交回 -1。声明是空的，所以报告说它什么都不会 —— 而九格都有真函数，
 * 靠「有没有那个函数」会猜错。 */
static int 空尺寸(int *列, int *行) { (void)列; (void)行; return 0; }
static char *空清除(void) { return NULL; }
static char *空转义(const char *s) { (void)s; return NULL; }
static char *空颜色(int n) { (void)n; return NULL; }
static char *空隐藏(void) { return NULL; }
static char *空显示(void) { return NULL; }
static int 空是终端(void) { return 0; }
static int 空原始模式(int 开) { (void)开; return 0; }
static long 空同步读(char *出, long 容量) { (void)出; (void)容量; return -1; }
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
  .是终端 = 空是终端,
  .原始模式 = 空原始模式,
  .同步读 = 空同步读,
  .释放 = 空释放,
};

const Hmyr终端能力 *hmyr_空终端能力(void) {
  return &空终端能力;
}

size_t hmyr_终端成员表(const Hmyr终端能力 *能力, Hmyr能力成员 *出, size_t 容量) {
  static const char *const 名[] = {
    "size", "clear", "escape", "color", "hide", "show",
    "isTTY", "setRaw", "readSync"
  };
  size_t i;
  if (!出 || 容量 < 9) return 0;
  for (i = 0; i < 9; i++) {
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
    出[6].在 = 能力->是终端 ? 1 : 0;
    出[7].在 = 能力->原始模式 ? 1 : 0;
    出[8].在 = 能力->同步读 ? 1 : 0;
  }
  return 9;
}
