/* 判据用的探针：把 terminal 组（纯字符串那六格）的答案打出来，交给 JS 那一侧比对。
 *
 * 与 probe-caps.c 同一个理由：这一份只输出，不断言。
 * 控制序列里是 0x1b 这样的不可见字节，所以一律走 hex 打印。
 */
#include "caps.h"

#include <stdio.h>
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
  const Hmyr终端能力 *t = hmyr_默认终端能力();
  Hmyr能力成员 成员[6];
  int 列 = 0, 行 = 0;
  size_t i;
  char *s;

  if (!t) { printf("no_caps=1\n"); return 1; }

  printf("decl_count=%d\n", t->声明数);
  for (i = 0; i < (size_t)t->声明数; i++) printf("decl_%zu=%s\n", i, t->声明[i]);

  if (t->尺寸(&列, &行)) { printf("columns=%d\nrows=%d\n", 列, 行); }
  else printf("columns=-\nrows=-\n");

  s = t->清除();        打hex("clear", s);      if (s) t->释放(s);
  s = t->转义("hello"); 打hex("escape", s);     if (s) t->释放(s);
  s = t->颜色(31);
#ifdef PROBE_TERM_BAD
  打hex("color31", "\x1b[31");
#else
  打hex("color31", s);
#endif
  if (s) t->释放(s);
  s = t->隐藏();        打hex("hide", s);       if (s) t->释放(s);
  s = t->显示();        打hex("show", s);       if (s) t->释放(s);

  for (i = 0; i < 6; i++) 成员[i].在 = 0;
  printf("member_count=%zu\n", hmyr_终端成员表(t, 成员, 6));
  for (i = 0; i < 6; i++) printf("member_%zu=%s.%s:%d\n", i, 成员[i].组, 成员[i].员, 成员[i].在);

  {
    const Hmyr终端能力 *空 = hmyr_空终端能力();
    Hmyr能力成员 空成员[6];
    int 空列 = 7, 空行 = 7;
    printf("empty_decl_count=%d\n", 空->声明数);
    printf("empty_size_ret=%d\n", 空->尺寸(&空列, &空行));
    printf("empty_size_untouched=%d\n", 空列 == 7 && 空行 == 7);
    printf("empty_clear_null=%d\n", 空->清除() ? 0 : 1);
    printf("empty_escape_null=%d\n", 空->转义("x") ? 0 : 1);
    printf("empty_color_null=%d\n", 空->颜色(31) ? 0 : 1);
    printf("empty_hide_null=%d\n", 空->隐藏() ? 0 : 1);
    printf("empty_show_null=%d\n", 空->显示() ? 0 : 1);
    hmyr_终端成员表(空, 空成员, 6);
    printf("empty_members_present=%d\n", 空成员[0].在 + 空成员[1].在 + 空成员[2].在
      + 空成员[3].在 + 空成员[4].在 + 空成员[5].在);
  }

  printf("done=1\n");
  return 0;
}
