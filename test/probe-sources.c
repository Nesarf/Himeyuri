/* 判据用的探针：同一段字节，从三条不同的路进来，装载与执行必须是同一个答案。
 *
 * 三条路对应安卓上的三种交法（YunookA 的 design/HOSTDOOR.txt 第十节第二条）：
 *
 *   壳     应用 assets 里的文件被复制到私有目录，再从那里读 —— 桌面上就是 fopen。
 *   资源   程序被编进一张资源表，原件不在了；字节住在表里。
 *   组件   程序跟着另一个组件一起交进来，前后都有别的字节，只有中间那一段是它。
 *
 * 三者在上层毫不相干，到了宿主口都只是「一段字节 + 一个出口」。这一份要证的就是
 * 这一句：宿主口看不出字节是从哪儿来的，也不该看得出。
 *
 * 每一路都比四样东西 —— 装载的返回码、调用的返回码、算出来的数、以及**出口收到的字节**。
 * 第四样是最要紧的：前三个一样只说明「进了同一个门」，而出口一样才说明「出来的东西
 * 也是同一份」。少了它，一个把 print 写进别的缓冲的实现照样能过。
 *
 * 为什么不在这里断言：与 probe-loadbytes.c 同一个理由 —— 这一份要与另外两路比对才有
 * 意义，自己断言自己只证明「这一路自洽」。判断在 test/sources.test.mjs。
 *
 * 输出格式：每行 键=值。出口字节打成十六进制，因为它是任意字节，不是文本。
 *
 * 用法：
 *   probe-sources <字节码路径>          三条路各跑一次，比一比
 *   probe-sources --guard               两个空参数（字节、长度）各要返回 1
 */
#include "hmyr-api.h"
#include "hmyr-port.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* 出口的捕获器。装进平台口之后，程序每一次 print 都会到这里来 ——
 * 这正是「同一个出口」那一半：三条路共用这一个缓冲，谁多写一个字节都藏不住。 */
static unsigned char g_出[8192];
static size_t g_出长;

static void 抓捕(const uint8_t *p, size_t n) {
  if (!p || n == 0) return;
  if (g_出长 + n <= sizeof(g_出)) {
    memcpy(g_出 + g_出长, p, n);
    g_出长 += n;
  }
}

static void 清出口(void) {
  g_出长 = 0;
  memset(g_出, 0, sizeof(g_出));
}

/* 读全一个文件。与 probe-loadbytes.c 里那一份同一个形状，理由也同一条：
 * 探针要拿到的正是「一段字节」，而 fopen 只是桌面上拿到它的办法之一。 */
static unsigned char *读全(const char *path, size_t *len_out) {
  FILE *f = fopen(path, "rb");
  unsigned char *buf;
  long size;
  if (!f) return NULL;
  if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return NULL; }
  size = ftell(f);
  if (size <= 0) { fclose(f); return NULL; }
  if (fseek(f, 0, SEEK_SET) != 0) { fclose(f); return NULL; }
  buf = (unsigned char *)malloc((size_t)size);
  if (!buf) { fclose(f); return NULL; }
  if (fread(buf, 1, (size_t)size, f) != (size_t)size) { free(buf); fclose(f); return NULL; }
  fclose(f);
  *len_out = (size_t)size;
  return buf;
}

/* 一条路：给一段字节，跑一次，四样东西填进出参。 */
typedef struct {
  int 装;
  int 调;
  double 数;
  size_t 出长;
  unsigned char 出[8192];
} 一路;

/* 出口打出来。参数是一整路而不是全局缓冲：每一路各有自己的一份，谁也别串到谁身上。
 * 打成十六进制是因为它是任意字节 —— 一个换行、一个零字节，都该原样看得见。 */
static void 打一出口(const char *前缀, const 一路 *r) {
  size_t i;
  printf("%s_outn=%llu\n", 前缀, (unsigned long long)r->出长);
  printf("%s_out=", 前缀);
  for (i = 0; i < r->出长; i++) printf("%02x", r->出[i]);
  printf("\n");
}

static void 跑一路(一路 *r, const unsigned char *字节, size_t 长) {
  hmyr_vm vm;
  r->装 = -1;
  r->调 = -1;
  r->数 = -1.0;
  r->出长 = 0;
  清出口();
  vm = hmyr_vm_new();
  if (!vm) return;
  r->装 = hmyr_load_bytes(vm, 字节, 长);
  if (r->装 == 0) r->调 = hmyr_call(vm, "main", &r->数);
  hmyr_vm_free(vm);
  r->出长 = g_出长;
  if (g_出长 <= sizeof(r->出)) memcpy(r->出, g_出, g_出长);
}

/* 两个空参数：字节与长度。两个都该被拒 —— 一个带着空字节往下走的装载，
 * 会让宿主拿到一个「装好了但什么都没有」的机器。 */
