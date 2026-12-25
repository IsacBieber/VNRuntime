# 从一章开始

## 只做网页

首次在仓库根目录运行下列命令，生成 WebAssembly、示例图像和音频。需要 Python 3.11+、Node.js 22.2+、能编译 wasm32 的 Clang 与 wasm-ld，以及 Chromium 内核浏览器。环境设置见[快速开始](../README.md)。示例无需 npm 依赖。

```powershell
python -B tools/build.py
node tools/pack.mjs examples/starter.project.json out/first
```

打开 `out/first/index.html` 即可试玩。改动 [postcard.ks](../examples/postcard.ks) 后，重新执行打包命令并刷新页面即可。页面离线可用。源码、媒体和章节路径相对于声明它们的清单解析。台词、标签和清单均用 UTF-8。保存到同一浏览器的同一个页面位置，才便于下次继续。改动剧情后会生成新的指纹，之前的进度仍属于旧脚本。

[入门清单](../examples/starter.project.json) 是单文件版。[混合章节清单](../examples/postcard.project.json) 使用同样的故事和一份跨语言调用表。[双脚本清单](../examples/radio.project.json) 让用户在标题页选一套脚本。三种组织方法都调用同一个工具。

| 项目字段 | 含义 |
|---|---|
| id、edition | 作品和版本。安卓作品 ID 以小写字母开头，后续可用小写字母、数字或下划线，总长最多 63 |
| title、subtitle、station、start | 标题、英文副题、标识文字和开始按钮 |
| poster | 封面图片在 assets 中的标识 |
| programs | 1 至 32 个独立入口。每个都有 id、label、source。当前标题栏适合一至两个短标签 |
| assets | 资源标识到相对路径的字典。图像支持 PNG、JPEG、WebP，音频支持 WAV、OGG、MP3，实际解码由宿主提供 |
| endings | 可选。结尾前最后一条台词的全文匹配该列表时，记入收集进度 |
| rules | 可选的纯函数表。只有可信的构建输入才可用于原生 TJS2 构建 |
| android | 可选。icon 是矢量 XML，version 为三段版本号，code 为正整数，升级时递增 |

单文件模式的媒体总量上限为 32 MiB。较大的项目可运行 `node tools/pack.mjs examples/radio.project.json out/site --split`，通过同源静态 HTTP 服务打开目录。该模式把媒体独立存储、按内容去重、按需校验读取。单个文件仍限 32 MiB。安卓包直接从应用内读这些文件，无需另开服务。

## KAG 文本

```text
*start
@image layer=base storage=evening
[name text="守灯人"]明天，我还会来这里。[p]
向哪边走？
[link target=*left]去码头[endlink]
[link target=*right]去山上[endlink]
[s]
*left
@eval exp="f.v3 = 1"
我把信交给了船长。[p]
[s]
*right
灯还亮着。[p]
[s]
```

- 一行一条指令可写成 `@标签 属性=值`。行内用方括号。以分号开头的行是注释。首尾空白会被去掉。普通段落用 `[p]` 等待，`[r]` 换行，`[l]` 等待并保留说话人。姓名用 `[name text="…"]`，`cm` 与 `ct` 清除姓名。行内左方括号用 `[[`。
- `link`、`endlink` 后由 `[s]` 提交选择。没有选项的 `[s]` 结束当前流程。选项编号从 0 开始，写入 f.v0。支持 `jump`、`call`、`return`、`if`、`elsif`、`else`、`endif`。跳转和调用可附带 cond。
- `eval` 支持 f.v0 至 f.v63 的整数赋值、加减乘复合赋值、算术、比较、逻辑短路和 `rand(正整数常量)`。除法结果必须是整数。未知语法、整数溢出和除零都会报告错误。
- `image` 与 `freeimage` 作用于 base 和前景 0 至 6。坐标按 1600 × 900 的画布，透明度 0 至 255。`move` 支持单个 `path="(x,y,opacity)"` 终点，跟随 `wm`。淡化依次用 `backlay`、`page=back` 的图片操作、`trans method=crossfade time=毫秒`、`wt`。
- `playbgm` 循环背景音乐，`stopbgm` 可指定淡出时间，`playse` 播放音效，`voice` 绑定语音，音量 0 至 100。`wait` 以毫秒计时。当前没有视频和逐字口型。
- `name`、`voice`、`bridge` 在这里是该适配器提供的约定。未实现完整 KAG 宏、复杂对象或插件。支持的属性以 [kag.mjs](../lib/kag.mjs) 的清单为准。

