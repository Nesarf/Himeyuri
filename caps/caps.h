/* 能力面：宿主递给这门语言的全部东西。这一份是 C 那侧的形状。
 *
 * 与 src/capabilities.mjs 的关系：那一份是 JS 那侧的实现，两份说的是同一份契约
 * （design/CAPABILITIES.txt）。组与成员一一对应，名字也尽量对应 —— 于是「换宿主」
 * 这件事有了第二份可对照的实现，而不是只有一份解释。
 *
 * 第一块砖只有 file 组。为什么是它：自举的最小求值器（design/HOSTMIN.txt 那五个
 * 文件）唯一真要碰到世界的地方就是「读一份源文件」，其余六组都可以先空着。
 * 空着的那几组不是省略，是还没到 —— 每加一组，这一份就多一格，判据跟着多一条。
 *
 * 形状可以不同，行为必须相同。这一句是这一份与契约的关系：
 *
 *   形状不同   JS 有 GC，C 没有；所以这一侧比 JS 多三条「释放」（字节、名册、行）。
 *              它们不与任何契约条文对应，是这一侧自己的规矩。JS 的 read 交回 Buffer，
 *              这边的读交回「指针 + 长」—— 同一个意思，两种装法。
 *   行为相同   同一个路径、同一批字节，两台机器交回同一个答案。判据
 *              test/capabilities-c.test.mjs 逐项比对这一点，不是各测各的。
 *
 * 一处已知差异，写在这里而不是等它咬人：列目录的排序。
 *   JS 用 Array.prototype.sort() 的默认序，那是 UTF-16 码元序；这一侧用 strcmp，
 *   那是 UTF-8 字节序。两者在 BMP 内一致（UTF-8 的字节序与码点序同向，而 BMP 的
 *   UTF-16 是单码元），在增补平面不一致（UTF-16 从代理对 D800 起算，UTF-8 仍按码点）。
 *   所以名字里出现 U+10000 以上的字符时，两台机器给出的顺序会不同。
 *
 *   要紧的是这一条的性质：它不是「目录顺序是文件系统的心情」那一层的不确定，而是
 *   两台实现在同一批字节上给了两个答案。判据今天钉 BMP 那一段；增补那一段要么两边
 *   都改成码点序（改 JS），要么写进契约说清「不保证」（改文档）—— 两条路都不该顺手选，
 *   所以它先作为一句已知差异留在这里。
 */
#ifndef HMYR_CAPS_H
#define HMYR_CAPS_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/* 一段字节。JS 那侧是 Buffer，这一侧是指针加长。 */
typedef struct {
  unsigned char *p;
  size_t 长;
} Hmyr字节;

/* 一串名字（目录项）。名字是 UTF-8 的 C 串。 */
typedef struct {
  char **项;
  size_t 数;
} Hmyr名册;

/* 一行：字 + 字节长 + 下一处从哪开始。
 *
 * 「下一处 = -1」表示读完了，「读到空串而下一处不是 -1」表示这一行是空的 ——
 * 两者分得开，正是「空文件」与「最后一行是空行」分得开的原因（与 JS 那侧的
 * readLine 同一个约定，那一侧的理由写在 capabilities.mjs 第 90 行附近）。 */
typedef struct {
  char *字;
  size_t 长;
  long 下一处;
} Hmyr行;

