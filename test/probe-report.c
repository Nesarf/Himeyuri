/* 判据用的探针：一份能力说自己会什么，报告会说什么。
 *
 * 五份能力，五种该被分开的情况（Yunooka 的 design/HOSTDOOR.txt 第十节第三条把这一
 * 条写成「声明是空的，报告不说它会」—— 这一份把那句话拆成能各自失败的几条）：
 *
 *   桌面   真有文件能力、真声明三件：两件齐、一件缺（这一侧没有 ensureDir）
 *   空     十个成员都是真函数、一个都不做事、声明是空的：报告两个栏都空
 *   人造   成员全齐（指向真的实现），但声明是空的：报告也必须两个栏都空
 *   过宣称 声明说 read_write，而 写 那一格是 NULL：进缺
 *   怪名   声明里有一个这一侧不认得的类名：也进缺
 *
 * 「人造」那一份与「空」那一份看着像，但问的不是同一件事：空那份的成员一调就拒，
 * 所以「成员齐不齐」这句话在它身上有一点点含糊；人造那份的成员是真的实现，
 * 「齐」毫无争议，而报告仍然必须说它什么都不会。两条一起才钉得住「报告只读声明」。
 *
 * 为什么不在这里断言：与 probe-caps.c 同一个理由 —— 这一份要与 capabilities.mjs
 * 那一侧比对才有意义，自己断言自己只证明「这一侧自洽」。判断在
 * test/caps-report.test.mjs。
 *
 * 输出格式：每行 键=值。
 */
#include "caps.h"

#include <stdio.h>
#include <string.h>

/* 哨兵：空能力的每一格调完之后，出参必须还是这四个字节。 */
static unsigned char 哨兵目标[16] = { 0xAA, 0xAA, 0xAA, 0xAA };

static void 打报告(const char *前缀, const Hmyr能力报告 *报) {
  size_t i;
  printf("%s_class_n=%llu\n", 前缀, (unsigned long long)报->类数);
  for (i = 0; i < 报->类数; i++) printf("%s_class_%llu=%s\n", 前缀, (unsigned long long)i, 报->类[i]);
  printf("%s_miss_n=%llu\n", 前缀, (unsigned long long)报->缺数);
  for (i = 0; i < 报->缺数; i++) printf("%s_miss_%llu=%s\n", 前缀, (unsigned long long)i, 报->缺[i]);
}

/* 一份自述：能力 + 它的七格成员。成员表放在栈上，报告算完就没用了 ——
 * 报告只记名字，不记成员表。 */
typedef struct {
  Hmyr能力成员 格[8];
  Hmyr能力自述 自述;
} 一份;

static void 装一份(一份 *x, const Hmyr文件能力 *能力, const char *const *声明, size_t 声明数) {
  size_t 数 = hmyr_文件成员表(能力, x->格, 8);
  x->自述.声明 = 声明;
  x->自述.声明数 = 声明数;
  x->自述.成员 = x->格;
  x->自述.成员数 = 数;
}

/* 人造的「成员齐、声明空」：成员表照抄桌面那一份（七格全在），声明给空。 */
static int 人造读(const char *p, Hmyr字节 *出) { (void)p; (void)出; return 0; }
static int 人造在(const char *p) { (void)p; return 0; }
static int 人造是目录(const char *p) { (void)p; return 0; }
static int 人造确保目录(const char *p) { (void)p; return 0; }
static long 人造写(const char *p, const unsigned char *b, size_t n) { (void)p; (void)b; (void)n; return -1; }
static long 人造写文(const char *p, const char *s, size_t n) { (void)p; (void)s; (void)n; return -1; }
static int 人造列目录(const char *p, Hmyr名册 *出) { (void)p; (void)出; return 0; }
static int 人造读行(const char *p, long q, Hmyr行 *出) { (void)p; (void)q; (void)出; return 0; }
static void 人造释放字节(Hmyr字节 *b) { (void)b; }
static void 人造释放名册(Hmyr名册 *m) { (void)m; }
static void 人造释放行(Hmyr行 *r) { (void)r; }

static const Hmyr文件能力 人造能力 = {
  .声明 = NULL, .声明数 = 0,
  .读 = 人造读, .在 = 人造在, .是目录 = 人造是目录, .确保目录 = 人造确保目录,
  .写 = 人造写, .写文 = 人造写文, .列目录 = 人造列目录, .读行 = 人造读行,
  .释放字节 = 人造释放字节, .释放名册 = 人造释放名册, .释放行 = 人造释放行,
};

/* 过宣称：声明说 read_write（要 read 与 write 两格），而 写 那一格是 NULL。 */
static const Hmyr文件能力 过宣称能力 = {
  .声明 = NULL, .声明数 = 0,
  .读 = 人造读, .在 = 人造在, .是目录 = 人造是目录, .确保目录 = 人造确保目录,
  .写 = NULL, .写文 = 人造写文, .列目录 = 人造列目录, .读行 = 人造读行,
  .释放字节 = 人造释放字节, .释放名册 = 人造释放名册, .释放行 = 人造释放行,
};

static const char *const 说过宣称[] = { "io.file.read_write" };
static const char *const 说怪名[] = { "io.teleport", "io.file.exists" };

