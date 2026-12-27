/* 判据用的探针：把 Unicode 组五格的答案打出来，交给 JS 那一侧比对。
 *
 * 字符串都是 UTF-8 字节；一律走 hex 打印（汉字、组合记号这些看不见）。
 */
#include "caps.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void 打hex(const char *标签, const char *s) {
  size_t i, n;
  printf("%s=", 标签);
  if (!s) { printf("-\n"); return; }
  n = strlen(s);
  for (i = 0; i < n; i++) printf("%02x", (unsigned char)s[i]);
  printf("\n");
}

int main(void) {
  const HmyrUnicode能力 *u = hmyr_默认Unicode能力();
  Hmyr能力成员 成员[5];
  size_t i;
  char *s;

  if (!u) { printf("no_caps=1\n"); return 1; }

  printf("decl_count=%d\n", u->声明数);
  for (i = 0; i < (size_t)u->声明数; i++) printf("decl_%zu=%s\n", i, u->声明[i]);

  s = u->归一("e\xCC\x81");   打hex("norm_e_acute", s); if (s) u->释放(s);
  s = u->大写("Hello");       打hex("upper_hello", s);  if (s) u->释放(s);
  s = u->小写("Hello");       打hex("lower_hello", s);  if (s) u->释放(s);
  s = u->小写("\xCE\x9F\xCE\xA3"); 打hex("lower_sigma", s); if (s) u->释放(s);
  s = u->大写("stra\xC3\x9F" "e"); 打hex("upper_eszett", s); if (s) u->释放(s);

#ifdef PROBE_UNICODE_BAD
  printf("is_letter_A=%d\n", u->是字母("A") ? 0 : 1);
#else
  printf("is_letter_A=%d\n", u->是字母("A"));
#endif
  printf("is_letter_digit=%d\n", u->是字母("1"));
  printf("is_letter_zh=%d\n", u->是字母("\xE4\xB8\xAD"));
  printf("is_mark_acute=%d\n", u->是记号("\xCC\x81"));
  printf("is_mark_a=%d\n", u->是记号("a"));

  for (i = 0; i < 5; i++) 成员[i].在 = 0;
  printf("member_count=%zu\n", hmyr_Unicode成员表(u, 成员, 5));
  for (i = 0; i < 5; i++) printf("member_%zu=%s.%s:%d\n", i, 成员[i].组, 成员[i].员, 成员[i].在);

  {
    const HmyrUnicode能力 *空 = hmyr_空Unicode能力();
    Hmyr能力成员 空成员[5];
    printf("empty_decl_count=%d\n", 空->声明数);
    printf("empty_normalize_null=%d\n", 空->归一("x") ? 0 : 1);
    printf("empty_upper_null=%d\n", 空->大写("x") ? 0 : 1);
    printf("empty_lower_null=%d\n", 空->小写("x") ? 0 : 1);
    printf("empty_letter=%d\n", 空->是字母("x"));
    printf("empty_mark=%d\n", 空->是记号("x"));
    hmyr_Unicode成员表(空, 空成员, 5);
    printf("empty_members_present=%d\n",
           空成员[0].在 + 空成员[1].在 + 空成员[2].在 + 空成员[3].在 + 空成员[4].在);
  }

  printf("done=1\n");
  return 0;
}
