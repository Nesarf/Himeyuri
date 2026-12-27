/* 判据用的探针：把 process 组（三格）的答案打出来，交给 JS 那一侧比对。
 *
 * 与 probe-caps.c 同一个理由：这一份只输出，不断言。
 * 用法：probe-proc <要切去的目录> [其余参数...]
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

int main(int argc, char **argv) {
  const Hmyr进程能力 *p = hmyr_默认进程能力();
  const char *const *表 = NULL;
  int 数 = 0;
  char *cwd;
  Hmyr能力成员 成员[4];
  size_t i;

  if (!p) { printf("no_caps=1\n"); return 1; }
  hmyr_进程记参数(argc, (const char *const *)argv);

  printf("decl_count=%d\n", p->声明数);
  for (i = 0; i < (size_t)p->声明数; i++) printf("decl_%zu=%s\n", i, p->声明[i]);

  printf("arg_ok=%d\n", p->参数(&表, &数));
  printf("arg_count=%d\n", 数);
  for (i = 0; i < (size_t)数 && i < 8; i++) {
    char 标签[32];
    snprintf(标签, sizeof(标签), "arg_%zu", i);
    打hex(标签, 表[i]);
  }

  cwd = p->当前目录();
  打hex("cwd_before", cwd);
  if (cwd) p->释放(cwd);

  if (argc > 1) {
    printf("chdir_ok=%d\n", p->切目录(argv[1]));
    cwd = p->当前目录();
    打hex("cwd_after", cwd);
    if (cwd) p->释放(cwd);
  }
  printf("chdir_missing=%d\n", p->切目录("/no/such/directory/xyz"));

  {
    Hmyr执行结果 果;
    const char *const 参[] = { "-e", "process.stdout.write('hi');process.stderr.write('err');process.exit(3)" };
    memset(&果, 0, sizeof 果);
    printf("exec_ok=%d\n", p->执行("node", 参, 2, 15000, NULL, &果));
    printf("exec_code=%d\n", 果.退出码);
    打hex("exec_out", 果.输出);
    打hex("exec_err", 果.错误);
    printf("exec_timeout=%d\n", 果.超时);
    printf("exec_errname=%s\n", 果.错误码[0] ? 果.错误码 : "-");
    p->释放结果(&果);
  }
  {
    Hmyr执行结果 果;
    memset(&果, 0, sizeof 果);
    printf("enoent_ok=%d\n", p->执行("no-such-program-xyz", NULL, 0, 5000, NULL, &果));
    printf("enoent_code=%d\n", 果.退出码);
    printf("enoent_errname=%s\n", 果.错误码[0] ? 果.错误码 : "-");
    p->释放结果(&果);
  }
  {
    Hmyr执行结果 果;
    const char *const 参[] = { "-e", "setTimeout(function(){}, 10000)" };
    memset(&果, 0, sizeof 果);
    printf("timeout_ok=%d\n", p->执行("node", 参, 2, 400, NULL, &果));
    printf("timeout_flag=%d\n", 果.超时);
    printf("timeout_code=%d\n", 果.退出码);
    printf("timeout_errname=%s\n", 果.错误码[0] ? 果.错误码 : "-");
    p->释放结果(&果);
  }
  if (argc > 1) {
    Hmyr执行结果 果;
    const char *const 参[] = { "-e", "process.stdout.write(process.cwd())" };
    memset(&果, 0, sizeof 果);
    printf("cwdexec_ok=%d\n", p->执行("node", 参, 2, 15000, argv[1], &果));
    打hex("cwdexec_out", 果.输出);
    printf("cwdexec_errname=%s\n", 果.错误码[0] ? 果.错误码 : "-");
    p->释放结果(&果);
  }

  for (i = 0; i < 4; i++) 成员[i].在 = 0;
  printf("member_count=%zu\n", hmyr_进程成员表(p, 成员, 4));
  for (i = 0; i < 4; i++) printf("member_%zu=%s.%s:%d\n", i, 成员[i].组, 成员[i].员, 成员[i].在);

  {
    const Hmyr进程能力 *空 = hmyr_空进程能力();
    Hmyr能力成员 空成员[4];
    const char *const *空表 = (const char *const *)1;
    int 空数 = 7;
    printf("empty_decl_count=%d\n", 空->声明数);
    printf("empty_args_ret=%d\n", 空->参数(&空表, &空数));
    printf("empty_args_empty=%d\n", 空表 == NULL && 空数 == 0);
    printf("empty_cwd_null=%d\n", 空->当前目录() ? 0 : 1);
    printf("empty_chdir=%d\n", 空->切目录("x"));
    printf("empty_exec=%d\n", 空->执行("x", NULL, 0, 1000, NULL, NULL));
    hmyr_进程成员表(空, 空成员, 4);
    printf("empty_members_present=%d\n",
           空成员[0].在 + 空成员[1].在 + 空成员[2].在 + 空成员[3].在);
  }

  printf("done=1\n");
  return 0;
}
