# VNRuntime

VNRuntime 是一个 C++17 视觉小说运行时。KAG 文本和 BGI 风格的栈指令 JSON 都能编译成同一种剧情字节码。桌面调试器、离线网页和 Android 宿主共用剧情核心。已有引擎也可以单独接入图像解码、局部重绘、输入和回放统计模块。

[编写剧本](docs/AUTHORING.md) · [架构与边界](docs/ENGINE.md) · [图像管线](docs/IMAGE_PIPELINE.md) · [回放与实测](docs/REPLAY.md) · [MIT 许可证](LICENSE)

## 接入已有的 BGI 宿主

[分段执行、像素调色与后台校验](docs/BGI_HOST.md) 允许已有 JavaScript 解释器继续使用原程序位置与存档。引擎批量处理无回调的栈操作，遇到分支、扩展字段或宿主指定的边界就交回控制权。调色可独立使用 C++17、WebAssembly SIMD 或 JavaScript。

以下命令只构建这个扩展，依赖 Python、Node.js 和支持 wasm32 的 Clang。第二条会检查打包后的模块，输出 `out/VNRuntime-BGI-host.zip`。

```sh
python -B tools/tone.py
python -B tools/bgi_host.py
```

运行 `node tests/bgi-bench.mjs --self-test` 检查合成栈指令和故意出错的实现。用 [配对统计](tools/vnperf/README.md) 可以逐项复算耗时，并查看两种执行顺序下的变化。

## 构建第一个示例

在仓库根目录运行。网页构建使用 Python 3.11+、Node.js 22.2+、支持 wasm32 的 Clang、wasm-ld，以及绘制示例插画用的 Chromium 或 Chrome。没有 npm 依赖。

```sh
python -B tools/build.py --test
node tools/pack.mjs examples/starter.project.json out/first
```

打开 `out/first/index.html`。修改 [postcard.ks](examples/postcard.ks) 中的一句台词，重复第二条命令后刷新页面即可看到变化。生成的 HTML 可离线运行。

如果工具不在默认位置，请把 `VN_WASM_CXX` 设为 clang++ 的完整路径，`CHROME` 设为浏览器可执行文件路径。Windows 也可通过 `VN_NDK` 指定 NDK 安装目录。示例图像和音频从仓库内的代码生成，应用与编译产物写入 `out/`。

| 示例 | 生成的入口 | 适合查看 |
| --- | --- | --- |
| [潮汐电台](examples/radio.project.json) | `out/app/index.html` | 对照两套脚本前端的选项、四个结局和进度隔离 |
| [退潮来信](examples/postcard.project.json) | `out/postcard/index.html` | 跨脚本章节调用、返回和存档恢复 |
| [风灯邮差](examples/lantern.project.json) | `out/lantern/index.html` | 参数宏、多层动画、暂停和跳过 |

## 原生核心和命令行

编译核心只需 CMake 3.16+ 和 C++17 编译器。下面的命令使用 Ninja。单独接入的程序可以直接包含 [runtime.cmake](core/runtime.cmake) 或 [pixels.cmake](core/pixels.cmake)。

```sh
cmake -S . -B out/cli -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build out/cli
```

如需脚本样例，使用上述 Python、Node.js 和 Wasm 工具链运行以下命令。这个流程无需浏览器。

```sh
python -B tools/build.py --core-only
out/cli/vnrun out/kag.vnb
```

Windows 可运行 `out\cli\vnrun.exe out\kag.vnb`。依次输入 `start`、`next`、`save`、`next`、`load`，观察剧情位置如何恢复。输入 `quit` 退出。

## Android

先完成网页示例构建。在 Windows 上设置 `VN_SDK`、`VN_NDK`、`VN_JDK`，使用 JDK 17、Android SDK 36 与 Build Tools 36.0.0。下例生成 ARM64 和 x86_64 共用的《退潮来信》安装包。

```sh
python -B tools/android.py examples/postcard.project.json
```

输出为 `out/VNRuntime-Postcard-0.4.0.apk`。签名材料保存在本机用户目录，可通过 `VN_KEYDIR` 指定。再次更新同一个应用时需要原签名。打包过程不会自动安装应用。

性能采集可按绘制路径选择 [普通应用窗口](tools/vnperf/android_window.py) 或 [SurfaceView](tools/vnperf/android_frames.py)。前者统计窗口处理耗时，后者统计实际呈现间隔。两个模块都只分析宿主送入的记录。

## 模块

| 位置 | 用途 |
| --- | --- |
| [core](core/) | VM、存档、矩形更新、纹理与缓冲区历史、图像输入、像素混合 |
| [lib](lib/) | 剧本编译、章节链接、WebAssembly 绑定、会话和进度 |
| [web](web/) · [android](android/) | 离线播放器、手势、声音、文件选择与原生桥接 |
| [native](native/) | 命令行调试器和可选 TJS2 后端 |
| [tools/vnperf](tools/vnperf/) | 配对计时、画面一致性校验和多路线汇总 |
| [tests](tests/) | 原生宿主、编译、存档、交互和性能回归 |

支持范围见[脚本说明](docs/AUTHORING.md)。BGI 输入为本项目定义的 JSON 子集。完整 KAG、原版游戏可执行文件、任意二进制插件和旧作存档需要各自的适配器。使用可信 TJS2 规则时，请另备 [Kirikiri Z 源码与许可说明](docs/DEPENDENCIES.md)。

## 验证

```sh
cmake -S tests/host -B out/host -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build out/host
ctest --test-dir out/host --output-on-failure
python -B tests/test_replay_metrics.py
```

上面的 CTest 命令适用于 CMake 3.20+。更早版本可在 `out/host` 里执行 `ctest --output-on-failure`。运行 `python -B tools/build.py --ui` 可追加独立静音浏览器测试，覆盖分支、画面、输入和存档导入导出。

[原生性能对照](docs/PERFORMANCE.md) · [应用回放方法](docs/REPLAY.md) · [历史验收与限制](docs/VERIFICATION.md)
