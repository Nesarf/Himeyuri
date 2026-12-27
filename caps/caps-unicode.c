/* Unicode 组的能力面：标准 C 的实现（normalize、upper、lower、isLetter、isMark）。
 *
 * 表来自 vm/ucd-*.h —— 与 C 那台 VM 用同一份数据，不另造一张。
 * 串是 UTF-8 的 C 串；交回的结果 malloc 出来，调用方用 释放 收掉。
 *
 * isLetter / isMark 是「串里含不含」：与 JS 的 /\p{L}/u.test(s) 同一个问法。
 */
#include "caps.h"

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "../vm/ucd-letter.h"
#include "../vm/ucd-mark.h"
#include "../vm/ucd-case.h"
#include "../vm/ucd-nfc.h"

#define CP_CAPITAL_SIGMA 0x03A3u
#define CP_FINAL_SIGMA   0x03C2u

static const char *const Unicode声明[] = {
  "text.unicode.normalize",
  "text.unicode.properties",
  "text.unicode.case",
};

static int in_ranges(const uint32_t *r, size_t count, uint32_t cp) {
  size_t lo = 0, hi = count;
  while (lo < hi) {
    size_t mid = lo + (hi - lo) / 2;
    if (cp < r[mid * 2]) hi = mid;
    else if (cp > r[mid * 2 + 1]) lo = mid + 1;
    else return 1;
  }
  return 0;
}

/* ---- UTF-8 进出 ---- */

/* 从第 i 个字节读一个码点，交回用掉几个字节；坏的起头字节按 U+FFFD 走。 */
static size_t 读码点(const unsigned char *s, size_t n, size_t i, uint32_t *cp) {
  unsigned char c = s[i];
  if (c < 0x80u) { *cp = c; return 1; }
  if ((c & 0xE0u) == 0xC0u && i + 1 < n && (s[i + 1] & 0xC0u) == 0x80u) {
    *cp = ((uint32_t)(c & 0x1Fu) << 6) | (uint32_t)(s[i + 1] & 0x3Fu);
    return 2;
  }
  if ((c & 0xF0u) == 0xE0u && i + 2 < n && (s[i + 1] & 0xC0u) == 0x80u && (s[i + 2] & 0xC0u) == 0x80u) {
    *cp = ((uint32_t)(c & 0x0Fu) << 12) | ((uint32_t)(s[i + 1] & 0x3Fu) << 6)
        | (uint32_t)(s[i + 2] & 0x3Fu);
    return 3;
  }
  if ((c & 0xF8u) == 0xF0u && i + 3 < n && (s[i + 1] & 0xC0u) == 0x80u
      && (s[i + 2] & 0xC0u) == 0x80u && (s[i + 3] & 0xC0u) == 0x80u) {
    *cp = ((uint32_t)(c & 0x07u) << 18) | ((uint32_t)(s[i + 1] & 0x3Fu) << 12)
        | ((uint32_t)(s[i + 2] & 0x3Fu) << 6) | (uint32_t)(s[i + 3] & 0x3Fu);
    return 4;
  }
  *cp = 0xFFFDu;
  return 1;
}

/* 增长的 UTF-8 缓冲。 */
typedef struct { char *p; size_t n, cap; } 串;

static int 串添(串 *b, const char *data, size_t len) {
  if (b->n + len + 1 > b->cap) {
    size_t 新 = b->cap ? b->cap : 64;
    char *q;
    while (新 < b->n + len + 1) 新 *= 2;
    q = (char *)realloc(b->p, 新);
    if (!q) return 0;
    b->p = q;
    b->cap = 新;
  }
  if (len) memcpy(b->p + b->n, data, len);
  b->n += len;
  b->p[b->n] = '\0';
  return 1;
}

static int 串添码点(串 *b, uint32_t cp) {
  char 小[4];
  if (cp < 0x80u) { 小[0] = (char)cp; return 串添(b, 小, 1); }
  if (cp < 0x800u) {
    小[0] = (char)(0xC0u | (cp >> 6));
    小[1] = (char)(0x80u | (cp & 0x3Fu));
    return 串添(b, 小, 2);
  }
  if (cp < 0x10000u) {
    小[0] = (char)(0xE0u | (cp >> 12));
    小[1] = (char)(0x80u | ((cp >> 6) & 0x3Fu));
    小[2] = (char)(0x80u | (cp & 0x3Fu));
    return 串添(b, 小, 3);
  }
  小[0] = (char)(0xF0u | (cp >> 18));
  小[1] = (char)(0x80u | ((cp >> 12) & 0x3Fu));
  小[2] = (char)(0x80u | ((cp >> 6) & 0x3Fu));
  小[3] = (char)(0x80u | (cp & 0x3Fu));
  return 串添(b, 小, 4);
}

