# VNRuntime · BGI 宿主接入

这个扩展让已有的 JavaScript 栈式解释器可以分段执行。宿主继续掌握回调、跳转、存档、画面和输入。模块与严格的 `compileBGI` 编译器可以并用。没有原 VM 和读图的独立新项目可继续采用原有编译器。

## 从紧凑区间表直接生成执行计划

如果区间表是 JSON 文本，宿主可以先验证文件摘要，再把数组部分交给 `compileBlocksJSON(insns, text, byteLength, barrier)`。它按原始 IP 生成同样的计划，省去为每条指令构建临时数组的开销。

```js
import { compileBlocks, compileBlocksJSON } from './lib/bgi-blocks.mjs';

function prepare(insns, text, byteLength, barrier) {
  return compileBlocksJSON(insns, text, byteLength, barrier)
      ?? compileBlocks(insns, JSON.parse(text), byteLength, barrier);
}
```

快路径支持 `[[0,4],null,[4,8]]` 这样的连续区间。起点和长度都是无前导零的十进制整数，标签用 `null` 表示。解析遇到空格、换行、指数、其他格式或非法边界返回 `null`。宿主应捕获普通 JSON 解析异常。如果两种编译方式都失败，则按原方式解释并禁止未经验证的已读快进。屏障函数需要是纯函数，失败回退时可能再次调用。并发加载同一映射时应复用编译结果，以保持等待令牌的身份。

## 一段脚本如何运行

```js
import { compileBlocks, runBlock } from './lib/bgi-blocks.mjs';

const insns = [{ t:'d', v:7 }, { t:'d', v:2 }, { t:'ar', op:'sub' }, { t:'c' }];
const spans = [[0,4], [4,4], [8,4], [12,4]];
const plan = compileBlocks(insns, spans, 16);
const vm = { ip:0, localBase:0, stack:[], insns };
const steps = runBlock(plan, vm, 32, 16);
// steps === 3，vm.ip === 3，vm.stack 为 [5]。下一次由原 VM 处理 c。
```

1. 宿主先核对脚本字节、原生指令区间表和身份。每条指令对应 `[起点,长度]`，单位为原生字节。纯标签占一个 IP，区间为 `null`。区间必须连续覆盖代码，单条长度为 1 到 65,536 字节，当前支持的代码总长上限为 16 MiB。输入必须是可信且不再修改的普通 JSON 记录。
2. `compileBlocks(insns, spans, byteLength, barrier)` 编译失败时返回 `null`。宿主继续按原方式逐条解释。可选的 `barrier(insns, ip)` 返回真时强制把该条交还宿主，比如一次画面恢复后需要执行的清理。计划是每个 IP 4 字节的 Uint32Array，末尾多一个结束位置，不引用脚本、字符串、图像或 VM。
3. 只在允许执行时调用 `runBlock(plan, vm, budget, until)`。检查脚本归属、取消标记和阻塞状态由宿主完成。IP 和预算用非负整数，预算以原指令条数计。`until` 是允许执行到的原生字节结束位置，未读边界落在一条指令内部时该条不会执行。无限制时传代码总长。返回值为实际推进条数。返回 0 时走一次原解释器的输入和未读检查，再决定是否执行。
4. `vm.stack` 使用普通可变数组。连续执行时用一个局部栈顶复用已消费的单元，返回前收回多余的尾部。宿主持有的数组引用始终有效。空栈丢弃、负零、非数值操作数，以及算术和调试指令消耗的单元数都与逐步解释一致。
5. 字符串、常量、地址、调试操作和已识别算术沿用主机的 JavaScript 数字语义。带附加字段的记录、标签、系统命令、调用和分支都会停止批量执行。宿主负责完成回调后再记已读。碰到边界时，尚未执行的指令保留原 IP 和原操作码。已执行部分的结果立即体现在原栈上。
6. 重新加载同一份脚本时，先核对源摘要，再调用 `matchesBlocks(plan, insns, barrier)` 核对布局。它不验证字面量的内容。更换脚本、区间、屏障或引擎版本后，不得复用以前的计划。只把已读范围、IP 和 VM 状态写进存档。

## 颜色调整

```cpp
#include "vn_tone.h"
// pixels 指向 count 个连续的 straight RGBA8 像素。
bool ok = vnr::shiftRGBA(pixels, count, 20, 1, 0);
```

可用 `include("core/host.cmake")` 和 `VNRuntime::host`，也可以直接把 `core` 加入 C++17 头文件搜索路径。每通道增量是 −255 至 255 的整数。结果限幅在 0 至 255，透明度不变。原生代码在编译时选择 x86 SSE2、ARM64 NEON 或普通循环。调用方保证缓冲区长度和所有权。

