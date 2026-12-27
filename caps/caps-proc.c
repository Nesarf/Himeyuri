/* 进程组的能力面：标准 C 的实现（四格：argv、exec、chdir、cwd）。
 *
 * 与 capabilities.mjs 的 process 组对应。exec 交回契约里 run_program 那条记录的
 * 形状：退出码（没有退出码时 -1）、stdout、stderr、timedOut 与 error 的错误码。
 * 记录是对外的事实，不是异常：跑不起来也照实报告。
 *
 * 与 env/path 组同一个形状：交回的字符串是 malloc 出来的（cwd），所以有一条 释放。
 * argv 不复制 —— 它指向 main 的 argv，活到进程结束。
 * exec 的两块内存（输出与错误）由 释放结果 收掉。
 */
#include "caps.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#include <direct.h>
#include <io.h>
#include <windows.h>
#define 切目录调用(p) _chdir(p)
#define 取目录调用(buf, n) _getcwd(buf, n)
#else
#include <errno.h>
#include <poll.h>
#include <signal.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#define 切目录调用(p) chdir(p)
#define 取目录调用(buf, n) getcwd(buf, n)
#endif

static const char *const 进程声明[] = {
  "process.argv",
  "process.spawn",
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

static void 释放结果实现(Hmyr执行结果 *r) {
  if (!r) return;
  free(r->输出);
  free(r->错误);
  r->输出 = NULL;
  r->错误 = NULL;
  r->输出长 = 0;
  r->错误长 = 0;
}

/* --- exec 的公用零件 --- */

/* 收集上限：契约里写着一次最多收 8 MB，超出报 ENOBUFS。 */
static const size_t 收集上限 = (size_t)8 * 1024 * 1024;

/* 一个会长大的字节缓冲（NUL 结尾）。 */
typedef struct {
  char *p;
  size_t 长;
  size_t 容;
} 缓冲;

static int 缓冲添(缓冲 *b, const char *s, size_t n) {
  if (b->长 + n + 1 > b->容) {
    size_t 新 = b->容 ? b->容 : 256;
    char *q;
    while (新 < b->长 + n + 1) 新 *= 2;
    q = (char *)realloc(b->p, 新);
    if (!q) return 0;
    b->p = q;
    b->容 = 新;
  }
  if (n) memcpy(b->p + b->长, s, n);
  b->长 += n;
  b->p[b->长] = '\0';
  return 1;
}

static int 缓冲就绪(缓冲 *b) {
  if (b->p) return 1;
  b->p = (char *)malloc(8);
  if (!b->p) return 0;
  b->容 = 8;
  b->长 = 0;
  b->p[0] = '\0';
  return 1;
}

static int 写入结果(Hmyr执行结果 *出, 缓冲 *出buf, 缓冲 *错buf) {
  出->输出 = 出buf->p;
  出->输出长 = 出buf->长;
  出->错误 = 错buf->p;
  出->错误长 = 错buf->长;
  return 1;
}

#ifdef _WIN32

/* UTF-8 → UTF-16。 */
static wchar_t *转宽(const char *utf8) {
  int n;
  wchar_t *w;
  if (!utf8) return NULL;
  n = MultiByteToWideChar(CP_UTF8, 0, utf8, -1, NULL, 0);
  if (n <= 0) return NULL;
  w = (wchar_t *)malloc((size_t)n * sizeof(wchar_t));
  if (!w) return NULL;
  if (MultiByteToWideChar(CP_UTF8, 0, utf8, -1, w, n) <= 0) { free(w); return NULL; }
  return w;
}

/* 给命令行里的一个参数加引号：外面套一对双引号，内部的双引号用 \" 转。 */
static int 加引号(缓冲 *b, const char *s) {
  size_t i, n = strlen(s);
  if (!缓冲添(b, "\"", 1)) return 0;
  for (i = 0; i < n; i++) {
    if (s[i] == '"') {
      if (!缓冲添(b, "\\\"", 2)) return 0;
    } else if (!缓冲添(b, &s[i], 1)) return 0;
  }
  return 缓冲添(b, "\"", 1);
}

/* 拼命令行：命令本身也加引号，后面每个参数一块。 */
static int 拼命令行(缓冲 *b, const char *命令, const char *const *参, int 参个数) {
  int i;
  if (!加引号(b, 命令)) return 0;
  for (i = 0; i < 参个数; i++) {
    if (!缓冲添(b, " ", 1)) return 0;
    if (!加引号(b, 参[i] ? 参[i] : "")) return 0;
  }
  return 1;
}

/* Win32 错误 → 契约里那种 errno 名字。认不出来的写成 ERROR_<n>。 */
static void 错误名(DWORD e, char *容) {
  const char *名 = NULL;
  switch (e) {
    case ERROR_FILE_NOT_FOUND: 名 = "ENOENT"; break;
    case ERROR_PATH_NOT_FOUND: 名 = "ENOENT"; break;
    case ERROR_ACCESS_DENIED:  名 = "EACCES"; break;
    case ERROR_NOT_ENOUGH_MEMORY:
    case ERROR_OUTOFMEMORY:    名 = "ENOMEM"; break;
    case ERROR_TIMEOUT:        名 = "ETIMEDOUT"; break;
    case ERROR_BUFFER_OVERFLOW: 名 = "ENOBUFS"; break;
    default: break;
  }
  if (名) snprintf(容, 32, "%s", 名);
  else snprintf(容, 32, "ERROR_%lu", (unsigned long)e);
}

static int 执行实现(const char *命令, const char *const *参, int 参个数, int 超时毫秒,
                    const char *目录, Hmyr执行结果 *出) {
  缓冲 行 = {0}, 出buf = {0}, 错buf = {0};
  wchar_t *w行 = NULL, *w目录 = NULL;
  HANDLE 出读 = NULL, 出写 = NULL, 错读 = NULL, 错写 = NULL;
  HANDLE 空入;
  STARTUPINFOW si;
  PROCESS_INFORMATION pi;
  DWORD 起, 码;
  int i, 出完 = 0, 错完 = 0, 到点 = 0, 超限 = 0;
  BOOL 成;

  if (!命令 || !*命令 || !出) return 0;
  memset(出, 0, sizeof(*出));
  出->退出码 = -1;
  if (超时毫秒 <= 0) 超时毫秒 = 10000;

  if (!拼命令行(&行, 命令, 参, 参个数)) { free(行.p); return 0; }
  w行 = 转宽(行.p);
  free(行.p);
  if (!w行) return 0;
  if (目录 && *目录) w目录 = 转宽(目录);

  {
    SECURITY_ATTRIBUTES sa;
    sa.nLength = (DWORD)sizeof(sa);
    sa.lpSecurityDescriptor = NULL;
    sa.bInheritHandle = TRUE;
    if (!CreatePipe(&出读, &出写, &sa, 0)) goto 清理;
    if (!CreatePipe(&错读, &错写, &sa, 0)) goto 清理;
    SetHandleInformation(出读, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(错读, HANDLE_FLAG_INHERIT, 0);
  }

  空入 = GetStdHandle(STD_INPUT_HANDLE);
  memset(&si, 0, sizeof(si));
  si.cb = (DWORD)sizeof(si);
  si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
  si.wShowWindow = SW_HIDE;
  si.hStdInput = 空入;
  si.hStdOutput = 出写;
  si.hStdError = 错写;
  memset(&pi, 0, sizeof(pi));
  成 = CreateProcessW(NULL, w行, NULL, NULL, TRUE, CREATE_NO_WINDOW, NULL, w目录, &si, &pi);
  if (!成) {
    DWORD e = GetLastError();
    错误名(e, 出->错误码);
    goto 清理;
  }
  CloseHandle(出写); 出写 = NULL;
  CloseHandle(错写); 错写 = NULL;

  if (!缓冲就绪(&出buf) || !缓冲就绪(&错buf)) goto 清理;

  起 = GetTickCount();
  for (;;) {
    char 小[4096];
    int 还在读 = 0;

    if (!出完) {
      DWORD 可用 = 0;
      if (PeekNamedPipe(出读, NULL, 0, NULL, &可用, NULL)) {
        还在读 = 1;
        while (可用) {
          DWORD 读 = 0;
          DWORD 要 = 可用 > (DWORD)sizeof(小) ? (DWORD)sizeof(小) : 可用;
          if (!ReadFile(出读, 小, 要, &读, NULL) || 读 == 0) break;
          if (出buf.长 + 读 > 收集上限) { 超限 = 1; break; }
          if (!缓冲添(&出buf, 小, 读)) break;
          可用 -= 读;
          if (超限) break;
        }
        if (超限) 出完 = 1;
      } else {
        出完 = 1;
      }
    }
    if (!错完) {
      DWORD 可用 = 0;
      if (PeekNamedPipe(错读, NULL, 0, NULL, &可用, NULL)) {
        还在读 = 1;
        while (可用) {
          DWORD 读 = 0;
          DWORD 要 = 可用 > (DWORD)sizeof(小) ? (DWORD)sizeof(小) : 可用;
          if (!ReadFile(错读, 小, 要, &读, NULL) || 读 == 0) break;
          if (错buf.长 + 读 > 收集上限) { 超限 = 1; break; }
          if (!缓冲添(&错buf, 小, 读)) break;
          可用 -= 读;
          if (超限) break;
        }
        if (超限) 错完 = 1;
      } else {
        错完 = 1;
      }
    }

    if (超限) break;
    if (WaitForSingleObject(pi.hProcess, 0) == WAIT_OBJECT_0 && 出完 && 错完) break;
    if (!还在读) {
      if (GetTickCount() - 起 >= (DWORD)超时毫秒) { 到点 = 1; break; }
      Sleep(2);
    }
  }

  if (到点) {
    出->超时 = 1;
    出->退出码 = -1;
    snprintf(出->错误码, sizeof(出->错误码), "ETIMEDOUT");
    TerminateProcess(pi.hProcess, 1);
    WaitForSingleObject(pi.hProcess, 2000);
  } else if (超限) {
    snprintf(出->错误码, sizeof(出->错误码), "ENOBUFS");
    出->退出码 = -1;
    TerminateProcess(pi.hProcess, 1);
    WaitForSingleObject(pi.hProcess, 2000);
  } else if (GetExitCodeProcess(pi.hProcess, &码)) {
    出->退出码 = (int)码;
  }

  写入结果(出, &出buf, &错buf);
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);

清理:
  if (出写) CloseHandle(出写);
  if (错写) CloseHandle(错写);
  if (出读) CloseHandle(出读);
  if (错读) CloseHandle(错读);
  free(w行);
  free(w目录);
  if (!出->输出) 出->输出 = 出buf.p;
  if (!出->错误) 出->错误 = 错buf.p;
  出->输出长 = 出buf.长;
  出->错误长 = 错buf.长;
  return 1;
}

#else

/* POSIX：fork + execvp + poll。 */

static const char *错误名(int e) {
  switch (e) {
    case ENOENT: return "ENOENT";
    case EACCES: return "EACCES";
    case ENOMEM: return "ENOMEM";
    case ETIMEDOUT: return "ETIMEDOUT";
    case ENOBUFS: return "ENOBUFS";
    default: return "EPOSIX";
  }
}

static int 执行实现(const char *命令, const char *const *参, int 参个数, int 超时毫秒,
                    const char *目录, Hmyr执行结果 *出) {
  int 出管[2], 错管[2], 信管[2];
  pid_t pid;
  缓冲 出buf = {0}, 错buf = {0};
  struct pollfd pfd[2];
  int 出完 = 0, 错完 = 0, 到点 = 0, 超限 = 0;
  struct timespec 起, 今;
  long 已过;
  int 状态 = 0;
  int 收到错误码 = 0;

  if (!命令 || !*命令 || !出) return 0;
  memset(出, 0, sizeof(*出));
  出->退出码 = -1;
  if (超时毫秒 <= 0) 超时毫秒 = 10000;

  if (pipe(出管) || pipe(错管) || pipe(信管)) return 0;
  pid = fork();
  if (pid < 0) { close(出管[0]); close(出管[1]); close(错管[0]); close(错管[1]); close(信管[0]); close(信管[1]); return 0; }
  if (pid == 0) {
    char **av;
    int i;
    close(出管[0]); close(错管[0]); close(信管[0]);
    dup2(出管[1], 1); dup2(错管[1], 2);
    close(出管[1]); close(错管[1]);
    if (目录 && *目录 && chdir(目录) != 0) {
      int e = errno;
      (void)write(信管[1], &e, sizeof(e));
      _exit(127);
    }
    av = (char **)malloc(((size_t)参个数 + 2) * sizeof(char *));
    if (!av) _exit(127);
    av[0] = (char *)命令;
    for (i = 0; i < 参个数; i++) av[i + 1] = (char *)(参[i] ? 参[i] : "");
    av[参个数 + 1] = NULL;
    execvp(命令, av);
    {
      int e = errno;
      (void)write(信管[1], &e, sizeof(e));
    }
    _exit(127);
  }
  close(出管[1]); close(错管[1]);

  clock_gettime(CLOCK_MONOTONIC, &起);
  for (;;) {
    int r;
    pfd[0].fd = 出完 ? -1 : 出管[0];
    pfd[0].events = POLLIN;
    pfd[1].fd = 错完 ? -1 : 错管[0];
    pfd[1].events = POLLIN;
    r = poll(pfd, 2, 50);
    if (r > 0) {
      int k;
      for (k = 0; k < 2; k++) {
        if (pfd[k].fd < 0) continue;
        if (pfd[k].revents & POLLIN) {
          char 小[4096];
          ssize_t n = read(pfd[k].fd, 小, sizeof(小));
          if (n > 0) {
            if ((k == 0 ? 出buf.长 : 错buf.长) + (size_t)n > 收集上限) { 超限 = 1; break; }
            if (!缓冲添(k == 0 ? &出buf : &错buf, 小, (size_t)n)) break;
          } else if (n == 0) {
            if (k == 0) 出完 = 1; else 错完 = 1;
          }
        } else if (pfd[k].revents & (POLLHUP | POLLERR)) {
          if (k == 0) 出完 = 1; else 错完 = 1;
        }
      }
      if (超限) break;
    }
    if (出完 && 错完) break;
    clock_gettime(CLOCK_MONOTONIC, &今);
    已过 = (今.tv_sec - 起.tv_sec) * 1000L + (今.tv_nsec - 起.tv_nsec) / 1000000L;
    if (已过 >= 超时毫秒) { 到点 = 1; break; }
  }

  if (到点) {
    出->超时 = 1;
    出->退出码 = -1;
    snprintf(出->错误码, sizeof(出->错误码), "ETIMEDOUT");
    kill(pid, SIGKILL);
    waitpid(pid, &状态, 0);
  } else if (超限) {
    snprintf(出->错误码, sizeof(出->错误码), "ENOBUFS");
    kill(pid, SIGKILL);
    waitpid(pid, &状态, 0);
  } else {
    waitpid(pid, &状态, 0);
    if (WIFEXITED(状态)) 出->退出码 = WEXITSTATUS(状态);
    else if (WIFSIGNALED(状态)) 出->退出码 = -1;
  }

  {
    int e = 0;
    if (read(信管[0], &e, sizeof(e)) == (ssize_t)sizeof(e)) {
      收到错误码 = 1;
      snprintf(出->错误码, sizeof(出->错误码), "%s", 错误名(e));
    }
  }
  close(信管[0]); close(信管[1]);
  close(出管[0]); close(错管[0]);
  (void)收到错误码;

  写入结果(出, &出buf, &错buf);
  return 1;
}

#endif

static const Hmyr进程能力 桌面进程能力 = {
  .声明 = 进程声明,
  .声明数 = (int)(sizeof(进程声明) / sizeof(进程声明[0])),
  .参数 = 参数实现,
  .执行 = 执行实现,
  .切目录 = 切目录实现,
  .当前目录 = 当前目录实现,
  .释放 = 释放实现,
  .释放结果 = 释放结果实现,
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
static int 空执行(const char *命令, const char *const *参, int 参个数, int 超时毫秒,
                  const char *目录, Hmyr执行结果 *出) {
  (void)命令; (void)参; (void)参个数; (void)超时毫秒; (void)目录; (void)出;
  return 0;
}
static int 空切目录(const char *路径) { (void)路径; return 0; }
static char *空当前目录(void) { return NULL; }
static void 空释放(char *s) { (void)s; }
static void 空释放结果(Hmyr执行结果 *r) { (void)r; }

static const Hmyr进程能力 空进程能力 = {
  .声明 = NULL,
  .声明数 = 0,
  .参数 = 空参数,
  .执行 = 空执行,
  .切目录 = 空切目录,
  .当前目录 = 空当前目录,
  .释放 = 空释放,
  .释放结果 = 空释放结果,
};

const Hmyr进程能力 *hmyr_空进程能力(void) {
  return &空进程能力;
}

/* 四格：argv、exec、chdir、cwd —— 这一版四格都在。 */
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
    出[1].在 = 能力->执行 ? 1 : 0;
    出[2].在 = 能力->切目录 ? 1 : 0;
    出[3].在 = 能力->当前目录 ? 1 : 0;
  }
  return 4;
}
