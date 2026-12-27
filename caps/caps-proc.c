/* 进程组的能力面：标准 C 的实现（三格：argv、chdir、cwd）。
 *
 * 与 capabilities.mjs 的 process 组对应，但 exec 那一格没有做 —— 它要管道、
 * 超时与跨平台启动，是下一块砖。声明里也不写 process.spawn，免得这一侧声称
 * 自己会。
 *
 * 与 env/path 组同一个形状：交回的字符串是 malloc 出来的（cwd），所以有一条
 * 释放。argv 不复制 —— 它指向 main 的 argv，活到进程结束。
 */
#include "caps.h"

#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#include <direct.h>
#define 切目录调用(p) _chdir(p)
#define 取目录调用(buf, n) _getcwd(buf, n)
#else
#include <unistd.h>
#define 切目录调用(p) chdir(p)
#define 取目录调用(buf, n) getcwd(buf, n)
#endif

static const char *const 进程声明[] = {
  "process.argv",
  "process.directory",
};

/* --- argv：由调用方登记一次 --- */
static int 登记数 = 0;
static const char *const *登记表 = NULL;

void hmyr_进程记参数(int 数, const char *const *表) {
  if (数 < 0) 数 = 0;
  登记数 = 数;
  登记表 = 表;
}

static int 参数实现(const char *const **出, int *数个) {
  if (出) *出 = 登记表;
  if (数个) *数个 = 登记数;
  return 登记表 ? 1 : 0;
}

/* --- 切目录：1 成功、0 失败 --- */
static int 切目录实现(const char *路径) {
  if (!路径 || !*路径) return 0;
  return 切目录调用(路径) == 0 ? 1 : 0;
}

/* --- 当前目录：malloc 串，容量不够就翻倍 --- */
static char *当前目录实现(void) {
  size_t 容 = 256;
  for (;;) {
    char *buf = (char *)malloc(容);
    if (!buf) return NULL;
    if (取目录调用(buf, 容)) return buf;
    free(buf);
    容 *= 2;
    if (容 > 65536) return NULL;
  }
}

static void 释放实现(char *s) {
  free(s);
}

static const Hmyr进程能力 桌面进程能力 = {
  .声明 = 进程声明,
  .声明数 = (int)(sizeof(进程声明) / sizeof(进程声明[0])),
  .参数 = 参数实现,
  .切目录 = 切目录实现,
  .当前目录 = 当前目录实现,
  .释放 = 释放实现,
};

const Hmyr进程能力 *hmyr_默认进程能力(void) {
  return &桌面进程能力;
}

/* --- 空实现 --- */
static int 空参数(const char *const **出, int *数个) {
  if (出) *出 = NULL;
  if (数个) *数个 = 0;
  return 0;
}
static int 空切目录(const char *路径) { (void)路径; return 0; }
static char *空当前目录(void) { return NULL; }
static void 空释放(char *s) { (void)s; }

static const Hmyr进程能力 空进程能力 = {
  .声明 = NULL,
  .声明数 = 0,
  .参数 = 空参数,
  .切目录 = 空切目录,
  .当前目录 = 空当前目录,
  .释放 = 空释放,
};

const Hmyr进程能力 *hmyr_空进程能力(void) {
  return &空进程能力;
}

/* 四格：argv、exec、chdir、cwd。exec 这一格这个版本里不在（0）—— 「没有」与
 * 「有但不做」是两件事，成员表只回答第一个。 */
size_t hmyr_进程成员表(const Hmyr进程能力 *能力, Hmyr能力成员 *出, size_t 容量) {
  static const char *const 名[] = { "argv", "exec", "chdir", "cwd" };
  size_t i;
  if (!出 || 容量 < 4) return 0;
  for (i = 0; i < 4; i++) {
    出[i].组 = "process";
    出[i].员 = 名[i];
    出[i].在 = 0;
  }
  if (能力) {
    出[0].在 = 能力->参数 ? 1 : 0;
    出[1].在 = 0;
    出[2].在 = 能力->切目录 ? 1 : 0;
    出[3].在 = 能力->当前目录 ? 1 : 0;
  }
  return 4;
}