/* 码点缓冲（归一化那三步用它）。 */
typedef struct { uint32_t *p; size_t n, cap; } 码串;

static int 码串添(码串 *b, uint32_t cp) {
  if (b->n == b->cap) {
    size_t 新 = b->cap ? b->cap * 2 : 64;
    uint32_t *q = (uint32_t *)realloc(b->p, 新 * sizeof(uint32_t));
    if (!q) return 0;
    b->p = q;
    b->cap = 新;
  }
  b->p[b->n++] = cp;
  return 1;
}

/* ---- 大小写 ---- */

static const HmyrCaseEntry *case_find(const HmyrCaseEntry *tab, size_t count, uint32_t cp) {
  size_t lo = 0, hi = count;
  while (lo < hi) {
    size_t mid = lo + (hi - lo) / 2;
    if (cp < tab[mid].cp) hi = mid;
    else if (cp > tab[mid].cp) lo = mid + 1;
    else return &tab[mid];
  }
  return NULL;
}

/* 回到前一个码点的起点（UTF-8 逆着走，跳过续字节）。 */
static size_t 前一个起头(const unsigned char *s, size_t i) {
  if (i == 0) return 0;
  i--;
  while (i > 0 && (s[i] & 0xC0u) == 0x80u) i--;
  return i;
}

/* 词尾 sigma：前面要有「有大小写的」字符，后面不许有（两边隔若干大小写可忽略）。 */
static int final_sigma(const unsigned char *s, size_t n, size_t at, size_t sigma长) {
  size_t i = at;
  int 前面有 = 0;
  while (i > 0) {
    uint32_t cp = 0;
    i = 前一个起头(s, i);
    读码点(s, n, i, &cp);
    if (in_ranges(ucd_case_ignorable_ranges, ucd_case_ignorable_ranges_count, cp)) continue;
    if (in_ranges(ucd_cased_ranges, ucd_cased_ranges_count, cp)) 前面有 = 1;
    break;
  }
  if (!前面有) return 0;
  {
    size_t j = at + sigma长;
    while (j < n) {
      uint32_t cp = 0;
      size_t 用 = 读码点(s, n, j, &cp);
      if (in_ranges(ucd_case_ignorable_ranges, ucd_case_ignorable_ranges_count, cp)) { j += 用; continue; }
      if (in_ranges(ucd_cased_ranges, ucd_cased_ranges_count, cp)) return 0;
      break;
    }
  }
  return 1;
}

static char *大小写实现(const char *s, int 大) {
  const unsigned char *u = (const unsigned char *)s;
  const HmyrCaseEntry *tab = 大 ? ucd_upper_map : ucd_lower_map;
  size_t count = 大 ? ucd_upper_map_count : ucd_lower_map_count;
  size_t n, i = 0;
  串 出 = {0};
  if (!s) return NULL;
  n = strlen(s);
  if (!串添(&出, "", 0)) return NULL;
  while (i < n) {
    uint32_t cp = 0;
    size_t 用 = 读码点(u, n, i, &cp);
    if (!大 && cp == CP_CAPITAL_SIGMA && final_sigma(u, n, i, 用)) {
      if (!串添码点(&出, CP_FINAL_SIGMA)) { free(出.p); return NULL; }
    } else {
      const HmyrCaseEntry *e = case_find(tab, count, cp);
      if (e) {
        uint16_t k = 0;
        while (k < e->n) {
          uint32_t c = e->u[k];
          if (c >= 0xD800u && c <= 0xDBFFu && (uint16_t)(k + 1) < e->n
              && e->u[k + 1] >= 0xDC00u && e->u[k + 1] <= 0xDFFFu) {
            c = 0x10000u + (((uint32_t)c - 0xD800u) << 10) + ((uint32_t)e->u[k + 1] - 0xDC00u);
            k = (uint16_t)(k + 2);
          } else {
            k++;
          }
          if (!串添码点(&出, c)) { free(出.p); return NULL; }
        }
      } else if (!串添(&出, s + i, 用)) {
        free(出.p);
        return NULL;
      }
    }
    i += 用;
  }
  return 出.p;
}

static char *大写实现(const char *s) { return 大小写实现(s, 1); }
static char *小写实现(const char *s) { return 大小写实现(s, 0); }

/* ---- 归一化 ---- */

