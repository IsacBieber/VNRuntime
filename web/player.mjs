import { Machine, fromWasm, unbase64 } from '../lib/machine.mjs';
import { player, manifest, stable } from '../lib/session.mjs';
import { Stage, Mixer } from './media.mjs';
import { documents } from './documents.mjs';
import { sharedHost, intent } from './damage.mjs';
import { bindTouch } from './touch.mjs';
import { Timeline } from './timeline.mjs';
import { withRules } from '../lib/rules.mjs';
import { AndroidBackend } from './android.mjs';
import { icon } from './icons.mjs';

const $ = id => document.getElementById(id);
function node(tag, text = '') {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
}
function button(text, fn, cls = '') {
  const e = node('button', text);
  e.className = cls;
  e.onclick = fn;
  return e;
}
const errors = {
  NO_SAVE: '这里还没有存档',
  WRITE_FAILED: '存储写入失败，已保留原档',
  BAD_SNAPSHOT: '记录损坏，未替换当前进度',
  SAVE_FORMAT: '无法识别此存档',
  INTEGRITY: '存档校验失败',
  SAVE_SCOPE: '这个存档属于另一版脚本',
  UNSAFE: '演出结束后可以保存',
  NO_STORAGE: '浏览器没有开放本地存储',
  INCOMPATIBLE_SAVE: '请确认作品、版本和所选的脚本格式都相同',
  HOST_RESULT: '规则计算结果不一致，已撤回本次操作',
  HOST_RANGE: '规则参数超出范围，已撤回本次操作',
  HOST_LIMIT: '规则调用过多，已撤回本次操作',
  SAVE_STATE: '存档状态无效，未替换当前进度',
  BUDGET: '脚本在等待前执行了过多指令'
};
let toastHandle;
function toast(text) {
  clearTimeout(toastHandle);
  $('toast').textContent = text;
  $('toast').hidden = false;
  toastHandle = setTimeout(() => ($('toast').hidden = true), 2250);
}
function report(e) {
  if (e.code === 'STALE' || e.code === 'BUSY') return;
  toast(errors[e.code] || e.message);
}
const store = {
  getItem: k => localStorage.getItem(k),
  setItem: (k, v) => localStorage.setItem(k, v)
};
function read(key, defaultValue) {
  try {
    return store.getItem(key) ?? defaultValue;
  } catch {
    return defaultValue;
  }
}
function write(key, v) {
  try {
    store.setItem(key, v);
  } catch {}
}
function caption(key) {
  return key === 'incoming'
    ? '外部存档'
    : key === 'quick'
      ? '快存'
      : key === 'resume'
        ? '继续'
        : '存档 ' + key.padStart(2, '0');
}
const when = time =>
  new Date(time).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
function available(info) {
  return !!info && !info.error;
}