typedef struct {
  /* 这一份能力说自己会什么。与 JS 侧同一张单子：'io.file.read_write' 这样的名字。
   *
   * 报告只读这张单子，不从「有没有那个函数」去猜 —— 空的成员也是函数（一调就拒），
   * 猜会把一份空能力报成什么都会。这一条与 capabilities.mjs 第 304 行那句同一个理由。 */
  const char *const *声明;
  int 声明数;

  /* --- 与 capabilities.mjs 的 file 组一一对应 --- */

  /* 读一个文件的字节。成功交回 1 并把 出 填好；失败交回 0，出 里什么都不填。
   * 失败不编编号：翻成 HMYR-內-011 是上面那层的事。这一侧编一个编号，会让
   * 「拒绝时给哪个编号」分散到两个地方去。 */
  int (*读)(const char *路径, Hmyr字节 *出);

  int (*在)(const char *路径);

  int (*是目录)(const char *路径);

  /* 确保一个目录存在：路径上缺哪一级就建哪一级。
   *
   * 为什么是「递归」而不是「只建一级」：JS 那侧的 ensureDir 是
   * fs.mkdirSync(p, { recursive: true })，而这一份的判据是「两台机器对同一批操作
   * 给出同一个答案」。只建一级的实现会在「a/b/c 而 a 还不存在」这一格上与 JS 分道
   * 扬镳，而那一格恰恰是最常见的用法 —— 第一次写进一个还不存在的目录树。
   *
   * 已存在且是目录：交回 1（成功，什么都没做）。已存在但是个文件：交回 0 ——
   * 那两件事在调用方看来不是同一件，而把它们合成一个答案会让「目录建不出来」
   * 与「那里已经有东西了」分不开。
   *
   * 这一格是 2026-12-04 补上的。在此之前，声明里有 io.file.directories 而这一侧
   * 没有它 —— 一条过宣称，靠「声明与动作各自被检查、却从不互相对照」活了很久。 */
  int (*确保目录)(const char *路径);

  /* 写一段字节 / 写一份文本，交回写入的字节数；失败交回 -1（不是 0 —— 0 是一个
   * 合法的结果：写空内容写进去 0 个字节）。 */
  long (*写)(const char *路径, const unsigned char *p, size_t n);
  long (*写文)(const char *路径, const char *s, size_t n);

  /* 列一个目录：只要名字，不要路径；排好序，于是两台机器交回同一个顺序。
   * 空目录交回 数 = 0 而不是失败。打不开交回 0。 */
  int (*列目录)(const char *路径, Hmyr名册 *出);

  /* 按行读：从字节偏移 起点 读一行。行尾的 \r 去掉（CRLF 与 LF 读出来一样）。 */
  int (*读行)(const char *路径, long 起点, Hmyr行 *出);

  /* --- 这一侧自己的规矩：JS 有 GC，C 没有 --- */

  void (*释放字节)(Hmyr字节 *);
  void (*释放名册)(Hmyr名册 *);
  void (*释放行)(Hmyr行 *);
} Hmyr文件能力;

/* 桌面那一份实现（标准 C：stdio 加 dirent 加 stat）。板子上要另装一份：
 * 那上面没有 dirent，而「列目录」在板子上要么不做，要么对着自己的文件系统写。
 * 这一条与 hmyr-port.h 里那三格同一个态度 —— 桌面版是默认值，不装也能跑。 */
const Hmyr文件能力 *hmyr_默认文件能力(void);

/* 一份什么都不做的文件能力：声明是空的，每个成员一调就拒。
 *
 * 为什么要有它（2026-12-03）：YunookA 的 design/HOSTDOOR.txt 第九节算出安卓上七组
 * 能力「四组原样、一组换所指、一组收缩、一组空掉」，而第十节把那一半判据写成
 * 「可以在桌面上写出空实现，判据是『声明是空的，报告不说它会』」。这一份就是
 * 「空掉」那个形状在 C 侧的样子。
 *
 * 与 capabilities.mjs 的 空能力 同一个态度，理由也同一条：一份空能力不该假装自己
 * 会什么。它的九个成员都是真的函数（拒也是函数），所以**靠「有没有那个函数」去猜
 * 会把它报成什么都会** —— 报告只能读声明。这条理由在 caps.h 第 65 行那里已经写过
 * 一次，报告（见下）是第一次真的在读它。
 *
 * 记住它拒绝时不动出参：一个「拒了但顺手写了点什么」的空实现，比不实现更坏。 */
const Hmyr文件能力 *hmyr_空文件能力(void);

/* --- 能力报告 ---------------------------------------------------------
 *
 * 报告只做两件事，与 capabilities.mjs 的 报告 一一对应：把声明换算成类名，
 * 以及查出「声明了但成员不在」的那部分。后者是过宣称的守卫：说了自己会做而
 * 做不到，比什么都别说糟。
 *
 * 为什么不收一个 Hmyr文件能力 指针：那样报告就只认文件这一组，而这一份的用处
 * 是**任何一组**都能被同一段逻辑报一次 —— 安卓那边要收缩的是 process，要空掉的是
 * terminal，而 C 侧今天只有文件这一组。收「声明 + 成员表」，报告就与组无关。 */

