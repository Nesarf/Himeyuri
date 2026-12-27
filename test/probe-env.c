/* 判据用的探针：把 env 组的一批答案打出来，交给 JS 那一侧比对。
 *
 * 与 probe-caps.c 同一个理由：这一份只输出，不断言。自己断言自己只证明
 * 「C 这一侧自洽」，不证明「两台机器同一个答案」。
 *
 * 输出格式：每行 键=值。没有那一项打 「-」。
 *
 * 用法：probe-env <变量名>   （变量名是要现场取的那个环境变量，由测试设好再 spawn）
 */
#include "caps.h"

#include <stdio.h>
#include <string.h>

int main(int argc, char **argv) {
  const Hmyr环境能力 *e = hmyr_默认环境能力();
  const char *名 = argc > 1 ? argv[1] : "PATH";
  const char *v;
  Hmyr能力成员 成员[4];
  size_t i;

  if (!e) { printf("no_caps=1\n"); return 1; }

  printf("decl_count=%d\n", e->声明数);
  for (i = 0; i < (size_t)e->声明数; i++) printf("decl_%zu=%s\n", i, e->声明[i]);

  v = e->家();
  printf("home=%s\n", v ? v : "-");

  v = e->临时();
  printf("temp=%s\n", v ? v : "-");

#ifdef PROBE_ENV_BAD
  printf("platform=%s\n", "bogus");
#else
  v = e->平台();
  printf("platform=%s\n", v ? v : "-");
#endif

  v = e->取(名);
  printf("get_present=%d\n", v ? 1 : 0);
  printf("get_value=%s\n", v ? v : "-");

  v = e->取("HMYR_NO_SUCH_VARIABLE_XYZ");
  printf("get_missing=%d\n", v ? 1 : 0);

  for (i = 0; i < 4; i++) 成员[i].在 = 0;
  printf("member_count=%zu\n", hmyr_环境成员表(e, 成员, 4));
  for (i = 0; i < 4; i++) printf("member_%zu=%s.%s:%d\n", i, 成员[i].组, 成员[i].员, 成员[i].在);

  {
    const Hmyr环境能力 *空 = hmyr_空环境能力();
    Hmyr能力成员 空成员[4];
    size_t j;
    printf("empty_decl_count=%d\n", 空->声明数);
    printf("empty_home=%d\n", 空->家() ? 1 : 0);
    printf("empty_temp=%d\n", 空->临时() ? 1 : 0);
    printf("empty_get=%d\n", 空->取(名) ? 1 : 0);
    printf("empty_platform_is_str=%d\n", 空->平台() ? (int)strlen(空->平台()) : 0);
    hmyr_环境成员表(空, 空成员, 4);
    printf("empty_members_present=%d\n", 空成员[0].在 + 空成员[1].在 + 空成员[2].在 + 空成员[3].在);
    printf("empty_member_name=%s\n", 空成员[0].员 ? 空成员[0].员 : "-");
    (void)j;
  }

  printf("done=1\n");
  return 0;
}
