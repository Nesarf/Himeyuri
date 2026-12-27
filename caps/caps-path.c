/* 路径组的能力面：标准 C 的实现。
 *
 * 与 capabilities.mjs 的 path 组对应：join、resolve、dirname、basename、
 * isAbsolute。纯字符串，不读写世界 —— resolve 是例外，它要接上 cwd，而 cwd
 * 由调用方传进来，所以这一组仍然不问宿主。
 *
 * 分隔符按平台：Windows 是反斜杠（也接受斜杠），别处是斜杠。与 Node 的 path
 * 模块同一个口径 —— 判据把常见形状两侧对照，对不上就是这一份要改。
 */
#include "caps.h"

#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *const 路径声明[] = {
  "path.manipulate",
};

#ifdef _WIN32
#define 分隔 '\\'
#else
#define 分隔 '/'
#endif

static bool 是分隔(char c) {
#ifdef _WIN32
  return c == '/' || c == '\\';
#else
  return c == '/';
#endif
}

static char *拷(const char *s, size_t n) {
  char *r = (char *)malloc(n + 1);
  if (!r) return NULL;
  if (n) memcpy(r, s, n);
  r[n] = '\0';
  return r;
}

/* 拆出前缀，剩下的部分交给调用方：
 *   非 Windows：前缀是 "/" 或空；
 *   Windows："/" 或 "C:" 或 "C:\\" 或空。
 * 返回前缀的长度；前缀本身写进 前缀 里（最多 8 字节，够一个盘符加分隔符）。 */
static size_t 取前缀(const char *p, char *前缀, bool *绝对) {
  size_t n = 0;
  *绝对 = false;
#ifdef _WIN32
  if (p[0] && p[1] == ':') {
    前缀[n++] = p[0];
    前缀[n++] = ':';
    if (是分隔(p[2])) {
      前缀[n++] = 分隔;
      *绝对 = true;
      return n;
    }
    前缀[n] = '\0';
    return n;
  }
#endif
  if (是分隔(p[0])) {
    前缀[n++] = 分隔;
    *绝对 = true;
  }
  前缀[n] = '\0';
  return n;
}

/* 规范化：处理 . 与 .. 与重复分隔符。返回 malloc 串；空串给 "."，绝对路径至少给
 * "/"。 */
static char *规范化(const char *p) {
  char 前缀[8] = { 0 };
  bool 绝对 = false;
  size_t 前缀长 = 取前缀(p, 前缀, &绝对);
  const char *s = p + 前缀长;

  char **段 = NULL;
  size_t 段数 = 0;
  size_t 容量 = 0;

  while (*s) {
    while (*s && 是分隔(*s)) s++;
    if (!*s) break;
    const char *起 = s;
    while (*s && !是分隔(*s)) s++;
    size_t n = (size_t)(s - 起);

    if (n == 1 && 起[0] == '.') continue;

    if (n == 2 && 起[0] == '.' && 起[1] == '.') {
      if (段数 > 0 && !(strlen(段[段数 - 1]) == 2 && strcmp(段[段数 - 1], "..") == 0)) {
        free(段[--段数]);
      } else if (!绝对) {
        if (段数 == 容量) {
          size_t 新容 = 容量 ? 容量 * 2 : 8;
          char **新 = (char **)realloc(段, 新容 * sizeof(char *));
          if (!新) break;
          段 = 新;
          容量 = 新容;
        }
        段[段数++] = 拷("..", 2);
      }
      continue;
    }

    if (段数 == 容量) {
      size_t 新容 = 容量 ? 容量 * 2 : 8;
      char **新 = (char **)realloc(段, 新容 * sizeof(char *));
      if (!新) break;
      段 = 新;
      容量 = 新容;
    }
    段[段数++] = 拷(起, n);
  }

  size_t 总 = 前缀长 + 2;
  for (size_t i = 0; i < 段数; i++) 总 += strlen(段[i]) + 1;
  char *out = (char *)malloc(总);
  if (out) {
    size_t at = 0;
    if (前缀长) memcpy(out + at, 前缀, 前缀长);
    at += 前缀长;
    for (size_t i = 0; i < 段数; i++) {
      if (at > 0 && !是分隔(out[at - 1])) out[at++] = 分隔;
      size_t n = strlen(段[i]);
      memcpy(out + at, 段[i], n);
      at += n;
    }
    /* 尾部分隔符留着：join("a", "b/") 在 Node 那里是 "a\\b\\"，不是一个
     * 规范化的尾巴。绝对路径的根不需要补（它已经在）。 */
    if (段数 > 0 && p[0] && 是分隔(p[strlen(p) - 1])) out[at++] = 分隔;
    out[at] = '\0';
    if (at == 0) { out[0] = '.'; out[1] = '\0'; }
    else if (段数 == 0 && 前缀长 == 0) { out[0] = '.'; out[1] = '\0'; }
  }

  for (size_t i = 0; i < 段数; i++) free(段[i]);
  free(段);
  return out;
}

static char *join实现(const char *const *parts, int n) {
  size_t 总 = 1;
  for (int i = 0; i < n; i++) 总 += strlen(parts[i]) + 1;
  char *拼 = (char *)malloc(总);
  if (!拼) return NULL;
  size_t at = 0;
  for (int i = 0; i < n; i++) {
    size_t n2 = strlen(parts[i]);
    if (n2 == 0) continue;
    if (at > 0) 拼[at++] = 分隔;
    memcpy(拼 + at, parts[i], n2);
    at += n2;
  }
  拼[at] = '\0';
  char *r = 规范化(拼);
  free(拼);
  return r;
}

/* resolve：从右往左拼，遇到绝对路径就停；一个绝对段都没有时前面接上 cwd。
 * 拼好之后规范化。 */