int main(void) {
  Hmyr能力报告 报;
  一份 x;
  const Hmyr文件能力 *空;
  size_t i;

  setvbuf(stdout, NULL, _IONBF, 0);

  /* 一、桌面那一份：真做事、真声明。三件声明的两件齐，一件缺。 */
  {
    const Hmyr文件能力 *桌 = hmyr_默认文件能力();
    装一份(&x, 桌, 桌->声明, (size_t)桌->声明数);
    if (!hmyr_能力报告算(&x.自述, &报)) { printf("error=report failed\n"); return 2; }
    打报告("desk", &报);
    hmyr_能力报告放(&报);
    printf("desk_decl_n=%llu\n", (unsigned long long)桌->声明数);
  }

  /* 二、空那一份：十个成员都是真函数，声明是空的。报告必须两个栏都空 ——
   * 靠「有没有那个函数」去猜，会把它报成什么都会。 */
  {
    空 = hmyr_空文件能力();
    装一份(&x, 空, 空->声明, (size_t)空->声明数);
    if (!hmyr_能力报告算(&x.自述, &报)) { printf("error=report failed\n"); return 2; }
    打报告("empty", &报);
    hmyr_能力报告放(&报);
    printf("empty_decl_n=%llu\n", (unsigned long long)空->声明数);
    printf("empty_members_n=%llu\n", (unsigned long long)x.自述.成员数);
    /* 七格里每一格都有一个函数 —— 这一行是「猜就会猜错」的证据。 */
    {
      size_t 在格 = 0;
      for (i = 0; i < x.自述.成员数; i++) if (x.格[i].在) 在格++;
      printf("empty_members_present=%llu\n", (unsigned long long)在格);
    }
  }

  /* 三、人造那一份：成员全齐（指向真的实现），声明空。报告也必须两个栏都空。 */
  {
    装一份(&x, &人造能力, NULL, 0);
    if (!hmyr_能力报告算(&x.自述, &报)) { printf("error=report failed\n"); return 2; }
    打报告("crafted", &报);
    hmyr_能力报告放(&报);
    {
      size_t 在格 = 0;
      for (i = 0; i < x.自述.成员数; i++) if (x.格[i].在) 在格++;
      printf("crafted_members_present=%llu\n", (unsigned long long)在格);
    }
  }

  /* 四、过宣称：声明说会读写，而 写 那一格是 NULL。 */
  {
    装一份(&x, &过宣称能力, 说过宣称, 1);
    if (!hmyr_能力报告算(&x.自述, &报)) { printf("error=report failed\n"); return 2; }
    打报告("over", &报);
    hmyr_能力报告放(&报);
  }

  /* 五、怪名：一个这一侧不认得的类名，与一个认得的。两个都要能分开说。 */
  {
    装一份(&x, &人造能力, 说怪名, 2);
    if (!hmyr_能力报告算(&x.自述, &报)) { printf("error=report failed\n"); return 2; }
    打报告("weird", &报);
    hmyr_能力报告放(&报);
  }

  /* 六、空能力的每一格都拒，而且不动出参。 */
  {
    Hmyr字节 b;
    Hmyr名册 m;
    Hmyr行 行;
    int 读回, 在回, 目回, 建回, 列回, 行回;
    long 写回, 文回;

    b.p = 哨兵目标; b.长 = 7;
    m.项 = (char **)(void *)哨兵目标; m.数 = 7;
    行.字 = (char *)(void *)哨兵目标; 行.长 = 7; 行.下一处 = 7;

    读回 = 空->读("/x", &b);
    在回 = 空->在("/x");
    目回 = 空->是目录("/x");
    建回 = 空->确保目录("/x");
    写回 = 空->写("/x", (const unsigned char *)"ab", 2);
    文回 = 空->写文("/x", "ab", 2);
    列回 = 空->列目录("/x", &m);
    行回 = 空->读行("/x", 0, &行);
    空->释放字节(&b);
    空->释放名册(&m);
    空->释放行(&行);

    printf("guard_read=%d,%d\n", 读回, b.p == 哨兵目标 && b.长 == 7);
    printf("guard_exists=%d\n", 在回);
    printf("guard_isdir=%d\n", 目回);
    printf("guard_mkdir=%d\n", 建回);
    printf("guard_write=%ld\n", 写回);
    printf("guard_writetext=%ld\n", 文回);
    printf("guard_listdir=%d,%d\n", 列回, m.项 == (char **)(void *)哨兵目标 && m.数 == 7);
    printf("guard_readline=%d,%d\n", 行回, 行.字 == (char *)(void *)哨兵目标 && 行.长 == 7 && 行.下一处 == 7);
  }

  /* 七、类表全表：判据拿它与 capabilities.mjs 的 类表 逐条比。 */
  printf("kind_n=%llu\n", (unsigned long long)hmyr_类表条数());
  for (i = 0; i < hmyr_类表条数(); i++) {
    const Hmyr能力类 *类 = hmyr_类表项(i);
    size_t j;
    printf("kind_%llu=%s|", (unsigned long long)i, 类->名);
    for (j = 0; j < 类->成员数; j++) printf("%s%s", j ? "," : "", 类->成员[j]);
    printf("\n");
  }

  printf("done=1\n");
  return 0;
}
