/* 环境组的能力面：标准 C 的实现。
 *
 * 与 capabilities.mjs 的 env 组逐条对应：home、temp、get、platform。这一组只读，
 * 不需要效果 —— 读的是进程的环境块，不是这门语言自己的东西。
 *
 * 为什么先做它而不是 process：它与 file 组同形（读世界、不写世界），一份实现照着
 * file 组的形状就能长出来；process 那组会改变世界（run_program 与 chdir），要等
 * 效果系统接上，那是下一块砖。
 *
 * 返回的字符串不复制：环境块里的指针与静态串活到进程结束。JS 那侧 os.homedir()
 * 每次造一个新串，形状不同、行为相同。这一侧若也 malloc 一份，就得多三条释放 ——
 * 那是 file 组才需要的东西（它交回的字节是 malloc 出来的）。
 */
#include "caps.h"

#include <stdlib.h>
#include <string.h>

/* --- 声明单：与 src/capabilities.mjs 的 声明 数组同一组名字 --- */
static const char *const 环境声明[] = {
  "env.locations",
  "env.variables",
};

/* 家目录：os.homedir() 的口径。
 *   非 Windows：HOME。
 *   Windows：USERPROFILE。
 * 返回 NULL 表示这一项没有 —— 与 JS 那侧抛不抛无关，这一层的约定是「交回一个
 * 字符串或 NULL」，翻成什么由上面那层决定。 */
static const char *家实现(void) {
#ifdef _WIN32
  return getenv("USERPROFILE");
#else
  return getenv("HOME");
#endif
}

/* 临时目录：os.tmpdir() 的口径。
 *   非 Windows：TMPDIR，否则 /tmp。
 *   Windows：TEMP，否则 TMP。
 * 空串当作没有：一个设成 "" 的 TMPDIR 不是「临时目录就是当前目录」。 */
static const char *临时实现(void) {
  const char *v;
#ifdef _WIN32
  v = getenv("TEMP");
  if (!v || !*v) v = getenv("TMP");
#else
  v = getenv("TMPDIR");
  if (!v || !*v) v = "/tmp";
#endif
  return v && *v ? v : NULL;
}

/* 环境变量：交回 NULL 表示没有这一项。JS 那侧是 process.env[name] 的 undefined。 */
static const char *取实现(const char *名) {
  if (!名) return NULL;
  return getenv(名);
}

/* 平台：process.platform 的口径。不认得的平台交回 "unknown" —— 与其编一个，
 * 不如让调用方看见它不认得这一台机器。 */
static const char *平台实现(void) {
#if defined(_WIN32)
  return "win32";
#elif defined(__APPLE__)
  return "darwin";
#elif defined(__linux__)
  return "linux";
#else
  return "unknown";
#endif
}

static const Hmyr环境能力 桌面环境能力 = {
  .声明 = 环境声明,
  .声明数 = (int)(sizeof(环境声明) / sizeof(环境声明[0])),
  .家 = 家实现,
  .临时 = 临时实现,
  .取 = 取实现,
  .平台 = 平台实现,
};

const Hmyr环境能力 *hmyr_默认环境能力(void) {
  return &桌面环境能力;
}

/* --- 空实现：一份什么都不做的环境能力 --------------------------------
 *
 * 与 空文件能力 同一个态度：每一格都是真函数，一调就拒。报告读的是声明，
 * 这里声明是空的，于是报告会说它会零件 —— 而不是靠「有没有那个函数」去猜。
 * 判据（test/caps-env.test.mjs）钉住这一条：一份空能力说它什么都不会。 */
static const char *空家(void) { return NULL; }
static const char *空临时(void) { return NULL; }
static const char *空取(const char *名) { (void)名; return NULL; }
static const char *空平台(void) { return ""; }

static const Hmyr环境能力 空环境能力 = {
  .声明 = NULL,
  .声明数 = 0,
  .家 = 空家,
  .临时 = 空临时,
  .取 = 空取,
  .平台 = 空平台,
};

const Hmyr环境能力 *hmyr_空环境能力(void) {
  return &空环境能力;
}

/* --- 成员表 ------------------------------------------------------------
 *
 * 四格成员名与 JS 侧一致。传 NULL 表示「没有环境能力」：四格都在，只是每一格
 * 都是空的（与 hmyr_文件成员表 同一个约定）。 */
size_t hmyr_环境成员表(const Hmyr环境能力 *能力, Hmyr能力成员 *出, size_t 容量) {
  if (!出 || 容量 < 4) return 0;
  出[0].组 = "env";
  出[0].员 = "home";
  出[0].在 = 能力 && 能力->家 ? 1 : 0;
  出[1].组 = "env";
  出[1].员 = "temp";
  出[1].在 = 能力 && 能力->临时 ? 1 : 0;
  出[2].组 = "env";
  出[2].员 = "get";
  出[2].在 = 能力 && 能力->取 ? 1 : 0;
  出[3].组 = "env";
  出[3].员 = "platform";
  出[3].在 = 能力 && 能力->平台 ? 1 : 0;
  return 4;
}