export async function boot(kit) {
  const spec = kit.info,
    api = globalThis.VNHost;
  const wasm = api ? null : new WebAssembly.Module(unbase64(kit.wasm));
  const docs = documents(api);
  const host = sharedHost(kit.hostWasm ? unbase64(kit.hostWasm) : null);
  const video = new Stage($('scene'), kit.assets, host),
    audio = new Mixer(kit.assets, toast);
  const setting = 'vn-ui:' + spec.id + ':' + spec.edition + ':';
  const stage = $('stage'),
    speaker = $('speaker'),
    message = $('message'),
    scrim = $('scrim'),
    content = $('content');
  const menu = Object.fromEntries(Array.from($('tools').children, b => [b.dataset.do, b]));
  for (const [id, b] of Object.entries(menu)) b.prepend(icon(id));
  document.title = spec.title + ' · VNRuntime';
  $('title').textContent = spec.title;
  $('edition').textContent = spec.station;
  $('subtitle').textContent = spec.subtitle;
  $('start').append(icon('start'), document.createTextNode(spec.start));
  $('platform').textContent = api ? 'Android' : 'WebAssembly';
  const index = kit.programs.findIndex(p => p.id === read(setting + 'format', ''));
  let format = Math.max(0, index),
    p = null,
    working = false,
    frozen = false,
    nativePause = false,
    focusBefore = null;
  const timeline = new Timeline();
  let blocked = null,
    choosing = false,
    delivery = null,
    hasSlots = false;
  let pace = '',
    timer = 0,
    seenFailure = false,
    lifecycleQueued = false,
    remainingText = '',
    fullText = '';
  const formats = kit.programs.map((program, i) => {
    const b = button(program.label, () => {
      if (homeVisible() && i !== format) activate(i);
    });
    $('formats').append(b);
    return b;
  });
  $('formats').hidden = formats.length < 2;
  let muted = read(setting + 'muted', 'n') === 'y';
  const sound = () => {
    $('sound').setAttribute('aria-label', muted ? '开启声音' : '关闭声音');
    $('sound').replaceChildren(icon(muted ? 'quiet' : 'sound'));
    audio.silence(muted);
  };
  sound();
  $('sound').onclick = () => {
    muted = !muted;
    write(setting + 'muted', muted ? 'y' : 'n');
    sound();
  };
  const modal = () => !scrim.hidden;
  const homeVisible = () => $('home').hidden === false && !modal();
  const started = () => p && !['title', 'end'].includes(p.frame.phase);
  const control = () => p && !working && !frozen && !modal() && !blocked && !choosing;
  const collection = () => spec.endings.map(key => read(setting + 'heard:' + key, '') === '1');
  function drawCollection() {
    const arr = collection(),
      b = $('endings');
    b.hidden = !arr.length;
    b.replaceChildren(
      ...arr.map(v => {
        const diamond = node('b');
        if (v) diamond.className = 'on';
        return diamond;
      }),
      node('span', '结局 ' + arr.filter(Boolean).length + ' / ' + arr.length)
    );
  }
  function title() {
    video.poster(spec.poster);
    $('resume').hidden = !available(p.info('resume'));
    hasSlots = ['quick', 'resume', 'incoming', '1', '2', '3', '4', '5', '6'].some(k => available(p.info(k)));
    $('loadHome').textContent = hasSlots ? '读取存档' : '导入存档';
    formats.forEach((b, i) => b.setAttribute('aria-pressed', String(i === format)));
    drawCollection();
  }
  function stopClock() {
    timeline.stop();
    clearTimeout(timer);
    timer = 0;
  }
  function mode(value) {
    pace = value;
    for (const key of ['auto', 'fast']) menu[key].setAttribute('aria-pressed', String(pace === key));
    $('tag').hidden = !pace;
    $('tag').textContent = pace === 'auto' ? '自动阅读' : '快进中';
  }
  function schedule() {
    stopClock();
    if (!control() || !started()) return;
    const { phase, token } = p.frame;
    const current = p;
    const fresh = () => current === p && token === p.frame.token && control();
    if (phase === 'timer') {
      timeline.schedule(
        p.frame,
        pace === 'fast',
        frame => {
          if (fresh()) video.draw(frame);
        },
        (op, value) => {
          if (fresh()) send(op, value, token);
        }
      );
    } else if (phase === 'text' && pace) {
      const delay =
        pace === 'auto' ? Math.max(1850, Math.min(8700, 650 + message.textContent.length * 124)) : 105;
      timer = setTimeout(() => {
        if (fresh()) advance(token);
      }, delay);
    }
  }
  // Long messages are paged using the actual font and viewport. The engine
  // advances only when the last visible chunk has been consumed.
  function paginate(text) {
    fullText = text;
    remainingText = '';
    message.textContent = text;
    const maxY = $('tools').getBoundingClientRect().top - 4;
    if (message.getBoundingClientRect().bottom <= maxY) return;
    const chars = Array.from(text);
    let lo = 1,
      hi = chars.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      message.textContent = chars.slice(0, mid).join('');
      if (message.getBoundingClientRect().bottom <= maxY) lo = mid;
      else hi = mid - 1;
    }
    message.textContent = chars.slice(0, lo).join('');
    remainingText = chars.slice(lo).join('');
  }
  function failScene(message, recovery) {
    blocked = recovery;
    mode('');
    audio.clear();
    $('reason').textContent = message;
    $('fault').hidden = false;
    $('abortScene').hidden = p.frame.phase === 'title';
    for (const id of ['home', 'reader', 'end']) $(id).inert = true;
    $('retry').focus({ preventScroll: true });
  }
  async function render(reloaded = false, silent = false) {
    const f = p.frame;
    try {
      await video.prepare(f, spec.poster);
    } catch (e) {
      failScene('画面暂时无法打开', { reloaded, silent });
      return;
    }
    blocked = null;
    $('fault').hidden = true;
    for (const id of ['home', 'reader', 'end']) $(id).inert = false;
    stage.dataset.phase = f.phase;
    stage.dataset.format = kit.programs[format].id;
    $('home').hidden = f.phase !== 'title';
    $('end').hidden = f.phase !== 'end';
    $('reader').hidden = !started();
    if (f.phase === 'title') {
      title();
      return;
    }
    video.draw(f);
    if (!silent) audio.sync(f, reloaded);
    $('reader').classList.toggle('choice', f.phase === 'choice');
    $('field').tabIndex = f.phase === 'choice' ? -1 : 0;
    $('field').setAttribute('aria-hidden', String(f.phase === 'choice'));
    $('dialogue').hidden = f.phase !== 'text';
    $('question').hidden = f.phase !== 'choice';
    $('tools').hidden = !started();
    for (const key of ['saveQuick', 'save', 'load', 'history']) menu[key].disabled = !stable(f);
    for (const key of ['auto', 'fast']) menu[key].disabled = f.phase === 'choice';
    menu.loadQuick.disabled = !stable(f) || !available(p.info('quick'));
    if (f.phase === 'text') {
      speaker.textContent = f.name;
      paginate(f.text);
    } else if (f.phase === 'choice') {
      mode('');
      $('prompt').textContent = f.text;
      $('options').replaceChildren(...f.choices.map((v, i) => button(v, () => send('choose', i, f.token))));
      $('question').scrollTop = 0;
      $('toast').hidden = true;
    } else if (f.phase === 'end') {
      mode('');
      const last = p.history().at(-1)?.text;
      if (spec.endings.includes(last)) write(setting + 'heard:' + last, '1');
      $('endTitle').textContent = spec.endings.includes(last) ? last : spec.title;
    }
  }
  async function tryCheckpoint() {
    if (blocked || !stable(p.frame) || !p.active) return;
    try {
      await p.dispatch('checkpoint');
    } catch (e) {
      if (!seenFailure) {
        report(e);
        seenFailure = true;
      }
    }
  }
  async function lifecycle() {
    lifecycleQueued = true;
    if (!p || working) return;
    lifecycleQueued = false;
    const inactive = document.hidden || nativePause;
    if (frozen === inactive) return;
    frozen = inactive;
    working = true;
    stopClock();
    try {
      audio.freeze(inactive);
      if (inactive) {
        mode('');
        if (!blocked) await p.dispatch('pause');
      } else if (!p.active) await p.dispatch('resume');
    } catch (e) {
      report(e);
    } finally {
      settled();
    }
  }
  function settled() {
    working = false;
    if (lifecycleQueued || frozen !== (document.hidden || nativePause)) lifecycle();
    else {
      finishDelivery();
      schedule();
    }
  }
  async function activate(i) {
    if (working || frozen || choosing) return;
    working = true;
    mode('');
    stopClock();
    timeline.clear();
    audio.clear();
    try {
      const prog = kit.programs[i],
        bytes = unbase64(prog.data);
      const params = { bytes, sources: prog.sources };
      const raw = api ? new Machine(new AndroidBackend(api, i), params) : fromWasm(wasm, params);
      const machine = withRules(raw, kit.rules, api ? (index, arg) => api.rule(index, arg) : null);
      const next = player(machine, manifest(spec.id, spec.edition, prog.id, prog.sha), store);
      await next.dispatch('open');
      p = next;
      format = i;
      write(setting + 'format', prog.id);
      await render();
    } finally {
      settled();
    }
  }
  async function send(op, value = 0, token = p.frame.token) {
    if (!control() || token !== p.frame.token) return;
    working = true;
    stopClock();
    try {
      if (['continue', 'load', 'newGame', 'import'].includes(op)) audio.start();
      const { recovered } = await p.dispatch(op, value, token);
      if (op === 'save') {
        menu.loadQuick.disabled = !available(p.info('quick'));
        toast(value === 'quick' ? '快速保存成功' : '已保存到 ' + caption(value));
        return;
      }
      const reloaded = op === 'continue' || op === 'load' || op === 'import';
      await render(reloaded);
      if (recovered) toast('最新记录不可用，已读入上一份');
      if (!reloaded || (op === 'load' && !['resume', 'incoming'].includes(value))) await tryCheckpoint();
    } catch (e) {
      mode('');
      // An invalid instruction after a timed wait must not keep scheduling itself.
      if (p.frame.phase === 'timer') {
        failScene(e.message, { event: { op, value } });
        return;
      }
      // Cancelling a failed host call gives the restored choice a fresh token.
      if (token !== p.frame.token && stable(p.frame)) await render(false, true);
      report(e);
    } finally {
      settled();
    }
  }
  function advance(token) {
    if (!control() || token !== p.frame.token) return;
    if (p.frame.phase === 'timer') return send('skip', 0, token);
    if (p.frame.phase !== 'text') return;
    if (remainingText) {
      paginate(remainingText);
      schedule();
      return;
    }
    return send('advance', 0, token);
  }
  function openSheet(header, cls = '') {
    if (working || frozen) return false;
    mode('');
    stopClock();
    $('toast').hidden = true;
    if (!modal()) focusBefore = document.activeElement;
    $('transfer').hidden = true;
    $('sheetTitle').textContent = header;
    content.replaceChildren();
    content.className = cls;
    scrim.hidden = false;
    for (const id of ['home', 'reader', 'end']) $(id).inert = true;
    $('close').focus({ preventScroll: true });
    content.scrollTop = 0;
    return true;
  }
  function closeSheet() {
    if (!modal()) return;
    scrim.hidden = true;
    for (const id of ['home', 'reader', 'end']) $(id).inert = false;
    if (focusBefore?.isConnected) focusBefore.focus({ preventScroll: true });
    schedule();
  }
  function ask(title, text, ok, accept, cancel = closeSheet) {
    if (!openSheet(title)) return;
    content.append(
      node('p', text),
      button(
        ok,
        () => {
          closeSheet();
          accept();
        },
        'primary'
      ),
      button('取消', cancel, 'secondary')
    );
  }
  function toTitle() {
    if (!control()) return;
    if (!started()) return activate(format);
    const saved = available(p.info('resume'));
    ask(
      '返回标题',
      saved ? '继续上次会从最近一次保存的台词或选项开始。' : '本机没有续读记录。返回后当前进度将丢失。',
      '返回标题',
      () => activate(format)
    );
  }
  function history() {
    if (!control() || !stable(p.frame) || !openSheet('阅读历史')) return;
    const rows = p.history();
    if (!rows.length) content.append(node('p', '当前还没有台词。'));
    for (const row of rows) {
      const item = node('article');
      if (row.voice) item.append(button('重播', () => audio.replay(row.voice, row.volume)));
      if (row.name) item.append(node('strong', row.name));
      item.append(node('p', row.text));
      content.append(item);
    }
    content.scrollTop = content.scrollHeight;
  }
  function finishDelivery() {
    if (!delivery || frozen || working || document.hidden || nativePause) return;
    const deliver = delivery;
    delivery = null;
    choosing = false;
    deliver();
  }
  async function transfer(save) {
    if (choosing || working || frozen || blocked) return;
    const instance = p,
      token = p.frame.token;
    choosing = true;
    stopClock();
    try {
      const result = save
        ? await docs.download(spec.id + '-' + kit.programs[format].id + '-' + Date.now(), p.exportCurrent())
        : await docs.pick();
      delivery = () => {
        if (!result || instance !== p || token !== p.frame.token) return;
        if (save) {
          toast(api ? '已导出当前进度' : '已请求下载当前进度');
          return;
        }
        try {
          const preview = p.preview(result);
          const notice = available(p.info('incoming'))
            ? '将更新外部存档槽，保留上一份。'
            : '将使用独立的外部存档槽。';
          ask('导入存档', when(preview.time) + '　' + preview.caption + '\n' + notice, '导入并读取', () =>
            send('import', result)
          );
        } catch (e) {
          report(e);
        }
      };
    } catch (e) {
      delivery = () => report(e);
    }
    finishDelivery();
    schedule();
  }
  function slots(save) {
    if (!openSheet(save ? '保存进度' : '读取存档', 'slots')) return;
    $('transfer').hidden = false;
    $('transfer').textContent = save ? '导出当前位置' : '从文件导入';
    $('transfer').onclick = () => transfer(save);
    const all = ['1', '2', '3', '4', '5', '6'];
    if (!save) all.push('quick', 'resume', 'incoming');
    for (const k of all) {
      const info = p.info(k),
        label = caption(k),
        ok = available(info);
      const card = button('', () => {
        const perform = () => send(save ? 'save' : 'load', k);
        if (save && info)
          ask('覆盖' + label + '？', info.caption || '已有记录', '覆盖保存', perform, () => slots(save));
        else {
          closeSheet();
          perform();
        }
      });
      card.disabled = !save && !ok;
      const top = node('span');
      top.className = 'slotHead';
      top.append(node('b', label), node('small', ok ? when(info.time) : ''));
      const details = ok
        ? (info.backup ? '上一份 · ' : '') + info.caption
        : info?.error
          ? '记录不可用'
          : '空位';
      card.append(top, node('span', details));
      content.append(card);
    }
  }
  function showEndings() {
    if (!openSheet('已收听的结局')) return;
    collection().forEach((on, i) => content.append(node('p', on ? '◆　' + spec.endings[i] : '◇　尚未收听')));
  }
  function back() {
    if (blocked || choosing) return true;
    if (modal()) {
      closeSheet();
      return true;
    }
    if (working || frozen) return true;
    if (pace) {
      mode('');
      schedule();
      return true;
    }
    if (homeVisible()) return false;
    toTitle();
    return true;
  }
  const actions = {
    history,
    home: toTitle,
    save: () => slots(true),
    load: () => slots(false),
    saveQuick: () => send('save', 'quick'),
    loadQuick: () => send('load', 'quick')
  };
  for (const name of ['auto', 'fast']) {
    actions[name] = () => {
      if (!['text', 'timer'].includes(p.frame.phase)) return;
      mode(pace === name ? '' : name);
      schedule();
    };
  }
  for (const [id, b] of Object.entries(menu))
    b.onclick = () => {
      if (control()) {
        if (!['auto', 'fast'].includes(id)) mode('');
        actions[id]();
      }
    };
  $('close').onclick = closeSheet;
  scrim.onclick = e => {
    if (e.target === scrim) closeSheet();
  };
  $('endings').onclick = showEndings;
  $('start').onclick = () => send('newGame');
  $('resume').onclick = () => send('continue');
  $('backTitle').onclick = () => activate(format);
  $('loadHome').onclick = () => (hasSlots ? slots(false) : transfer(false));
  $('endLoad').onclick = () => slots(false);
  bindTouch(document, () => !working && !frozen && !choosing);
  const field = $('field');
  let finger = null;
  function tap(token) {
    if (pace) {
      mode('');
      schedule();
      return;
    }
    advance(token);
  }
  field.onpointerdown = e => {
    if (!control() || !e.isPrimary || e.button !== 0) {
      finger = null;
      return;
    }
    field.setPointerCapture(e.pointerId);
    finger = { id: e.pointerId, x: e.clientX, y: e.clientY, token: p.frame.token, px: 0, py: 0 };
  };
  field.onpointermove = e => {
    if (finger?.id !== e.pointerId) return;
    finger.px = Math.max(finger.px, Math.abs(finger.x - e.clientX));
    finger.py = Math.max(finger.py, Math.abs(finger.y - e.clientY));
  };
  field.onpointercancel = () => {
    finger = null;
  };
  field.onpointerup = e => {
    const prev = finger;
    finger = null;
    if (!control() || !prev || prev.id !== e.pointerId || prev.token !== p.frame.token) return;
    const dy = prev.y - e.clientY,
      dx = Math.abs(prev.x - e.clientX);
    const action = intent(host, dy, Math.max(prev.px, dx), Math.max(prev.py, Math.abs(dy)));
    if (action === 2) history();
    else if (action === 1) tap(prev.token);
  };
  field.onclick = e => {
    if (e.detail === 0 && control()) tap(p.frame.token);
  };
  field.onwheel = e => {
    if (e.deltaY < -25) history();
  };
  let heldSpace = false;
  document.addEventListener('keyup', e => {
    if (heldSpace && (e.code === 'Space' || e.key === ' ')) {
      // A focused button can synthesize a second click on Space release.
      e.preventDefault();
      heldSpace = false;
    }
  });
  window.addEventListener('blur', () => {
    heldSpace = false;
    finger = null;
  });
  document.addEventListener('keydown', e => {
    if (e.repeat && heldSpace && e.key === ' ') e.preventDefault();
    if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      back();
      return;
    }
    if (!control() || !started()) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      history();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (document.activeElement?.matches('button:focus-visible') && document.activeElement !== field) return;
      if (e.key === ' ') heldSpace = true;
      e.preventDefault();
      tap(p.frame.token);
    }
  });
  window.addEventListener('resize', () => {
    if (p?.frame.phase === 'text') paginate(fullText);
  });
  document.addEventListener('visibilitychange', lifecycle);
  window.vnPause = v => {
    nativePause = v;
    lifecycle();
  };
  window.vnBack = back;
  $('retry').onclick = async () => {
    if (!blocked || working || frozen) return;
    if (blocked.event) {
      const { op, value } = blocked.event;
      blocked = null;
      return send(op, value);
    }
    working = true;
    audio.start();
    try {
      await render(blocked.reloaded, blocked.silent);
      if (!blocked) await tryCheckpoint();
    } catch (e) {
      report(e);
    } finally {
      settled();
    }
  };
  $('abortScene').onclick = () => {
    if (blocked) activate(format);
  };
  await activate(format);
  $('boot').hidden = true;
  stage.classList.remove('boot');
}
