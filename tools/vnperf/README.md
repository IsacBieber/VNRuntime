# VNRuntime 回放统计

[最小可运行样例](../../tests/test_replay_metrics.py) · [应用对照示例](../../docs/REPLAY.md) · [统计实现](metrics.py)

只想给自己的宿主加性能回归时，先在 VNRuntime 根目录执行 `python -B tests/test_replay_metrics.py`。测试只用 Python 标准库和两步合成数据，不加载作品、工具链、网络或设备。两步输入用于检查接口，不代表任何宿主的性能。

## 复算已经配好的样本

在仓库根目录运行以下命令。第一条用同一份模块跑两侧，检查噪声与计时工具。第二条只需要 Python 标准库，直接从 JSON 文件读回每一对。

```sh
node tests/bgi-bench.mjs --quick --json > bgi.json
python -B tools/vnperf/pairs.py bgi.json
```

给第一条命令加 `--baseline` 和 `--candidate` 可指定两个可信的 BGI 模块。比较性能时去掉 `--quick`，确保同一用例每批总时间足够长。工具会检查配对编号、指令数和两侧运行顺序。两边文件相同或有不足一毫秒的批次时，输出会提醒。这里统计每一对耗时的百分比降幅，BGI 原始工具另给 A/B 倍率。

已有应用也可以只导出数值，避免附带资源和存档。以下是两对合成数据。

```json
{
  "schema": "vnperf-pairs/v1",
  "groups": {
    "menu/elapsed": {"unit": "ms", "samples": [[25, 20, "AB"], [20, 21, "BA"]]},
    "menu/peak": {"unit": "MiB", "samples": [[620, 622], [630, 622]]}
  }
}
```

- 每一行始终先填基线 A，再填候选 B。最后一列只记录实际运行顺序。若未保留顺序，整组都省略该列。组名用英文字母、数字和 `._-/`，单位支持 `ms`、`s`、`MiB` 和 `count`。
- `A`、`B` 两列分别取各侧中位数。降幅逐对算 `100 × (1 − B / A)` 后取中位数。A 为零的对保留读数，降幅跳过该对。有效对数达到 6 时展示按对有放回抽样 4,000 次得到的 95% 区间。重复操作可能共享进程，区间仅供观察波动。
- `AB` 与 `BA` 两列单独算各自的降幅。两个方向符号相反时显示 `opposite`。应先检查预热、后台负载和顺序，再决定是否扩大试验。只有一种顺序时显示 `one-sided`。一个指标的变化不能代替其它指标或整机体验。
- `--json` 输出每一对的变化，输入路径 `-` 从标准输入读取。数值汇总无法核对游戏输入或画面是否相同。此类检查需在导出前完成。下方的回放接口可以帮助检查。

## 分辨同机的不同 Android 版本

[呈现时间工具](android_frames.py) 可用于处理平台适配器已经取得的 SurfaceView 列表和时间记录。它不连接设备。完整包名匹配可区分一个应用和带额外后缀的测试版。附带的[合成回归](../../tests/test_android_frames.py)使用虚拟的图层名和时间戳。

```python
from vnperf.android_frames import SurfaceTargets, active_layer, parse_latency, Window

targets = SurfaceTargets(["org.example.reader", "org.example.reader.dev"])
names = targets.layers(reader.layer_listing())
query = lambda name: parse_latency(reader.latency(name))
layer, baseline = active_layer(names, query)
samples = Window(baseline)
for _ in reader.polls():
    samples.feed(*query(layer))
report = samples.summary()
```

这里的 `reader` 由宿主提供。采集前后都要复核目标图层和应用版本。出现多个候选时，选择器要求同一个图层在两次观察中都有新的呈现记录。多个图层陆续更新、时间戳不前进或有效样本过少时会停止。只保留新时间戳。中断后分段计算，不连接已丢失的历史。超过 250 毫秒的间隔单列，也保留在完整分布中。静止页面可以减少提交，长间隔本身无法区分阅读停顿和卡顿。

## 给另一个宿主接线