```js
import { createTone } from './web/tone.mjs';
const tone = createTone(wasmBytes);  // 可以传 null 使用 JavaScript
tone.shiftRGBA(imageData.data, -11, -11, 0);
```

网页端同步就地处理 `Uint8ClampedArray` 和 `Uint8Array`。模块无导入，内存固定 256 KiB，按 128 KiB 分块。WebAssembly SIMD 不可用或模块无法初始化时自动回到普通循环。如果执行中途失败，保留已经写回的块，从失败块的首个像素开始改用普通循环，后续调用也沿用此路径。可以读取 `simd` 查看当前是否仍在使用该实例。短于 4096 字节的输入直接使用普通循环。输入是非预乘 RGBA，不应对预乘像素直接套用这一计算。

## 计算大存档的 UTF-8 字节数

给 `schedule` 传入校验文本的实际字节数时，可以使用 `lib/utf8.mjs` 中的 `utf8ByteLength(text)`。它接受字符串。传入其他类型会抛出 TypeError。返回值与 `new TextEncoder().encode(text).length` 一致，包括为孤立代理项写入替换字符的情况。

短文本在支持 TextEncoder 时沿用原生编码。达到 262,144 个 UTF-16 代码单元时，函数跳过连续的 ASCII 字符，只计算宽字符额外占用的字节，省去为计数生成的临时字节数组。遇到频繁交替的短片段会改为逐项扫描。这一过程仍要读取字符串。它会更新旧式的 RegExp 静态匹配状态，并在结束前释放对长输入的引用。需要发送实际字节时仍应使用编码器。

## 读档时检查对象引用

`lib/reference-depth.mjs` 的 `checkReferenceDepth(edges, nonempty, root, limit)` 检查循环、可达性和嵌套深度。先由宿主核对所有字段、引用编号和资源配额，再传入以下内容。

- `edges` 按对象编号排列。每项为按访问顺序排列的子对象编号数组，无引用时可用 `null`。允许同一子对象出现多次。
- `nonempty` 是相同长度的 `Uint8Array`。有字段的对象填 1，其余填 0。只有基本值的对象也占一层。稀疏数组按已存条目判断。
- `root` 是根对象编号。根值是基本值时传 -1，此时不应有任何对象。
- `limit` 是非负安全整数。根对象深度为 0。空对象深度为 0，仅有一个基本值字段的对象深度为 1。

```js
import { checkReferenceDepth } from './lib/reference-depth.mjs';

// 同一子对象既从根直接进入，也能从较长的路径进入。
const edges = [[1, 2], null, [1]];
const fields = new Uint8Array([1, 1, 1]);
checkReferenceDepth(edges, fields, 0, 2); // 'span'
checkReferenceDepth(edges, fields, 0, 3); // null
```

返回 `null` 表示检查通过。首次遍历中遇到过深的引用返回 `depth`，遇到循环返回 `cycle`，未访问全部对象返回 `unreachable`，计入基本值和共享子树之后过深返回 `span`。遍历中遇到非法编号返回 `index`。参数类型、长度或访问到的行格式不正确会抛出 TypeError。宿主应对所有错误拒绝载入。模块不解析文本、不重建对象，也不保留存档。它按访问顺序迭代，每个可达对象只展开一次，深度上限不会直接决定内存分配量。

## 在等待输入时校验文本

`web/precheck.mjs` 的 `createTextPrecheck(spawn)` 接受一个返回独立 Worker 的工厂。调用 `schedule(key, text, byteLength, signal)` 后等待 100 毫秒，再让 Worker 处理一份不可变字符串。文本按实际 UTF-8 字节计，范围为 512 KiB 到 4 MiB。一次只保留最近一份，最长 30 秒。收到回复、超时 4 秒、取消或调用 `discard()` 都会终止工作线程。

宿主如果刚存好大段文本，接下来要等待用户点选，可以用 `schedule(key, text, byteLength, signal, {eager:true})` 跳过 100 毫秒的延迟。未预热时，校验由下一次计时器回调启动，当前任务内的取消或提交不会新建线程。实际启动时间受事件循环影响。默认调用保持原来的延迟。

如果宿主即将同步编码长履历，还可以在编码前调用 `prepare(key, signal)` 预先启动一条空线程。只有操作标识和取消信号都相同的 `schedule(..., {eager:true})` 才会立即发送数据。建议等暂存事务成功再调用，提交时仍按下文重读。预热超过 4 秒、取消、被替换或遇到非法长度时，空线程会释放。编码或暂存失败时宿主应当调用 `discard(key)`。启动失败或预热过期后，后续调用沿用原来的计时器。发送后重新计算 4 秒校验期限和 30 秒结果期限。未预热的调用顺序不变。