#define CP_HANGUL_S_BASE 0xAC00u
#define CP_HANGUL_L_BASE 0x1100u
#define CP_HANGUL_V_BASE 0x1161u
#define CP_HANGUL_T_BASE 0x11A7u
#define HANGUL_L_COUNT 19u
#define HANGUL_V_COUNT 21u
#define HANGUL_T_COUNT 28u
#define HANGUL_N_COUNT (HANGUL_V_COUNT * HANGUL_T_COUNT)
#define HANGUL_S_COUNT (HANGUL_L_COUNT * HANGUL_N_COUNT)

static const HmyrDecompEntry *decomp_find(uint32_t cp) {
  size_t lo = 0, hi = ucd_decomp_count;
  while (lo < hi) {
    size_t mid = lo + (hi - lo) / 2;
    if (cp < ucd_decomp[mid].cp) hi = mid;
    else if (cp > ucd_decomp[mid].cp) lo = mid + 1;
    else return &ucd_decomp[mid];
  }
  return NULL;
}

static uint8_t ccc_of(uint32_t cp) {
  size_t lo = 0, hi = ucd_ccc_count;
  while (lo < hi) {
    size_t mid = lo + (hi - lo) / 2;
    if (cp < ucd_ccc[mid].cp) hi = mid;
    else if (cp > ucd_ccc[mid].cp) lo = mid + 1;
    else return ucd_ccc[mid].ccc;
  }
  return 0;
}

static int comp_find(uint32_t a, uint32_t b, uint32_t *out) {
  size_t lo = 0, hi = ucd_comp_count;
  while (lo < hi) {
    size_t mid = lo + (hi - lo) / 2;
    const HmyrCompEntry *e = &ucd_comp[mid];
    if (a < e->a || (a == e->a && b < e->b)) hi = mid;
    else if (a > e->a || (a == e->a && b > e->b)) lo = mid + 1;
    else { *out = e->cp; return 1; }
  }
  return 0;
}

static int decomp_into(码串 *out, uint32_t cp) {
  if (cp >= CP_HANGUL_S_BASE && cp < CP_HANGUL_S_BASE + HANGUL_S_COUNT) {
    uint32_t s = cp - CP_HANGUL_S_BASE;
    if (!码串添(out, CP_HANGUL_L_BASE + s / HANGUL_N_COUNT)) return 0;
    if (!码串添(out, CP_HANGUL_V_BASE + (s % HANGUL_N_COUNT) / HANGUL_T_COUNT)) return 0;
    if (s % HANGUL_T_COUNT) {
      if (!码串添(out, CP_HANGUL_T_BASE + (s % HANGUL_T_COUNT))) return 0;
    }
    return 1;
  }
  {
    const HmyrDecompEntry *e = decomp_find(cp);
    if (e) {
      uint16_t k;
      for (k = 0; k < e->n; k++) if (!码串添(out, e->u[k])) return 0;
      return 1;
    }
  }
  return 码串添(out, cp);
}

static void canon_order(码串 *b) {
  size_t i;
  for (i = 1; i < b->n; i++) {
    uint8_t c = ccc_of(b->p[i]);
    size_t j;
    if (c == 0) continue;
    j = i;
    while (j > 0) {
      uint8_t prev = ccc_of(b->p[j - 1]);
      uint32_t t;
      if (prev <= c) break;
      t = b->p[j - 1];
      b->p[j - 1] = b->p[j];
      b->p[j] = t;
      j--;
    }
  }
}

static int hangul_compose(uint32_t a, uint32_t b, uint32_t *out) {
  if (a >= CP_HANGUL_L_BASE && a < CP_HANGUL_L_BASE + HANGUL_L_COUNT
      && b >= CP_HANGUL_V_BASE && b < CP_HANGUL_V_BASE + HANGUL_V_COUNT) {
    *out = CP_HANGUL_S_BASE
      + ((a - CP_HANGUL_L_BASE) * HANGUL_V_COUNT + (b - CP_HANGUL_V_BASE)) * HANGUL_T_COUNT;
    return 1;
  }
  if (a >= CP_HANGUL_S_BASE && a < CP_HANGUL_S_BASE + HANGUL_S_COUNT
      && (a - CP_HANGUL_S_BASE) % HANGUL_T_COUNT == 0
      && b > CP_HANGUL_T_BASE && b < CP_HANGUL_T_BASE + HANGUL_T_COUNT) {
    *out = a + (b - CP_HANGUL_T_BASE);
    return 1;
  }
  return 0;
}