/* 一格成员：组名、成员名、那一格有没有一个函数。
 *
 * 「有」说的是「那里有一个函数指针」，与「它是不是真的做事」无关 —— 空能力的每
 * 一格也是一个函数。这一条不写清就会把报告写错：把「拒」当成「不在」，报告会
 * 把一份空能力报成「缺了九样」，而它缺的不是九样，是一句声明。 */
typedef struct {
  const char *组;
  const char *员;
  int 在;
} Hmyr能力成员;

/* 一份能力的自述。两张单子分开：声明是「它说它会什么」，成员表是「这里有什么」。
 * 报告要能分别说出这两件，所以它收两栏，而不是一个指针。 */
typedef struct {
  const char *const *声明;
  size_t 声明数;
  const Hmyr能力成员 *成员;
  size_t 成员数;
} Hmyr能力自述;

/* 一次报告：类 = 声明里认得的、而且成员都齐的；缺 = 声明了却做不到的，
 * 或者声明里出现了一个这一侧不认得的名字（那也算过宣称，只是过在另一个方向）。 */
typedef struct {
  const char **类;
  size_t 类数;
  const char **缺;
  size_t 缺数;
} Hmyr能力报告;

/* 算一次。交回 1 表示算出来了（报告可能两个都空 —— 一份空能力的正确报告就是两个都空），
 * 0 表示分配失败。算完之后要交给 放 收掉。 */
int  hmyr_能力报告算(const Hmyr能力自述 *自述, Hmyr能力报告 *出);
void hmyr_能力报告放(Hmyr能力报告 *报);

/* 类表本身也要能读出来。为什么：判据要拿这张表与 capabilities.mjs 的 类表 逐条
 * 比，两份实现各写一份不算重复，写了却不对照才是 —— 那正是 test/capabilities-c.test.mjs
 * 开头那句话（形状可以不同，行为必须相同）在这一处的用法。 */
typedef struct {
  const char *名;
  const char *const *成员;   /* 形如 "file.read" */
  size_t 成员数;
} Hmyr能力类;

size_t hmyr_类表条数(void);
const Hmyr能力类 *hmyr_类表项(size_t i);

/* 文件组的七格成员：读进调用方给的缓冲，交回填了几格（0 表示缓冲不够七格）。
 *
 * 「哪些成员属于 file 组」这一层知识放在报告那一侧，与类表挨着 —— 否则每个调用方
 * 各抄一遍，抄漏一格就会让报告说错一句话，而那句话听起来还是对的。
 *
 * 传 NULL 表示「没有文件能力」：七格都在，只是每一格都是空的。它与一份空能力的
 * 区别正是那一栏 在 的意思 —— 空能力的七格都有函数，只是那些函数一调就拒。 */
size_t hmyr_文件成员表(const Hmyr文件能力 *能力, Hmyr能力成员 *出, size_t 容量);

/* --- 环境组：只读，不需要效果 -----------------------------------------------
 *
 * 与 capabilities.mjs 的 env 组一一对应：home、temp、get、platform。为什么第二个
 * 落地的是这一组而不是 process：它与 file 组同形 —— 读世界，不写世界，没有效果，
 * 于是一份实现可以照 file 组的形状长出来，而不必先把效果系统拉过来。process
 * 组需要效果（run_program 与 chdir 会改变世界），那是下一块砖的事。
 *
 * 返回的字符串归能力和环境所有，调用方不释放 —— 与 file 组那三条「释放」不同，
 * 那三条存在是因为那一组交回的是 malloc 出来的字节。这一组交回的是环境块里的
 * 指针与静态串，生命周期到进程结束，复制出去反而多一处要管的错误。 */

/* 成员名与 JS 侧一致：'env.home'、'env.temp'、'env.get'、'env.platform'。
 * 它们对应 JS 的 类表 里两条：env.locations（home + temp）与 env.variables（get）。
 * platform 不在任何类里 —— 与 JS 那一侧同一个情形，别在 C 侧顺手给它编一个类。 */
typedef struct {
  const char *const *声明;
  int 声明数;

  /* 家目录：os.homedir() 的口径。Windows 上是 USERPROFILE，Unix 上是 HOME。 */
  const char *(*家)(void);

  /* 临时目录：os.tmpdir() 的口径。Windows 上先 TEMP 再 TMP，Unix 上先 TMPDIR 再 /tmp。 */
  const char *(*临时)(void);

  /* 环境变量：交回 NULL 表示没有这一项。JS 那侧是 undefined，同一条语义。 */
  const char *(*取)(const char *名);

  /* 平台：process.platform 的口径（"win32" / "linux" / "darwin"）。 */
  const char *(*平台)(void);
} Hmyr环境能力;