static char *resolve实现(const char *const *parts, int n, const char *cwd) {
  size_t 总 = strlen(cwd) + 8;
  for (int i = 0; i < n; i++) 总 += strlen(parts[i]) + 2;
  char *拼 = (char *)malloc(总);
  if (!拼) return NULL;
  size_t at = 0;

  /* 从右往左找最右的绝对段：以分隔符开头，或带盘符。 */
  int k = -1;
  for (int i = n - 1; i >= 0; i--) {
    const char *p = parts[i];
    bool 带盘 = p[0] && p[1] == ':';
    if (p[0] && (是分隔(p[0]) || 带盘)) { k = i; break; }
  }

  if (k < 0) {
    /* 全是相对段：cwd 在前面，其余依次接上。 */
    size_t m = strlen(cwd);
    memcpy(拼 + at, cwd, m);
    at += m;
    for (int i = 0; i < n; i++) {
      if (!parts[i][0]) continue;
      if (at > 0 && !是分隔(拼[at - 1])) 拼[at++] = 分隔;
      size_t m2 = strlen(parts[i]);
      memcpy(拼 + at, parts[i], m2);
      at += m2;
    }
  } else {
    /* 绝对段：带盘符的直接用；只以分隔符开头的那一个接上 cwd 的盘符 ——
     * 这是 Node 在 Windows 上的口径（/a 与 C:\x 拼出来是 C:\a）。 */
    const char *p = parts[k];
    bool 带盘 = p[0] && p[1] == ':';
#ifndef _WIN32
    (void)带盘;
#endif
    if (带盘) {
      size_t m = strlen(p);
      memcpy(拼 + at, p, m);
      at += m;
    } else {
#ifdef _WIN32
      if (cwd[1] == ':') { 拼[at++] = cwd[0]; 拼[at++] = ':'; }
#endif
      size_t m = strlen(p);
      memcpy(拼 + at, p, m);
      at += m;
    }
    for (int i = k + 1; i < n; i++) {
      if (!parts[i][0]) continue;
      if (at > 0 && !是分隔(拼[at - 1])) 拼[at++] = 分隔;
      size_t m2 = strlen(parts[i]);
      memcpy(拼 + at, parts[i], m2);
      at += m2;
    }
  }
  拼[at] = '\0';
  char *r = 规范化(拼);
  free(拼);
  return r;
}

static char *dirname实现(const char *p) {
  if (!p || !*p) return 拷(".", 1);
  size_t n = strlen(p);
  while (n > 1 && 是分隔(p[n - 1])) n--;
  size_t i = n;
  while (i > 0 && !是分隔(p[i - 1])) i--;
  if (i == 0) return 拷(".", 1);
  while (i > 1 && 是分隔(p[i - 1])) i--;
  if (i == 0) return 拷("/", 1);
  return 拷(p, i);
}

static char *basename实现(const char *p) {
  if (!p || !*p) return 拷("", 0);
  size_t n = strlen(p);
  while (n > 1 && 是分隔(p[n - 1])) n--;
  size_t i = n;
  while (i > 0 && !是分隔(p[i - 1])) i--;
  return 拷(p + i, n - i);
}

static int isAbsolute实现(const char *p) {
  if (!p || !*p) return 0;
  if (是分隔(p[0])) return 1;
#ifdef _WIN32
  if (p[0] && p[1] == ':' && 是分隔(p[2])) return 1;
#endif
  return 0;
}

static void 释放实现(char *s) {
  free(s);
}

static const Hmyr路径能力 桌面路径能力 = {
  .声明 = 路径声明,
  .声明数 = (int)(sizeof(路径声明) / sizeof(路径声明[0])),
  .join = join实现,
  .resolve = resolve实现,
  .dirname = dirname实现,
  .basename = basename实现,
  .isAbsolute = isAbsolute实现,
  .释放 = 释放实现,
};

const Hmyr路径能力 *hmyr_默认路径能力(void) {
  return &桌面路径能力;
}

/* --- 空实现 --- */
static char *空join(const char *const *parts, int n) { (void)parts; (void)n; return NULL; }
static char *空resolve(const char *const *parts, int n, const char *cwd) {
  (void)parts; (void)n; (void)cwd; return NULL;
}
static char *空dirname(const char *p) { (void)p; return NULL; }
static char *空basename(const char *p) { (void)p; return NULL; }
static int 空isAbsolute(const char *p) { (void)p; return 0; }
static void 空释放(char *s) { (void)s; }

static const Hmyr路径能力 空路径能力 = {
  .声明 = NULL,
  .声明数 = 0,
  .join = 空join,
  .resolve = 空resolve,
  .dirname = 空dirname,
  .basename = 空basename,
  .isAbsolute = 空isAbsolute,
  .释放 = 空释放,
};

const Hmyr路径能力 *hmyr_空路径能力(void) {
  return &空路径能力;
}

size_t hmyr_路径成员表(const Hmyr路径能力 *能力, Hmyr能力成员 *出, size_t 容量) {
  static const char *const 名[] = { "join", "resolve", "dirname", "basename", "isAbsolute" };
  size_t i;
  if (!出 || 容量 < 5) return 0;
  for (i = 0; i < 5; i++) {
    出[i].组 = "path";
    出[i].员 = 名[i];
    出[i].在 = 0;
  }
  if (能力) {
    出[0].在 = 能力->join ? 1 : 0;
    出[1].在 = 能力->resolve ? 1 : 0;
    出[2].在 = 能力->dirname ? 1 : 0;
    出[3].在 = 能力->basename ? 1 : 0;
    出[4].在 = 能力->isAbsolute ? 1 : 0;
  }
  return 5;
}
