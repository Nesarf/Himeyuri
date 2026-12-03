/* 判据用的探针：同一份 .hmoks 走两条路，把两次结果打出来。
 *
 * 两条路是「文件装载」（hmyr_load 收路径）与「字节装载」（hmyr_load_bytes 收字节）。
 * 它们该给同一个答案 —— 而这件事在安卓上是硬要求：一个 APK 里没有全局可执行路径，
 * assets 只读，Intent 交进来的也是字节（YunookA 那一侧 design/HOSTDOOR.txt 第九节）。
 * 在桌面上它是能先验的那一半，所以判据现在就立。
 *
 * 为什么不在这里断言：与 probe-caps.c 同一个理由 —— 这一份要与另一条路比对才有意义，
 * 而自己断言自己只证明「这一路自洽」。判断在 test/loadbytes.test.mjs。
 *
 * 输出格式：每行 键=值。
 *
 * 用法：
 *   probe-loadbytes <路径> [函数名]    两条路比一比（函数名默认 main）
 *   probe-loadbytes --guard            三个空参数，各要返回 1
 */
#include "hmyr-api.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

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

/* 三个空参数：句柄、字节、长度。三个都该被拒，而不是让调用者带着一个半载入的机器往下走。
 * 这不是洁癖：一个返回 0 而什么也没装进去的装载，会让宿主以为装好了，然后在 hmyr_call
 * 那一步拿到「没有那个函数」—— 一个比真正的错因难查得多的症状。 */
static int 守门(void) {
  unsigned char 一个字节 = 0;
  hmyr_vm vm = hmyr_vm_new();
  int 甲, 乙, 丙;
  if (!vm) { printf("error=cannot create a vm\n"); return 2; }
  甲 = hmyr_load_bytes(NULL, &一个字节, 1);
  乙 = hmyr_load_bytes(vm, NULL, 1);
  丙 = hmyr_load_bytes(vm, &一个字节, 0);
  hmyr_vm_free(vm);
  printf("guard_null_vm=%d\n", 甲);
  printf("guard_null_bytes=%d\n", 乙);
  printf("guard_zero_len=%d\n", 丙);
  printf("done=%d\n", (甲 == 1 && 乙 == 1 && 丙 == 1) ? 1 : 0);
  return 0;
}

int main(int argc, char **argv) {
  const char *path;
  const char *fn;
  size_t len = 0;
  unsigned char *bytes;
  hmyr_vm a;
  hmyr_vm b;
  double 数甲 = -1.0;
  double 数乙 = -1.0;
  int 装甲, 调甲, 装乙, 调乙;

  if (argc < 2) {
    printf("error=no path\n");
    return 2;
  }
  if (argv[1][0] == '-' && argv[1][1] == '-') {
    if (strcmp(argv[1], "--guard") == 0) return 守门();
    printf("error=unknown mode %s\n", argv[1]);
    return 2;
  }

  path = argv[1];
  fn = argc > 2 ? argv[2] : "main";

  bytes = 读全(path, &len);
  if (!bytes) {
    printf("error=cannot read %s\n", path);
    return 2;
  }

  a = hmyr_vm_new();
  装甲 = a ? hmyr_load(a, path) : -1;
  调甲 = a ? hmyr_call(a, fn, &数甲) : -1;
  if (a) hmyr_vm_free(a);

  b = hmyr_vm_new();
  装乙 = b ? hmyr_load_bytes(b, bytes, len) : -1;
  调乙 = b ? hmyr_call(b, fn, &数乙) : -1;
  if (b) hmyr_vm_free(b);

  printf("file_load=%d\n", 装甲);
  printf("file_call=%d\n", 调甲);
  printf("file_num=%.17g\n", 数甲);
  printf("bytes_load=%d\n", 装乙);
  printf("bytes_call=%d\n", 调乙);
  printf("bytes_num=%.17g\n", 数乙);
  /* same 比的是三件事，不是一个：装载的返回码、调用的返回码、算出来的数。
   * 只比最后一个的话，两台机器都失败时数都是 -1，看起来就「一致」了。 */
  printf("same=%d\n", (装甲 == 装乙 && 调甲 == 调乙 && 数甲 == 数乙) ? 1 : 0);
  printf("fn=%s\n", fn);
  printf("bytes=%zu\n", len);
  printf("done=1\n");

  free(bytes);
  return 0;
}