const Hmyr环境能力 *hmyr_默认环境能力(void);

/* 一份什么都不做的环境能力：每一格都真函数，一调就拒（家与临时交回 NULL，取交回
 * NULL，平台交回 ""）。空能力不该假装自己会什么 —— 报告只读声明，不猜。 */
const Hmyr环境能力 *hmyr_空环境能力(void);

/* 环境组的四格成员：与 hmyr_文件成员表 同一个做法，知识的归属也在报告那一侧。 */
size_t hmyr_环境成员表(const Hmyr环境能力 *能力, Hmyr能力成员 *出, size_t 容量);

/* --- 时间组：读钟与等待 -------------------------------------------------
 *
 * 与 capabilities.mjs 的 time 组一一对应：now、sleep。CAPABILITIES.txt 第六组写着
 * 「要可复现的程序不该用 now_ms」—— 这一句不是事后提醒，所以这一组不参与任何
 * 「同一份源码同一个答案」的判据：两台机器上的墙钟本来就不是同一个数，判据要盯的是
 * 关系（都在合理范围、两次调用不减、睡了多久确实过了一段），不是值。
 *
 * 与 env 组同一个形状：不复制，没有释放。now 交回 double 而不是整数类型：毫秒数
 * 已经超过 32 位，而 JS 那一侧的值是一个双精度的数。 */

typedef struct {
  const char *const *声明;
  int 声明数;

  /* 自 Unix 纪元起的毫秒数。空能力交回 NaN（0 是一个合法的时间 —— 纪元那一刻）。 */
  double (*现在)(void);

  /* 睡 ms 毫秒，交回实际睡了多久。负的毫秒按 0 算。空能力交回 -1。 */
  long (*睡)(long 毫秒);
} Hmyr时间能力;

const Hmyr时间能力 *hmyr_默认时间能力(void);
const Hmyr时间能力 *hmyr_空时间能力(void);

/* 时间组的两格成员：time.now、time.sleep。 */
size_t hmyr_时间成员表(const Hmyr时间能力 *能力, Hmyr能力成员 *出, size_t 容量);

/* --- 终端组：纯字符串六格 + 输入三格 ------------------------------------
 *
 * 与 capabilities.mjs 的 terminal 组对应：前六格（size、clear、escape、color、
 * hide、show）只返回字符串；后三格（isTTY、setRaw、readSync）真的碰标准输入。
 *
 * 为什么六格可以没有终端：CAPABILITIES.txt 第七组写着「把终端控制序列当作值交回，
 * 由调用者决定写给谁」。所以那一半不碰 stdout，也不问机器要窗口大小 —— 尺寸与
 * JS 那一侧同一个默认值（options 没给时是 80x24）。
 *
 * 输入三格在不是终端时交回「不是」而不出错：isTTY 交回 0，setRaw 交回 0，
 * 同步读仍按 fd 读（管道也是 fd，照样读得动），读不动才交回 -1。
 *
 * 与 file 组一样交回 malloc 出来的字符串：那意味着这一组也有 释放 —— 三个返回
 * 指向静态串的组（env、time、path 将来）不需要它，这一组需要。 */

typedef struct {
  const char *const *声明;
  int 声明数;

  /* 终端尺寸。成功交回 1 并把两个数填好；空能力交回 0（出参不动）。 */
  int (*尺寸)(int *列, int *行);

  /* 以下五个交回 malloc 出来的字符串，调用方用 释放 收掉；失败交回 NULL。 */
  char *(*清除)(void);
  char *(*转义)(const char *s);
  char *(*颜色)(int n);
  char *(*隐藏)(void);
  char *(*显示)(void);

  /* --- 输入三格：真的有一个终端时才有的三件事 --- */

  /* isTTY：标准输入是不是终端。是交回 1，否交回 0。 */
  int (*是终端)(void);

  /* setRaw：打开/关闭原始模式。成功交回 1；不是终端或失败交回 0。 */
  int (*原始模式)(int 开);

  /* readSync：从标准输入同步读，最多 容量 字节。
   * 交回读到的字节数；0 是「没有」（对应 JS 的 null，EOF 与读不到都算）；
   * -1 是错（参数不对或读失败）。 */
  long (*同步读)(char *出, long 容量);

  void (*释放)(char *s);
} Hmyr终端能力;

