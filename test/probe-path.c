/* 判据用的探针：把 path 组的一批答案打出来，交给 JS 那一侧比对。
 *
 * 与 probe-caps.c 同一个理由：这一份只输出，不断言。
 * 路径里有反斜杠与控制字符，所以字符串一律走 hex 打印。
 *
 * 用法：probe-path <cwd>  （cwd 由测试给，resolve 要用它）
 */
#include "caps.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void 打hex(const char *标签, char *s) {
  size_t i, n;
  printf("%s=", 标签);
  if (!s) { printf("-\n"); return; }
  n = strlen(s);
  for (i = 0; i < n; i++) printf("%02x", (unsigned char)s[i]);
  printf("\n");
}

int main(int argc, char **argv) {
  const Hmyr路径能力 *p = hmyr_默认路径能力();
  const char *cwd = argc > 1 ? argv[1] : ".";
  Hmyr能力成员 成员[5];
  char *s;
  const char *j1[] = { "a", "b" };
  const char *j2[] = { "a", "b", "c" };
  const char *j3[] = { "a", "..", "b" };
  const char *j4[] = { "a", "", "b" };
  const char *j5[] = { "/a", "b" };
  const char *j6[] = { "a", "b/" };
  const char *r1[] = { "b" };
  const char *r2[] = { "/a", "b" };
  size_t i;

  if (!p) { printf("no_caps=1\n"); return 1; }

  printf("decl_count=%d\n", p->声明数);
  for (i = 0; i < (size_t)p->声明数; i++) printf("decl_%zu=%s\n", i, p->声明[i]);

  s = p->join(j1, 2);          打hex("join_ab", s);        if (s) p->释放(s);
  s = p->join(j2, 3);          打hex("join_abc", s);       if (s) p->释放(s);
  s = p->join(j3, 3);          打hex("join_dotdot", s);    if (s) p->释放(s);
  s = p->join(j4, 3);          打hex("join_empty", s);     if (s) p->释放(s);
  s = p->join(j5, 2);          打hex("join_abs", s);       if (s) p->释放(s);
  s = p->join(j6, 2);          打hex("join_slash", s);     if (s) p->释放(s);

  s = p->dirname("/a/b");      打hex("dirname_abs", s);    if (s) p->释放(s);
  s = p->dirname("a");         打hex("dirname_rel", s);    if (s) p->释放(s);
  s = p->dirname("/");         打hex("dirname_root", s);   if (s) p->释放(s);
  s = p->dirname("a/b/");      打hex("dirname_trail", s);  if (s) p->释放(s);

  s = p->basename("/a/b");     打hex("basename_abs", s);   if (s) p->释放(s);
  s = p->basename("a");        打hex("basename_rel", s);   if (s) p->释放(s);
  s = p->basename("a/b/");     打hex("basename_trail", s); if (s) p->释放(s);

  printf("isabs_abs=%d\n", p->isAbsolute("/a"));
  printf("isabs_rel=%d\n", p->isAbsolute("a"));
  printf("isabs_empty=%d\n", p->isAbsolute(""));

  s = p->resolve(r1, 1, cwd);  打hex("resolve_rel", s);    if (s) p->释放(s);
  s = p->resolve(r2, 2, cwd);  打hex("resolve_abs", s);    if (s) p->释放(s);

  for (i = 0; i < 5; i++) 成员[i].在 = 0;
  printf("member_count=%zu\n", hmyr_路径成员表(p, 成员, 5));
  for (i = 0; i < 5; i++) printf("member_%zu=%s.%s:%d\n", i, 成员[i].组, 成员[i].员, 成员[i].在);

  {
    const Hmyr路径能力 *空 = hmyr_空路径能力();
    Hmyr能力成员 空成员[5];
    printf("empty_decl_count=%d\n", 空->声明数);
    printf("empty_join_null=%d\n", 空->join(j1, 2) ? 0 : 1);
    printf("empty_dirname_null=%d\n", 空->dirname("a") ? 0 : 1);
    printf("empty_isabs=%d\n", 空->isAbsolute("/a"));
    hmyr_路径成员表(空, 空成员, 5);
    printf("empty_members_present=%d\n",
           空成员[0].在 + 空成员[1].在 + 空成员[2].在 + 空成员[3].在 + 空成员[4].在);
  }

  printf("done=1\n");
  return 0;
}
