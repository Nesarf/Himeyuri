/* HMYR 的嵌入接口：四个句子。设计见 design/EMBED.txt 第四节。
 *
 * 为什么句柄是 void *：宿主不该知道那台机器长什么样。它只拿一个不透明的
 * 东西，交给下一个句子，最后还回去。
 *
 * 用法（也就是那一页第四节的最小形状）：
 *
 *   #include "hmyr-api.h"
 *   hmyr_vm vm = hmyr_vm_new();
 *   if (!vm) return 1;
 *   if (hmyr_load(vm, "程序.hmoks")) return 2;
 *   double 数 = 0;
 *   if (hmyr_call(vm, "main", &数)) return 3;
 *   printf("%d\n", (int)数);
 *   hmyr_vm_free(vm);
 *
 * 三个失败各自的意思：载入失败（文件读不到、魔数不对）、没有那个函数、
 * 跑的时候那个程序自己报错。三种都由返回值区分，而不是猜。
 *
 * 「载入失败」在 2026-12-03 之前有一个洞：字节不够（一份截断的 .hmoks）那时是
 * exit(2)，于是宿主交进来一段半份的字节，表现是整个进程消失 —— 在安卓上就是
 * 「应用被杀掉」，在这里连一个可判的返回码都没有。现在装载期的越界也交回 1，
 * 所以这一句「失败返回非零」是真的：文件在不在、魔数对不对、字节够不够，
 * 三种都由返回值说，没有一种会带走宿主。
 *
 * 命令行那条路（run_bytecode）仍然 exit(2)：一个拿着坏文件敲命令的人要的是退出码，
 * 而「返回 1 然后什么都不说」不是。两条路的差别只在这里，判据是 test/sources.test.mjs 第三节。
 */
#ifndef HMYR_API_H
#define HMYR_API_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef void *hmyr_vm;

hmyr_vm hmyr_vm_new(void);
void    hmyr_vm_free(hmyr_vm vm);

/* 载入一个 .hmoks。返回 0 表示成功。 */
int hmyr_load(hmyr_vm vm, const char *path);

/* 从内存载入：同一份字节，同一个答案。
 *
 * 这一句是安卓那条约束逼出来的（design/HOSTDOOR.txt 第九节，与 YunookA 那一侧的
 * design/HOSTDOOR.txt 同一条判断）：一个 APK 里没有全局可执行路径，assets 是只读的，
 * Intent 交进来的也是字节 —— 于是「字节从哪来」必须从这一层拿掉，只留下「字节」。
 *
 * 桌面上这一句的第一个用处是判据：同一份 .hmoks 走两条路，两次调用的返回必须相同。
 * 而那条判据不需要一台安卓机器 —— 这是它值得先落地的理由。
 *
 * 两条路的差别只有「字节从哪来」：hmyr_load 把文件读成字节，再交给这一句。所以
 * 「同答案」不是一个要人去核的承诺，是同一个函数的两次调用。 */
int hmyr_load_bytes(hmyr_vm vm, const unsigned char *bytes, size_t len);

/* 调一个具名函数。返回 0 成功、1 跑的时候出错、2 没有那个函数。
 * 数出 可以是 NULL（只要副作用、不要返回值的时候）。 */
int hmyr_call(hmyr_vm vm, const char *name, double *num_out);

#ifdef __cplusplus
}
#endif

#endif /* HMYR_API_H */