const Hmyr终端能力 *hmyr_默认终端能力(void);
const Hmyr终端能力 *hmyr_空终端能力(void);

/* 终端组的九格成员：size、clear、escape、color、hide、show、isTTY、setRaw、readSync。 */
size_t hmyr_终端成员表(const Hmyr终端能力 *能力, Hmyr能力成员 *出, size_t 容量);

/* --- 路径组：拼路径与问路径的形状 ---------------------------------------
 *
 * 与 capabilities.mjs 的 path 组对应：join、resolve、dirname、basename、
 * isAbsolute。纯字符串，不读不写世界（resolve 是个例外 —— 它要接上 cwd；
 * 这一侧也一样，调用方把 cwd 传进来，而不是让这一组自己去问宿主）。
 *
 * 与 file 组一样交回 malloc 出来的字符串：所以也有一条 释放。
 *
 * 分隔符按平台：Windows 是反斜杠，别处是斜杠 —— 与 Node 的 path 模块同一个
 * 口径。判据把五行常见形状摆出来两侧对照。 */

typedef struct {
  const char *const *声明;
  int 声明数;

  /* 把若干段拼成一条路径并规范化（处理 . 与 .. 与重复分隔符）。
   * 交回 malloc 出来的串；失败交回 NULL。 */
  char *(*join)(const char *const *parts, int n);

  /* 从右往左拼，遇到绝对路径就停；一个绝对段都没有时，前面接上 cwd。 */
  char *(*resolve)(const char *const *parts, int n, const char *cwd);

  char *(*dirname)(const char *p);
  char *(*basename)(const char *p);

  /* 交回 1 表示是绝对路径，0 表示不是。空串不是绝对路径。 */
  int (*isAbsolute)(const char *p);

  void (*释放)(char *s);
} Hmyr路径能力;

const Hmyr路径能力 *hmyr_默认路径能力(void);
const Hmyr路径能力 *hmyr_空路径能力(void);

/* 路径组的五格成员：join、resolve、dirname、basename、isAbsolute。 */
size_t hmyr_路径成员表(const Hmyr路径能力 *能力, Hmyr能力成员 *出, size_t 容量);

/* --- 进程组：参数、切目录、当前目录、跑一个程序 ---------------------------
 *
 * 与 capabilities.mjs 的 process 组对应：argv、exec、chdir、cwd 四格。
 *
 * exec 交回契约里 run_program 那条记录的形状：退出码（没有退出码时 -1）、
 * stdout、stderr、timedOut 与 error（跑不起来时带宿主的错误码，例如 ENOENT）。
 * 记录是对外的事实，不是异常：跑不起来也照实报告。
 *
 * argv 从哪来：C 里它是 main 的参数，不在别处；JS 的 process.argv 却是全局。
 * 所以这一组多一条登记函数：调用方（main）在启动时把 argc/argv 记一次。
 * 这与 process.argv 是同一个意思，只是 C 需要有人先说一声。 */

void hmyr_进程记参数(int 数, const char *const *表);

/* 一次执行的答案。输出与错误是 malloc 出来的（有 NUL 结尾），调用方用 释放结果 收掉；
 * 错误码是宿主的说法（"ENOENT"、"ETIMEDOUT"、"ENOBUFS"……），空串是没有错。 */
typedef struct {
  int 退出码;
  int 超时;
  char *输出;
  size_t 输出长;
  char *错误;
  size_t 错误长;
  char 错误码[32];
} Hmyr执行结果;

typedef struct {
  const char *const *声明;
  int 声明数;

  /* 交回登记过的参数表（首项指针与个数）。没登记过就交回 0 与 空。 */
  int (*参数)(const char *const **出, int *数个);

  /* 跑一个程序，收回它的输出、错误与退出码（对应 JS 的 spawnSync）。
   * 命令、参数表、参数个数、超时毫秒（<= 0 用缺省十秒）、工作目录（NULL 继承当前）。
   * 成功交回 1 并把 出 填好 —— 跑不起来也算「跑了」：错误码里写宿主的码，退出码 -1。
   * 参数不对交回 0（出 不动）。 */
  int (*执行)(const char *命令, const char *const *参, int 参个数, int 超时毫秒,
              const char *目录, Hmyr执行结果 *出);

  /* 切目录：1 成功、0 失败。 */
  int (*切目录)(const char *路径);

  /* 当前目录：malloc 出来的串，调用方用 释放 收掉。 */
  char *(*当前目录)(void);

  void (*释放)(char *s);

  /* 收掉 执行 的结果里的两块内存。 */
  void (*释放结果)(Hmyr执行结果 *r);
} Hmyr进程能力;

