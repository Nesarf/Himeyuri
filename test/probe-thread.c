/* 判据用的探针：把 thread 组五格的答案打出来。
 *
 * 线程这一组的对不住 JS（Node 的 Worker 收的是脚本地址），所以这一份只验
 * C 侧自己的语义：信号初值、存与载、等一个已经置起来的信号、起一个线程并等它、
 * 超时、空能力。
 */
#include "caps.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#include <windows.h>
#define 睡1(ms) Sleep(ms)
#else
#include <time.h>
static void 睡1(int ms) {
  struct timespec t;
  t.tv_sec = ms / 1000;
  t.tv_nsec = (long)(ms % 1000) * 1000000L;
  nanosleep(&t, NULL);
}
#endif

static const Hmyr线程能力 *g_t = NULL;

/* 工人：睡一会儿，然后把信号置成 1。 */
static void 置一并(void *参) {
  int *s = (int *)参;
  睡1(30);
  if (g_t && g_t->存) g_t->存(s, 1);
}

int main(void) {
  const Hmyr线程能力 *t = hmyr_默认线程能力();
  Hmyr能力成员 成员[5];
  size_t i;
  int *s1, *s2, *s3;

  if (!t) { printf("no_caps=1\n"); return 1; }
  g_t = t;

  printf("decl_count=%d\n", t->声明数);
  for (i = 0; i < (size_t)t->声明数; i++) printf("decl_%zu=%s\n", i, t->声明[i]);

  printf("limit=%d\n", t->上限);

  s1 = t->信号();
  printf("signal_initial=%d\n", t->载(s1));
  t->存(s1, 5);
  printf("signal_after_store=%d\n", t->载(s1));
  printf("wait_now=%d\n", t->等(s1, 100));

  s2 = t->信号();
  printf("spawn_ok=%d\n", t->启动(置一并, s2));
#ifdef PROBE_THREAD_BAD
  printf("wait_thread=%d\n", 0);
#else
  printf("wait_thread=%d\n", t->等(s2, 3000));
#endif
  printf("signal_thread=%d\n", t->载(s2));

  s3 = t->信号();
  printf("wait_timeout=%d\n", t->等(s3, 50));

  t->释放信号(s1);
  t->释放信号(s2);
  t->释放信号(s3);

  for (i = 0; i < 5; i++) 成员[i].在 = 0;
  printf("member_count=%zu\n", hmyr_线程成员表(t, 成员, 5));
  for (i = 0; i < 5; i++) printf("member_%zu=%s.%s:%d\n", i, 成员[i].组, 成员[i].员, 成员[i].在);

  {
    const Hmyr线程能力 *空 = hmyr_空线程能力();
    Hmyr能力成员 空成员[5];
    printf("empty_decl_count=%d\n", 空->声明数);
    printf("empty_limit=%d\n", 空->上限);
    printf("empty_spawn=%d\n", 空->启动(NULL, NULL));
    printf("empty_signal_null=%d\n", 空->信号() ? 0 : 1);
    printf("empty_load=%d\n", 空->载(NULL));
    空->存(NULL, 1);
    printf("empty_wait=%d\n", 空->等(NULL, 10));
    hmyr_线程成员表(空, 空成员, 5);
    printf("empty_members_present=%d\n",
           空成员[0].在 + 空成员[1].在 + 空成员[2].在 + 空成员[3].在 + 空成员[4].在);
  }

  printf("done=1\n");
  return 0;
}
