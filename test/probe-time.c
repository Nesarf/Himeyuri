/* 判据用的探针：把 time 组的答案打出来，交给 JS 那一侧比对。
 *
 * 与 probe-caps.c 同一个理由：这一份只输出，不断言。
 *
 * 但这一份的输出里有一样东西不能直接比 —— 两台机器上的墙钟不是同一个数。
 * 所以 now 打两次（中间睡一段），判据比关系：都在合理范围、第二次不减、
 * 睡了多久确实过了一段。
 */
#include "caps.h"

#include <stdio.h>
#include <math.h>

int main(void) {
  const Hmyr时间能力 *t = hmyr_默认时间能力();
  double a, b;
  long 睡了;
  Hmyr能力成员 成员[2];
  size_t i;

  if (!t) { printf("no_caps=1\n"); return 1; }

  printf("decl_count=%d\n", t->声明数);
  for (i = 0; i < (size_t)t->声明数; i++) printf("decl_%zu=%s\n", i, t->声明[i]);

  a = t->现在();
#ifdef PROBE_TIME_BAD
  printf("now1=%.0f\n", 0.0);
#else
  printf("now1=%.0f\n", a);
#endif
  睡了 = t->睡(50);
  b = t->现在();
  printf("now2=%.0f\n", b);
  printf("sleep_ret=%ld\n", 睡了);
  printf("sleep_zero=%ld\n", t->睡(0));
  printf("sleep_neg=%ld\n", t->睡(-5));

  for (i = 0; i < 2; i++) 成员[i].在 = 0;
  printf("member_count=%zu\n", hmyr_时间成员表(t, 成员, 2));
  for (i = 0; i < 2; i++) printf("member_%zu=%s.%s:%d\n", i, 成员[i].组, 成员[i].员, 成员[i].在);

  {
    const Hmyr时间能力 *空 = hmyr_空时间能力();
    Hmyr能力成员 空成员[2];
    printf("empty_decl_count=%d\n", 空->声明数);
    printf("empty_now_is_nan=%d\n", isnan(空->现在()) ? 1 : 0);
    printf("empty_sleep_ret=%ld\n", 空->睡(50));
    hmyr_时间成员表(空, 空成员, 2);
    printf("empty_members_present=%d\n", 空成员[0].在 + 空成员[1].在);
  }

  printf("done=1\n");
  return 0;
}
