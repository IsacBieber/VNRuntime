# VNRuntime 0.4.0 共用显示与输入接口

同一份 C++ 源文件支持两种宿主。原生 OpenGL 程序直接包含头文件，浏览器和 Android WebView 在页面里运行独立的 `frame.wasm`。这两个入口共享矩形合并和手势判定。它们都不接收剧情、素材内容、存档和账号，也不控制转场时长。

| 职责 | 共用部分 | 宿主负责 |
|---|---|---|
| 局部更新 | `core/vn_frame.h` 做裁剪、包含判定、合并与容量限制 | 哪些像素失效、提交成本限制、混合顺序、实际绘制 |
| 触控 | `core/vn_input.h` 识别点按、上滑、忽略 | 指针归属、页面、取消、坐标变换、按钮和滚动 |
| 解释器 | 新作品的 KAG 与 BGI 前端共用 VNRuntime 指令、会话和校验 | 现有吉里吉里宿主继续执行自身的 TJS、插件、素材和原生存档 |

## 接给另一个原生宿主

```cmake
include("${VN_RUNTIME_ROOT}/core/host.cmake")
target_link_libraries(my_presenter PRIVATE VNRuntime::host)
```

```cpp
#include "vn_frame.h"
#include "vn_input.h"

vnframe::Plan plan(width, height, 2048);
for (const vnframe::Rect r : changes) plan.add(r);
plan.finish();
if (plan.overflow() || plan.pixels() > pixelBudget || plan.count() > callBudget) {
    submitOriginal();
} else {
    for (int i = 0; i < plan.count(); ++i) submit(plan[i]);
}

if (stillOnSamePage && ownsPointer && !cancelled) {
    const auto a = vninput::scene.resolve(downY - upY, peakAbsX, peakAbsY);
    dispatch(a);
}
```

坐标是左闭右开的整数像素区间。宽和高必须为正。传入的横向和纵向峰值是从按下起的最大绝对偏移，包含抬起点。动作值 0、1、2 依次表示忽略、点按、历史。场景坐标使用 32 像素容差、74 像素上滑距离和 1.5 倍方向比，边界计入。CSS 坐标的对应值是 15、42 和 1.25，边界不计入。两套阈值分别沿用各自的手感。正文之外由宿主按当前页处理。

## Web 与 WebView 的图层优化

静态 RGBA8 PNG 在打包时只还原透明度字节并计算非透明范围。原图和坐标原点不变。对透明留白很少、隔行、带方向或动画信息、尺寸不符及无法识别的图片沿用完整范围。只在整数坐标下应用这些元数据。非整数位移和高覆盖率仍可退回完整重画。

当运动层下方存在面积较大的固定叠图时，画布可临时缓存固定图层的合成结果。上方遮挡层始终按原顺序重画。缓存上限为 2,097,152 像素，1600 × 900 时约为 5.49 MiB 的 RGBA 像素。切换动画、退出、改变尺寸或画布丢失时解除引用。浏览器内部开销另计。低于全不透明的图层保留完整源图绘制，以避免局部裁剪造成的颜色舍入差异。

该策略在 Canvas 宿主生效。独立原生 OpenGL 程序沿用原有的矩形合并和输入接口。

## 局部更新的约束

- 每个矩形表示可能变化的范围。移动或删除要纳入旧位置，移动或添加还要纳入新位置。未发生变化的透明图层也可能遮挡该区域，宿主仍须按原来顺序重画。
- 合并额外覆盖的面积不超过一次提交的等价像素开销时，可用更少的矩形覆盖相同内容。固定工作表最多 16 项，溢出时保留包围框并标记。对输入条数的处理为线性，每次操作的工作量由固定容量限制。它不保证找到任意矩形集合的全局最小覆盖。
- SANA 适配器先验证纹理镜像有效，比较包含透明度的原始字节，先去相同行再收紧左右边缘。合并结果超出旧上传量或提交数预算时改用保守方案。镜像无效或尺寸改变时走初始化流程。这里节省的是 CPU 到纹理的传输，不会缩小画面。
- Canvas 会重新绘制相交的前景，必要时扩到整个前景边界，避免半透明像素取整差异。切换尺寸、分数坐标、转场、局部面积达到全幅 75% 或无法证明局部有效时走整帧。复杂的透明图层可能触发整帧回退。

## 需要保留上一帧的原生宿主

`core/vn_surface.h` 接收已经裁剪到视口内的四字节像素。先 `resize(w,h)`，第一次提交应覆盖完整画面。随后可以把一帧内的更新按顺序交给 `push`。矩形为左闭右开，重叠位置以后来的写入为准。

```cpp
vnr::Surface surface;
if (!surface.resize(width, height)) return;
auto copy = [](const vnr::Rows& rows, bool) { rows.copy(); };
surface.push({0, 0, width, height}, topLeft, pitchBytes, true, copy);
auto stats = surface.commit(upload);
```

- 在帧循环外创建 Surface，后续帧只执行 push 和 commit。以上例子只处理相同格式。不同格式传 false，复制策略负责通道转换。每行起点相差 pitchBytes，可为负，源指针指向首个逻辑行。多行输入的行距绝对值至少为矩形宽度乘四。调用方保证源内存有效且不与写入目标重叠。
- 只有镜像已同步且格式相同，才按完整像素字节裁去未变化的边界。较大区域尝试沿间隙细分，最多 5 层。最多 16 个规划矩形，每次提交按 2,048 像素估计额外成本。小区域或拆分不合算时可合并。输入、复制和提交像素数可从返回的统计中分别查看。
- 一次 push 可能多次调用复制策略，commit 也可多次调用 `upload(rect, bytes, stride)`。所有回调必须同步完成，不保留借用指针。无变化的推送可以返回 0，无效输入也会返回 0。调用方在追踪同步状态时应同时校验自己的输入。
- 丢弃本批时用 `discard()`。上下文丢失、提交失败或镜像失效后调用 `invalidate()`，下一次送入完整帧再恢复比较。测试覆盖负行距、部分覆盖、取消、提交上限和重新同步。这里的原生暂存与页面内的 frame.wasm 是独立接口。

## 版本与核验

`core/frame_wasm.cpp` 只公开版本、容量、独立输入输出区、矩形规划与手势判定。版本 1 的缓冲区为 16 组四个 int32，调用者应在下一次调用前消费返回的结果。模块使用自己的内存，WebView 每帧无需经 JNI 往返。宿主模块不可用时，WebView 可沿用完整画面和原手势阈值。脚本虚拟机另行加载。

```powershell
node tools/host.mjs
node tools/host.mjs --check-native <原生工程实际编译的头文件目录>
python -B tools/build.py --full --ui
```

`out/host.json` 记录两份头文件、绑定源文件和模块的摘要。更新规则时，重建模块、核对原生适配器所固定的摘要，再执行同输入对照和像素回归。不要单改摘要跳过编译。测试数据 `tests/frame-trace.json` 仅含区域几何与出现次数。源码包不包含现有游戏资源或用户进度。
