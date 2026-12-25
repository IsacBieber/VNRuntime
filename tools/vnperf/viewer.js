'use strict';
const $ = id => document.getElementById(id),
  data = JSON.parse($('result').textContent);
const esc = x =>
  String(x).replace(
    /[<>&"']/g,
    c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&#39;', '"': '&quot;' })[c]
  );
const fixed = (x, n = 1) =>
    Number.isFinite(x)
      ? x.toLocaleString('zh-CN', { minimumFractionDigits: n, maximumFractionDigits: n })
      : '—',
  int = x => fixed(x, 0);
const ms = (x, n = 1) => (x == null ? '—' : fixed(x, n) + ' ms');
const fmtTime = x => (x >= 1000 ? fixed(x / 1000, 2) + ' 秒' : ms(x));
const pct = n => fixed(n, 1) + '%',
  delta = (n, unit = '%') =>
    Number.isFinite(n)
      ? '<span class="' +
        (n >= 0 ? 'gain' : 'loss') +
        '">' +
        (n >= 0 ? '−' : '+') +
        fixed(Math.abs(n)) +
        unit +
        '</span>'
      : '—';
const side = {
  default: '复用 · 默认缓存',
  cache64: '复用 · 64 MiB 缓存',
  cache128: '复用 · 128 MiB 缓存',
  cache192: '复用 · 192 MiB 缓存',
  cache256: '复用 · 256 MiB 缓存',
  pool256: '复用 · 256 MiB 位图池',
  pool320: '复用 · 320 MiB 位图池',
  original: 'SANA 0.1.26 基线',
  runtime: '接入 0.4 模块',
  reuse: '0.4 模块 + 画面复用',
  retained: '仅画面复用',
  surface: '仅纹理规划',
  script: '仅 TJS2',
  frozen: '原始离屏基线',
  combined: data.study ? '上轮优化版' : '复用 + 图片预读 + 64 MiB 缓存',
  rapid: '本轮优化版',
  portable: '安卓共用四项 · 电脑离屏',
  swap: '共用四项 + 局部绘制',
  ranges: '本轮 + 只读图片缓存',
  stream: '复用 + 图片连续预读'
};
if (data.workspace)
  Object.assign(side, {
    rapid: '工作区优化版',
    ranges: '工作区优化版 + 只读图片缓存',
    portable: '工作区共用四项 · 电脑离屏',
    swap: '工作区共用四项 + 局部绘制',
    runtime: '工作区模块',
    reuse: '工作区模块 + 画面复用',
    retained: '工作区画面复用'
  });
const dot = (color, label) => '<span><i class="dot" style="background:' + color + '"></i>' + label + '</span>';
const legend = q =>
  '<div class="legend">' + dot('var(--blue)', side[q.ids[0]]) + dot('var(--mint)', side[q.ids[1]]) + '</div>';
const tile = (title, val, note) =>
  '<div class="tile"><div class="muted">' +
  title +
  '</div><div class="num">' +
  val +
  '</div><small>' +
  note +
  '</small></div>';
const stat = (k, a, b) => '<span>' + k + '</span><span>' + a + '</span><span>' + b + '</span>';
const table = (titles, rows) =>
  '<div class="scroll"><table><thead><tr>' +
  titles.map(s => '<th>' + s + '</th>').join('') +
  '</tr></thead><tbody>' +
  rows.map(c => '<tr>' + c.map(t => '<td>' + t + '</td>').join('') + '</tr>').join('') +
  '</tbody></table></div>';
const txt = (k, note) => '<div class="muted">' + k + '</div><b>' + note + '</b>';
const groupOf = x =>
  data.study && x.ids[1] === 'swap'
    ? 4
    : data.study && x.ids[1] === 'ranges'
      ? 3
      : data.study && x.ids[1] === 'rapid'
        ? x.ids[0] === 'original'
          ? 0
          : 1
        : x.ids[1] === 'combined'
          ? 0
          : x.ids[1] === 'reuse'
            ? 1
            : 2;
const seriesNames = data.study
  ? ['对照 SANA 0.1.26', '对照上轮优化版', '只测安卓共用四项', '加 16 MiB 图片缓存', '保留换帧的局部绘制']
  : ['综合候选', '模块与复用', '单项分析'];
const seriesIds = [0, 1, 2, 3, 4].filter(group => data.cases.some(x => groupOf(x) === group));
const grouped = seriesIds.length > 1;
const indexed = seriesIds.flatMap(group =>
  data.cases.map((item, i) => ({ item, i, group })).filter(x => groupOf(x.item) === group)
);
let active = indexed[0].i,
  q,
  phase,
  step,
  metric = 'time',
  budget = '60';
const metricValue = r =>
  ({
    time: r.time,
    p95: r.stats.p95,
    p99: r.stats.p99,
    worst: r.stats.worst,
    active: r.active.p95,
    pressure: r.budgets[budget].rate,
    sentMiB: r.sentMiB
  })[metric];
const format = x =>
  x == null
    ? '—'
    : metric === 'pressure'
      ? pct(x)
      : metric === 'sentMiB'
        ? fixed(x, x < 10 ? 2 : 0)
        : metric === 'time' && x >= 1000
          ? fixed(x / 1000, 2) + 's'
          : fixed(x, x < 10 ? 2 : 1) + 'ms';
function stallNotice(items) {
  if (!items?.length) return '';
  return (
    '<div class="screen care"><span><strong>新出现的长停顿</strong>　下面这些操作的最慢单步在此前各轮都没超过 100 ms。<br>' +
    items
      .map(
        x =>
          '<button type="button" class="jump" data-stall="' +
          x.event +
          '">第 ' +
          int(x.event + 1) +
          ' 项 · ' +
          esc(x.label) +
          ' · ' +
          ms(x.current) +
          '（此前最高 ' +
          ms(x.previous) +
          '）</button>'
      )
      .join('　') +
    '</span></div>'
  );
}
function restores(c) {
  return c.restores
    ? int(c.restores.samples) + ' 份存档、' + int(c.restores.distinct) + ' 个不同恢复位置'
    : '9 份存档';
}
function extent() {
  const items = data.cases.filter(c => c.ids.join('/') === q.ids.join('/'));
  if (items.length !== 5 || new Set(items.map(c => c.mode)).size !== 5) return '';
  const loads = items.find(c => c.mode === 'slots');
  if (!loads) return '';
  return (
    (data.scan ? '本次每条路线各跑一次，共 ' : '按每条路线各取一轮计算，共 ') +
    int(items.reduce((n, c) => n + c.after.responses / c.samples[1], 0)) +
    ' 次交互、' +
    int(items.reduce((n, c) => n + c.after.steps, 0)) +
    ' 次更新，包含重复操作。九档覆盖' +
    restores(loads) +
    '。'
  );
}
function inspection() {
  const check = data.scan;
  if (!check) return '';
  const info = check.rows.find(x => x.mode === q.mode);
  const flagged = check.rows.filter(x => x.band?.above || x.newStalls?.length);
  const problem = flagged
    .map(x => {
      const i = data.cases.findIndex(v => v.mode === x.mode);
      return (
        '<button data-retry="' +
        i +
        '" type="button">' +
        esc(data.cases[i].tab) +
        ' · ' +
        [
          x.band?.above ? '主指标偏高' : '',
          x.newStalls?.length ? '新增长停顿 ' + int(x.newStalls.length) + ' 处' : ''
        ]
          .filter(Boolean)
          .join('，') +
        '</button>'
      );
    })
    .join(' ');
  const rows = check.rows.map(({ mode, band, newStalls }) => {
    const i = data.cases.findIndex(v => v.mode === mode),
      r = data.cases[i],
      f = r.focus;
    const precision = f.unit === '秒' ? 2 : 1;
    const u = n => fixed(n, precision) + ' ' + esc(f.unit);
    return [
      '<button type="button" data-view="' +
        i +
        '" aria-pressed="' +
        (q === r) +
        '">' +
        esc(r.tab) +
        '</button>',
      esc(f.label),
      u(f.after),
      band ? u(band.low) + ' – ' + u(band.high) : '—',
      !band
        ? '暂无多轮对照'
        : band.above
          ? '<span class="warn">建议复测</span>'
          : band.sameBuild
            ? '未超同版上限'
            : '未超前版上限',
      newStalls?.length ? '<span class="warn">' + newStalls.length + ' 处</span>' : band ? '无' : '—',
      r.proofSource === 'live' ? '本轮重验' : esc(r.proofDate?.slice(0, 10) || '—')
    ];
  });
  return (
    '<section class="panel" id="scan-summary"><div class="row"><h2>本轮五条路线</h2><span class="tag">候选各实跑 1 次</span></div><p class="sub">' +
    extent() +
    '点路线查看详情。范围来自 ' +
    esc(check.date) +
    ' 保存的候选各轮数据。每条路线只看一个主指标，各行覆盖有重叠。正常时钟、自动阅读和手机另测。</p>' +
    activityView() +
    (problem
      ? '<div class="screen care"><span class="route-alert"><strong>建议复测</strong>' +
        problem +
        '<span>建议单独复测这些路线。</span></span></div>'
      : '') +
    table(['路线', '主要指标', '本次', '历史范围', '对照结果', '新增长停顿', '画面核验日期'], rows) +
    '<p class="mini">如果某次操作在以往每轮都未超过 100 ms，这次却有单步超出，就标为新增长停顿。按操作个数计，启动和标题单列。历史范围只提示复测。</p>' +
    stallNotice(info?.newStalls) +
    '</section>'
  );
}
function checkRange() {
  const z = q.screening;
  if (!z) return '';
  const status = { above: '高于历史范围', inside: '在历史范围内', below: '低于历史范围' };
  const active = z.stages.filter(t => t.status === 'above');
  const counters = z.counters || [];
  const alerts = counters.filter(t => t.status === 'above');
  const readings = counters.map(t => [
    esc(t.label),
    ...[t.min, t.median, t.max, t.current].map(x => fixed(x, t.unit === '次' ? 0 : 2) + ' ' + esc(t.unit)),
    '<span class="' + (t.status === 'above' ? 'warn' : 'muted') + '">' + status[t.status] + '</span>'
  ]);

  const cells = z.stages.map(t => [
    esc(t.label),
    fmtTime(t.min),
    fmtTime(t.median),
    fmtTime(t.max),
    fmtTime(t.current),
    '<span class="' + (t.status === 'above' ? 'warn' : 'muted') + '">' + status[t.status] + '</span>'
  ]);
  return (
    '<section class="panel"><div class="row"><h2>与以往快测相比</h2><span class="tag">' +
    z.samples +
    ' 轮历史样本</span></div>' +
    '<div class="screen ' +
    (z.all.status === 'above' || z.above || alerts.length ? 'care' : '') +
    '">' +
    (z.all.status === 'above' ? '整轮用时高于历史范围，建议复测。' : '') +
    (z.above
      ? '建议复测　' + active.map(t => esc(t.label)).join('、') + ' 耗时超过以往最高值。'
      : '各阶段耗时均未超过以往最高值。') +
    (alerts.length ? ' 另有 ' + alerts.map(a => esc(a.label)).join('、') + ' 高于历史范围。' : '') +
    '</div>' +
    (data.scan ? '' : stallNotice(z.newStalls)) +
    '<p class="mini">本轮引擎用时 ' +
    fmtTime(z.all.current) +
    '，历史范围 ' +
    fmtTime(z.all.min) +
    ' 到 ' +
    fmtTime(z.all.max) +
    '。' +
    (z.sameBuild ? '参照同一构建。' : '参照先前的构建，路线与画面已核验。') +
    '电脑负载、缓存和后台加载都可能造成波动，可用双跑模式复测。</p>' +
    (readings.length
      ? '<details' +
        (alerts.length ? ' open' : '') +
        '><summary>检查尾部耗时、启动准备和内存</summary>' +
        table(['整轮指标', '历史最低', '历史中位', '历史最高', '本次', '比较'], readings) +
        '<p class="mini">以上取各轮单独计算的指标，再跨轮取中位数。页面顶部 P95 使用全部活跃步合并统计。</p></details>'
      : '') +
    '<details><summary>查看各阶段范围</summary>' +
    table(['阶段', '历史最低', '历史中位', '历史最高', '本次', '比较'], cells) +
    '</details></section>'
  );
}
function lead() {
  const a = q.before,
    b = q.after,
    p = q.paired;
  const span = p?.interval;
  const maybe = !p || !span || (span[0] <= 0 && span[1] >= 0);
  const n = p ? p.median : q.delta;
  const top = q.trace[1].hot[0],
    name = q.trace[1].actions[top.event].title;
  const caption = (p ? '配对中位数' : '对照历史中位数') + ' · ' + (n >= 0 ? '用时减少' : '用时增加');
  const status = span
    ? '用时变化区间 ' + pct(-span[1]) + ' 至 ' + pct(-span[0])
    : p
      ? '本次为单轮或少量对照'
      : '本次只测候选，基线取自历史';
  const label = p
    ? p.n + ' 组配对，' + p.positive + ' 组更快'
    : '候选 ' + q.samples[1] + ' 轮，历史基线 ' + q.samples[0] + ' 轮';
  const deep = q.mode !== 'quick';
  $('meta').textContent =
    b.responses / q.samples[1] +
    ' 次交互 · ' +
    b.steps.toLocaleString('zh-CN') +
    ' 次更新 · ' +
    fixed(q.simulationMs / 1000, 1) +
    ' 秒游戏时钟';
  $('lead').innerHTML =
    '<div class="grid">' +
    tile(
      caption,
      '<span class="' + (maybe ? 'warn' : n > 0 ? 'gain' : 'loss') + '">' + pct(Math.abs(n)) + '</span>',
      status
    ) +
    tile(
      '整轮引擎处理时间',
      fixed(b.time / 1000, 2) + '<small>秒</small>',
      '基线 ' + fixed(a.time / 1000, 2) + ' 秒 · ' + label
    ) +
    tile(
      '活跃步骤 P95',
      fixed(b.active.p95, 2) + '<small>ms</small>',
      '基线 ' + ms(a.active.p95, 2) + ' · 包含输入与重绘'
    ) +
    tile(
      '最慢的典型单步',
      fixed(top.median, 1) + '<small>ms</small>',
      name + ' · 第 ' + int(top.step) + ' 步'
    ) +
    '</div>' +
    '<div class="screen ' +
    (maybe ? 'care' : '') +
    '"><span><strong>' +
    esc(q.title) +
    '</strong>　' +
    (maybe
      ? p?.n >= 6
        ? '各轮波动覆盖了零，暂时无法确认稳定提速。'
        : '当前样本适合排查回退，暂不作稳定性结论。'
      : '') +
    (b.heldNew ? '每轮复用 ' + int(b.heldNew) + ' 次。' : '') +
    (q.proofDate ? '画面验证来自同一构建的' + (q.proofSource === 'local' ? '本机记录。' : '归档记录。') : '') +
    (q.mode === 'skip'
      ? '快进期间采样进度变化 ' + int(q.proofs.checks.skipChanges) + ' 次，取消后手动继续成功。'
      : '') +
    (deep ? '' : '单次回放实际约 ' + fixed(b.elapsed, 1) + ' 秒。') +
    '计时基于电脑离屏软件渲染，不能换算成手机帧率。</span></div>';
  $('comparison').innerHTML =
    (data.omitted?.length
      ? '<div class="screen care">本次未测量这些工作区改动。' +
        data.omitted.map(esc).join('、') +
        '。可改选 rapid 一起验证。</div>'
      : '') + checkRange();
  $('legend').innerHTML = legend(q);
}
function plot() {
  const maximum = Math.max(
    0.00001,
    ...q.groups.flatMap(g => [metricValue(g.before) || 0, metricValue(g.after) || 0])
  );
  const scale = x => Math.max(0, Math.min(100, (x * 100) / maximum)) + '%';
  const cols = metric === 'sentMiB' ? 'MiB' : metric === 'pressure' ? '比例' : '耗时';
  $('bars').innerHTML =
    '<div class="bars"><span>阶段</span><span>点击查看明细</span><span>' +
    cols +
    '</span><span>变化</span></div>' +
    q.groups
      .map((g, i) => {
        const a = metricValue(g.before),
          b = metricValue(g.after);
        const change =
          a == null || b == null || !a
            ? '—'
            : metric === 'pressure'
              ? delta(a - b, 'pp')
              : delta((1 - b / a) * 100);
        return (
          '<button type="button" class="bar" data-index="' +
          i +
          '" aria-pressed="' +
          (i === phase) +
          '" title="基线 ' +
          format(a) +
          ' · 候选 ' +
          format(b) +
          '"><span>' +
          esc(g.label) +
          '</span><span class="rails"><i style="width:' +
          scale(a) +
          ';background:var(--blue)"></i><i style="width:' +
          scale(b) +
          ';background:var(--mint)"></i></span><span>' +
          format(b) +
          '</span><span>' +
          change +
          '</span></button>'
        );
      })
      .join('');
  $('bars')
    .querySelectorAll('button')
    .forEach(
      btn =>
        (btn.onclick = () => {
          phase = +btn.dataset.index;
          $('bars')
            .querySelectorAll('button')
            .forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
          details();
          step = q.trace[1].actions.findIndex(e => e.group === q.groups[phase].id);
          eventDetail();
        })
    );
  $('note').innerHTML =
    metric === 'time'
      ? '时间列中 s 表示秒，ms 表示毫秒。各段取独立中位数。检查间隔的更新归入前一个操作。各阶段中位数相加可能与整轮中位数略有差异。'
      : metric === 'pressure'
        ? '变化单位 pp 表示百分点。连续超预算在每项操作边界重新统计。'
        : '所有时间以毫秒计，s 表示秒。活跃步只看发生输入或收到绘制区域的更新，最慢单步取实测最大值。';
  details();
}
function details() {
  const g = q.groups[phase],
    a = g.before,
    b = g.after,
    pressure = b.budgets[budget];
  const tip = b.stats.n < 100 ? '步骤少于 100 个，尾部数值可能等同单次最大值。' : '';
  const part = (k, v) => '<div><small>' + k + '</small><b>' + v + '</b></div>';
  $('phaseDetails').innerHTML =
    '<div class="row"><h2>' +
    esc(g.label) +
    '</h2><span class="tag">每轮 ' +
    b.actions +
    ' 次操作</span></div>' +
    '<div class="range">' +
    part('阶段总耗时', fmtTime(b.time)) +
    part('最慢单步', ms(b.stats.worst)) +
    part('超预算 / 总样本', int(pressure.over) + ' / ' + int(pressure.total)) +
    part('最长连续超预算', pressure.maxStreak + ' 步') +
    '</div><div class="rule"></div>' +
    '<div class="stats">' +
    stat('单步耗时', '基线', '候选') +
    stat('P50', ms(a.stats.p50, 2), ms(b.stats.p50, 2)) +
    stat('P95', ms(a.stats.p95, 2), ms(b.stats.p95, 2)) +
    stat('P99', ms(a.stats.p99, 2), ms(b.stats.p99, 2)) +
    stat('活跃步 P95', ms(a.active.p95), ms(b.active.p95)) +
    stat('大区刷新 P50', ms(a.large.p50), ms(b.large.p50)) +
    stat('提交量 MiB', fixed(a.sentMiB, 1), fixed(b.sentMiB, 1)) +
    '</div><p class="mini">' +
    tip +
    (g.paired?.interval
      ? '该阶段配对用时变化 ' +
        delta(g.paired.median) +
        '。95% 重采样区间为 ' +
        pct(-g.paired.interval[1]) +
        ' 至 ' +
        pct(-g.paired.interval[0]) +
        '。'
      : '') +
    '每轮 ' +
    int(b.steps) +
    ' 次更新。在 ' +
    int(q.samples[1]) +
    ' 轮中共记录到 ' +
    int(b.large.n) +
    ' 次抬手后的较大区域刷新，按引擎内耗时统计。多点拖动单独评估。</p>';
}
function costs() {
  const a = q.before,
    b = q.after;
  const names = {
    paint: ['绘制', '#86b0ff'],
    upload: ['提交纹理', '#58debe'],
    show: ['离屏显示', '#bb9df6'],
    timer: ['混音与定时器', '#ffd18e'],
    events: ['事件处理', '#ff9f9f'],
    rest: ['其他处理', '#63748f']
  };
  const bar = d =>
    '<div class="stack">' +
    Object.entries(names)
      .map(
        ([k, [name, col]]) =>
          '<i title="' +
          name +
          ' ' +
          pct((d.totals[k] / d.totals.us) * 100) +
          '" style="width:' +
          Math.max(0, (d.totals[k] / d.totals.us) * 100) +
          '%;background:' +
          col +
          '"></i>'
      )
      .join('') +
    '</div>';
  $('cost').innerHTML =
    '<h2>引擎各项耗时</h2><p class="sub">按阶段计时，合计包含等待图形驱动的时间。</p>' +
    bar(a) +
    bar(b) +
    '<div class="stats">' +
    stat('每轮中位数', '基线', '候选') +
    Object.entries(names)
      .map(([k, [name, col]]) => stat(dot(col, name), fmtTime(a.totals[k] / 1000), fmtTime(b.totals[k] / 1000)))
      .join('') +
    stat('无纹理提交的显示', int(a.unchanged) + ' 次', int(b.unchanged) + ' 次') +
    stat('进程 CPU 累计', fixed(a.cpu) + ' s', fixed(b.cpu) + ' s') +
    '</div><p class="mini">各项独立取中位数。离屏显示含交换缓冲区，CPU 累计包含多个线程。其他处理含脚本、资源读取和调度。</p>';
  const row = (k, f) => stat(k, f(a), f(b));
  $('tail').innerHTML =
    '<div class="row"><h2>卡顿压力</h2><span class="tag">单步预算 ' +
    ms(1000 / +budget) +
    '</span></div><p class="sub">按更新次数分析，包含没有新纹理的更新。</p><div class="stats">' +
    stat('指标', '基线', '候选') +
    row('超预算占比', d => pct(d.budgets[budget].rate)) +
    row('最长连续超预算', d => d.budgets[budget].maxStreak + ' 步') +
    row('P95', d => ms(d.stats.p95, 2)) +
    row('P99', d => ms(d.stats.p99, 2)) +
    row('最慢单步', d => ms(d.stats.worst)) +
    row('有提交的步 P95', d => ms(d.submitted.p95, 2)) +
    row('纹理提交量', d => fixed(d.sentMiB / 1024, 2) + ' GiB') +
    row('纹理调用', d => int(d.totals.calls) + ' 次') +
    row('RSS 峰值', d => int(d.peak) + ' MiB') +
    '</div><div class="rule"></div><p class="mini">超出预算代表这台电脑处理一次更新需要更长时间。游戏时钟固定每步前进 20 ms。真实设备的刷新率、合成与调度需要单独测量。</p>';
}
function eventDetail() {
  const left = q.trace[0].actions,
    right = q.trace[1].actions;
  const a = left[step],
    b = right[step];
  $('cursor').max = right.length;
  $('cursor').value = step + 1;
  $('eventTitle').textContent = '操作 ' + (step + 1) + ' / ' + right.length + '　' + b.title;
  const values = [...left, ...right].map(e => e.rss);
  const hi = Math.ceil((Math.max(...values) + 5) / 25) * 25,
    lo = Math.max(0, Math.floor((Math.min(...values) - 5) / 25) * 25);
  const sx = i => 42 + (456 * i) / Math.max(1, left.length - 1),
    sy = r => 168 - ((r - lo) * 149) / (hi - lo);
  const series = (items, color) =>
    '<polyline fill="none" stroke="' +
    color +
    '" stroke-width="2.5" stroke-linejoin="round" points="' +
    items.map((e, i) => sx(i) + ',' + sy(e.rss)).join(' ') +
    '"/><circle cx="' +
    sx(step) +
    '" cy="' +
    sy(items[step].rss) +
    '" r="4" fill="' +
    color +
    '" stroke="#0c1626" stroke-width="1.2"/>';
  const guides = [lo, (hi + lo) / 2, hi]
    .map(
      v =>
        '<text x="32" text-anchor="end" y="' +
        (sy(v) + 4) +
        '">' +
        int(v) +
        '</text><path d="M42 ' +
        sy(v) +
        ' H498" stroke="#344560"/>'
    )
    .join('');
  $('memory').innerHTML =
    '<p class="sub">进程常驻内存 RSS，单位 MiB。横轴依次为各次操作。</p>' +
    legend(q) +
    '<svg viewBox="0 0 510 185" class="chart" role="img" aria-label="基线和候选各操作后的内存对比">' +
    guides +
    '<path d="M' +
    sx(step) +
    ' 12 V176" stroke="#e5ecff" stroke-dasharray="3 4"/>' +
    series(left, '#8aafff') +
    series(right, '#57dfbf') +
    '</svg>';
  const row = (k, f) => stat(k, f(a), f(b));
  $('eventStats').innerHTML =
    '<h3>' +
    esc(b.title) +
    ' · ' +
    b.n +
    ' 步</h3><div class="stats">' +
    stat('操作明细', '基线', '候选') +
    row('处理时间', v => fmtTime(v.time)) +
    row('单步 P95', v => ms(v.stats.p95, 2)) +
    row('最慢单步中位数', v => ms(v.typicalMax)) +
    row('首个纹理变化', v => ms(v.response.p50)) +
    row('首个大区刷新', v => ms(v.large.p50)) +
    row('常驻内存 MiB', v => fixed(v.rss)) +
    row('匿名内存 MiB', v => fixed(v.anon)) +
    row('采样堆用量 MiB', v => (v.heap ? fixed(v.heap) : '—')) +
    '</div><div class="mini">响应按引擎内耗时取中位数。小范围光标更新可能早于正文。没有单一抬手或符合条件的变化时显示空值。</div>';
}
function pauses() {
  if (!q.interruptions?.length) return '';
  const rows = q.interruptions.map(t => {
    const span = t.paired?.interval;
    return [
      '<button class="jump" data-step="' + t.event + '">' + esc(t.label) + '</button>',
      t.hits[0] + ' / ' + q.samples[0],
      t.hits[1] + ' / ' + q.samples[1],
      ms(t.median[0], 2),
      ms(t.median[1], 2),
      ms(t.maxima[1], 2),
      delta(t.paired?.median),
      span ? pct(-span[1]) + ' 至 ' + pct(-span[0]) : '—'
    ];
  });
  return (
    '<div class="rule"></div><h3>哪些操作超过 100 毫秒</h3><p class="mini">列出标题就绪后，任一版本有过单步超过 100 毫秒的操作。每轮各取操作中最慢的一步，再比较各轮中位数。最后一列是配对变化的 95% 重采样区间，正数为变慢。</p>' +
    table(
      [
        '操作',
        '基线出现轮数',
        '候选出现轮数',
        '基线中位数',
        '候选中位数',
        '候选最大值',
        '配对变化',
        '变化区间'
      ],
      rows
    )
  );
}
function ioTimes(drill) {
  const rows = drill.points
    .filter(x => x.reads)
    .map(p => {
      const parts = p.reads;
      const n = Object.values(parts).reduce((s, x) => s + x.tiny, 0);
      const top = Object.keys(parts).sort((a, b) => parts[b].ms - parts[a].ms)[0];
      const tags = { unknown: '未分类', script: '脚本', image: '图片', media: '媒体', other: '其他' };
      const msOf = k => ms(parts[k].ms, 2);
      return [
        esc(p.label),
        tags[top],
        int(p.calls.read),
        int(n),
        msOf('script'),
        msOf('image'),
        msOf('media'),
        msOf('other'),
        msOf('unknown')
      ];
    });
  return rows.length
    ? '<div class="rule"></div><h3>主线程读取资源的时间</h3><p class="mini">下表只统计诊断轮在该步的实际读取调用。按资源流类型分组，每次 4 KiB 及以下记为小读取。目录索引等没有关联资源流的读取归入未分类。时间包含电脑上跨文件系统访问的影响。</p>' +
        table(['操作', '主要读取', '读取次数', '小读取次数', '脚本', '图片', '媒体', '其他', '未分类'], rows)
    : '';
}
function late() {
  if (!q.tails) return '';
  const cells = [];
  for (const [title, key] of [
    ['开场与标题', 'start'],
    ['标题后', 'play']
  ]) {
    q.tails.forEach((t, i) => {
      const h = t[key];
      cells.push([
        title + (i ? ' · 候选' : ' · 基线'),
        int(h.steps / q.samples[i]),
        ms(h.p99, 2),
        ms(h.medianMax, 2),
        ms(h.max, 2),
        ...h.over.map(n => fixed(n / q.samples[i], 1))
      ]);
    });
  }
  return (
    '<div class="rule"></div><h3>开场和进入游戏后的长停顿</h3>' +
    '<p class="mini">分界点为标题菜单就绪。最后三列是每轮超过对应门槛的平均更新次数，同一步可能超过多个门槛。全程结果保留开场。</p>' +
    table(
      ['时段', '每轮步数', 'P99', '每轮最慢步的中位数', '所有轮次最大值', '> 50 ms', '> 100 ms', '> 250 ms'],
      cells
    )
  );
}
function displayWait() {
  const report = data.display;
  if (!report || q.mode !== 'quick' || q.ids[1] !== 'combined') return '';
  const { modes, natural } = report;
  const intervals = natural.flatMap((group, i) =>
    group.map((entry, r) => [
      (i ? '候选 ' : '基线 ') + (r + 1),
      int(entry.n),
      fmtTime(entry.total / 1000),
      ms(entry.worst / 1000, 2),
      int(entry.over),
      int(entry.position)
    ])
  );
  const raw = modes.flatMap(m =>
    m.runs.map((v, j) => {
      const [step, total, drain, clear, bg, draw, finish, proc, thread] = v.worst;
      return [
        (m.sync ? '强制等待 ' : '默认 ') + (j + 1),
        int(step),
        ms(total / 1000, 2),
        ms(clear / 1000, 2),
        ms(draw / 1000, 2),
        ms((drain + finish) / 1000, 2),
        ms(thread / 1000, 2),
        ms(proc / 1000, 2)
      ];
    })
  );
  return (
    '<section class="panel"><div class="row"><h2>开场的等待发生在哪儿</h2><span class="tag">补充实验 · 各 3 轮</span></div>' +
    '<p class="sub">先用正常时钟记录第一次抬手前连续两次离屏交换完成的间隔。首个画面之前的准备时间不在间隔中。它衡量的是提交节奏，并不反映手机面板的显示时间。</p>' +
    table(
      ['正常时钟', '间隔数', '覆盖时间', '最长间隔', '超过 100 ms', '最长间隔结束于第几次交换'],
      intervals
    ) +
    '<details><summary>展开加速回放和强制等待对照</summary><p class="mini">同一候选、同一条受控的开场路线。额外诊断程序用 glFinish 让提交线程在绘制前后分别等图形命令执行完。两种设置都核对了标题、读档菜单和恢复后的检查点。这些试验与功能校验共用一台电脑，独立于计时对照。</p>' +
    table(
      ['诊断方式', '最慢绘制中位数', '整段绘制累计中位数'],
      modes.map(m => [m.sync ? '强制等待' : '默认', ms(m.peak / 1000, 2), fmtTime(m.total / 1000)])
    ) +
    table(
      ['最慢调用', '更新序号', '总耗时', '清屏段', '绘制纹理', '强制等待', '提交线程 CPU', '进程 CPU'],
      raw
    ) +
    '<p class="mini">进程 CPU 是各线程累计值，可能高于实际经过的时间。清屏段最慢只说明等待集中在那里，其他线程还可能在执行更早提交的工作。强制等待改变了工作分布，最长调用变短，但累计绘制时间增加。正式候选保留原有提交方式。</p></details></section>'
  );
}
function launch() {
  const x = data.opening;
  if (!x || q.mode !== 'quick' || q.ids[1] !== 'combined') return '';
  const names = {
    state: '准备与窗口状态',
    video: '全屏视频路径',
    draw: '绘制和背景',
    overlay: '叠加和回调',
    flush: '提交绘制命令',
    probe: '测试输入与读回检查',
    present: '交换缓冲区'
  };
  const rows = [];
  for (const [who, k] of [
    ['基线', 'before'],
    ['候选', 'after']
  ]) {
    x[k].worst.forEach((v, i) => {
      const top = Math.max(...v.slice(3));
      rows.push([
        who + ' ' + (i + 1),
        int(v[0]),
        ms(v[2] / 1000, 2),
        names[x.columns[v.slice(3).indexOf(top)]],
        ...v.slice(3).map(n => ms(n / 1000, 2))
      ]);
    });
  }
  return (
    '<section class="panel"><div class="row"><h2>开场显示调用拆解</h2><span class="tag">额外诊断 · 排除在计时之外</span></div>' +
    '<p class="sub">每轮在进入标题前的 ' +
    int(x.before.steps) +
    ' 步中，选择用时最长的显示调用。两侧都重新验证了标题、读档页和恢复的画面。</p>' +
    table(['诊断轮', '更新序号', '显示用时', '主要位置', ...x.columns.map(k => names[k])], rows) +
    '<p class="mini">这七项按单调时钟划分，包含等待。一次调用的主要耗时位置不等于卡顿的根因。诊断轮与上面的计时轮独立，峰值不必相同。</p></section>'
  );
}
function readBreakdown(sample) {
  const rows = sample.hot.map(x => {
    const v = x.readPath.total;
    return [
      esc(x.label),
      int(v[0]),
      int(v[0] - v[3]),
      int(v[3] - v[6]),
      int(v[6]),
      int(v[7]),
      fixed(v[8] / 1048576, 2) + ' MiB',
      ms(v[10] / 1e6, 2)
    ];
  });
  const lead = sample.hot[0];
  const labels = {
    png: 'PNG',
    tlg: 'TLG',
    part: '复合图内的资源',
    media: '音视频',
    script: '脚本',
    other: '其他资源'
  };
  const kinds = Object.entries(lead.readPath.kinds)
    .sort((a, b) => b[1][10] - a[1][10])
    .map(([k, v]) => [
      labels[k],
      int(v[0]),
      int(v[6]),
      int(v[7]),
      fixed(v[8] / 1024, 1) + ' KiB',
      ms(v[10] / 1e6, 2)
    ]);
  return (
    '<h3>有多少读取真正走到了文件接口</h3>' +
    '<p class="mini">单独回放并追踪主线程每次流读取及其同步辅助线程。前三种去向按是否请求数据源、是否触发文件读取互斥分类。一次流读取可能分成多次 pread。操作系统仍可从页缓存返回数据。</p>' +
    table(
      [
        '操作',
        '流读取',
        '未请求数据源',
        '取源但未读文件',
        '触发文件读取',
        'pread 次数',
        '返回字节',
        '触发读取的耗时'
      ],
      rows
    ) +
    '<details><summary>' +
    esc(lead.label) +
    ' · 第 ' +
    int(lead.step) +
    ' 步的资源类型</summary>' +
    table(['资源类型', '流读取', '触发文件读取', 'pread 次数', '返回字节', '触发读取的耗时'], kinds) +
    '<p class="mini">只计算经上述流访问文件的调用。耗时从发起流读取到返回，包含等待和处理。' +
    (sample.io.differences
      ? '两次跟踪在异步开场有 ' + int(sample.io.differences) + ' 个步骤的读取数不同。'
      : '两次跟踪的逐步读取数一致。') +
    '表中慢步骤的读取数均一致。诊断计时未计入正式结果。</p></details>'
  );
}
function dispatchDetails() {
  const sample = data.diagnostics?.dispatch[q.mode];
  if (!sample || q.ids[1] !== 'rapid') return '';
  const order = [
    ['loader', '加载与解码'],
    ['scripting', '脚本与调用'],
    ['objects', '对象与属性'],
    ['stream', '资源流'],
    ['memory', '位图内存'],
    ['layer', '图层合成'],
    ['display', '显示'],
    ['rest', '其余']
  ];
  const rows = sample.hot.map(x => [
    '<button class="jump" data-step="' + x.event + '">' + esc(x.label) + '</button>',
    int(x.step),
    ms(x.medianMs, 2),
    ...order.map(([key]) => pct(x.share[key]))
  ]);
  return (
    '<details id="dispatch-check"><summary>这些慢步骤的时间花在哪里</summary>' +
    '<p class="sub">先从六轮正式计时选出每个操作最慢的固定步骤，按用时中位数排序。' +
    (q.mode === 'quick' ? '列出标题后最慢的四处。' : '只看九次读档恢复中最慢的三处。') +
    '耗时列来自正式计时，右侧占比来自一次另加计时点的本轮优化版回放。</p>' +
    table(['操作', '更新序号', '正式计时', ...order.map(([, label]) => label)], rows) +
    '<p class="mini">额外回放的 ' +
    int(sample.steps) +
    ' 步与 ' +
    int(sample.matches) +
    ' 处画面已核对。按主线程当前最内层调用划分，包含等待。每次计时也有开销，频繁的属性查找尤其容易偏高。只用来选择排查方向。</p>' +
    readBreakdown(sample) +
    '</details>'
  );
}
function spikes() {
  const list = q.trace[1].hot.slice(0, 5).map((h, i) => {
    const e = q.trace[1].actions[h.event],
      a = q.trace[0].actions[h.event];
    const times = [...h.parts, Math.max(0, h.median - h.parts.reduce((s, v) => s + v, 0))];
    const dominant = ['绘制', '纹理提交', '离屏显示', '定时器和混音', '事件', '其他处理'][
      times.indexOf(Math.max(...times))
    ];
    return [
      '<button class="jump" data-step="' + h.event + '">' + esc(e.title) + '</button>',
      int(h.step),
      ms(h.median, 2),
      ms(h.max, 2),
      dominant,
      ms(e.stats.p95, 2)
    ];
  });
  $('spikes').innerHTML =
    '<div class="rule"></div><h3>最值得排查的五个步骤</h3><p class="mini">按同一位置的候选耗时中位数排序，点击操作名定位。主要阶段按该步各项计时估算。</p>' +
    table(['操作', '更新序号', '典型耗时', '最大值', '主要阶段', '所在操作 P95'], list) +
    late() +
    dispatchDetails() +
    pauses();
  $('spikes')
    .querySelectorAll('button')
    .forEach(
      b =>
        (b.onclick = () => {
          step = +b.dataset.step;
          eventDetail();
        })
    );
}
function wallFor(item) {
  if (item.ids[1] === 'swap') return data.displayWall || data.wall;
  if (item.ids[1] === 'rapid' && item.ids[0] === 'combined') return data.previousWall;
  return item.ids[1] === 'combined' ? data.combinedWall || data.wall : data.wall;
}
// Aggregate active deadlines after the title. A different denominator is
// intentional here: the per-route charts below also include startup and idle.
function workload() {
  if (q.ids[1] === 'swap') return data.study?.display;
  if (q.ids[1] === 'ranges') return data.study?.ranges;
  return q.ids[1] === 'portable' ? data.study?.portable : data.study;
}
function activityView() {
  const entry = workload()?.activity || data.scan?.activity;
  if (!entry) return '';
  const base = data.scan?.baseline;
  const ref = (metric, n, suffix) => {
    if (!base) return '';
    const prior = base.values[metric],
      now = entry[metric];
    const change =
      metric === 'over100' ? delta(prior - now, ' 次') : prior > 0 ? delta(100 * (1 - now / prior)) : '';
    return (
      '<small data-reference="' + metric + '">基线 ' + fixed(prior, n) + suffix + '　' + change + '</small>'
    );
  };
  const totals = data.scan
    ? '<div class="scan-totals">' +
      [
        ['引擎处理合计', fixed(entry.seconds, 2) + ' 秒', ref('seconds', 2, ' 秒')],
        ['进程 CPU 合计', fixed(entry.cpu) + ' 秒', ref('cpu', 1, ' 秒')],
        ['最高 RSS', fixed(entry.peakMiB) + ' MiB', ref('peakMiB', 1, ' MiB')],
        ['标题后超过 100 ms', int(entry.over100) + ' 次', ref('over100', 1, ' 次')]
      ]
        .map(([name, val, note]) => '<div>' + txt(name, val) + note + '</div>')
        .join('') +
      '</div>' +
      (base
        ? '<p class="mini" id="scan-reference">本次巡检只跑候选。参照值取自 ' +
          esc(base.date) +
          ' 的 ' +
          int(base.n) +
          ' 组历史基线。各组先合并五条路线，内存取最高值。比较中位数时不作配对。</p>'
        : '')
    : '';
  const options = Array.from($('budget').options)
    .map(
      o =>
        '<option value="' +
        o.value +
        '"' +
        (o.value === budget ? ' selected' : '') +
        '>' +
        o.value +
        ' Hz · ' +
        esc(o.textContent) +
        '</option>'
    )
    .join('');
  return (
    totals +
    '<div class="deadline"><div class="row"><label for="active-hz">标题后活跃步骤超时占比</label><select id="active-hz">' +
    options +
    '</select></div>' +
    '<div id="active-share" aria-live="polite"></div>' +
    '<p class="mini">只统计标题之后有输入或收到画面更新的步骤。按步数汇总五条路线，' +
    (data.study ? '显示每组占比的中位数和实际次数范围。' : '每条路线各计一次。') +
    '超时按所选更新预算计算，不能直接推算设备帧率。</p></div>'
  );
}
function showActivity() {
  const slot = $('active-share');
  if (!slot) return;
  const select = $('active-hz');
  select.value = budget;
  select.onchange = () => {
    $('budget').value = select.value;
    $('budget').dispatchEvent(new Event('change'));
  };
  const band = arr =>
    Math.min(...arr) === Math.max(...arr) ? int(arr[0]) : int(Math.min(...arr)) + '～' + int(Math.max(...arr));
  const ratio = (label, rate, late, count) =>
    '<div><span>' +
    label +
    '</span><b>' +
    fixed(rate, 2) +
    '%</b><small>' +
    band(late) +
    ' / ' +
    band(count) +
    ' 步</small></div>';
  const z = workload()?.activity;
  if (z) {
    const names = {
      a: 'SANA 0.1.26',
      b: '上轮优化版',
      c: '本轮优化版',
      d: '共用四项',
      e: '再加图片缓存',
      f: '四项与局部绘制'
    };
    slot.innerHTML = Object.keys(z.steps)
      .map(k =>
        ratio(
          names[k],
          z.rates[budget].median[k],
          z.late[k].map(v => v[budget]),
          z.steps[k]
        )
      )
      .join('');
  } else {
    const fresh = data.scan.activity;
    const ref = data.scan.baseline;
    slot.innerHTML =
      (ref ? ratio('历史基线', ref.rates[budget], ref.late[budget], ref.steps) : '') +
      ratio('本次巡检', fresh.rates[budget], [fresh.late[budget]], [fresh.active]);
  }
}
function cacheDetail(info, route) {
  const line = (k, v) => '<div>' + txt(k, v) + '</div>';
  const size = n => fixed(n / 1048576, 2) + ' MiB';
  return (
    '<div id="cache-proof"><h3>只读图片复用核对</h3><div class="scan-totals">' +
    line('五路线命中次数', int(info.hits) + ' / ' + int(info.requests)) +
    line('核对字节量', size(info.reused)) +
    line('缓存内容峰值', size(info.peak)) +
    line('本路线命中', int(route.hits) + ' / ' + int(route.requests)) +
    '</div><p class="mini">只在独立校验中逐次读取原始数据，比对命中的全部字节。分母仅为 1 KiB～4 MiB 的合格请求。读入量包含并发分段，不能换算成磁盘耗时。每条路线重新启动，图片数据最多保留 16 MiB，另有少量管理开销。</p></div>'
  );
}
function displayDetail(info, route) {
  const line = (k, v) => '<div>' + txt(k, v) + '</div>';
  const saved = x => fixed(100 * (1 - x.drawArea / x.totalArea), 1) + '%';
  const rotations = Object.entries(info.rotations)
    .map(
      ([key, rot]) =>
        '<li>' +
        int(+key.slice(-1)) +
        ' 个缓冲区　' +
        rot.width +
        ' × ' +
        rot.height +
        '　逐帧核对 ' +
        int(rot.verified) +
        ' 次，裁剪后少覆盖 ' +
        saved(rot) +
        '</li>'
    )
    .join('');
  return (
    '<div id="swap-proof"><h3>换帧与局部绘制核对</h3><div class="scan-totals">' +
    line('五路线换帧次数', int(info.shows)) +
    line('逐帧对照完整绘制', int(info.verified)) +
    line('裁剪后少覆盖', saved(info)) +
    line('本路线逐帧核对', int(route.verified) + ' / ' + int(route.shows)) +
    '</div><p class="mini">保留基线的换帧顺序。开场后逐步核对，开场内按次序核对。基线自身跳过的 ' +
    int(info.repeats) +
    ' 次重复画面不计入换帧。五条路线中 ' +
    int(info.clipped) +
    ' 帧只更新部分区域，' +
    int(info.empty) +
    ' 帧没有变化，' +
    int(info.full) +
    ' 帧整幅绘制。另有 ' +
    int(info.fallback) +
    ' 帧直接沿用原绘制。面积根据裁剪框计算，不能换算成耗电量或显存带宽。</p>' +
    '<details><summary>快测路线的三组屏幕尺寸检查</summary><ul>' +
    rotations +
    '</ul><p class="mini">用独立的离屏缓冲区轮换显示同一批画面，保留原有的线性过滤。以上查像素的过程全部排除在计时之外。没有连接手机。</p></details></div>'
  );
}
function suite() {
  if (!workload()) return '';
  const display = q.ids[1] === 'swap';
  const shared = q.ids[1] === 'portable';
  const cache = q.ids[1] === 'ranges';
  const t = workload().totals,
    s = data.study.summary;
  const arms = display ? ['a', 'f'] : cache ? ['c', 'e'] : shared ? ['a', 'd'] : ['a', 'b', 'c'];
  const current = arms[arms.length - 1];
  const captions = { a: '0.1.26', b: '上轮', c: '本轮', d: '共用四项', e: '加缓存', f: '局部绘制' };
  const labels = {
    a: 'SANA 0.1.26',
    b: '上轮优化版',
    c: '本轮优化版',
    d: '共用四项',
    e: '再加图片缓存',
    f: '四项与局部绘制'
  };
  const chips = [
    int(s.images) + ' 处关键画面',
    ...(display
      ? ['换帧顺序一致', '原图片缓存', '原脚本与 PNG 解码']
      : shared
        ? ['原绘制与纹理上传', '原图片缓存', '原脚本与 PNG 解码']
        : [int(s.holds) + ' 帧复用', int(s.verified) + ' 帧绘制对照', int(s.clips) + ' 帧局部重绘'])
  ];
  const orderText =
    shared || cache || display
      ? '两版各跑六轮，双方各三次先运行。参照版在同一批次重测，不能与其它批次按轮配对。'
      : '每条路线仅计一次校验。' +
        data.study.plan.order
          .map(order =>
            order
              .split('')
              .map(k => captions[k])
              .join(' → ')
          )
          .join('　/　') +
        '。';
  const base = cache ? 'c' : q.ids[0] === 'original' ? 'a' : 'b';
  const row = (label, item, unit, places) => {
    const max = Math.max(...Object.values(item.median), 1);
    const values = arms.map(k => {
      const width = ((100 * item.median[k]) / max).toFixed(2);
      const state = k === current ? 'current' : k === base ? 'reference' : 'other';
      return (
        '<div class="sample ' +
        state +
        '" data-arm="' +
        captions[k] +
        '">' +
        fixed(item.median[k], places) +
        unit +
        '<span class="track" aria-hidden="true"><i style="width:' +
        width +
        '%"></i></span></div>'
      );
    });
    return [label, ...values, delta(item.pairs[base]?.median)];
  };
  const duration = t.seconds.pairs[base];
  const open = $('three-hosts')?.open ?? q.mode === 'quick';

  return (
    '<details class="panel' +
    (shared || cache || display ? ' shared' : '') +
    '" id="three-hosts"' +
    (open ? ' open' : '') +
    '><summary>五条路线合计　' +
    fixed(t.seconds.median[current], 1) +
    ' 秒 · 相对' +
    captions[base] +
    ' ' +
    delta(duration.median) +
    '</summary><p class="sub">' +
    (display
      ? '<b>完整换帧实验。</b> 在共用四项之上，按纹理变化缩小重画区域。基线和候选在本机离屏对照，安卓端仅完成实验库构建。'
      : cache
        ? '<b>额外缓存实验。</b> 在本轮优化版上复用相同图片的只读数据段。存档与脚本保持原读取方式。观察恢复时的慢步骤，同时检查新增内存。'
        : shared
          ? '<b>电脑离屏对照。</b> 仅启用图片预读、位图填充、位图池查找和 TLG5 解码四项变更。与 arm64 实验库共用这些改动。尚无该库的手机实测。'
          : '') +
    int(s.inputs) +
    ' 次交互，' +
    int(s.steps) +
    ' 步。每条路线独立启动，包含各自的开场和读档。合计用来比较固定工作量，不能推算通关用时。</p>' +
    table(
      ['同一组工作量', ...arms.map(k => labels[k]), '相对' + captions[base]],
      [
        row('引擎处理合计', t.seconds, ' 秒', 2),
        row('进程 CPU 合计', t.cpu, ' 秒', 1),
        row('各进程最高 RSS', t.peakMiB, ' MiB', 1),
        row('标题后超过 100 ms', t.over100, ' 次', 1)
      ]
    ) +
    '<p class="mini">每组按相同轮号累加五条路线，内存取最高值。各列取六组中位数，条长按行比较，变化按组内配对计算。' +
    '引擎时间相对' +
    captions[base] +
    '的 95% 重采样区间为 ' +
    pct(-duration.interval[1]) +
    ' 至 ' +
    pct(-duration.interval[0]) +
    '。CPU 秒累计所有工作线程。</p>' +
    activityView() +
    (cache ? cacheDetail(workload().cache, q.proofs.cache) : '') +
    (display ? displayDetail(workload().display, q.proofs.display) : '') +
    '<div class="chiprow">' +
    chips.map(x => '<span class="tag">' + x + '</span>').join('') +
    '</div><p class="mini">' +
    orderText +
    '</p></details>'
  );
}
function bufferEvidence() {
  const proof = data.diagnostics?.buffers;
  if (!proof || q.ids[1] !== 'rapid') return '';
  const rows = [
    ['五路线合计', proof.total],
    ['当前路线', proof.routes[q.mode]]
  ].flatMap(([label, part]) =>
    [2, 3, 4].map(n => {
      const r = part.rings[n];
      return [
        label,
        n + ' 个',
        int(part.frames),
        int(r.full),
        int(part.frames - r.full - r.skip),
        int(r.skip),
        pct(100 * (1 - r.pixels / part.fullPixels))
      ];
    })
  );
  return (
    '<details id="buffer-check"><summary>如果轮换使用两到四块缓冲区</summary>' +
    '<p class="sub">另用本机回放读出的整幅 RGBA 做内存模拟。假设每次都继续交换，依次取回两帧、三帧或四帧前的缓冲区。合并它离开后所有画面变化，修补后逐字节对照当前画面，三组全部相同。</p>' +
    table(['范围', '缓冲区', '逐帧核对', '整幅修补', '局部修补', '无需改写', '少覆盖的面积'], rows) +
    '<p class="mini">按 2,400 × 1,080 全表面计算。开场、未确认和不适合裁剪的画面都整幅修补，与只统计可裁剪画面的口径不同。面积节省不等于速度提升。这里没有连接手机，也没有用模拟结果替代设备返回的缓冲区年龄。</p></details>'
  );
}
function codecTiming() {
  const speed = data.diagnostics?.codecs;
  if (!speed || q.ids[1] !== 'rapid') return '';
  const labels = {
    all: '全部',
    PNG: 'PNG',
    pngActive: '进入新路径的 PNG',
    pngOther: '保留原路径的 PNG',
    TLG: 'TLG'
  };
  const rows = Object.entries(labels).map(([key, label]) => {
    const r = speed[key];
    return [
      label,
      int(r.entries),
      fixed(r.base.seconds, 3) + ' 秒',
      fixed(r.candidate.seconds, 3) + ' 秒',
      delta(r.change),
      ms(r.base.p95, 2),
      ms(r.candidate.p95, 2),
      int(r.faster)
    ];
  });
  return (
    '<details id="codec-time"><summary>读入内存后，整套图片解码花了多久</summary>' +
    '<p class="sub">同一进程，每个条目先完整读一次。两条路径共用输入和预读方式，预热后原有与本轮各测 6 次，双方各 3 次先运行。每对都比较完整像素和元数据，使用常规的 32 位通道顺序。</p>' +
    table(['范围', '条目', '原有合计', '本轮合计', '变化', '原有 P95', '本轮 P95', '更快的条目'], rows) +
    '<p class="mini">合计先按轮号相加，展示六次中位数。P95 和更快的条目数按各条目的耗时中位数计算，小幅差别可能来自噪声。PNG 分项包含在 PNG 总数内。分组依据另一次完整解码核验。这里不含从磁盘取图、场景合成和显示，也不计入上方五条路线。</p></details>'
  );
}
function codecEvidence() {
  const inv = data.diagnostics?.inventory;
  if (!inv || q.ids[1] !== 'rapid') return '';
  const rows = ['PNG', 'TLG'].map(k => {
    const g = inv.groups[k];
    return [
      k,
      int(g.entries),
      int(g.matched),
      pct((100 * g.matched) / g.entries),
      pct((100 * g.fastPixels) / g.pixels),
      int(g.units) + (k === 'PNG' ? ' 行' : ' 个平面')
    ];
  });
  return (
    '<details id="codec-inventory"><summary>五条路线之外，' +
    int(inv.entries) +
    ' 个图片条目的解码核对</summary>' +
    '<p class="sub">逐项读入已有素材清单中识别为 PNG 或 TLG 的条目。对两种 32 位通道顺序分别比较原路径和本轮路径的尺寸、整幅像素和元数据，均一致。每个条目只统计一次。</p>' +
    table(['格式', '核对条目', '进入新解码', '条目占比', '按像素占比', '新解码核对量'], rows) +
    '<p class="mini">PNG 只在尺寸和格式合适时使用新解码，TLG 统计使用新解压的 TLG5 平面。其余仍走既有实现。清单可能有不同版本、重复或运行时未使用的条目。没有展开复合容器或枚举所有剧情分支，条目覆盖率不能推算运行提速。</p></details>'
  );
}
function drawEvidence(a) {
  if (!a?.draws) return '';
  const d = a.draws;
  const codec = a.decoders;
  return (
    '<p class="mini">本路线另对照了 ' +
    int(a.verifiedDraws) +
    ' 帧原始与优化绘制的整屏 RGBA，像素逐字节一致。' +
    '其中 ' +
    int(d.clipped) +
    ' 帧只重绘了变化区域。按裁剪矩形与整屏面积计算，这些优化帧的处理范围缩小 ' +
    pct(100 * (1 - d.pixels / d.fullPixels)) +
    '。这是覆盖面积，不能换算成 GPU 提速。' +
    (codec
      ? '解码器核对了 ' +
        int(codec.pngRows) +
        ' 行 PNG 和 ' +
        int(codec.tlgPlanes) +
        ' 个 TLG5 压缩平面，包含解码后的历史缓冲区。'
      : '') +
    '</p>'
  );
}
function wallSpans(w) {
  if (!w.spans) return '';
  const rows = [
    ['all', '全部操作'],
    ['menu', '菜单往返'],
    ['text', '对白']
  ].map(([key, label]) => {
    const [a, b] = w.spans.map(row => row[key]);
    return [
      label,
      ms(a.readyUs.p50, 2),
      ms(b.readyUs.p50, 2),
      ms(a.afterReadyUs.p50, 2),
      ms(b.afterReadyUs.p50, 2),
      b.paces[0] === b.paces[1] ? int(b.paces[0]) : b.paces.map(int).join('～')
    ];
  });
  return (
    '<details><summary>从抬手到纹理提交，再到画面交换</summary><p class="sub">两段分别取中位数。第一段包含前面帧的等待，第二段包含当前帧的测试节拍。各自中位数相加不一定等于总延时中位数。</p>' +
    table(['操作', '基线到提交', '本轮到提交', '基线提交后', '本轮提交后', '本轮等待次数'], rows) +
    '<p class="mini">离屏程序每次交换或复用前都保留原有 8 ms 等待。没有扣除假定的等待，也没有用这项测试推算真机响应。</p></details>'
  );
}
function responseDetails(w, variation) {
  const sample = data.diagnostics?.response;
  if (!sample || w.ids[1] !== 'rapid') return '';
  const first = w.ids[0] === 'original' ? 'a' : 'b';
  const label = {
    save: '打开存档',
    load: '打开读档',
    option: '打开设置',
    saveBack: '存档返回',
    loadBack: '读档返回',
    optionBack: '设置返回',
    text: '对白'
  };
  const stages = ['输入与节拍', '绘制前', '合成', '纹理提交', '提交后'];
  const groups = [
    ['all', '全部'],
    ['story', '对白'],
    ['menu', '打开菜单'],
    ['back', '菜单返回']
  ];
  const summary = groups.map(([k, name]) => {
    const cluster = sample.tails[k];
    return [
      name,
      ms(w.before.windows[k].large.p95, 2),
      ms(w.after.windows[k].large.p95, 2),
      ms(cluster[first].totalMs, 2),
      ms(cluster.c.totalMs, 2),
      variation(sample.headline[first].changes[k].p95)
    ];
  });
  const tailRows = groups.flatMap(([k, name]) =>
    [first, 'c'].map(key => {
      const point = sample.tails[k][key];
      return [
        name + ' · ' + (key === 'c' ? '本轮' : '基线'),
        label[point.name],
        point.trial + ' / ' + point.event,
        ms(point.totalMs, 2),
        ...point.stagesMs.map(t => ms(t, 3)),
        int(point.paces)
      ];
    })
  );
  const pointRows = sample.actions.flatMap(item =>
    [first, 'c'].map(key => {
      const x = item.versions[key];
      return [
        item.id + ' · ' + label[item.name],
        key === 'c' ? '本轮' : '基线',
        ms(x.medianMs, 2),
        ...x.stagesMs.map(t => ms(t, 3)),
        int(x.pixelsSent)
      ];
    })
  );
  return (
    '<details id="response-study"><summary>另跑六组，菜单返回的等待能否重现</summary>' +
    '<p class="sub">同一套程序、时钟和操作顺序。三版各补测 120 次抬手，单独计算 P95。表中变化只比较复测的两列。</p>' +
    table(['分类', '原测基线', '原测本轮', '复测基线', '复测本轮', '复测变化'], summary) +
    '<h3>落在复测 P95 的那一次操作</h3>' +
    '<p class="mini">各版从快到慢排列，找出恰好处于 P95 的操作。两版可能落在不同操作或不同轮次，每行的五段来自同一次抬手。不能把两行各阶段相减当成单个操作的变化。</p>' +
    table(['分类', '操作', '轮次 / 次序', '总等待', ...stages, '等待次数'], tailRows) +
    '<p class="mini">第一段包含注入抬手的那幅图在交换前的 8 ms 等待。绘制前从这段等待结束算到首次较大更新开始合成，包含中间帧。纹理提交截至主线程发送完毕。提交后包含当前帧等待和离屏交换。</p>' +
    '<details><summary>按相同操作逐项比较</summary><p class="mini">每项各六次。分别取各段和总等待的中位数，各段加起来可能与总等待不同。</p>' +
    table(['次序与操作', '版本', '总等待', ...stages, '提交像素'], pointRows) +
    '</details></details>'
  );
}
function live() {
  const w = wallFor(q);
  if (!w || w.ids[1] !== q.ids[1]) {
    $('wall').innerHTML = '';
    return;
  }
  function variation(t) {
    if (!t) return '—';
    const span = t.interval;
    const value = ms(t.change, 2);
    return span
      ? '<span class="' +
          (span[1] < 0 ? 'gain' : span[0] > 0 ? 'loss' : 'muted') +
          '">' +
          value +
          '</span><br><small>' +
          fixed(span[0], 1) +
          ' 至 ' +
          fixed(span[1], 1) +
          ' ms</small>'
      : value;
  }
  const row = (label, key) => {
    const a = w.before.windows[key],
      b = w.after.windows[key];
    return [
      label,
      ms(a.large.p50),
      ms(b.large.p50),
      variation(w.responseChanges?.[key]?.p50),
      ms(a.large.p95),
      ms(b.large.p95),
      variation(w.responseChanges?.[key]?.p95),
      a.large.n + ' / ' + a.n,
      b.large.n + ' / ' + b.n
    ];
  };
  $('wall').innerHTML =
    '<section class="panel"><div class="row"><h2>独立复核 · 正常时钟下的操作响应</h2><span class="tag">' +
    w.order.length +
    ' 组真实时间回放</span></div><p class="sub">' +
    side[w.ids[0]] +
    ' 和 ' +
    side[w.ids[1]] +
    '。测量抬手到首次较大纹理更新完成离屏交换的间隔。使用原有离屏驱动的输入延时，不含实体触屏和面板显示。</p>' +
    table(
      ['操作', '基线 P50', '候选 P50', 'P50 变化', '基线 P95', '候选 P95', 'P95 变化', '基线命中', '候选命中'],
      [row('全部', 'all'), row('正文', 'story'), row('打开菜单', 'menu'), row('菜单返回', 'back')]
    ) +
    '<p class="mini">变化为候选减基线。正数表示等待更久。' +
    (w.order.length >= 6
      ? '下排为按整轮配对重采样 4,000 次的中间 95% 区间。区间跨零时无法确认方向。'
      : '样本不足 6 组，仅展示差值。') +
    '遇到缺失的响应则不计算该类差值。</p><div class="mini">进程 CPU 累计中位数从 ' +
    fixed(w.before.median.cpu) +
    ' 秒到 ' +
    fixed(w.after.median.cpu) +
    ' 秒，配对变化 ' +
    delta(w.cpu?.median) +
    '。包含脚本规定的停留后，流程实际历时从 ' +
    fixed(w.before.median.elapsed) +
    ' 秒到 ' +
    fixed(w.after.median.elapsed) +
    ' 秒。样本较少的分类以实测范围为参考。</div>' +
    wallSpans(w) +
    responseDetails(w, variation) +
    '</section>';
}
function verify() {
  const p = q.proofs;
  const rows = q.before.values.map((t, i) => [
    i + 1,
    q.order?.[i] === 'BA' ? '先候选' : '先基线',
    fmtTime(t),
    fmtTime(q.after.values[i]),
    delta(q.paired?.each[i])
  ]);
  const proof = p
    ? '<div class="chiprow">' +
      [
        '操作结束时进度对齐',
        p.matches + ' 个画面校验点一致',
        '重绘区域序列一致',
        ...(p.releases ? [int(p.releases.reduce((n, entry) => n + entry[1], 0)) + ' 次抬手时序一致'] : []),
        ...(p.audit ? [p.audit.retained + ' 次复用逐帧一致'] : [])
      ]
        .map(s => '<span class="tag">' + s + '</span>')
        .join('') +
      '</div><p class="mini">回放使用独立的功能校验轮次，时间统计不含画面回读。' +
      (q.proofDate ? '本次复用 ' + esc(q.proofDate) + ' 的同构建验证结果。' : '') +
      (p.controlAudit ? '对照侧 ' + int(p.controlAudit.retained) + ' 个复用点也已通过独立核验。' : '') +
      (p.audit
        ? '另将 ' +
          p.audit.total +
          ' 次显示完整绘制，复用点与上次保留画面逐字节比较，并核对实际执行的更新序号与子帧。'
        : '') +
      '候选选择 ' +
      esc(p.paths[1].join(' / ')) +
      '，混合行函数实际调用 ' +
      int(p.calls[1][0]) +
      ' 次。' +
      (p.calls[1][0] === 0 ? '此路线无法证明该函数的性能收益。' : '') +
      '</p>'
    : '<p class="mini">此项只对齐了回放状态和更新序列。没有独立图像验收。</p>';
  $('verify').innerHTML =
    '<h2>可比性与原始结果</h2>' +
    (data.workspace
      ? '<p class="mini">' +
        (data.changed.length
          ? '工作区已变更 ' +
            data.changed.map(esc).join('、') +
            (data.omitted?.length ? '。所选变体没有接入 ' + data.omitted.map(esc).join('、') + '。' : '')
          : '本轮在单独的工作区构建，受测引擎文件与归档一致。') +
        '</p>'
      : '') +
    proof +
    drawEvidence(p?.audit) +
    codecEvidence() +
    codecTiming() +
    bufferEvidence() +
    '<details><summary>展开每轮数据与版本标识</summary>' +
    (q.order
      ? table(['组别', '顺序', '基线处理', '候选处理', '用时变化'], rows)
      : '<p>基线沿用历史记录。下表的候选数据来自本次执行，没有与历史数据配对。</p>' +
        table(
          ['版本', '轮次', '引擎处理时间'],
          [q.before, q.after].flatMap((item, i) =>
            item.values.map((v, n) => [i ? '本次候选' : '历史基线', n + 1, fmtTime(v)])
          )
        )) +
    '<div class="mini">比较 ' +
    esc(side[q.ids[0]]) +
    ' 与 ' +
    esc(side[q.ids[1]]) +
    '。环境为 ' +
    esc(q.context.model) +
    '，WSL Linux，SDL 离屏，llvmpipe 双线程，虚拟音频，固定 20 ms 步长。CPU 编号 ' +
    q.context.cpu.map(esc).join('、') +
    '。<br>基线程序 <code>' +
    esc(q.binaries[0]) +
    '</code><br>候选程序 <code>' +
    esc(q.binaries[1]) +
    '</code><br>路线 <code>' +
    esc(q.stable) +
    '</code></div></details>';
  $('help').innerHTML =
    '<h2>读数说明</h2><ul><li><strong>比较范围</strong>　以 SANA Edition 0.1.26 的同版本启动脚本和离屏原生驱动为基线。每个标签说明各自的对照组和改动范围。应用原有的脚本上下文、存档与绘制管线保留。未安装新的 APK。</li><li><strong>处理时间</strong>　每个更新从驱动接收步进指令之后计到下一次等待之前，包括脚本、混音、绘制、资源和 SDL 事件。排除控制器等待、进程启动准备与抓图校验。快测实际耗时还包括驱动本身。</li><li><strong>尾部与波动</strong>　P95 是按耗时排序后覆盖 95% 样本的值。P95 和 P99 汇总所选各轮的步骤，每轮处理时间先汇总再取中位数。配对差异按各组相对变化取中位数，区间用整组重采样 4,000 次取中间 95%。单次快测只提示变化。</li><li><strong>响应判定</strong>　排除注入输入时的显示与没有提交的区域。正文要求刷新区域宽至少 1,200、高至少 50，其他操作至少 360 × 40，均要求收到至少 60,000 像素。该指标是大块画面更新的近似，无法识别文本含义。</li><li><strong>验证边界</strong>　重绘对齐包括窗口启动后收到的区域大小序列，开场异步加载的完成步可能浮动，开场后的重绘更新序号必须一致。活跃步按收到绘制区域或注入抬手统计。离屏结果无法代替完整通关、所有分支、设备功耗、实际听感或实体手机掉帧测量。</li></ul>';
}

function footprint() {
  if (!['loop', 'story'].includes(q.mode)) return '';
  const loop = q.mode === 'loop',
    ab = q.trace.map(t => t.actions);
  function points(list) {
    if (loop) {
      const first = list.findIndex(e => e.id === 'ready');
      const selected = list.slice(first + 1).filter(e => e.id === 'optionBack');
      return [list[first], selected[0], selected[3], selected[7], selected[11], selected[15], list.at(-1)];
    }
    const selected = list.filter(e => e.id === 'text');
    return [
      list.find(e => e.id === 'restore7'),
      selected[39],
      selected[79],
      selected[119],
      selected[139],
      list.at(-1)
    ];
  }
  const label = loop
    ? ['控件就绪', '第 1 轮', '第 4 轮', '第 8 轮', '第 12 轮', '第 16 轮', '停留后']
    : ['读档后', '40 次输入', '80 次输入', '120 次输入', '140 次输入', '停留后'];
  const [a, b] = ab.map(points);
  const rows = a.map((u, i) => [
    label[i],
    fixed(u.rss),
    fixed(b[i].rss),
    fixed(u.anon),
    fixed(b[i].anon),
    fixed(u.heap),
    fixed(b[i].heap)
  ]);
  let note = loop
    ? '一轮按存档、读档和设置各往返一次计算。读档恢复到控件就绪额外等待了 ' +
      int(q.proofs.checks.controlsWaitMs) +
      ' 毫秒游戏时间。'
    : '正文连续输入 140 次，末尾保留 30 秒游戏时间。';
  return (
    '<section class="panel"><h2>长时间运行的内存变化</h2><p class="sub">' +
    note +
    ' 数值均为 MiB。</p>' +
    table(['位置', '基线 RSS', '候选 RSS', '基线匿名', '候选匿名', '基线堆采样', '候选堆采样'], rows) +
    '<div class="mini">RSS 表示进程常驻的物理内存。堆采样按分配器统计已用分配区和映射区，可能包含尚未实际驻留的页面，不能与 RSS 相加。单次回放无法确认泄漏。</div></section>'
  );
}
function reads() {
  const io = q.storage;
  if (!io) return '';
  const a = io.before,
    b = io.after;
  const labels = { restore7: '样本 7' };
  const rows = Object.keys(a.loads).map(k => [
    labels[k] || '样本 ' + k.substring(4),
    int(a.loads[k].calls),
    int(b.loads[k].calls),
    fixed(a.loads[k].bytes / 1048576, 2),
    fixed(b.loads[k].bytes / 1048576, 2)
  ]);
  rows.push([
    '整条路线',
    int(a.all.calls),
    int(b.all.calls),
    fixed(a.all.bytes / 1048576, 2),
    fixed(b.all.bytes / 1048576, 2)
  ]);
  return (
    '<section class="panel"><h2>图片连续读取的独立对照</h2><p class="sub">两边使用相同的脚本、纹理和复用策略。候选只改变图片流的预读窗口。</p><div class="grid">' +
    tile(
      '主线程归档读取次数',
      delta((1 - b.all.calls / a.all.calls) * 100),
      int(a.all.calls) + ' → ' + int(b.all.calls)
    ) +
    tile('主线程读取 MiB', fixed(b.all.bytes / 1048576, 2), '基线 ' + fixed(a.all.bytes / 1048576, 2)) +
    tile('典型读档尖峰', ms(io.ms[1]), '基线 ' + ms(io.ms[0])) +
    tile('尖峰配对变化', delta(io.peak.median), io.peak.positive + ' / ' + io.peak.n + ' 组减小') +
    '</div><details><summary>展开每个样本的读取量</summary>' +
    table(['读入时段', '原调用次数', '候选调用次数', '原 MiB', '候选 MiB'], rows) +
    '</details><p class="mini">尖峰先取每次读档最慢一步，再对一趟九档取中位数，最后跨趟比较。调用数和读取量来自单独诊断，整条路线还包含启动、菜单和正文。文件经 Windows 与 Linux 共享挂载读取，手机的存储延迟可能不同。</p></section>'
  );
}
function cacheRows() {
  const test = q.cacheProfiles;
  if (!test) return '';
  const rows = test.entries.map(x => [
    esc(side[x.name]),
    x.limit,
    x.pool,
    fixed(x.peak),
    fixed(x.stages.at(-1).rss),
    fixed(x.maxLive),
    fixed(x.cached),
    int(x.calls)
  ]);
  const extra = test.entries.map(x => [esc(side[x.name]), ...x.stages.map(p => fixed(p.rss))]);
  return (
    '<section class="panel"><div class="row"><h2>长读时的图片缓存和位图池</h2><span class="tag">独立诊断 · 每种配置 1 轮</span></div><p class="sub">相同的 ' +
    test.positions +
    ' 个剧情位置和 ' +
    test.matches +
    ' 个画面校验点。每轮采集 ' +
    test.entries[0].observations +
    ' 次图片统计。除次数外，下表单位为 MiB。</p>' +
    table(
      [
        '配置',
        '缓存设定',
        '位图池容量',
        'RSS 峰值',
        '停留后 RSS',
        '位图分配峰值',
        '缓存最大采样',
        '池外分配次数'
      ],
      rows
    ) +
    '<p class="mini">缓存设定约束可回收的图片，实际用量可能短时超过该值。位图池是预留的分配区，空间不足会退回常规分配。图片缓存、位图和 RSS 有重叠，不能相加。上方计时与此处内存诊断独立运行。</p><details><summary>逐段查看常驻内存</summary>' +
    table(['配置', '首次读档', '40 次输入', '80 次', '120 次', '140 次', '停留后'], extra) +
    '</details></section>'
  );
}
function observations() {
  const v = q.ids[1] === 'combined' ? data.combinedObservation || data.observation : data.observation;
  if (!v) return '';
  const title = ['首组两版', '复测两版', '基线自身两次', '候选自身两次'];
  const rows = v.tests.map((t, i) => [
    title[i],
    v.changes[t.a] + ' / ' + v.changes[t.b],
    t.positions,
    t.imageData?.length ?? t.frames.length,
    t.moment?.length ?? '—',
    t.sameSchedule ? '一致' : '不同',
    t.final ? '一致' : '不同'
  ]);
  return (
    '<section class="panel"><div class="row"><h2>自动阅读复核</h2><span class="tag warn">未计入速度结论</span></div>' +
    '<p class="sub">测量 SANA 0.1.26 离屏基线与 ' +
    esc(side[v.variant || 'reuse']) +
    '。通过实际按钮开启自动阅读，取消后手动推进，再读回快存测试已读快进。四轮都验证了开始、推进与取消。下表按 ' +
    v.visits +
    ' 个阶段结束时的进度、' +
    v.points +
    ' 个定时画面和重绘时点对照。</p>' +
    table(
      [
        '比较对象',
        '自动推进变化次数',
        '进度不同的阶段数',
        '像素摘要不同',
        '取样时刻不同',
        '重绘时点',
        '末尾进度'
      ],
      rows
    ) +
    '<div class="mini">不同时间点捕获的画面可能处于不同动画阶段。未把不同步的回放当作同一工作量，无法由此判断自动阅读提速或画面异常的原因。上方的已读快进使用单独路线。</div></section>'
  );
}
function shortReads() {
  const x = data.shortReads;
  if (!x || q.mode !== 'quick' || q.ids[1] !== 'combined' || x.drivers[1].parent !== q.binaries[1]) return '';
  const [first, last] = x.reads;
  const row = (name, stats, counts) => [
    name,
    ms(stats.medians[0], 2),
    ms(stats.medians[1], 2),
    delta(stats.paired.median),
    ms(stats.maxima[1], 2),
    int(stats.hits[1]) + ' / ' + int(stats.samples),
    int(counts.calls),
    int(counts.bytes)
  ];
  return (
    '<section class="panel" id="short-reads"><div class="row"><h2>快存中的小图读取</h2><span class="tag">确认快存 · 第 ' +
    int(x.step) +
    ' 步</span></div>' +
    '<p class="sub">旧策略把不足 1 KiB 的图片直接交给底层逐段读取。现在只有遇到再次分段读取时才缓存在内存中，单次整块读取跳过缓存。该步的小图读取从 <b>' +
    int(first.calls) +
    ' 次</b>降至 <b>' +
    int(last.calls) +
    ' 次</b>，所有资料包的读取合计从 ' +
    int(first.total) +
    ' 次降至 ' +
    int(last.total) +
    ' 次。</p>' +
    table(
      [
        '策略',
        '同期基线',
        '候选尖峰',
        '配对变化',
        '候选最大值',
        '超 100 ms 轮数',
        '小图读取次数',
        '小图字节数'
      ],
      [row('小图逐段读取', x.earlier, first), row('重复读取后缓存', x.latest, last)]
    ) +
    '<p class="mini">每行在各自的测量中与同一基线程序交替运行。尖峰取各轮确认快存期间最慢一步的中位数。配对变化只比较同一行。最后两列来自两次独立诊断，按原图大小分类，只比较相同进度下的次数和字节数。桌面文件系统的读取延迟可能与手机不同。</p></section>'
  );
}
function endurance() {
  const z = data.study && q.ids[0] === 'combined' ? data.previousLongMenu : data.longMenu;
  if (!z || q.mode !== 'loop' || q.ids[1] !== (data.study ? 'rapid' : 'combined')) return '';
  const sides = [z.before, z.after];
  const all = sides.flatMap(t => t.points.map(v => v.rss));
  const low = Math.floor((Math.min(...all) - 1) / 5) * 5,
    high = Math.ceil((Math.max(...all) + 1) / 5) * 5;
  const x = k => 54 + ((k - 1) * 638) / (z.cycles - 1);
  const y = v => 132 - ((v - low) * 115) / (high - low);
  const chart =
    '<div class="scroll"><svg style="width:100%;min-width:510px;max-height:245px" viewBox="0 0 710 168" role="img" aria-label="每轮退出设置后进程 RSS，单位 MiB">' +
    [low, (low + high) / 2, high]
      .map(
        v =>
          '<line x1="54" x2="692" y1="' +
          y(v) +
          '" y2="' +
          y(v) +
          '" stroke="var(--line)"/><text x="47" y="' +
          (y(v) + 4) +
          '" font-size="12" text-anchor="end" fill="var(--muted)">' +
          fixed(v) +
          '</text>'
      )
      .join('') +
    [1, 32, 64, 96, 128, 160, z.cycles]
      .map(
        k =>
          '<text x="' +
          x(k) +
          '" y="154" font-size="12" text-anchor="middle" fill="var(--muted)">' +
          k +
          '</text>'
      )
      .join('') +
    sides
      .map(
        (d, j) =>
          '<polyline fill="none" stroke-width="2.3" stroke="' +
          (j ? 'var(--mint)' : 'var(--blue)') +
          '" points="' +
          d.points.map(t => x(t.cycle) + ',' + y(t.rss)).join(' ') +
          '"/>'
      )
      .join('') +
    '</svg></div>';
  const vals = (title, a, b) => [
    title,
    ...['rss', 'anon', 'heap'].flatMap(k => [fixed(a[k], 2), fixed(b[k], 2)])
  ];
  const rows = z.before.windows.map((a, i) => vals(a.start + '–' + a.end, a, z.after.windows[i]));
  rows.push(vals('末尾静置', z.before.end, z.after.end));
  const difference = t => {
    const change = t.windows.at(-1).rss - t.windows[0].rss;
    return (change > 0 ? '+' : '') + fixed(change, 2) + ' MiB';
  };
  return (
    '<section class="panel" id="long-menu"><div class="row"><h2>菜单往返 ' +
    int(z.returns) +
    ' 次后的内存</h2><span class="tag">独立长测 · 每版一次</span></div>' +
    '<p class="sub">每轮各打开并关闭存档、读档和设置一次。比较最初和最后各 16 轮结束时的 RSS 中位数，基线变化 ' +
    difference(z.before) +
    '，候选变化 ' +
    difference(z.after) +
    '。进程高水位分别为 ' +
    fixed(z.before.highWater) +
    ' 和 ' +
    fixed(z.after.highWater) +
    ' MiB。</p>' +
    legend(q) +
    chart +
    '<p class="mini">横轴为轮次，纵轴为每轮返回后的 RSS（MiB）。每版共 ' +
    int(z.steps) +
    ' 次更新，含前置读档等操作。' +
    int(z.checks) +
    ' 个画面检查点一致。额外读回会影响运行，因此这次只看内存。单次长测不能排除泄漏。</p>' +
    '<details><summary>查看每 16 轮的内存中位数</summary>' +
    table(['轮次', '基线 RSS', '候选 RSS', '基线匿名', '候选匿名', '基线堆采样', '候选堆采样'], rows) +
    '<p class="mini">数值均为 MiB，最后一行为静置后的单次记录。堆采样来自该轮退出设置动作中的分配器采样，不能与 RSS 相加。</p></details></section>'
  );
}
function more() {
  let out =
    shortReads() +
    launch() +
    displayWait() +
    reads() +
    cacheRows() +
    footprint() +
    endurance() +
    observations();
  if (data.trend?.length > 1) {
    const rows = data.trend
      .slice(-10)
      .reverse()
      .map(t => [
        esc(t.date),
        esc((t.workspace ? '工作区 · ' : '') + t.variant + ' / ' + t.binary.slice(0, 8)),
        fmtTime(t.timeMs),
        ms(t.p95, 2),
        fixed(t.peak) + ' MiB'
      ]);
    out +=
      '<section class="panel"><h2>最近的本机快测</h2><p class="sub">保留最近 30 次快测摘要，展示相同路线和变体的最近 10 次。</p>' +
      table(['时间', '版本', '整轮引擎', '活跃步 P95', 'RSS 峰值'], rows) +
      '</section>';
  }
  if (q.drill) {
    const tags = {
      read: '归档读取',
      decode: '图片解码',
      compile: '脚本编译',
      image: '图像管理',
      lookup: '路径查找',
      open: '打开流',
      copy: '位图复制',
      fill: '位图填充',
      blend: '位图合成',
      script: '脚本及原生调用',
      other: '其他'
    };
    const rows = q.drill.points.map(item => {
      const p = item.parts;
      const top = Object.keys(tags).sort((a, b) => p[b] - p[a])[0];
      return [
        esc(item.label),
        int(item.step),
        ms(item.ms),
        tags[top] + ' ' + pct((p[top] * 100) / item.profile),
        ms(p.read + p.open + p.lookup),
        ms(p.decode),
        ms(p.script + p.compile),
        fixed(item.bytes / 1048576, 2)
      ];
    });
    if (rows.length)
      out +=
        '<section class="panel"><div class="row"><h2>慢步骤诊断</h2><span class="tag">单独采样 · 排除在性能对照外</span></div><p class="sub">按正常测量里的慢步骤定位，在相同剧情位置拆解引擎主线程。下表各项时间取自独立诊断轮。</p>' +
        table(
          [
            '操作',
            '更新序号',
            '正常典型值',
            '主要耗时',
            '查找与读取',
            '图片解码',
            '脚本及调用',
            '归档读取 MiB'
          ],
          rows
        ) +
        '<p class="mini">采用互斥分段计时。脚本项还包含未单独标记的原生回调。等待其他线程也会计时，不能当作纯解释器消耗。归档读取仅统计游戏资料包，未追踪其他文件系统读取。独立诊断轮通过 ' +
        int(q.drill.matched) +
        ' 个画面校验点。</p>' +
        ioTimes(q.drill) +
        '</section>';
  }
  $('other').innerHTML = out;
}

function coverage() {
  if (data.cases.length < 2) {
    $('coverage').innerHTML = '';
    return;
  }
  const rows = indexed.map(({ item: c, i, group }) => {
    const a = c.before,
      b = c.after,
      v = c.proofs,
      change = c.paired?.median ?? c.delta;
    const readings =
      c.mode === 'story'
        ? v.checks.positions + ' 个剧情位置'
        : c.mode === 'slots'
          ? restores(c)
          : c.mode === 'skip'
            ? '已读快进及取消'
            : c.mode === 'loop'
              ? '48 次额外菜单往返'
              : b.responses / c.samples[1] + ' 次交互';
    return [
      '<button type="button" aria-pressed="' +
        (i === active) +
        '" data-line="' +
        i +
        '">' +
        esc(c.tab) +
        '</button>',
      ...(grouped ? [seriesNames[group]] : []),
      readings,
      c.samples[1],
      int(v.matches),
      delta(change),
      ms(b.active.p95),
      ms(b.stats.worst),
      fixed(b.peak)
    ];
  });
  $('coverage').innerHTML =
    '<section class="panel"><div class="row"><h2>各组结果</h2><span class="muted">点击实验名称切换详情</span></div><p class="sub">' +
    (data.scan ? '' : extent()) +
    '每项按自身的同路线基线计算，各行耗时变化不能相加。' +
    (data.observation ? '自动阅读出现时间差，单列在下方。' : '') +
    '</p>' +
    table(
      [
        '实验',
        ...(grouped ? ['系列'] : []),
        '每轮覆盖',
        '组数',
        '画面校验点',
        '用时变化',
        '活跃步 P95',
        '最大单步',
        'RSS 峰值 MiB'
      ],
      rows
    ) +
    '<p class="mini">少于 6 组只作观察。画面校验点来自额外的对照轮，未计入性能样本。</p></section>';
  $('coverage')
    .querySelectorAll('button')
    .forEach(
      b =>
        (b.onclick = () => {
          active = +b.dataset.line;
          draw();
          scrollTo(0, 0);
        })
    );
}

const briefLabels = {
  quick: '引擎用时',
  slots: '读档尖峰',
  story: 'RSS 峰值',
  loop: '活跃步 P95',
  skip: '快进段',
  wall: '响应 P95'
};
function score(title, mode, f) {
  const digits = f.unit === '秒' ? 2 : 1;
  return (
    '<span class="scope" title="' +
    esc(f.note) +
    '"><span>' +
    esc(title) +
    '</span><small>' +
    briefLabels[mode] +
    '</small></span><b>' +
    fixed(f.after, digits) +
    ' <small>' +
    esc(f.unit) +
    '</small></b><small>基线 ' +
    fixed(f.before, digits) +
    ' ' +
    esc(f.unit) +
    '</small>'
  );
}
function outcome() {
  if (q.mode !== 'quick' || !q.paired?.interval || !q.interruptions) return '';
  const parts = q.groups.filter(g => g.paired?.interval);
  if (!parts.length) return '';
  const known = parts.filter(g => g.paired.interval[0] > 0),
    worse = parts.filter(g => g.paired.interval[1] < 0);
  const rest = parts.filter(g => g.paired.interval[1] >= 0 && g.paired.interval[0] <= 0);
  const slow = q.interruptions.filter(t => t.paired?.interval && t.paired.interval[1] < 0);
  const still = q.interruptions.filter(t => t.hits[1] === q.samples[1]);
  const wall = wallFor(q);
  const w = wall?.ids[1] === q.ids[1] ? wall.responseChanges?.all : null;
  const line = (kind, name, text) =>
    '<div class="' + kind + '"><b>' + name + '</b><span>' + text + '</span></div>';
  const changed = items => items.map(g => esc(g.label)).join('、');
  const response = (key, t) => {
    if (t.interval[0] <= 0 && t.interval[1] >= 0) return key + ' 变化仍在波动范围内';
    return key + (t.change < 0 ? ' 缩短 ' : ' 增加 ') + ms(Math.abs(t.change), 2);
  };
  let result = line(
    '',
    '阶段处理',
    known.length +
      ' / ' +
      parts.length +
      ' 类用时减少。' +
      (worse.length ? changed(worse) + ' 用时增加。' : '') +
      (rest.length ? (rest.length <= 3 ? changed(rest) : rest.length + ' 类') + ' 暂无明确方向。' : '')
  );
  if (w?.p50.interval && w.p95.interval) {
    result += line(
      w.p50.interval[0] > 0 || w.p95.interval[0] > 0 ? 'attention' : '',
      '<a href="#wall">操作响应</a>',
      response('中位数', w.p50) + '，' + response('P95', w.p95) + '。'
    );
  }
  result += line(
    still.length ? 'attention' : '',
    '<a href="#spikes">长停顿</a>',
    '标题之后，' +
      still.length +
      ' 个操作每轮都有超过 100 ms 的更新。' +
      (slow.length
        ? (slow.length < 4 ? changed(slow) : slow.length + ' 个操作') + ' 的最慢一步用时增加。'
        : '') +
      (data.shortReads && q.ids[1] === 'combined' ? '<a href="#short-reads">查看快存修正</a>' : '')
  );
  return '<div class="outcome">' + result + '</div>';
}
function matrix() {
  // Compare like variants and routes only. Single-route reports must never
  // borrow the other four rows from a previous run.
  const routes = indexed.filter(({ item: r }) => r.ids[0] === q.ids[0] && r.ids[1] === q.ids[1]);
  const modes = new Set(routes.map(({ item }) => item.mode));
  if (
    routes.length !== 5 ||
    !['quick', 'slots', 'skip', 'loop', 'story'].every(m => modes.has(m)) ||
    routes.some(({ item: r }) => !r.tails || !r.trace)
  )
    return '';
  const previous = $('route-matrix')?.open;
  const rows = routes.map(({ item: r, i }) => {
    const visits = r.trace[1].actions;
    const event = visits.reduce(
      (best, a, k) => (a.group !== 'start' && (best < 0 || a.typicalMax > visits[best].typicalMax) ? k : best),
      -1
    );
    const peak = visits[event];
    const cell = (a, b, places = 1) => {
      const left = fixed(a, places),
        right = fixed(b, places);
      const color = left === right ? '' : b > a ? 'warn' : 'gain';
      return '<span class="' + color + '">' + right + '</span><small>' + left + '</small>';
    };
    const sideBySide = (get, n) => cell(get(r.before), get(r.after), n);
    const [l, h] = r.tails.map(x => x.play);
    return [
      '<button type="button" data-route="' +
        i +
        '" aria-pressed="' +
        (r === q) +
        '">' +
        esc(r.tab) +
        '</button>',
      sideBySide(v => v.time / 1000, 2),
      sideBySide(v => v.active.p95, 2),
      sideBySide(v => v.stats.p99, 2),
      sideBySide(v => v.peak),
      cell(l.over[1] / r.before.values.length, h.over[1] / r.after.values.length, 2),
      '<button type="button" data-peak="' +
        event +
        '" data-origin="' +
        i +
        '">' +
        esc(peak.title) +
        ' · ' +
        ms(peak.typicalMax) +
        '</button>'
    ];
  });
  return (
    '<details id="route-matrix"' +
    (previous ? ' open' : '') +
    '><summary>全局对照　<span>五条路线的处理时间、P95、P99、内存和长停顿</span></summary>' +
    '<p class="mini">每格上行为本轮候选，下行为对应基线。橙色表示数值较高，绿色表示较低，颜色只反映读数方向。' +
    (data.scan ? '巡检每条路线只跑一次，基线可能来自历史记录。' : '每行的组数见相应路线。') +
    ' 点最右侧按钮可跳到具体操作。</p>' +
    table(
      [
        '路线',
        '处理时间 / 秒',
        '活跃 P95 / ms',
        '全程 P99 / ms',
        '峰值 RSS / MiB',
        '每轮超 100 ms 步数',
        '标题后典型停顿最长的操作'
      ],
      rows
    ) +
    '<p class="mini">前三个时间指标和内存覆盖整轮。最后两列只看标题过后的步骤。超时步数按轮取平均。最右列按操作分别取每轮最慢一步的中位数，再选本轮候选中最大的一个。五条路线含重复操作，各行的百分比和分位数不能相加。</p></details>'
  );
}
function recheckView() {
  const test = data.recheck;
  if (!test) return '';
  const rows = test.rows.map((item, i) => {
    const c = data.cases[i],
      f = c.focus;
    const value = x => fixed(x, f.unit === '秒' ? 2 : 1) + ' ' + esc(f.unit);
    const repeated = item.tracked.filter(t => t.repeated).length;
    return [
      '<button type="button" data-view="' +
        i +
        '" aria-pressed="' +
        (q === c) +
        '">' +
        esc(c.tab) +
        '</button>',
      esc(f.label),
      value(item.scanned),
      item.band ? value(item.band.high) : '—',
      value(f.before),
      '<span class="' + (item.above ? 'warn' : '') + '">' + value(f.after) + '</span>',
      !item.band ? '—' : item.above ? '<span class="warn">超过</span>' : '未超过',
      item.tracked.length ? int(repeated) + ' / ' + int(item.tracked.length) : '—'
    ];
  });
  const activeRow = test.rows.find(t => t.mode === q.mode);
  const tracked = activeRow.tracked.map(t => [
    '<button class="jump" type="button" data-stall="' +
      t.event +
      '">第 ' +
      int(t.event + 1) +
      ' 项 · ' +
      esc(t.label) +
      '</button>',
    ms(t.previous),
    ms(t.current),
    ms(t.control),
    ms(t.retry),
    t.repeated ? '<span class="warn">再次超时</span>' : '本次未超时'
  ]);
  const details = tracked.length
    ? '<h3>首测新增长停顿 · ' +
      esc(q.tab) +
      '</h3>' +
      table(['操作', '历史最高', '首测', '复测基线', '复测候选', '是否超过 100 ms'], tracked)
    : '';
  const extra = activeRow.different.length
    ? '<p class="mini">本路线另有 ' +
      int(activeRow.different.length) +
      ' 项操作在首测时未超时，本次单步超过 100 ms。' +
      activeRow.different
        .map(
          t =>
            '<button type="button" class="jump" data-stall="' +
            t.event +
            '">第 ' +
            int(t.event + 1) +
            ' 项 · ' +
            esc(t.label) +
            ' ' +
            ms(t.current) +
            '</button>'
        )
        .join('　') +
      '</p>'
    : '';
  return (
    '<section class="panel" id="recheck-summary"><div class="row"><h2>巡检后的复测</h2><span class="tag">本机基线与候选各一轮</span></div>' +
    '<p class="sub">首测时间为 ' +
    esc(test.original) +
    '。仅重跑主指标超过历史最高值或有新增长停顿的路线。程序、操作时序和重绘顺序均与首测相符。点击路线可以查看每个操作。</p>' +
    table(
      ['路线', '主要指标', '首测候选', '历史上限', '复测基线', '复测候选', '超历史上限', '原停顿重现'],
      rows
    ) +
    '<p class="mini">超出范围只用于定位。长停顿按同一操作内单步超过 100 ms 统计，重现次数以首测中新增的长停顿为分母。单次没有重现，也需要保留首测记录。</p>' +
    details +
    extra +
    '</section>'
  );
}
function summary() {
  const f = q.focus;
  const z = data.companion;
  let out = outcome();
  if (f && q.mode !== 'quick') {
    const pair = f.paired;
    out =
      '<div class="hint"><b>' +
      esc(f.label) +
      '　' +
      fixed(f.before) +
      ' → ' +
      fixed(f.after) +
      ' ' +
      esc(f.unit) +
      '</b>　' +
      (pair
        ? '配对变化 ' + delta(pair.median) + '，' + int(pair.positive) + ' / ' + int(pair.n) + ' 组降低。'
        : '') +
      (pair?.interval
        ? '95% 重采样区间 ' + pct(-pair.interval[1]) + ' 至 ' + pct(-pair.interval[0]) + '。'
        : '') +
      esc(f.note) +
      (q.mode === 'slots' ? '本轮覆盖' + restores(q) + '。' : '') +
      '</div>';
  }
  if (z && q.mode === 'quick') {
    out +=
      '<section class="panel"><div class="row"><h2>同一候选的扩展测试</h2><span class="tag">历史数据 · ' +
      esc(z.stamp) +
      '</span></div>' +
      '<p class="sub">下面是此前独立测量的结果。此次快测没有重跑这些路线。展开可查看各指标的统计方法。</p><div class="history">' +
      z.rows.map(v => '<div>' + score(v.title, v.mode, v.focus) + '</div>').join('') +
      '</div><details><summary>各项测量范围和组数</summary><ul>' +
      z.rows
        .map(v => '<li><b>' + esc(v.title) + ' · ' + v.n + ' 组</b>　' + esc(v.focus.note) + '</li>')
        .join('') +
      '</ul></details></section>';
  }
  $('overview').innerHTML = inspection() + recheckView() + suite() + matrix() + out;
  showActivity();
  if (data.study) {
    $('lead').before($('overview'));
    const s = data.study.summary;
    $('meta').textContent = '5 条路线 · ' + int(s.inputs) + ' 次交互 · ' + int(s.steps) + ' 次更新 / 版';
    const title = document.createElement('h2');
    title.className = 'selected-route';
    title.textContent =
      q.tab + ' · ' + int(q.after.responses / q.samples[1]) + ' 次交互，' + int(q.after.steps) + ' 次更新';
    $('overview').append(title);
  }
  if (data.scan || data.recheck) {
    $('lead').before($('overview'));
    $('meta').textContent =
      data.cases.length +
      ' 条路线 · ' +
      int(data.cases.reduce((n, v) => n + v.after.responses / v.samples[1], 0)) +
      ' 次交互 · ' +
      int(data.cases.reduce((n, v) => n + v.after.steps, 0)) +
      (data.scan ? ' 次更新' : ' 次更新 / 版');
    const label = document.createElement('h2');
    label.className = 'selected-route';
    label.textContent =
      q.tab + ' · ' + int(q.after.responses / q.samples[1]) + ' 次交互，' + int(q.after.steps) + ' 次更新';
    $('overview').append(label);
  }
  $('overview')
    .querySelectorAll('[data-retry]')
    .forEach(btn => {
      btn.onclick = () => {
        active = +btn.dataset.retry;
        draw();
        const nav = document.querySelector('#overview [data-view][aria-pressed="true"]');
        nav.focus({ preventScroll: true });
        (document.querySelector('#overview [data-stall]') || nav).scrollIntoView({ block: 'center' });
      };
    });
  $('overview')
    .querySelectorAll('[data-route]')
    .forEach(btn => {
      btn.onclick = () => {
        active = Number(btn.dataset.route);
        draw();
        document.querySelector('#route-matrix [aria-pressed=true]').focus({ preventScroll: true });
        $('route-matrix').scrollIntoView({ block: 'nearest' });
      };
    });
  $('overview')
    .querySelectorAll('[data-peak]')
    .forEach(btn => {
      btn.onclick = () => {
        const target = Number(btn.dataset.peak);
        active = Number(btn.dataset.origin);
        draw();
        step = target;
        eventDetail();
        $('cursor').focus({ preventScroll: true });
        $('story').scrollIntoView({ block: 'start' });
      };
    });
  $('overview')
    .querySelectorAll('[data-view]')
    .forEach(
      btn =>
        (btn.onclick = () => {
          active = +btn.dataset.view;
          draw();
          scrollTo(0, 0);
        })
    );
  document.querySelectorAll('button[data-stall]').forEach(
    btn =>
      (btn.onclick = () => {
        step = +btn.dataset.stall;
        eventDetail();
        $('story').scrollIntoView({ block: 'start' });
      })
  );
}
function draw() {
  q = data.cases[active];
  const group = groupOf(q);
  $('series').classList.toggle('four', seriesIds.length >= 4);
  $('series').innerHTML = grouped
    ? seriesIds
        .map(
          k =>
            '<button aria-pressed="' +
            (group === k) +
            '" data-group="' +
            k +
            '">' +
            seriesNames[k] +
            '</button>'
        )
        .join('')
    : '';
  $('series')
    .querySelectorAll('button')
    .forEach(
      btn =>
        (btn.onclick = () => {
          const items = indexed.filter(x => x.group === +btn.dataset.group);
          active = (items.find(x => x.item.mode === q.mode) || items[0]).i;
          draw();
          $('series').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
        })
    );
  const visible = indexed.filter(x => x.group === group);
  const full =
    visible.length === 5 &&
    visible.every(x => x.item.focus) &&
    (group !== 2 || !grouped || !!data.study?.portable);
  const wall = wallFor(q);
  const hasWall = full && wall?.ids[1] === q.ids[1];
  $('tabs').classList.toggle('dashboard', full);
  $('tabs').classList.toggle('clock', hasWall);
  $('tabs').innerHTML = visible
    .map(
      ({ item, i }) =>
        '<button aria-pressed="' +
        (active === i) +
        '" data-case="' +
        i +
        '">' +
        (full ? score(item.tab, item.mode, item.focus) : esc(item.tab)) +
        '</button>'
    )
    .join('');
  if (hasWall) {
    $('tabs').innerHTML +=
      '<a href="#wall">' +
      score('正常时钟', 'wall', {
        before: wall.before.windows.all.large.p95,
        after: wall.after.windows.all.large.p95,
        unit: 'ms',
        note: '抬手至首次较大更新完成离屏交换，按正常时钟下所有有效操作取 P95。'
      }) +
      '</a>';
  }
  $('tabs')
    .querySelectorAll('button')
    .forEach(
      btn =>
        (btn.onclick = () => {
          active = +btn.dataset.case;
          draw();
          $('tabs').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
        })
    );
  phase = Math.max(
    0,
    q.groups.findIndex(g => g.id === (q.mode === 'slots' ? 'slot1' : 'story'))
  );
  step = q.trace[1].actions.findIndex(v => v.group === q.groups[phase].id);
  lead();
  summary();
  plot();
  costs();
  eventDetail();
  spikes();
  verify();
  more();
  live();
  coverage();
}
$('metric').onchange = e => {
  metric = e.target.value;
  plot();
};
$('budget').onchange = e => {
  budget = e.target.value;
  showActivity();
  plot();
  costs();
};
$('cursor').oninput = e => {
  step = +e.target.value - 1;
  eventDetail();
};
$('when').textContent = data.stamp + '　/　' + data.label;
draw();
