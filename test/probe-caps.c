/* 判据用的探针：把 file 组的一批答案打出来，交给 JS 那一侧比对。
 *
 * 为什么不在这里断言：这一份要与 JS 侧比对才有意义。自己断言自己只证明
 * 「C 这一侧自洽」，不证明「两台机器同一个答案」—— 而后者才是
 * design/CAPABILITIES.txt 开头那句「换宿主时对着这一份逐组实现，同一份 .hmoca
 * 的行为就该一致」的意思。所以探针只输出，判断在 test/capabilities-c.test.mjs。
 *
 * 输出格式：每行 键=值。二进制走 hex；行内容后面跟 |下一处。
 *
 * 用法：probe-caps <夹具目录>
 */
#include "caps.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define 路长 1024

static void 拼(char *出, const char *目录, const char *名) {
  size_t 长 = strlen(目录);
  int 要斜杠 = 长 > 0 && 目录[长 - 1] != '/' && 目录[长 - 1] != '\\';
  snprintf(出, 路长, "%s%s%s", 目录, 要斜杠 ? "/" : "", 名);
}

static void 打hex(const char *标签, const unsigned char *p, size_t n) {
  size_t i;
  printf("%s=", 标签);
  for (i = 0; i < n; i++) printf("%02x", p[i]);
  printf("\n");
}

int main(int argc, char **argv) {
  const Hmyr文件能力 *c = hmyr_默认文件能力();
  Hmyr字节 b;
  Hmyr名册 名册;
  Hmyr行 行;
  char 路径[路长];
  const char *目录 = argc > 1 ? argv[1] : ".";
  size_t i;

  if (!c) { printf("no_caps=1\n"); return 1; }

  /* --- 声明单：这一侧说自己会什么 --- */
  printf("decl_count=%d\n", c->声明数);
  for (i = 0; i < (size_t)c->声明数; i++) printf("decl_%zu=%s\n", i, c->声明[i]);

  /* --- 读 --- */
  拼(路径, 目录, "hi.txt");
  if (c->读(路径, &b)) {
    打hex("read", b.p, b.长);
    c->释放字节(&b);
  } else {
    printf("read=-\n");
  }

  拼(路径, 目录, "no-such-file.txt");
  printf("read_missing=%d\n", c->读(路径, &b) ? 1 : 0);

  /* --- 在 / 是目录 --- */
  拼(路径, 目录, "hi.txt");
  printf("exists_file=%d\n", c->在(路径));
  printf("isdir_file=%d\n", c->是目录(路径));

  拼(路径, 目录, "no-such-file.txt");
  printf("exists_missing=%d\n", c->在(路径));
  printf("isdir_missing=%d\n", c->是目录(路径));

  拼(路径, 目录, "dir1");
  printf("exists_dir=%d\n", c->在(路径));
  printf("isdir_dir=%d\n", c->是目录(路径));

  /* --- 确保目录：递归是契约要求，不是这一侧顺手 ---
   *
   * 三层，前两层都不存在。JS 那侧的 ensureDir 是 fs.mkdirSync(p, { recursive: true })，
   * 所以两台机器都该建得出来；只建一级的实现会在这一格上分道扬镳，而这一格正是
   * 「第一次往一个还不存在的目录树里写东西」那个最常见的用法。
   *
   * 三问都要问，因为它们各自是一条合同条文：
   *   mkdir_deep        三层全缺时建得出来
   *   mkdir_deep_isdir  建完之后它确实是个目录
   *   mkdir_again       再来一次交回 1（已存在是成功，不是错误）
   *   mkdir_over_file   拿一个文件当目录 → 0（那是「建不出来」，不是「已经有了」） */
  {
    char 深[路长];
    snprintf(深, 路长, "%s/out/deep/nested", 目录);
    printf("mkdir_deep=%d\n", c->确保目录(深));
    printf("mkdir_deep_isdir=%d\n", c->是目录(深));
    printf("mkdir_again=%d\n", c->确保目录(深));
    拼(路径, 目录, "hi.txt");
    printf("mkdir_over_file=%d\n", c->确保目录(路径));
  }

  /* --- 写 / 写文，各读回来一次 --- */
  拼(路径, 目录, "out.bin");
  {
    const unsigned char 字节[] = { 0x00, 0x01, 0xfe, 0xff, 0x7f };
    long 写掉 = c->写(路径, 字节, sizeof(字节));
    printf("wrote=%d\n", 写掉 == (long)sizeof(字节) ? 1 : 0);
  }
  if (c->读(路径, &b)) {
    打hex("readback", b.p, b.长);
    c->释放字节(&b);
  } else {
    printf("readback=-\n");
  }

  拼(路径, 目录, "out.txt");
  {
    const char *文 = "中文";
    long 写掉 = c->写文(路径, 文, strlen(文));
    printf("wrotetext=%d\n", 写掉 == (long)strlen(文) ? 1 : 0);
  }
  if (c->读(路径, &b)) {
    打hex("readback_text", b.p, b.长);
    c->释放字节(&b);
  } else {
    printf("readback_text=-\n");
  }

  /* --- 列目录：排序是这一条的重点 --- */
  拼(路径, 目录, "dir1");
  if (c->列目录(路径, &名册)) {
    printf("list=");
    for (i = 0; i < 名册.数; i++) printf("%s%s", i ? "," : "", 名册.项[i]);
    printf("\n");
    printf("list_count=%zu\n", 名册.数);
#ifdef PROBE_BAD
    /* 反向：把顺序倒过来。判据的比对项必须因此变红，否则那一条比对形同虚设。 */
    {
      printf("list_bad=");
      for (i = 名册.数; i > 0; i--) printf("%s%s", i == 名册.数 ? "" : ",", 名册.项[i - 1]);
      printf("\n");
    }
#endif
    c->释放名册(&名册);
  } else {
    printf("list=-\n");
  }

  /* --- 按行读：偏移推进与「读完了」的语义 --- */
  拼(路径, 目录, "lines.txt");
  {
    long 起 = 0;
    int 第 = 0;
    行.字 = NULL;
    while (起 >= 0 && 第 < 8) {
      if (!c->读行(路径, 起, &行)) { printf("line%d=-\n", 第); break; }
      printf("line%d=", 第);
      for (i = 0; i < 行.长; i++) printf("%02x", (unsigned char)行.字[i]);
      printf("|%ld\n", 行.下一处);
      起 = 行.下一处;
      第++;
      c->释放行(&行);
    }
  }

  /* --- 空文件 --- */
  拼(路径, 目录, "empty.txt");
  if (c->读行(路径, 0, &行)) {
    printf("empty=");
    for (i = 0; i < 行.长; i++) printf("%02x", (unsigned char)行.字[i]);
    printf("|%ld\n", 行.下一处);
    c->释放行(&行);
  } else {
    printf("empty=-\n");
  }

  /* --- 以换行结尾的文件：第二行是「读完了」，不是「一个空行」 --- */
  拼(路径, 目录, "trail.txt");
  {
    long 起 = 0;
    int 第 = 0;
    while (起 >= 0 && 第 < 4) {
      if (!c->读行(路径, 起, &行)) { printf("trail%d=-\n", 第); break; }
      printf("trail%d=", 第);
      for (i = 0; i < 行.长; i++) printf("%02x", (unsigned char)行.字[i]);
      printf("|%ld\n", 行.下一处);
      起 = 行.下一处;
      第++;
      c->释放行(&行);
    }
  }

  printf("done=1\n");
  return 0;
}