工作线程收到 `{type:'validate', key, text}`，使用和主线程相同的完整校验器。通过后回复 `{type:'validated', key, ok:true}`。宿主在事务里重新读取数据，核对槽位、版本和当前操作，再用 `consume(key, actualText)` 取一次结果。只有文本逐字相同、操作相同且已通过时才返回真。返回假时必须在事务内正常校验。不要为了等 Worker 而中断事务，也不要把检查结果写入存档。此功能用于减少交互等待，主线程在展示选项前仍需保存完整快照。

## 局部更新画布上的叠加层

有固定底图和透明叠加层时，可以只处理新旧叠加层覆盖范围的并集。这样能擦除移动后留下的像素，也能减少 `getImageData` 的读取量。没有范围信息时直接整幅重画。

```js
import { createLayerPainter } from './web/layers.mjs';

const painter = createLayerPainter((pixels, mode) => {
  for (let i = 0; i < pixels.length; i += 4) pixels[i] += mode;
});
const ctx = canvas.getContext('2d');
painter.draw(ctx, base, firstLayer, canvas.width, canvas.height,
             12, undefined, firstBounds);
const dirty = painter.draw(ctx, base, nextLayer, canvas.width, canvas.height,
                           12, undefined, nextBounds);
```

调用前把专用的透明 2D 画布设为底图的自然尺寸。保持默认的坐标变换、混合、裁剪和透明度。传入已经解码、原尺寸绘制的图片。同一个图片对象必须保持内容不变。两个范围参数分别对应底图和叠加层，都用整数数组 `[left, top, right, bottom]`，不含右和下边界。范围必须覆盖所有透明度非零的像素。可以保守放宽。几何信息应与当前素材版本一同校验，无法确定时传 `undefined`。

模式为零时跳过调色。其他模式调用传入的函数原地处理每个像素，这个函数需要保持透明度、只依赖当前像素与模式。底图、模式或尺寸变化时整幅重画。有底图和叠加层范围时，全量绘制也只需对两者的并集调色。返回值为局部重画的矩形，整幅重画时返回 `null`。

每个画布独立记录上次成功绘制的底图标识和范围，记录不持有图片。覆盖画布、改写源图片、重设相同尺寸或重置上下文前调用 `painter.invalidate(canvas)`。画布丢失及恢复事件会撤销复用资格。若恢复后需要立即显示当前图片，由宿主在 `contextrestored` 事件中检查画面仍属当前场景，再调用 `draw`。

## 离线复核

在扩展包根目录运行这些命令。已附小型 WebAssembly 模块，使用 Node.js 22 或更新版本即可运行前五项。

```text
node tests/bgi-blocks.mjs
node tests/tone.mjs
node tests/precheck.mjs
node tests/utf8.mjs
node tests/reference-depth.mjs
node tests/layers.mjs
python -B tools/tone.py --clang <含有 wasm32 目标和 wasm-ld 的 clang++ 路径>
c++ -std=c++17 -O2 -Icore tests/tone.cpp -o tone-test
```

重新编译后可再次运行第二项。原生测试需运行生成的 tone-test，并保持断言开启。若有本机旧 VM 的 `vm.js`，将 `VN_BGI_SOURCE` 指向所在目录，再运行 `node tests/bgi-blocks-oracle.mjs`。默认检查独立生成的 1,024 份指令流。设置 `VN_BGI_CASES=65536` 可扩到 65,536 份，额外覆盖空栈、不同初始深度和中途暂停。每段结束逐项核对栈值、数组身份和下一条指令位置。扩展包不含任何游戏、素材、存档、外部解释器或签名材料。

## 比较两个版本的指令执行时间

只需 Node.js 22 及以上版本。工具会加载指定模块，请使用自己信任的本地文件。相对路径以命令所在目录为准。

```text
node tests/bgi-bench.mjs --self-test
node tests/bgi-bench.mjs --quick
node tests/bgi-bench.mjs --baseline ../previous/lib/bgi-blocks.mjs --batch 2048 --pairs 12 --json
```

第一条检查 55 种合成输入与 6 种故意引入的错误。第二条把当前版本与自身比较，观察环境波动。第三条把旧版放在 A 侧，当前版放在 B 侧，按 AB 和 BA 交替执行。输出的 A/B 值大于 1 表示 B 用时更短。可用 `--candidate` 指定 B 侧模块，用 `--filter long/mixed` 只计时一个场景组，所有预检仍会执行。

24 种计时组合覆盖短段和长段、空栈和非空栈、增长和消耗操作数、完整执行和每次只执行三条指令。计时仅包含已编译指令段的调用与结果步数记录。各批次的状态分配和逐次结果核对在计时区间之外。优先查看每种组合的各次原始数据。若批次不足 1 毫秒，可增大 `--batch`，并在相同环境下复测。总比值对各组等权，无法推断任何作品的实际帧率。