### 多层同时移动和静态宏

每组连续的 `move` 使用同一个 `wm`。不同图层同时开始，每层可以有自己的时长。点击或快进会跳过整组，停在与自然播放相同的终点。每个图层在一组中只能出现一次，最多支持 8 层。下面的例子可以在[风灯邮差](../examples/lantern.ks)的项目清单中运行。

```text
@macro name=rise
@move layer=%n time=%ms|1200 path=%end
@endmacro
@image layer=base storage=night
@image layer=0 storage=gold left=80 top=450
@image layer=1 storage=small left=360 top=360
@rise n=0 end="(200,150,255)"
@rise n=1 ms=800 end="(470,110,180)"
@wm
灯飞起来了。[p]
```

在本章节开头定义宏。参数须占据一个完整属性值，`%n` 必填，`%ms|1200` 缺省时取 1200，`%%` 表示字面量百分号。支持宏内调用其他宏，编译错误保留调用位置与定义行。禁止重复定义、覆盖内置标签、在宏内创建跳转标签、递归和未声明的参数。嵌套上限 16 层，每章最多展开 65,536 个词元，展开的来源和内容另有 8,388,608 个 UTF-16 单元预算。正文、表达式内部和运行时对象不做字符串替换。

## BGI 与混合章节

[radio.bgi.json](../examples/radio.bgi.json) 展示输入数据，[radio.bgi.mjs](../examples/radio.bgi.mjs) 是作者使用的生成程序，打包器不会执行项目提供的 JavaScript。前端读取 insns、labels 和 id。支持有限形式的 d、s、o、bo、mv、ar、rv、wv、lbl、jmp、jc、c、p、ret、f4、f9。命令形状对照 [bgi.mjs](../lib/bgi.mjs)。VN_Image、VN_Move、VN_MoveGroup、VN_Call、VN_Jump、VN_Return、VN_Host 是明确的扩展指令。

[mail.story.json](../examples/mail.story.json) 声明入口与章节表。`storage` 只引用表中的章节 ID。不同章节可以拥有同名的 start 标签。KAG 用 `@call storage=counter.json target=*start` 进入 BGI。BGI 把章节 ID、标签名和命令名依次压栈后执行 c。返回地址和 f.v4 跨文件共享。[counter.bgi.json](../examples/counter.bgi.json) 和 [stamp.ks](../examples/stamp.ks) 演示了第二层嵌套调用。

自定义语法由可信编译器代码调用 `compileChapters(project, config, extensions)` 注入。第三个参数是语言名到编译函数的 Map。[两列文本示例](../examples/line-adapter.mjs) 只生成台词和返回指令。[章节测试](../tests/chapters.mjs) 展示注册、调用和跨脚本恢复。清单不能自行指定要执行的插件路径。

[风灯的 BGI 章节](../examples/lights.bgi.json)中，`VN_MoveGroup` 依次收取 2 至 8 组五元参数，每组含引擎层号、终点 x、终点 y、透明度和毫秒数。引擎第 0 层对应 KAG 的 base，第 1 至 7 层对应 KAG 的 0 至 6。单层使用 `VN_Move`。

## TJS2 插件

[规则清单](../examples/rules.json) 给出函数名、模块、输入下界和期望结果数组。演示的 tune 接受 0 至 5，原生构建用 [tide.tjs](../examples/tide.tjs) 的类、数组和字典实际计算。首次校验一个输入时创建独立环境。通过后复用该输入的结果。返回值必须与表内整数一致。第一个选择决定频道，规则结果写到 f.v2，参与后面的结局判断。网页使用有限结果表，浏览器里没有内嵌 TJS2 虚拟机。

