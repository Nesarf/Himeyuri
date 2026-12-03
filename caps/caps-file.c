/* file 组的能力面：标准 C 的实现。
 *
 * 为什么用标准 C 而不是 POSIX 那一套：这一份将来要能在板子上、在 Windows 上、
 * 在一个只有 newlib 的环境里编。stdio、dirent 与 stat 是这三处的交集，而
 * open/read/lseek 那一套不是（板子上有没有 VFS 还两说）。
 *
 * 与 capabilities.mjs 的 file 组逐条对应。那一侧用的是 fs 模块，这一侧用的是
 * FILE*；两者说的是同一件事，判据比对的是它们的答案，不是它们的写法。
 */
#include "caps.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <dirent.h>
#include <sys/stat.h>
#include <sys/types.h>
#ifdef _WIN32
/* _mkdir 住在 direct.h 里，不在 sys/stat.h —— 而 POSIX 那边 mkdir 就在 sys/stat.h。
 * 一处名字不同，两行条件编译，理由写在这里而不是等到编不过再猜。 */
#include <direct.h>
#define 建一级目录(p) _mkdir(p)
#else
#define 建一级目录(p) mkdir((p), 0755)
#endif

/* --- 声明单：与 src/capabilities.mjs 的 声明 数组同一组名字 ---
 *
 * 为什么这一侧也要有一张单子：报告要能回答「你会什么」，而 C 里没有反射。
 * 一张静态的字符串数组是这一侧唯一拿得出来的形状；JS 那一侧是同一个单子的
 * 另一个装法（数组 vs 指针数组）。两边对不上的话，报告会自相矛盾。 */
static const char *const 文件声明[] = {
  "io.file.read_write",
  "io.file.exists",
  "io.file.directories",
};

/* --- 释放：JS 有 GC，这一侧要自己收 --- */

static void 释放字节实现(Hmyr字节 *b) {
  if (!b) return;
  free(b->p);
  b->p = NULL;
  b->长 = 0;
}

static void 释放名册实现(Hmyr名册 *m) {
  size_t i;
  if (!m) return;
  if (m->项) {
    for (i = 0; i < m->数; i++) free(m->项[i]);
    free(m->项);
  }
  m->项 = NULL;
  m->数 = 0;
}

static void 释放行实现(Hmyr行 *行) {
  if (!行) return;
  free(行->字);
  行->字 = NULL;
  行->长 = 0;
  行->下一处 = -1;
}

/* --- 读 ---
 *
 * 整份读进内存：与 JS 那侧的 read 同一个口径。按行读那一组之所以长成
 * 「给偏移、交回下一处」而不是给句柄，正是因为这门语言没有句柄类型；而
 * 这一侧虽然有 FILE*，也照那个形状走 —— 形状不同是允许的，行为不同不允许。 */
static int 读实现(const char *路径, Hmyr字节 *出) {
  FILE *f;
  long 长;
  unsigned char *p;

  if (!路径 || !出) return 0;
  f = fopen(路径, "rb");
  if (!f) return 0;
  if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return 0; }
  长 = ftell(f);
  if (长 < 0) { fclose(f); return 0; }
  rewind(f);

  /* 空文件也要交回一块可释放的指针（大小为 1）：否则「读到了空文件」与
   * 「读失败了」在调用方看来是同一个 NULL。 */
  p = (unsigned char *)malloc((size_t)长 == 0 ? 1 : (size_t)长);
  if (!p) { fclose(f); return 0; }
  if (长 > 0 && fread(p, 1, (size_t)长, f) != (size_t)长) {
    free(p);
    fclose(f);
    return 0;
  }
  fclose(f);
  出->p = p;
  出->长 = (size_t)长;
  return 1;
}

static int 在实现(const char *路径) {
  struct stat st;
  if (!路径) return 0;
  return stat(路径, &st) == 0 ? 1 : 0;
}

static int 是目录实现(const char *路径) {
  struct stat st;
  if (!路径) return 0;
  /* 问不到交回 false，与 exists 同一个态度：调用者通常把「问不到」与「不是」
   * 当同一件事，多一个错误码只让人多写一段。 */
  if (stat(路径, &st) != 0) return 0;
  return S_ISDIR(st.st_mode) ? 1 : 0;
}

/* 确保一个目录存在：缺哪一级就建哪一级。
 *
 * 递归是契约要求，不是顺手：JS 那侧的 ensureDir 是 mkdirSync(p, { recursive: true })，
 * 而这一份的判据是「两台机器对同一批操作给出同一个答案」。只建一级会在
 * 「a/b/c 而 a 还不存在」那一格上与 JS 分道扬镳，而那一格恰是最常见的用法 ——
 * 第一次往一个还不存在的目录树里写东西。
 *
 * 两个方向要分清：已存在且是目录交回 1（成功，什么都没做）；已存在但是个文件交回 0
 * —— 那不是「已经有了」，那是「建不出来」。
 *
 * 盘符那一段（D:）不能单独建：mkdir("D:") 会失败，而它本来也不是一个目录。 */