1. 在作品层选取一个最常跑的短流程，再把连续场景、反复开关、跳转和极端资源量作为独立路线。每个条件使用新的进程和隔离样例，记录应用版本、构建摘要、渲染方式、CPU 集合、输入版本、计时策略和样例摘要。把这些放入 `host`。比较双方的名称与二进制摘要分别放在 `name` 和 `build`。
2. 取单调时钟下互不重叠的更新区间。把游戏时钟与测得的耗时分开存储。每个更新一行，`columns` 的第一项为 `us`，取整数微秒。交互次数来自实际收到的事件，不能只填计划次数。每个动作另存一条 `visits` 记录。详细字段以样例的 `sample` 为准。
3. 同时记录动作、进度摘要、请求重绘的面积及时间顺序。用 `itinerary`、`dirty` 和 `schedule` 标识对应序列，至少覆盖会影响后续工作的状态。选用哪种状态以及如何识别同一剧情位置由作品层负责。
4. 先独立跑两版的读回校验。逐个比对校验点、时刻和显示结果。启用画面复用时另跑一遍，把本来会省下的每一帧真正画出来，与已有图像逐字节比较。核对更新号和子帧号。任何一种读回都不计入正式耗时。
5. 计时轮保持相同动作、时钟和结束条件。用 `verify` 生成画面依据，交给 `match` 计算配对结果。只有都满足宿主和统计层的条件才保存报告。要核对实验结果时，另存数值记录、程序版本和文件清单。输出只保留数值和标识，隔离玩家存档和作品内容。

```python
# 先将 VNRuntime/tools 加入 Python 模块搜索路径。
from vnperf.metrics import verify, match

# audit_b 是候选复用审计，audit_a 是基线复用审计。未启用复用的一侧传 None。
evidence = verify(images_a, images_b, audit_b, audit_a)
result = match(timed_a, timed_b, evidence, order)
print(result["after"]["time"], result["after"]["active"]["p95"])
```

`timed_a`、`timed_b` 分别按配对次序存放每轮记录。`order` 如 `["AB", "BA"]`，每一项是该对的实际先后顺序。每轮先求和，再按轮统计。配对变化量为 `100 × (1 − B / A)`，正值代表降低。零分母不参与变化率。只拿一条新记录与历史基线比较时传 `order=None`，结果不计算配对区间。至少六对才报告重采样区间。

## 多路线与单步复核

应用层的路线驱动 汇总同一个序号下的多条路线。每条路线独立启动，处理时间和 CPU 时间做加法，驻留峰值取最大值，标题之后的活跃步骤按数量汇总。跨组的总用时变化依然按相同序号配对。不同路线用时占比随实际工作量决定。

分段复测 使用已有的时钟标记，把抬手到大幅内容提交完成并交换的时间分为五段。用整轮做重采样。P95 归因展示该名次实际选中的一条记录，复测中位数表按同一操作对齐。两版落在 P95 的操作可能不同。相应独立计时和另加跟踪点的单步回放只在 归档核对 时组合，未回填主对照的样本。

## 常见误读

| 字段 | 单位与含义 |
| --- | --- |
| `rows` | 每次更新一行，耗时用微秒。上传和收到的面积为像素数，当前换算假设每像素四字节。 |
| `begin`、`inputEnd`、`end` | 行号从 0 开始，取左闭右开区间。实际抬手和响应限于前两个边界之间。扫描全程时保留直至 `end` 的补偿步。 |
| `releases` | 为便于定位，输出里的实际抬手步骤从 1 开始。每项包括更新号、该步抬手次数。 |
| `setupUs`、`process` | 准备时间用微秒。用户态与内核态累计 CPU 时间用秒。多线程累计可能超过自然经过的时间。 |
| `time`、`stats`、`active` | 结果以毫秒呈现。整轮、全部更新的分位数、宿主标记为活跃的更新分位数三者分别统计。 |
| `peak` | 每轮进程 RSS 高水位的中位数，单位 MiB。阶段值包含进程此前达到的高水位。 |
| `budgets` | 按每次更新耗时与精确刷新周期比较。超出预算的更新不能当作屏幕掉帧数。 |

`metrics.py` 的固定时钟统计可用于其他采用相同计数和四字节像素的宿主。正常时钟的动作分类、[查看器](viewer.js)中的控件与诊断内容仍使用 SANA 约定。移植时要为目标作品重新定义内容变化条件、菜单类别、显示名称和独立对照，保留缺失响应的样本数量。

## 一次比较多条路线

