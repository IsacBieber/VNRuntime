import assert from 'node:assert/strict';

export function controls(p) {
  const ev = p.evaluate;
  const wait = async (expression, ms = 5000) => {
    const until = Date.now() + ms;
    do {
      if (await ev(expression)) return;
      await p.sleep(20);
    } while (Date.now() < until);
    throw Error(
      'Timed out waiting for ' + expression + '; screen ' + (await ev('document.body.innerText.slice(0,240)'))
    );
  };
  const phase = (value, ms) =>
    wait('document.getElementById("stage").dataset.phase===' + JSON.stringify(value), ms);
  const msg = () => ev('document.getElementById("message").textContent');
  const shot = name => p.shot('out/ui/' + name + '.png');
  const text = selector => ev('document.querySelector(' + JSON.stringify(selector) + ').textContent');
  const touch = async (type, x = 0, y = 0) =>
    p.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: (type === 'touchEnd' || type === 'touchCancel') ? [] : [{ x, y, id: 1, radiusX: 2, radiusY: 2 }]
    });
  async function center(sel, fracY = 0.5) {
    const q = JSON.stringify(sel);
    const v = await ev(
      '(()=>{const b=document.querySelector(' +
        q +
        ');if(!b)return null;const r=b.getBoundingClientRect();' +
        'const x=r.x+r.width/2,y=r.y+r.height*' +
        Number(fracY) +
        ';const hit=document.elementFromPoint(x,y);' +
        'return {x,y,ok:b.contains(hit)&&r.width>0&&r.height>0&&!b.disabled,hit:hit?.id||hit?.tagName,disabled:b.disabled};})()'
    );
    assert(
      v?.ok,
      sel + ' unreachable ' + JSON.stringify(v) + ' ' + (await ev('document.body.innerText.slice(0,120)'))
    );
    return [v.x, v.y];
  }
  const tap = async (sel, where = 0.5) => {
    const [x, y] = await center(sel, where);
    await touch('touchStart', x, y);
    await touch('touchEnd');
    await p.sleep(43);
  };
  const swipe = async (sel, from, to) => {
    const [x, y] = await center(sel, from);
    const [, dy] = await center(sel, to);
    await touch('touchStart', x, y);
    for (let i = 1; i <= 6; i++) {
      await touch('touchMove', x, y + ((dy - y) * i) / 6);
      await p.sleep(19);
    }
    await touch('touchEnd');
    await p.sleep(80);
  };
  const tool = key => tap('[data-do="' + key + '"]');
  const pick = n => tap('#options button:nth-child(' + (n + 1) + ')');
  const open = async (file = 'out/app/index.html') => {
    await p.navigate(file);
    await wait('document.getElementById("boot")?.hidden===true');
    await phase('title');
  };
  const pause = async v => {
    await ev('window.vnPause(' + v + ');true');
    await p.sleep(20);
  };
  const digest = () =>
    ev(
      '(async()=>{const c=document.getElementById("scene");const d=c.getContext("2d").getImageData(0,0,c.width,c.height);return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",d.data))).map(v=>v.toString(16).padStart(2,"0")).join("")})()'
    );
  return { ev, wait, phase, shot, msg, tap, swipe, pick, tool, open, text, pause, digest, center, touch };
}
