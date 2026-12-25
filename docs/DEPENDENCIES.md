# 依赖与许可

VNRuntime 自有源码按仓库的 [MIT 许可证](../LICENSE) 提供。这里的构建入口使用本机工具链，不随仓库分发外部引擎、工具链、游戏资源、用户存档或签名材料。

- **基础运行时**使用 C++17。WebAssembly 目标另外需要 Clang 的 wasm32 后端和 wasm-ld。图形模块的 AVX2 代码保留在独立编译单元中，运行时按处理器能力选择。
- **示例与测试**使用 Node.js 和 Python 标准库。构建网页时，浏览器用临时配置把 [art.js](../examples/art.js) 和 [sky.js](../examples/sky.js) 的绘图结果导出到本机。示例音频由 [examples.mjs](../tools/examples.mjs) 生成。
- **Android** 使用本机 JDK、Android SDK 和 NDK。源码中的 WebView 宿主与 JNI 桥接可以独立构建《退潮来信》，无需 TJS2。
- **Kirikiri Z / TJS2** 为可选依赖。W.Dee 及 Kirikiri Z 项目贡献者的[上游许可文本](../notices/Kirikiri-Z.txt)单独保留。通过 `VN_KRKR_CORE` 或 CMake 的 `KRKR_CORE` 指向具备 `common/tjs2` 的本地多平台源码目录。后端在单独的构建目录准备编译单元。优化路径会检查输入版本，参见 [backend.cmake](../native/backend.cmake) 和 [stage_tjs.py](../tools/stage_tjs.py)。构建含该后端的应用时，请同时核对所用源码版本的许可与附带声明。只运行已审查的本地脚本。

[返回首页](../README.md)