[工作量统计](suite.py) 供不同宿主复用。作品自己声明需要覆盖的路线和测试顺序。每条路线单独采集 `verify` 需要的画面记录，再为两个程序各测相同次数。下面的 `read` 和 `menus` 是已准备好的两条路线，字段可参照[独立测试里的 Workload](../../tests/test_replay_metrics.py)。

```python
from vnperf.suite import compare_routes

work = {
    "read": (read.before, read.after, read.proof, ["AB", "BA"]),
    "menus": (menus.before, menus.after, menus.proof, ["BA", "AB"]),
}
result = compare_routes(work, modes=("read", "menus"))
print(result["totals"]["seconds"]["median"])
print(result["activity"]["rates"]["60"]["median"])
```

- `modes` 是预先选好的完整路线集合，名称对应每条记录的 `mode`。任一条缺失、混入其它路线、两个程序的身份跨路线变化、次数不一致、缺配对次序、进度或渲染证据不匹配都会停止。每条路线内部的两侧使用同一计时环境，允许不同路线固定不同 CPU。
- 先合并同一轮号的各条路线，再取跨轮中位数。处理用时和所有线程的 CPU 用时相加，进程常驻内存取最大值。每条路线可以各含一次启动。报告对应这一组固定工作量，与玩家的时间分布分开。
- `startup` 默认是开头一段连续的 `start` 操作组。整轮处理用时含启动，长停顿次数和活跃更新占比排除启动。没有独立的开场段可传 `startup=None`。使用整数微秒，按 `耗时 × 目标频率 > 1,000,000` 判定超过预算，先合并分子和分母再求比例。活跃标记的含义由宿主固定。SANA 使用收到绘制请求或实际输入的更新。
- 只想先看单轮时，用 `observe` 汇总各自已核验的计时记录，再用 `block` 合并。单轮巡检与历史工作量的比较不会填充配对置信区间。SANA 多版本试验先逐路线检查，再复用 `totals` 和 `study` 归并同一批次的计时结果。

## Android 窗口处理时间

当宿主使用普通 Android 窗口时，可以将一次只针对应用进程的 `dumpsys gfxinfo 包名 framestats` 文本交给 [android_window.py](android_window.py)。设备命令由宿主选择并执行，统计模块不连接设备。[Android 的 dumpsys 文档](https://developer.android.com/tools/dumpsys#Gfxinfo) 介绍了逐帧查询。

```python
from vnperf.android_window import WindowTimings

# read_current_window 由调用者提供。返回相同目标应用本次的完整文本。
probe = WindowTimings(read_current_window(), "org.example.reader",
                      ["org.example.reader/org.example.reader.Library"])
# 每隔一小段时间，手动切换页面或执行可重复的操作，然后再读取。
probe.feed(read_current_window())
stats = probe.summary()
```

需要包含精确的进程名、窗口名、列名和逐帧记录。解析按名称定位字段，接受顺序差异。进程、窗口或列定义在一次测量中变化时终止。厂商输出差异可能使解析失败。字段和窗口格式参考 Android 开源项目的 [FrameInfo.cpp](https://github.com/aosp-mirror/platform_frameworks_base/blob/master/libs/hwui/FrameInfo.cpp)、[JankTracker.cpp](https://github.com/aosp-mirror/platform_frameworks_base/blob/master/libs/hwui/JankTracker.cpp) 与 [ActivityManagerService.java](https://github.com/aosp-mirror/platform_frameworks_base/blob/master/services/core/java/com/android/server/am/ActivityManagerService.java)。

首次样本作为起点，含当时尚未结束的帧，全部排除。之后按预期垂直同步时间去重，排除带标志和无效的记录。对有效新帧计算 `FrameCompleted` 减 `IntendedVsync`，纳秒转为毫秒，P95 取升序的第 ⌈0.95 × n⌉ 项。提供有效 `FrameDeadline` 时另计完成时间晚于该时限的帧。`nonoverlap` 记录缓冲区没有重叠的查询次数，无法推断中间缺了多少帧。`lostPending` 记录仍待完成就从缓冲中消失的帧。

这些量反映所选窗口的处理开销。它们无法说明屏幕实际呈现率、独立 SurfaceView 的内部更新、从点击到显示的延迟或系统认定的掉帧。与 [SurfaceView 呈现间隔](android_frames.py) 分开分析。运行 `python -B tests/test_android_window.py` 可用离线样本复核。
