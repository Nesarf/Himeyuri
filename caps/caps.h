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

#ifdef __cplusplus
}
#endif

#endif /* HMYR_CAPS_H */
