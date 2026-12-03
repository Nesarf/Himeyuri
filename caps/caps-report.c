/* 能力报告：一份能力说自己会什么，与它真的会什么，两件事分开算。
 *
 * 为什么这一份存在（2026-12-03）：caps.h 第 65 行那句注释写着「报告只读这张单子，
 * 不从『有没有那个函数』去猜 —— 空能力也是函数（一调就拒），猜会把一份空能力报成
 * 什么都会」。那句话在 JS 那一侧是代码（capabilities.mjs 第 303 行起），在这一侧
 * 一直只是一句话：Hmyr文件能力 的 声明 那一栏**没有任何东西在读它**。
 *
 * 而它今天第一次被读，就交出了一件真事：文件组的声明里有 "io.file.directories"，
 * 而这一侧没有 ensureDir（Hmyr文件能力 七个动作里没有「确保目录」）。所以那一条
 * 报进「缺」—— 一份过宣称，从 2026-12-03 之前一直挂在那里，因为没有人问过它。
 *
 * 那一条不在这一个文件里顺手改掉：补一个 确保目录 与把声明改掉是两条路，而
 * 「mkdir 在标准 C 里跨平台的名字不一样」让第一条不是一行的事。先让它如实地红着，
 * 判据把「缺里现在有它」钉住 —— 它变了，就是要人回来看这一段的信号。
 *
 * 类表与 capabilities.mjs 的 类表 是同一张单子的两个装法。两份实现各写一份不算
 * 重复：写了却不对照才是。所以 hmyr_类表项 把这张表交出去，judge 拿它与 JS 那一
 * 张逐条比（test/caps-report.test.mjs 第六节）。
 */
#include "caps.h"

#include <stdlib.h>
#include <string.h>

/* --- 类表：类名 → 它能做的事 ------------------------------------------
 *
 * 成员写成 "组.员" 而不是两个字段：报告只拿它去成员表里查，拆成两栏反而多一处
 * 约定。而拆不拆都能看出它是哪一个 —— 这一点留给读的人决定，不留给存储。
 */
static const char *const 读与写[] = { "file.read", "file.write" };
static const char *const 在[] = { "file.exists" };
static const char *const 目录[] = { "file.ensureDir", "file.listDir", "file.isDir" };
static const char *const 进程起[] = { "process.exec" };
static const char *const 进程参[] = { "process.argv" };
static const char *const 进程目录[] = { "process.chdir" };
static const char *const 时钟[] = { "time.now" };
static const char *const 睡[] = { "time.sleep" };
static const char *const 位置[] = { "env.home", "env.temp" };
static const char *const 变量[] = { "env.get" };
static const char *const 路径[] = { "path.join" };
static const char *const 终端尺寸[] = { "terminal.size" };
static const char *const 终端转义[] = { "terminal.escape" };
static const char *const 终端原样[] = { "terminal.setRaw" };
static const char *const 终端读[] = { "terminal.readSync" };
static const char *const 归一[] = { "unicode.normalize" };
static const char *const 码类[] = { "unicode.isLetter" };
static const char *const 大小写[] = { "unicode.upper", "unicode.lower" };
static const char *const 线程[] = { "thread.spawn" };

static const Hmyr能力类 类表[] = {
  { "io.file.read_write",       读与写,  2 },
  { "io.file.exists",           在,      1 },
  { "io.file.directories",      目录,    3 },
  { "process.spawn",            进程起,  1 },
  { "process.argv",             进程参,  1 },
  { "process.directory",        进程目录, 1 },
  { "time.wall_clock",          时钟,    1 },
  { "time.sleep",               睡,      1 },
  { "env.locations",            位置,    2 },
  { "env.variables",            变量,    1 },
  { "path.manipulate",          路径,    1 },
  { "terminal.size",            终端尺寸, 1 },
  { "terminal.escape",          终端转义, 1 },
  { "terminal.raw_input",       终端原样, 1 },
  { "terminal.read",            终端读,  1 },
  { "text.unicode.normalize",   归一,    1 },
  { "text.unicode.properties",  码类,    1 },
  { "text.unicode.case",        大小写,  2 },
  { "thread.spawn",             线程,    1 },
};

size_t hmyr_类表条数(void) { return sizeof(类表) / sizeof(类表[0]); }

const Hmyr能力类 *hmyr_类表项(size_t i) {
  return i < hmyr_类表条数() ? &类表[i] : NULL;
}

/* --- 文件组的成员表 ----------------------------------------------------
 *
 * 「哪些成员属于 file 组」这一层知识放在这一处，与类表挨着 —— 否则每个调用方各
 * 抄一遍，抄漏一格就会让报告说错一句话，而那句话听起来还是对的。
 *
 * 注意 在 那一栏说的是「那里有一个函数指针」，不是「它真的做事」。空能力的每一格
 * 也是一个函数（一调就拒），所以它对七格全填 1 —— 这一点正是「报告只能读声明」
 * 那条理由的落点：真会假会，报告不猜。
 */