static int 确保目录实现(const char *路径) {
  char 缓冲[4096];
  size_t 长, i;
  struct stat st;

  if (!路径 || !路径[0]) return 0;
  长 = strlen(路径);
  if (长 >= sizeof(缓冲)) return 0;
  memcpy(缓冲, 路径, 长 + 1);

  if (stat(缓冲, &st) == 0) return S_ISDIR(st.st_mode) ? 1 : 0;

  for (i = 0; i <= 长; i++) {
    int 段末 = (i == 长) || 缓冲[i] == '/' || 缓冲[i] == '\\';
    char 存;
    if (!段末 || i == 0) continue;
    if (i == 2 && 缓冲[1] == ':') continue;
    存 = 缓冲[i];
    缓冲[i] = '\0';
    if (缓冲[0] && 建一级目录(缓冲) != 0 && errno != EEXIST) {
      缓冲[i] = 存;
      return 0;
    }
    缓冲[i] = 存;
  }

  return (stat(路径, &st) == 0 && S_ISDIR(st.st_mode)) ? 1 : 0;
}

static long 写实现(const char *路径, const unsigned char *p, size_t n) {
  FILE *f;
  size_t 写掉;
  if (!路径) return -1;
  if (n > 0 && !p) return -1;
  f = fopen(路径, "wb");
  if (!f) return -1;
  写掉 = n > 0 ? fwrite(p, 1, n, f) : 0;
  if (fclose(f) != 0) return -1;
  return 写掉 == n ? (long)写掉 : -1;
}

static long 写文实现(const char *路径, const char *s, size_t n) {
  /* 文本在契约里就是 UTF-8 字节：这一侧不做编码，只把字节落盘。
   * 「字怎么变成字节」是上面那层的事，这一层收的是已经变成字节的东西。 */
  return 写实现(路径, (const unsigned char *)s, n);
}

/* 排序：名字升序。
 *
 * 用 strcmp（UTF-8 字节序），理由与已知差异写在 caps.h 里那一节 —— 在 BMP 内
 * 与 JS 的默认序一致，在增补平面不一致。要紧的是两台机器对同一批名字都给出
 * 一个确定顺序，而不是「谁先读到谁在前」。 */
static int 比名(const void *a, const void *b) {
  return strcmp(*(const char *const *)a, *(const char *const *)b);
}

static int 列目录实现(const char *路径, Hmyr名册 *出) {
  DIR *d;
  struct dirent *e;
  char **项 = NULL;
  size_t 数 = 0, 容 = 0;

  if (!路径 || !出) return 0;
  出->项 = NULL;
  出->数 = 0;

  d = opendir(路径);
  if (!d) return 0;

  while ((e = readdir(d)) != NULL) {
    /* "." 与 ".." 不算这一层的东西：契约里 read_dir 交回的是「名字的元组」，
     * 而那两条在每一台机器上都出现，带上它们等于让每个调用者都写一遍过滤。 */
    if (strcmp(e->d_name, ".") == 0 || strcmp(e->d_name, "..") == 0) continue;
    if (数 == 容) {
      size_t 新容 = 容 == 0 ? 8 : 容 * 2;
      char **新项 = (char **)realloc(项, 新容 * sizeof(char *));
      if (!新项) {
        size_t i;
        for (i = 0; i < 数; i++) free(项[i]);
        free(项);
        closedir(d);
        return 0;
      }
      项 = 新项;
      容 = 新容;
    }
    项[数] = (char *)malloc(strlen(e->d_name) + 1);
    if (!项[数]) {
      size_t i;
      for (i = 0; i < 数; i++) free(项[i]);
      free(项);
      closedir(d);
      return 0;
    }
    strcpy(项[数], e->d_name);
    数++;
  }
  closedir(d);

  if (数 > 1) qsort(项, 数, sizeof(char *), 比名);
  出->项 = 项;
  出->数 = 数;
  return 1;
}

