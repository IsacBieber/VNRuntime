# VNRuntime 字宽、短音频和像素混合

这三个 C++17 头文件可以单独引入。原生宿主通过 `core/host.cmake` 链接 `VNRuntime::host`。游戏的字体选择、资源定位、解码器、音量与渲染调度仍由宿主管理。0.4.0 也提供可选的处理器自动选择模块。

## 字宽表

在每条排版线程上独立持有一个 `vnr::AdvanceTable`。同一张表不跨线程。把字体名、像素高度、角度、粗细、样式、表情模式、渲染器和字体代次填入 `vnr::FontKey`，用 `select(key)` 选择一页。选不到页时直接调用原测量函数。取得的页只用于当前字体，切换字体或清空表后须重新选择。

```cpp
auto* page = table.select(key);
auto measure = [&] { return renderer.advance(codepoint); };
int w = page ? page->width(codepoint, measure) : measure();
```

最多 8 页，每页 512 个槽位。按码点定位后再比较完整码点，冲突按需重算。字体名按 UTF-16 完整比较，空名字和超过 80 个码元的名字走原路径。非正值不缓存，代理码点和非法码点直接交给调用方。字体回退、字体文件或栅格化参数变化时递增代次或调用 `clear()`。只用于独立字宽可相加的测量路径。连字、字距调整、上下文塑形和未纳入键的可变字体轴都应交回原排版器。

## 短音频

`vnr::PcmBank<Format>` 按输入字节完整匹配。只有同一份输入必然产生相同 PCM 时才能共用一张表。每段压缩输入上限为 128 KiB，解码结果上限为 384 KiB，8 个槽位循环淘汰。表内有效载荷最多 4 MiB，播放中的旧句柄和解码临时区另计。宿主在解码完成、确认总帧数和结束状态后调用 `publish`。片段需同时填入格式、输入、帧数、每帧字节数和完整 PCM。

```cpp
using Bank = vnr::PcmBank<Format>;
if (auto clip = bank.find(bytes)) {
    Bank::Player voice{clip};
    std::uint32_t rendered = 0;
    bool complete = voice.play(out, requested, rendered);
    // Process only rendered frames. Keep voice for the next callback.
}
```

每个播放器持有非空的只读句柄和独立游标。输出缓冲区应足以容纳所请求帧，`play` 仅在完整满足请求时返回真。允许定位到片尾，越界时保留原位置。并行查找与发布有锁，持有句柄后的播放和定位不再访问共享表。不要在实时混音线程上执行文件查找或解码。宿主应在缓存失效、增益处理改变、输入过大或解码失败时保留原解码路径。

## 像素混合

`vnr::overByte(d,s,a)` 的三个输入均在 0 到 255 之间。结果为 `(d * (256 - a) + s * a) >> 8`。这是兼容旧引擎的整数取整规则，不能换成除以 255。最大中间值为 65280，适合 16 位无符号乘加。

ARM64 上 `vnr::overGroups<hold>(dst, old, src, groups)` 每组处理 8 个四字节像素，最高字节为源透明度。hold 为真保留旧目标的透明度，否则清零。允许 dst 与 old 相同。调用方负责裁剪、处理不完整的尾组，并避免部分重叠。其它混合模式继续使用各自的内核。

## 一份程序适配多种 CPU

只面向一个已知目标时，可以包含 `vn_alpha.h` 并使用 `vnr::overSpan<true>(dst, old, src, count)`。参数 count 按像素计，支持非向量对齐的四字节像素、任意行尾及非正长度。允许输出和任意一个输入完全同址。调用方需保证其他范围不会部分重叠。

发行通用程序时，在 CMake 中引入 `core/pixels.cmake` 并链接 `VNRuntime::pixels`。宿主不必全局打开 AVX2。

```cpp
#include "vn_pixels.h"
const auto& kernels = vnr::nativePixels();
auto blend = kernels.keepAlpha;
for (int row = 0; row < height; ++row) {
    auto* dst = frame + row * stridePixels;
    blend(dst, dst, layer + row * stridePixels, width);
}
```

`kernels.isa` 标记实际路径。`keepAlpha` 保留目标最高字节，`clearAlpha` 将其清零。两者采用相同的整数取整规则。独立的 x86-64 编译单元在 CPU 和操作系统都支持时启用 AVX2，通用 x64 目标默认使用 SSE2。ARM64 使用 NEON，其他目标保留标量实现。不要给通用目标全局添加 `-mavx2` 或 `-march=native`。用 `nativePixels(false)` 选择基础路径，或通过 `-DVN_PIXELS_AVX2=OFF` 排除可选编译单元。行函数在初始化时选好，避免每个像素重复判定。

## 复核

从 VNRuntime 根目录执行以下命令，构建目录可改到临时位置。

```sh
cmake -S tests/host -B out/host-check -DCMAKE_BUILD_TYPE=Release
cmake --build out/host-check --config Release
ctest --test-dir out/host-check -C Release --output-on-failure
```

即使在 Release 下，测试仍启用断言。native_surface 覆盖会话生命周期与像素更新，native_media 覆盖字体键和冲突、独立播放、定位、并发淘汰与所有单通道组合。native_graphics 检查合成和稀疏更新，native_dispatch 对照基础路径和自动选择路径。0.4.0 已交叉编译两套安卓目标，运行速度仍需实机验证。