size_t hmyr_文件成员表(const Hmyr文件能力 *能力, Hmyr能力成员 *出, size_t 容量) {
  if (!出 || 容量 < 8) return 0;
  if (!能力) {
    /* 没有能力：八格都在，只是每一格都是空的。这与「一份空能力」不同 ——
     * 那一份八格都有函数。两种都要能报，所以这里不返回 0。 */
    出[0] = (Hmyr能力成员){ "file", "read", 0 };
    出[1] = (Hmyr能力成员){ "file", "exists", 0 };
    出[2] = (Hmyr能力成员){ "file", "isDir", 0 };
    出[3] = (Hmyr能力成员){ "file", "ensureDir", 0 };
    出[4] = (Hmyr能力成员){ "file", "write", 0 };
    出[5] = (Hmyr能力成员){ "file", "writeText", 0 };
    出[6] = (Hmyr能力成员){ "file", "listDir", 0 };
    出[7] = (Hmyr能力成员){ "file", "readLine", 0 };
    return 8;
  }
  出[0] = (Hmyr能力成员){ "file", "read", 能力->读 ? 1 : 0 };
  出[1] = (Hmyr能力成员){ "file", "exists", 能力->在 ? 1 : 0 };
  出[2] = (Hmyr能力成员){ "file", "isDir", 能力->是目录 ? 1 : 0 };
  出[3] = (Hmyr能力成员){ "file", "ensureDir", 能力->确保目录 ? 1 : 0 };
  出[4] = (Hmyr能力成员){ "file", "write", 能力->写 ? 1 : 0 };
  出[5] = (Hmyr能力成员){ "file", "writeText", 能力->写文 ? 1 : 0 };
  出[6] = (Hmyr能力成员){ "file", "listDir", 能力->列目录 ? 1 : 0 };
  出[7] = (Hmyr能力成员){ "file", "readLine", 能力->读行 ? 1 : 0 };
  return 8;
}

/* --- 查 ---------------------------------------------------------------- */

static const Hmyr能力类 *查类(const char *名) {
  size_t i;
  if (!名) return NULL;
  for (i = 0; i < hmyr_类表条数(); i++) {
    if (strcmp(类表[i].名, 名) == 0) return &类表[i];
  }
  return NULL;
}

/* 一个 "组.员" 在成员表里在不在。「不在」有两种：表里根本没有这一格（这一侧
 * 没实现它），或者有这一格但那一格是空的。两种都算做不到 —— 报告只回答能不能。 */
static int 这一格在(const Hmyr能力自述 *自述, const char *全名) {
  const char *点;
  size_t 组长, i;
  if (!自述 || !全名) return 0;
  点 = strchr(全名, '.');
  if (!点) return 0;
  组长 = (size_t)(点 - 全名);
  for (i = 0; i < 自述->成员数; i++) {
    const Hmyr能力成员 *格 = &自述->成员[i];
    if (!格->组 || !格->员) continue;
    if (strlen(格->组) != 组长) continue;
    if (strncmp(格->组, 全名, 组长) != 0) continue;
    if (strcmp(格->员, 点 + 1) != 0) continue;
    return 格->在 ? 1 : 0;
  }
  return 0;
}

/* 往一张表里追加一个名字。名字不复制：报告活在这几个静态字符串的寿命之内，
 * 而它们来自 声明 那一栏，本来就活得更久。分配失败时交回 0，调用方把整张报告
 * 收掉并返回 0 —— 一份少了一条的报告比没有报告更坏。 */
static int 追加(const char ***表, size_t *数, const char *名) {
  const char **新;
  新 = (const char **)realloc((void *)*表, (*数 + 1) * sizeof(const char *));
  if (!新) return 0;
  新[*数] = 名;
  *表 = 新;
  (*数)++;
  return 1;
}

/* --- 报告 -------------------------------------------------------------- */

static void 放(const char ***表, size_t *数) {
  if (表 && *表) { free((void *)*表); *表 = NULL; }
  if (数) *数 = 0;
}

void hmyr_能力报告放(Hmyr能力报告 *报) {
  if (!报) return;
  放(&报->类, &报->类数);
  放(&报->缺, &报->缺数);
}

int hmyr_能力报告算(const Hmyr能力自述 *自述, Hmyr能力报告 *出) {
  size_t i;

  if (!出) return 0;
  出->类 = NULL;
  出->类数 = 0;
  出->缺 = NULL;
  出->缺数 = 0;
  if (!自述) return 1;   /* 没有自述 = 一份空报告，这是对的，不是失败 */

  for (i = 0; i < 自述->声明数; i++) {
    const char *名 = 自述->声明 ? 自述->声明[i] : NULL;
    const Hmyr能力类 *项 = 查类(名);
    int 齐 = 1;
    size_t j;

    if (!项) {
      /* 声明里出现了一个这一侧不认得的名字。它也是一种过宣称 —— 过在「说了
       * 一个不存在的类」这个方向上，而报告对它的态度与「说了但做不到」一样：
       * 进缺。JS 那一侧在名字后面缀一句「（没有这样一类）」给人看，这一侧只
       * 记名字：判据比的是名字，缀语在两边各自的样子里。 */
      齐 = 0;
    } else {
      for (j = 0; j < 项->成员数; j++) {
        if (!这一格在(自述, 项->成员[j])) { 齐 = 0; break; }
      }
    }

    if (齐) {
      if (!追加(&出->类, &出->类数, 名)) { hmyr_能力报告放(出); return 0; }
    } else {
      if (!追加(&出->缺, &出->缺数, 名)) { hmyr_能力报告放(出); return 0; }
    }
  }
  return 1;
}