static void compose_all(码串 *b) {
  size_t starter = 0, i;
  int 有起头;
  uint8_t last_cc;
  if (b->n == 0) return;
  有起头 = ccc_of(b->p[0]) == 0;
  last_cc = 有起头 ? 0 : ccc_of(b->p[0]);
  i = 1;
  while (i < b->n) {
    uint8_t cc = ccc_of(b->p[i]);
    uint32_t 合成 = 0;
    if (有起头 && (last_cc == 0 || last_cc < cc)
        && (hangul_compose(b->p[starter], b->p[i], &合成)
            || comp_find(b->p[starter], b->p[i], &合成))) {
      b->p[starter] = 合成;
      if (i + 1 < b->n) memmove(&b->p[i], &b->p[i + 1], (b->n - i - 1) * sizeof(uint32_t));
      b->n--;
      last_cc = 0;
      continue;
    }
    if (cc == 0) { starter = i; 有起头 = 1; }
    last_cc = cc;
    i++;
  }
}

static char *归一实现(const char *s) {
  const unsigned char *u = (const unsigned char *)s;
  size_t n, i = 0, k;
  码串 b = {0};
  串 出 = {0};
  if (!s) return NULL;
  n = strlen(s);
  while (i < n) {
    uint32_t cp = 0;
    size_t 用 = 读码点(u, n, i, &cp);
    if (!decomp_into(&b, cp)) { free(b.p); return NULL; }
    i += 用;
  }
  canon_order(&b);
  compose_all(&b);
  if (!串添(&出, "", 0)) { free(b.p); return NULL; }
  for (k = 0; k < b.n; k++) {
    if (!串添码点(&出, b.p[k])) { free(b.p); free(出.p); return NULL; }
  }
  free(b.p);
  return 出.p;
}

/* ---- 字母与记号：串里含不含 ---- */

static int 属性实现(const char *s, int 字母) {
  const unsigned char *u = (const unsigned char *)s;
  size_t n, i = 0;
  if (!s) return 0;
  n = strlen(s);
  while (i < n) {
    uint32_t cp = 0;
    size_t 用 = 读码点(u, n, i, &cp);
    if (字母) {
      if (in_ranges(ucd_letter_ranges, ucd_letter_count, cp)) return 1;
    } else if (in_ranges(ucd_mark_ranges, ucd_mark_count, cp)) {
      return 1;
    }
    i += 用;
  }
  return 0;
}

static int 是字母实现(const char *s) { return 属性实现(s, 1); }
static int 是记号实现(const char *s) { return 属性实现(s, 0); }

static void 释放实现(char *s) { free(s); }

static const HmyrUnicode能力 桌面Unicode能力 = {
  .声明 = Unicode声明,
  .声明数 = (int)(sizeof(Unicode声明) / sizeof(Unicode声明[0])),
  .归一 = 归一实现,
  .大写 = 大写实现,
  .小写 = 小写实现,
  .是字母 = 是字母实现,
  .是记号 = 是记号实现,
  .释放 = 释放实现,
};

const HmyrUnicode能力 *hmyr_默认Unicode能力(void) {
  return &桌面Unicode能力;
}

/* --- 空实现：五格都是真函数，一调就拒 --- */
static char *空归一(const char *s) { (void)s; return NULL; }
static char *空大写(const char *s) { (void)s; return NULL; }
static char *空小写(const char *s) { (void)s; return NULL; }
static int 空是字母(const char *s) { (void)s; return 0; }
static int 空是记号(const char *s) { (void)s; return 0; }
static void 空释放(char *s) { (void)s; }

static const HmyrUnicode能力 空Unicode能力 = {
  .声明 = NULL,
  .声明数 = 0,
  .归一 = 空归一,
  .大写 = 空大写,
  .小写 = 空小写,
  .是字母 = 空是字母,
  .是记号 = 空是记号,
  .释放 = 空释放,
};

const HmyrUnicode能力 *hmyr_空Unicode能力(void) {
  return &空Unicode能力;
}

size_t hmyr_Unicode成员表(const HmyrUnicode能力 *能力, Hmyr能力成员 *出, size_t 容量) {
  static const char *const 名[] = { "normalize", "upper", "lower", "isLetter", "isMark" };
  size_t i;
  if (!出 || 容量 < 5) return 0;
  for (i = 0; i < 5; i++) {
    出[i].组 = "unicode";
    出[i].员 = 名[i];
    出[i].在 = 0;
  }
  if (能力) {
    出[0].在 = 能力->归一 ? 1 : 0;
    出[1].在 = 能力->大写 ? 1 : 0;
    出[2].在 = 能力->小写 ? 1 : 0;
    出[3].在 = 能力->是字母 ? 1 : 0;
    出[4].在 = 能力->是记号 ? 1 : 0;
  }
  return 5;
}
