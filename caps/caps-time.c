/* 时间组的能力面：标准 C 的实现。
 *
 * 与 capabilities.mjs 的 time 组逐条对应：now、sleep。这一组不写世界，但它读的是
 * 一个一直在走的东西 —— 所以 CAPABILITIES.txt 第六组那句「要可复现的程序不该用
 * now_ms」写在最前面，不是事后提醒。
 *
 * 判据也因此不比「值」而比「关系」：两台机器上的墙钟本来就不是同一个数。判据要钉的
 * 是：都在合理范围（不是一个乱的值）、两次调用不减、睡了多久确实过了一段。
 *
 * 形状与 env 组一样：不复制，没有释放。
 */
#include "caps.h"

#include <math.h>
#include <stddef.h>

#ifdef _WIN32
#include <windows.h>
#else
#include <time.h>
#endif

static const char *const 时间声明[] = {
  "time.wall_clock",
  "time.sleep",
};

/* 自 Unix 纪元起的毫秒数。
 *
 * 为什么交回 double 而不是整数：毫秒数已经超过 32 位，而 JS 那一侧的值是一个
 * 双精度的数（Date.now()）。用 long long 也能装下，但两边一比就成了两种数，
 * 而「形状可以不同，行为必须相同」这一条在这里要求的是同一个数。
 *
 * Windows：GetSystemTimeAsFileTime 从 1601-01-01 起算，100 纳秒一格。到 1970 的
 * 差是 116444736000000000，除以 10000 得毫秒。
 * 别处：clock_gettime(CLOCK_REALTIME)。 */
static double 现在实现(void) {
#ifdef _WIN32
  FILETIME ft;
  ULARGE_INTEGER u;
  GetSystemTimeAsFileTime(&ft);
  u.LowPart = ft.dwLowDateTime;
  u.HighPart = ft.dwHighDateTime;
  return (double)((u.QuadPart - 116444736000000000ULL) / 10000ULL);
#else
  struct timespec ts;
  if (clock_gettime(CLOCK_REALTIME, &ts) != 0) return NAN;
  return (double)ts.tv_sec * 1000.0 + (double)(ts.tv_nsec / 1000000);
#endif
}

/* 睡 ms 毫秒，交回实际睡了多久。负的或零的毫秒按 0 算 —— 睡 0 毫秒是 0 毫秒，
 * 与 JS 那一侧同一个态度。 */
static long 睡实现(long 毫秒) {
  if (毫秒 <= 0) return 0;
#ifdef _WIN32
  Sleep((DWORD)毫秒);
  return 毫秒;
#else
  {
    struct timespec ts;
    ts.tv_sec = 毫秒 / 1000;
    ts.tv_nsec = (毫秒 % 1000) * 1000000L;
    nanosleep(&ts, NULL);
    return 毫秒;
  }
#endif
}

static const Hmyr时间能力 桌面时间能力 = {
  .声明 = 时间声明,
  .声明数 = (int)(sizeof(时间声明) / sizeof(时间声明[0])),
  .现在 = 现在实现,
  .睡 = 睡实现,
};

const Hmyr时间能力 *hmyr_默认时间能力(void) {
  return &桌面时间能力;
}

/* --- 空实现 ---
 *
 * 现在交回 NaN：0 是一个合法的时间（纪元那一刻），而「没有时间」与「纪元那一刻」
 * 是两件不同的事 —— 与 file 组说「-1 不是 0，因为 0 是合法的写入字节数」同一个理由。
 * 睡交回 -1：睡了多久不会是负的，所以 -1 在值域之外。 */
static double 空现在(void) { return NAN; }
static long 空睡(long 毫秒) { (void)毫秒; return -1; }

static const Hmyr时间能力 空时间能力 = {
  .声明 = NULL,
  .声明数 = 0,
  .现在 = 空现在,
  .睡 = 空睡,
};

const Hmyr时间能力 *hmyr_空时间能力(void) {
  return &空时间能力;
}

size_t hmyr_时间成员表(const Hmyr时间能力 *能力, Hmyr能力成员 *出, size_t 容量) {
  if (!出 || 容量 < 2) return 0;
  出[0].组 = "time";
  出[0].员 = "now";
  出[0].在 = 能力 && 能力->现在 ? 1 : 0;
  出[1].组 = "time";
  出[1].员 = "sleep";
  出[1].在 = 能力 && 能力->睡 ? 1 : 0;
  return 2;
}
