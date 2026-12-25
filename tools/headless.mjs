// A disposable Chrome used only for the local build and regression page.
// The debugging pipe is private to the child. No TCP listener or user profile.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
export async function browser(run) {
  const chrome = [
    process.env.CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome'
  ].find(x => x && fs.existsSync(x));
  if (!chrome) throw Error('Set CHROME to a Chromium browser for isolated UI verification');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vnr-check-'));
  const proc = spawn(
    chrome,
    [
      '--headless=new',
      '--disable-extensions',
      '--no-first-run',
      '--no-default-browser-check',
      '--user-data-dir=' + profile,
      '--disable-sync',
      '--mute-audio',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-gpu',
      '--hide-scrollbars',
      '--remote-debugging-pipe',
      'about:blank'
    ],
    { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true }
  );
  const requests = new Map(),
    errors = [],
    seen = [],
    downloads = new Map();
  let serial = 0,
    buf = '',
    detail = '';
  proc.stderr.on('data', d => {
    detail = (detail + d).slice(-400);
  });
  const exit = once(proc, 'exit').then(() => {
    for (const cb of requests.values()) cb.reject(new Error('Chrome exited ' + detail));
  });
  proc.stdio[4].setEncoding('utf8');
  proc.stdio[4].on('data', str => {
    buf += str;
    for (let n = buf.indexOf('\0'); n >= 0; n = buf.indexOf('\0')) {
      const m = JSON.parse(buf.slice(0, n));
      buf = buf.slice(n + 1);
      if (m.method === 'Runtime.exceptionThrown')
        errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled') seen.push(m.params.args.map(x => x.value).join(' '));
      if (m.method === 'Browser.downloadProgress') downloads.set(m.params.guid, m.params);
      const cb = requests.get(m.id);
      if (!cb) continue;
      requests.delete(m.id);
      clearTimeout(cb.timer);
      if (m.error) cb.reject(Error(m.error.message));
      else cb.resolve(m.result);
    }
  });
  const command = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++serial;
      const timer = setTimeout(() => {
        requests.delete(id);
        reject(Error('Chrome timeout ' + method + ' ' + detail));
      }, 30000);
      timer.unref();
      requests.set(id, { resolve, reject, timer });
      proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  try {
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, p) => command(method, p, sessionId);
    const evaluate = async expression => {
      const v = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true
      });
      if (v.exceptionDetails) throw Error(v.exceptionDetails.exception?.description || v.exceptionDetails.text);
      return v.result.value;
    };
    const navigate = async file => {
      const url = pathToFileURL(path.resolve(file)).href;
      const { errorText } = await send('Page.navigate', { url });
      if (errorText) throw Error(errorText);
      for (let i = 0; i < 160; i++) {
        await sleep(25);
        try {
          if (
            await evaluate('location.href === ' + JSON.stringify(url) + ' && document.readyState==="complete"')
          )
            return;
        } catch {}
      }
      throw Error('Navigation failed ' + url);
    };
    const resize = (width, height, mobile = false) =>
      send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    const shot = async name => {
      const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      fs.writeFileSync(name, Buffer.from(img.data, 'base64'));
    };
    await send('Runtime.enable');
    await send('Page.enable');
    const allowDownloads = dir =>
      command('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: path.resolve(dir),
        eventsEnabled: true
      });
    const result = await run({
      allowDownloads,
      downloads,
      send,
      evaluate,
      navigate,
      resize,
      shot,
      errors,
      seen,
      sleep
    });
    if (errors.length) throw Error(errors.join('\n').slice(-1200));
    return result;
  } finally {
    if (proc.exitCode === null) await command('Browser.close').catch(() => {});
    await Promise.race([exit, sleep(2500, undefined, { ref: false })]);
    if (proc.exitCode === null) proc.kill();
    if (path.dirname(profile) === os.tmpdir() && path.basename(profile).startsWith('vnr-check-'))
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}