static int 读行实现(const char *路径, long 起点, Hmyr行 *出) {
  Hmyr字节 全;
  size_t 起, 末, i;
  char *字;

  if (!出) return 0;
  出->字 = NULL;
  出->长 = 0;
  出->下一处 = -1;

  /* 每一次调用自己开、自己关、自己找位置 —— 与 JS 那一侧同一个形状，
   * 理由在 capabilities.mjs 第 86 行附近：语义封闭，调用者按自己的节奏读。 */
  if (!读实现(路径, &全)) return 0;

  起 = 起点 > 0 ? (size_t)起点 : 0;
  if (起 >= 全.长) {
    /* 读完了，或者起点已经越过末尾。交回空串与 -1 —— 这是「读完了」的形状，
     * 而空文件读到第一步就落在这里。 */
    free(全.p);
    字 = (char *)malloc(1);
    if (!字) return 0;
    字[0] = '\0';
    出->字 = 字;
    出->长 = 0;
    出->下一处 = -1;
    return 1;
  }

  末 = 起;
  while (末 < 全.长 && 全.p[末] != 0x0a) 末++;

  /* 行尾的 \r 去掉：CRLF 与 LF 读出来一样。 */
  i = 末;
  if (i > 起 && 全.p[i - 1] == 0x0d) i--;

  字 = (char *)malloc((i - 起) + 1);
  if (!字) { free(全.p); return 0; }
  if (i > 起) memcpy(字, 全.p + 起, i - 起);
  字[i - 起] = '\0';

  出->字 = 字;
  出->长 = i - 起;
  出->下一处 = 末 >= 全.长 ? -1 : (long)(末 + 1);

  free(全.p);
  return 1;
}

/* 指定初始化而不是位置：这一份现在十一个成员，而位置写法在插进新成员时是静默错位 ——
 * 错位之后「释放」会调到「写」上去，那种错比编译不过贵得多。空实现那一份从一开始
 * 就是这么写的，这一份 2026-12-04 补 确保目录 时改成同一个写法。 */
static const Hmyr文件能力 桌面文件能力 = {
  .声明 = 文件声明,
  .声明数 = (int)(sizeof(文件声明) / sizeof(文件声明[0])),
  .读 = 读实现,
  .在 = 在实现,
  .是目录 = 是目录实现,
  .确保目录 = 确保目录实现,
  .写 = 写实现,
  .写文 = 写文实现,
  .列目录 = 列目录实现,
  .读行 = 读行实现,
  .释放字节 = 释放字节实现,
  .释放名册 = 释放名册实现,
  .释放行 = 释放行实现,
};

const Hmyr文件能力 *hmyr_默认文件能力(void) {
  return &桌面文件能力;
}

/* --- 空实现：一份什么都不做的文件能力 --------------------------------
 *
 * 为什么这不是「占位」，而是一种真的实现：安卓上七组能力里有三组要动，其中一组
 * 整个空掉（Yunooka 的 design/HOSTDOOR.txt 第九节，terminal 那一组）。把「空」
 * 写成十个真实的函数而不是十个 NULL，是为了让两件事分得开 —— 「这一格没有」与
 * 「这一格有，但它不做」。报告只认前者（成员在不在），而行为只认后者（一调就拒）。
 *
 * 每一格都**不动出参**。这不是洁癖：一个「拒了但顺手写了点什么」的空实现，
 * 会让调用方在错误之后拿到一块半写的东西，而那比什么都没有更难查。判据
 * （test/caps-report.test.mjs 第五节）先填哨兵再调，调完要求哨兵原样。
 *
 * 用指定初始化而不是位置：位置写法在字段增删时是静默错位，而这里十格里有三格是
 * 释放 —— 错位之后「释放」会调到「写」上去，那种错比编译不过贵得多。 */
static int 空读(const char *路径, Hmyr字节 *出) { (void)路径; (void)出; return 0; }
static int 空在(const char *路径) { (void)路径; return 0; }
static int 空是目录(const char *路径) { (void)路径; return 0; }
static int 空确保目录(const char *路径) { (void)路径; return 0; }
static long 空写(const char *路径, const unsigned char *p, size_t n) {
  (void)路径; (void)p; (void)n; return -1;
}
static long 空写文(const char *路径, const char *s, size_t n) {
  (void)路径; (void)s; (void)n; return -1;
}
static int 空列目录(const char *路径, Hmyr名册 *出) { (void)路径; (void)出; return 0; }
static int 空读行(const char *路径, long 起点, Hmyr行 *出) {
  (void)路径; (void)起点; (void)出; return 0;
}
static void 空释放字节(Hmyr字节 *b) { (void)b; }
static void 空释放名册(Hmyr名册 *m) { (void)m; }
static void 空释放行(Hmyr行 *行) { (void)行; }

static const Hmyr文件能力 空文件能力 = {
  .声明 = NULL,
  .声明数 = 0,
  .读 = 空读,
  .在 = 空在,
  .是目录 = 空是目录,
  .确保目录 = 空确保目录,
  .写 = 空写,
  .写文 = 空写文,
  .列目录 = 空列目录,
  .读行 = 空读行,
  .释放字节 = 空释放字节,
  .释放名册 = 空释放名册,
  .释放行 = 空释放行,
};

const Hmyr文件能力 *hmyr_空文件能力(void) {
  return &空文件能力;
}