接口一次传入一个整数，返回一个整数。连续宿主调用一次输入最多 32 次。仅为自己审阅过的模块启用此路径。任意外部脚本、持续存在的 TJS 对象、插件 API 和原始游戏存档都不在此约定内。

### 用吉里吉里生成规则表

在 Windows 上完整构建后可用桌面工具 `out/tjs-win/vntjs_table.exe`。只对你信任的本地代码执行以下命令。程序直接运行模块，两次求值相同只能检出部分不稳定行为。不要用它执行来历不明的脚本。

```powershell
node tools/bake.mjs examples/tide.domain.json --check examples/rules.json
node tools/bake.mjs examples/tide.domain.json --write examples/my-rules.json
```

[输入域](../examples/tide.domain.json)登记标识、同目录的 TJS 文件名和包含两端的整数范围。每个函数接收一个整数，返回一个有符号 32 位整数。每表最多 64 条规则，每条最多 1,024 个输入。模块应是确定的纯函数，不能依赖时间、外部状态、随机数或回调。按正序和逆序分别运行后核对。每一遍每条规则最多等待 15 秒。核对时表和函数定义须一致。写入模式只新建文件，拒绝覆盖。网页和安卓运行时都不接收外部脚本。要更换表，在项目清单的 rules 字段中填入新文件名，确认指纹和存档范围后重建。

## 工具入口

```powershell
node tools/pack.mjs examples/lantern.project.json out/lantern
node tools/compile.mjs examples/mail.story.json postcard out/mail.vnb
node tools/compile.mjs examples/radio.ks radio out/radio.vnb --rules examples/rules.json
node tools/pack.mjs examples/postcard.project.json out/postcard
python -B tools/build.py --test
python -B tools/build.py --full --ui --paint
python -B tools/android.py examples/postcard.project.json
```

单独编译会输出 .vnb 和 .map.json，后者记录资源依赖、程序摘要、章节边界及指令对应的原始位置。运行器支持 start、next、pick 0、pick 1、skip、tick、log、save、load、quit。控制台的 save 只保留一个会话内快照。基础运行器遇到宿主请求时显示函数名和参数，用 reply 加整数回复。带 TJS2 的版本在交互模式自动处理已注册规则。

```powershell
out\win\vnrun.exe out\postcard\story0.vnb
out\tjs-win\vnrun.exe out\kag.vnb
```

- 使用 `CHROME` 指定浏览器可执行文件。绘制示例和界面测试使用临时浏览器配置并保持静音。
- 完整重建在 Windows 上使用 CMake、Ninja、MinGW-w64、JDK 17、Android SDK 36、Build Tools 36.0.0、NDK Clang 和 SDK CMake 3.31.6。按需设置 VN_SDK、VN_JDK、VN_NDK、VN_KRKR_CORE。最后一项指向含 common/tjs2 的 Kirikiri Z 多平台源码目录 src/core。工具链、第三方源码和签名私钥需在本机准备。
- `python -B tools/android.py 项目清单 --split` 可以为分离媒体的作品构建 APK。每个作品默认在本机应用数据区单独保留签名。签名不同的机器无法直接覆盖同一应用。构建工具不会调用 ADB。
- Android 的 TJS2 构建启用了 TJS_NO_REGEXP。Windows 上对 MinGW 的日期兼容变更写入 CMake 构建目录。桌面 JVM 复用 Java 与 JNI 源码，设备 WebView、文件选择器和系统生命周期仍需真机验证。
- 生成网页示例后，在 Linux 下可用 `bash tools/sanitize.sh` 对原生代码执行额外内存检查。

## 0.4.0 的原生接口

只接入一个模块的程序可从[独立 CMake 接口](ENGINE.md)开始。用 `VN_TJS_OPTIMIZE` 选择原始实现、自动识别或强制匹配的 TJS2 优化实现。网页和桌面应用的项目格式不受这个开关影响。示例音频由 `tools/examples.mjs` 生成，图像由 `tools/paint.mjs` 绘制。`tools/stories.mjs` 只生成剧情数据。比较快慢前先按[性能复测说明](PERFORMANCE.md)核对输入和输出。