static int 守门(void) {
  unsigned char 一个字节 = 0;
  hmyr_vm vm = hmyr_vm_new();
  int 甲, 乙;
  if (!vm) { printf("error=cannot create a vm\n"); return 2; }
  甲 = hmyr_load_bytes(vm, NULL, 1);
  乙 = hmyr_load_bytes(vm, &一个字节, 0);
  hmyr_vm_free(vm);
  printf("guard_null=%d\n", 甲);
  printf("guard_zero=%d\n", 乙);
  printf("done=%d\n", (甲 == 1 && 乙 == 1) ? 1 : 0);
  return 0;
}

int main(int argc, char **argv) {
  Hmyr平台 口;
  const char *path;
  unsigned char *原件 = NULL;
  size_t 长 = 0;
  一路 壳, 资源, 组件, 短;
  unsigned char *表 = NULL;   /* 资源那一路：字节搬进「表」之后，原件就 free 掉 */
  unsigned char *包 = NULL;   /* 组件那一路：一段被别的字节包住的字节 */
  const size_t 前置 = 7;
  const size_t 后置 = 13;
  int 三家装 = 0, 三家调 = 0, 三家数 = 0, 三家出 = 0;

  if (argc < 2) {
    printf("error=no path\n");
    return 2;
  }
  /* 输出无缓冲。这一条不是讲究：装载器在字节不够时会 exit(2)，而 stdout 走管道时
   * 是全缓冲的 —— 那一次 exit 会把此前所有证据一起丢掉，现场只剩一行 stderr。
   * 探针存在的意义就是留证据，所以它先把自己调成不攒。 */
  setvbuf(stdout, NULL, _IONBF, 0);
  if (argv[1][0] == '-' && argv[1][1] == '-') {
    if (strcmp(argv[1], "--guard") == 0) return 守门();
    printf("error=unknown mode %s\n", argv[1]);
    return 2;
  }
  path = argv[1];

  /* 出口先装上。装一次就够：三条路共用它，这正是「同一个出口」那一半。 */
  memset(&口, 0, sizeof(口));
  口.写 = 抓捕;
  hmyr_装平台(&口);

  原件 = 读全(path, &长);
  if (!原件) {
    printf("error=cannot read %s\n", path);
    return 2;
  }

  /* 壳：直接拿刚读到的字节。 */
  跑一路(&壳, 原件, 长);

  /* 资源：搬进一张表，原件释放 —— 于是这一路的字节只能来自表，
   * 不能回头去读那个文件。安卓上原件其实也不在（assets 只读、且不一定还在）。 */
  表 = (unsigned char *)malloc(长);
  if (表) memcpy(表, 原件, 长);
  free(原件);
  原件 = NULL;
  跑一路(&资源, 表, 长);

  /* 组件：字节放在一个更大的缓冲中间，前后填上别的字节。
   * 前后填的是 0x5A 而不是 0：零字节很容易「碰巧是对的」，
   * 而非零字节一旦被多读一个就会立刻现形。 */
  包 = (unsigned char *)malloc(前置 + 长 + 后置);
  if (包) {
    memset(包, 0x5A, 前置 + 长 + 后置);
    memcpy(包 + 前置, 表, 长);
  }
  跑一路(&组件, 包 ? 包 + 前置 : NULL, 长);

  /* 反向一：少一个字节。装载必须拒 —— 否则「长度」这个参数就是装饰。 */
  跑一路(&短, 表 ? 表 : NULL, 长 > 1 ? 长 - 1 : 0);

  printf("bytes=%llu\n", (unsigned long long)长);
  printf("shell_load=%d\n", 壳.装);
  printf("shell_call=%d\n", 壳.调);
  printf("shell_num=%.17g\n", 壳.数);
  打一出口("shell", &壳);

  printf("res_load=%d\n", 资源.装);
  printf("res_call=%d\n", 资源.调);
  printf("res_num=%.17g\n", 资源.数);
  打一出口("res", &资源);

  printf("comp_load=%d\n", 组件.装);
  printf("comp_call=%d\n", 组件.调);
  printf("comp_num=%.17g\n", 组件.数);
  打一出口("comp", &组件);

  /* 短一路：装不上是正确，装上了才是问题。 */
  printf("short_load=%d\n", 短.装);

  /* 三家一致：四样都要一样，一样不比。 */
  三家装 = (壳.装 == 资源.装 && 壳.装 == 组件.装) ? 1 : 0;
  三家调 = (壳.调 == 资源.调 && 壳.调 == 组件.调) ? 1 : 0;
  三家数 = (壳.数 == 资源.数 && 壳.数 == 组件.数) ? 1 : 0;
  三家出 = (壳.出长 == 资源.出长 && 壳.出长 == 组件.出长 &&
             memcmp(壳.出, 资源.出, 壳.出长) == 0 &&
             memcmp(壳.出, 组件.出, 壳.出长) == 0) ? 1 : 0;
  printf("same_load=%d\n", 三家装);
  printf("same_call=%d\n", 三家调);
  printf("same_num=%d\n", 三家数);
  printf("same_out=%d\n", 三家出);
  printf("done=1\n");

  free(表);
  free(包);
  return 0;
}
