/* 线程组的能力面：标准 C 的实现（上限、spawn、signal、load、store、wait）。
 *
 * 与 capabilities.mjs 的 thread 组对应。JS 的 spawn 收脚本地址（worker_threads 的
 * Worker），C 这一侧收一个函数指针与它的一根参数 —— 同一件事在两种语言里的说法。
 *
 * 信号是一根 malloc 出来的 32 位整数（0 表示还在跑）。
 * 窗口走 Interlocked（Windows）或 __atomic 内建（GCC/Clang），
 * 「等」循环看它，超时交回 0。
 *
 * 线程一律 detached：能力层不保留句柄，起过就算，活到它自己结束。
 */
#include "caps.h"

#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#include <windows.h>
#else
#include <pthread.h>
#include <time.h>
#endif

static const char *const 线程声明[] = {
  "thread.spawn",
};

/* 把「函数 + 参数」包成一个对象，交给线程入口。 */
typedef struct {
  void (*函数)(void *);
  void *参数;
} 起子;

#if defined(_WIN32)

static DWORD WINAPI 线程入口(LPVOID 参) {
  起子 *k = (起子 *)参;
  void (*f)(void *) = k->函数;
  void *a = k->参数;
  free(k);
  f(a);
  return 0;
}

static int 启动实现(void (*函数)(void *), void *参数) {
  HANDLE h;
  起子 *k;
  if (!函数) return 0;
  k = (起子 *)malloc(sizeof(起子));
  if (!k) return 0;
  k->函数 = 函数;
  k->参数 = 参数;
  h = CreateThread(NULL, 0, 线程入口, k, 0, NULL);
  if (!h) { free(k); return 0; }
  CloseHandle(h);
  return 1;
}

static int *信号实现(void) {
  return (int *)calloc(1, sizeof(int));
}

static int 载实现(const int *信号) {
  if (!信号) return 0;
  return (int)InterlockedCompareExchange((LONG volatile *)信号, 0, 0);
}

static void 存实现(int *信号, int 值) {
  if (!信号) return;
  InterlockedExchange((LONG volatile *)信号, (LONG)值);
}

static int 等实现(const int *信号, int 毫秒) {
  DWORD 起;
  if (!信号) return 0;
  if (毫秒 <= 0) {
    for (;;) {
      if (载实现(信号) != 0) return 1;
      Sleep(1);
    }
  }
  起 = GetTickCount();
  for (;;) {
    if (载实现(信号) != 0) return 1;
    if ((long)((DWORD)GetTickCount() - 起) >= (long)毫秒) return 0;
    Sleep(1);
  }
}

#else

static void *线程入口(void *参) {
  起子 *k = (起子 *)参;
  void (*f)(void *) = k->函数;
  void *a = k->参数;
  free(k);
  f(a);
  return NULL;
}

static int 启动实现(void (*函数)(void *), void *参数) {
  pthread_t t;
  pthread_attr_t attr;
  起子 *k;
  if (!函数) return 0;
  k = (起子 *)malloc(sizeof(起子));
  if (!k) return 0;
  k->函数 = 函数;
  k->参数 = 参数;
  pthread_attr_init(&attr);
  pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
  if (pthread_create(&t, &attr, 线程入口, k) != 0) {
    pthread_attr_destroy(&attr);
    free(k);
    return 0;
  }
  pthread_attr_destroy(&attr);
  return 1;
}

static int *信号实现(void) {
  return (int *)calloc(1, sizeof(int));
}

static int 载实现(const int *信号) {
  if (!信号) return 0;
  return __atomic_load_n((const int *)信号, __ATOMIC_ACQUIRE);
}

static void 存实现(int *信号, int 值) {
  if (!信号) return;
  __atomic_store_n(信号, 值, __ATOMIC_RELEASE);
}

static int 等实现(const int *信号, int 毫秒) {
  struct timespec 睡 = {0, 1000000L};  /* 1 毫秒 */
  long 已过 = 0;
  if (!信号) return 0;
  for (;;) {
    if (载实现(信号) != 0) return 1;
    if (毫秒 > 0 && 已过 >= 毫秒) return 0;
    nanosleep(&睡, NULL);
    if (毫秒 > 0) 已过 += 1;
  }
}

#endif

static void 释放信号实现(int *信号) {
  free(信号);
}

static const Hmyr线程能力 桌面线程能力 = {
  .声明 = 线程声明,
  .声明数 = (int)(sizeof(线程声明) / sizeof(线程声明[0])),
  .上限 = 0,
  .启动 = 启动实现,
  .信号 = 信号实现,
  .载 = 载实现,
  .存 = 存实现,
  .等 = 等实现,
  .释放信号 = 释放信号实现,
};

const Hmyr线程能力 *hmyr_默认线程能力(void) {
  return &桌面线程能力;
}

/* --- 空实现：五格都是真函数，一调就拒 --- */
static int 空启动(void (*函数)(void *), void *参数) { (void)函数; (void)参数; return 0; }
static int *空信号(void) { return NULL; }
static int 空载(const int *信号) { (void)信号; return 0; }
static void 空存(int *信号, int 值) { (void)信号; (void)值; }
static int 空等(const int *信号, int 毫秒) { (void)信号; (void)毫秒; return 0; }
static void 空释放信号(int *信号) { (void)信号; }

static const Hmyr线程能力 空线程能力 = {
  .声明 = NULL,
  .声明数 = 0,
  .上限 = 0,
  .启动 = 空启动,
  .信号 = 空信号,
  .载 = 空载,
  .存 = 空存,
  .等 = 空等,
  .释放信号 = 空释放信号,
};

const Hmyr线程能力 *hmyr_空线程能力(void) {
  return &空线程能力;
}

size_t hmyr_线程成员表(const Hmyr线程能力 *能力, Hmyr能力成员 *出, size_t 容量) {
  static const char *const 名[] = { "spawn", "signal", "load", "store", "wait" };
  size_t i;
  if (!出 || 容量 < 5) return 0;
  for (i = 0; i < 5; i++) {
    出[i].组 = "thread";
    出[i].员 = 名[i];
    出[i].在 = 0;
  }
  if (能力) {
    出[0].在 = 能力->启动 ? 1 : 0;
    出[1].在 = 能力->信号 ? 1 : 0;
    出[2].在 = 能力->载 ? 1 : 0;
    出[3].在 = 能力->存 ? 1 : 0;
    出[4].在 = 能力->等 ? 1 : 0;
  }
  return 5;
}
