import fs from 'node:fs';
import assert from 'node:assert/strict';
import { browser } from '../tools/headless.mjs';
import { controls } from './ui-kit.mjs';

fs.mkdirSync('out/ui', { recursive: true });
const game = JSON.parse(fs.readFileSync('examples/radio.project.json', 'utf8'));
const post = JSON.parse(fs.readFileSync('examples/postcard.project.json', 'utf8'));
const report = {
  groups: [],
  paths: [],
  stages: [],
  snapshots: {},
  device: 'Isolated muted desktop Chrome, emulated touch'
};
const ok = message => {
  console.log('PASS', message);
  report.groups.push(message);
};
const first = '今晚过后，岛上最后一座电台就要拆了。',
  second = '我来取走值班室的钥匙，却听见了自己的呼号。';
const source = 'out/app/index.html';
await browser(async p => {
  const { ev, open, wait, phase, msg, tap, tool, swipe, pick, digest, shot, text, pause } = controls(p);
  const title = async () => {
    await tool('home');
    await tap('#content .primary');
    await phase('title');
  };
  const reload = async file => {
    await p.send('Page.navigate', { url: 'about:blank' });
    await p.sleep(40);
    await open(file || source);
  };
  const key = async key => {
    const params = { key, code: key === ' ' ? 'Space' : key };
    await p.send('Input.dispatchKeyEvent', { ...params, type: 'keyDown' });
    await p.send('Input.dispatchKeyEvent', { ...params, type: 'keyUp' });
    await p.sleep(40);
  };
  const end = async () => {
    await tap('#backTitle');
    await phase('title');
  };
  const enabled = sel => ev('!document.querySelector(' + JSON.stringify(sel) + ').disabled');
  const visible = sel =>
    ev('document.querySelector(' + JSON.stringify(sel) + ').getBoundingClientRect().width>0');
  const format = () => ev('document.getElementById("stage").dataset.format');
  const secondOption = async () => {
    await tool('fast');
    await phase('choice');
    assert.equal(await text('#prompt'), '最后一次发报。');
  };
  const back = async () => {
    const result = await ev('window.vnBack()');
    await p.sleep(42);
    return result;
  };
  await p.resize(880, 392, true);
  await open();
  assert.equal(await format(), 'kag');
  assert.equal(await back(), false);
  assert.equal(await visible('#resume'), false);
  assert.equal(await text('#loadHome'), '导入存档');
  await shot('home');
  await tap('#sound');
  await tap('#sound');
  await tap('#start');
  await phase('text');
  assert.equal(await msg(), first);
  const { center, touch } = controls(p);
  const [cx,cy] = await center('#field', 0.46);
  for (const stop of ['touchEnd','touchCancel']) {
    await touch('touchStart', cx, cy);
    await touch('touchMove', cx+68, cy-8);
    await p.sleep(45);
    await touch('touchMove', cx, cy);
    await p.sleep(45);
    await touch(stop);
    await p.sleep(80);
    assert.equal(await msg(), first);
    assert.equal(await visible('#scrim'), false);
  }
  ok('drag and return or cancel cannot advance a line');
  const poster = await digest();
  await shot('line');
  await tap('#field');
  assert.equal(await msg(), second);
  assert.equal(await digest(), poster);
  await swipe('#field', 0.63, 0.24);
  assert.equal(await text('#sheetTitle'), '阅读历史');
  assert.deepEqual(await ev('[...document.querySelectorAll("#content p")].map(e=>e.textContent)'), [
    first,
    second
  ]);
  await shot('history');
  assert.equal(await back(), true);
  assert.equal(await visible('#scrim'), false);
  assert.equal(await msg(), second);
  ok('one tap per line, swipe up, history, native back');
  await tool('saveQuick');
  await wait('!document.querySelector("[data-do=loadQuick]").disabled', 700);
  await tool('save');
  await shot('manual');
  await tap('#content button:nth-child(1)');
  assert.equal(await text('#toast'), '已保存到 存档 01');
  await tap('#field');
  await phase('timer');
  assert.equal(await enabled('[data-do=save]'), false);
  assert.equal(await visible('#tools'), true);
  await pause(true);
  await p.sleep(430);
  await phase('timer', 150);
  await tap('#field');
  await phase('timer', 150);
  await pause(false);
  await phase('text');
  assert.equal(await msg(), '观测站，听得到吗？');
  await tool('save');
  await tap('#content button:nth-child(1)');
  assert.equal(await text('#sheetTitle'), '覆盖存档 01？');
  await tap('#content .secondary');
  await tap('#close');
  await tool('load');
  await tap('#content button:nth-child(1)');
  assert.equal(await msg(), second);
  await tap('#field');
  await tap('#field');
  await phase('text');
  assert.equal(await msg(), '观测站，听得到吗？');
  await tool('loadQuick');
  assert.equal(await msg(), second);
  await tool('auto');
  assert(await visible('#tag'));
  await tap('#field');
  assert.equal(await visible('#tag'), false);
  assert.equal(await msg(), second);
  await tool('auto');
  await phase('timer', 4800);
  await phase('text');
  assert.equal(await msg(), '观测站，听得到吗？');
  assert.equal(await back(), true);
  assert.equal(await visible('#tag'), false);
  await tool('saveQuick');
  await pause(true);
  await pause(false);
  await reload();
  assert(await visible('#resume'));
  await tap('#resume');
  assert.equal(await msg(), '观测站，听得到吗？');
  ok('manual and quick slots, cancel overwrite, pause, real AUTO, cold resume');
  await ev(
    '(()=>{const k=Object.keys(localStorage).find(k=>k.endsWith(":quick"));localStorage.setItem(k,"bad");})()'
  );
  await tool('loadQuick');
  assert.equal(await msg(), second);
  assert.equal(await text('#toast'), '最新记录不可用，已读入上一份');
  await title();
  await tap('#formats button:nth-child(2)');
  assert.equal(await format(), 'bgi');
  assert.equal(await visible('#resume'), false);
  assert.equal(await text('#loadHome'), '导入存档');
  await tap('#formats button:nth-child(1)');
  await tap('#resume');
  assert.equal(await msg(), second);
  await title();
  ok('damaged primary recovers from backup and script scopes remain separate');

  const each = {};
  for (const engine of ['kag', 'bgi']) {
    if (engine === 'bgi') await tap('#formats button:nth-child(2)');
    assert.equal(await format(), engine);
    each[engine] = [];
    for (let route = 0; route < 4; route++) {
      const images = [];
      await tap('#start');
      assert.equal(await msg(), first);
      await tool('fast');
      await phase('choice');
      assert.equal(await text('#prompt'), '把灯转向哪里？');
      assert.equal(await visible('#tag'), false);
      assert.equal(await enabled('[data-do=fast]'), false);
      images.push(await digest());
      if (route === 0) {
        await shot('choose-' + engine);
        await tool('save');
        await tap('#content button:nth-child(2)');
        await pick(1);
        await tool('load');
        await tap('#content button:nth-child(2)');
        await phase('choice');
        assert.equal(await text('#prompt'), '把灯转向哪里？');
      }
      await pick(route & 1);
      await phase('text');
      images.push(await digest());
      assert.notEqual(images[1], images[0]);
      if (route === 0) {
        await tap('#field');
        await phase('timer');
        assert(await visible('#tools'));
        await p.sleep(180);
        await pause(true);
        const held = await digest();
        await p.sleep(810);
        assert.equal(await digest(), held);
        await phase('timer', 100);
        await pause(false);
        await phase('text');
        assert.match(await msg(), /看到了/);
        images.push(await digest());
        await tap('#field');
        await phase('timer');
        await p.sleep(220);
        await shot('fade-' + engine);
        await phase('text');
        assert.match(await msg(), /星星/);
        images.push(await digest());
      }
      await secondOption();
      images.push(await digest());
      if (route === 1) {
        await tool('history');
        await shot('long-history-' + engine);
        const pos = await ev('document.getElementById("content").scrollTop');
        assert(pos > 0);
        assert(
          await ev(
            '(()=>{const c=document.getElementById("content");return c.getBoundingClientRect().bottom<=innerHeight&&Math.abs(c.scrollTop+c.clientHeight-c.scrollHeight)<=1})()'
          )
        );
        await swipe('#content', 0.22, 0.77);
        assert((await ev('document.getElementById("content").scrollTop')) < pos);
        await tap('#close');
        await phase('choice');
      }
      await pick((route >> 1) & 1);
      await phase('text');
      await tool('fast');
      await phase('end');
      const ending = await text('#endTitle');
      assert.equal(ending, game.endings[route]);
      images.push(await digest());
      each[engine].push(images);
      if (route === 0) await shot('ending-' + engine);
      report.paths.push({ engine, route, ending, images: images.length });
      await end();
    }
    assert.equal(await text('#endings span'), '结局 4 / 4');
    await tap('#endings');
    assert.equal(await ev('document.querySelectorAll("#content p").length'), 4);
    await tap('#close');
    ok(engine + ' real touch four endings and chapter visuals');
  }
  assert.deepEqual(each.kag, each.bgi);
  report.snapshots = each;
  ok('two frontends match every byte of canvas pixels at ' + each.kag.flat().length + ' paired checkpoints');
  await reload();
  assert.equal(await format(), 'bgi');
  await tap('#loadHome');
  await tap('#content button:nth-child(2)');
  await phase('choice');
  await key('ArrowUp');
  assert.equal(await text('#sheetTitle'), '阅读历史');
  await key('Escape');
  assert.equal(await visible('#scrim'), false);
  await pick(0);
  await key(' ');
  await phase('timer');
  await key('Enter');
  await phase('text');
  assert.match(await msg(), /看到了/);
  ok('reload remembers adapter, keyboard opens history, skips motion');
  await p.resize(390, 844, true);
  await reload('out/postcard/index.html');
  assert.equal(await visible('#formats'), false);
  assert.equal(await visible('#resume'), false);
  await shot('postcard');
  for (const route of [0, 1]) {
    await tap('#start');
    await tool('fast');
    await phase('choice');
    await pick(route);
    await tool('fast');
    await phase('end');
    assert.equal(await text('#endTitle'), post.endings[route]);
    await end();
  }
  await reload();
  assert.equal(await format(), 'bgi');
  ok('independent single-script production, portrait, no host rules');
  assert.deepEqual(p.errors, []);
  report.console = p.seen;
});
fs.writeFileSync('out/browser.json', JSON.stringify(report, null, 2) + '\n');