const Hmyr进程能力 *hmyr_默认进程能力(void);
const Hmyr进程能力 *hmyr_空进程能力(void);

/* 进程组的四格成员：argv、exec、chdir、cwd。 */
size_t hmyr_进程成员表(const Hmyr进程能力 *能力, Hmyr能力成员 *出, size_t 容量);

/* --- Unicode 组：归一化、大小写、字母与记号 ------------------------------
 *
 * 与 capabilities.mjs 的 unicode 组对应：normalize、upper、lower、isLetter、isMark。
 * 五格都是纯函数 —— 不读进程、不碰文件、不看时间，只查一张随宿主来的表。
 * 表就是 vm/ucd-*.h 那几份（与 C 那台 VM 同一份数据）。
 *
 * 串是 UTF-8 的 C 串；交回的结果是 malloc 出来的（空能力交回 NULL），
 * 所以也有一条 释放。
 *
 * isLetter / isMark 是「串里含不含」：与 JS 的 /\p{L}/u.test(s) 同一个问法。
 */

typedef struct {
  const char *const *声明;
  int 声明数;

  /* NFC 归一化。交回 malloc 串，失败 NULL。 */
  char *(*归一)(const char *s);

  /* 大小写映射：逐码点查表（含词尾 sigma 那一条规则）。交回 malloc 串。 */
  char *(*大写)(const char *s);
  char *(*小写)(const char *s);

  /* 串里含不含一个 L* 类 / M* 类的码点。 */
  int (*是字母)(const char *s);
  int (*是记号)(const char *s);

  void (*释放)(char *s);
} HmyrUnicode能力;

const HmyrUnicode能力 *hmyr_默认Unicode能力(void);
const HmyrUnicode能力 *hmyr_空Unicode能力(void);

/* Unicode 组的五格成员：normalize、upper、lower、isLetter、isMark。 */
size_t hmyr_Unicode成员表(const HmyrUnicode能力 *能力, Hmyr能力成员 *出, size_t 容量);

/* --- 线程组：起一个线程与一根共享的 32 位信号 -----------------------------
 *
 * 与 capabilities.mjs 的 thread 组对应：上限、spawn、signal、load、store、wait。
 *
 * JS 那侧的 spawn 收的是脚本地址（worker_threads 的 Worker），C 这一侧收的是
 * 一个函数指针与它的一根参数 —— 同一件事在两种语言里的说法。
 * 信号是一根 malloc 出来的 32 位整数（0 表示还在跑），读写用原子操作；
 * 「等」在它离开 0 之前睡，超时交回 0（等到了交回 1）。
 *
 * 上限是调用方给的数，0 表示不设限（与 JS 那边同一个约定）。
 */

typedef struct {
  const char *const *声明;
  int 声明数;

  int 上限;

  /* 起一个线程：成功交回 1，起不来交回 0。 */
  int (*启动)(void (*函数)(void *), void *参数);

  /* 一根共享的 32 位信号（初值 0）。失败 NULL。 */
  int *(*信号)(void);

  int (*载)(const int *信号);
  void (*存)(int *信号, int 值);

  /* 等信号离开 0，最多 毫秒 毫秒。等到了交回 1，超时交回 0。 */
  int (*等)(const int *信号, int 毫秒);

  void (*释放信号)(int *信号);
} Hmyr线程能力;

const Hmyr线程能力 *hmyr_默认线程能力(void);
const Hmyr线程能力 *hmyr_空线程能力(void);

/* 线程组的五格成员：spawn、signal、load、store、wait。 */
size_t hmyr_线程成员表(const Hmyr线程能力 *能力, Hmyr能力成员 *出, size_t 容量);

#ifdef __cplusplus
}
#endif

#endif /* HMYR_CAPS_H */
