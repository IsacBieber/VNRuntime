import { unbase64 } from '../lib/machine.mjs';

// Decoded objects are expensive. Charge pixels or PCM bytes, not file size.
// In-flight requests share a promise. Failed loads are never retained.
export class DecodedCache {
  constructor(limit, load, weigh) {
    this.limit = limit;
    this.load = load;
    this.weigh = weigh;
    this.ready = new Map();
    this.pending = new Map();
    this.visible = new Set();
    this.cost = 0;
  }
  get(key) {
    const entry = this.ready.get(key);
    if (!entry) return undefined;
    this.ready.delete(key);
    this.ready.set(key, entry);
    return entry.value;
  }
  pin(keys) {
    this.visible = new Set(keys);
    this.trim();
  }
  trim() {
    if (this.cost <= this.limit) return;
    for (const [key, entry] of this.ready) {
      if (this.visible.has(key)) continue;
      this.ready.delete(key);
      this.cost -= entry.cost;
      if (this.cost <= this.limit) break;
    }
  }
  request(key) {
    const hit = this.get(key);
    if (hit !== undefined) return Promise.resolve(hit);
    if (this.pending.has(key)) return this.pending.get(key);
    const task = Promise.resolve()
      .then(() => this.load(key))
      .then(value => {
        const cost = this.weigh(value);
        if (!Number.isSafeInteger(cost) || cost < 1) throw Error('Invalid decoded size ' + key);
        this.ready.set(key, { value, cost });
        this.cost += cost;
        this.trim();
        return value;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }
}

async function fromPackage(api, file) {
  const bytes = new Uint8Array(file.size);
  let offset = 0;
  while (offset < bytes.length) {
    const part = unbase64(api.media(file.path, offset));
    if (!part.length || part.length > bytes.length - offset) throw Error('Invalid media chunk');
    bytes.set(part, offset);
    offset += part.length;
    if (offset < bytes.length) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return bytes;
}
async function verified(data, file) {
  if (data.byteLength !== file.size) throw Error('Media length mismatch');
  if (globalThis.crypto?.subtle) {
    const hash = await globalThis.crypto.subtle.digest('SHA-256', data);
    const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    if (hex !== file.sha) throw Error('Media digest mismatch');
  }
  return data;
}

export async function readMedia(file, api = globalThis.VNHost) {
  if (file.data) return unbase64(file.data);
  if (
    !Number.isInteger(file.size) ||
    file.size <= 0 ||
    file.size > 32 * 1024 * 1024 ||
    !/^media\/[0-9a-f]{64}\.(jpg|jpeg|png|webp|wav|mp3|ogg)$/.test(file.path) ||
    file.path.slice(6, 70) !== file.sha
  )
    throw Error('Invalid media entry');
  // On Android the request is served from AssetManager, never the Internet.
  // Some WebViews block even intercepted origins. In that case the same
  // allowlisted package member is read through a bounded bridge.
  const controller = new AbortController();
  const handle = setTimeout(() => controller.abort(), 8000);
  try {
    const rsp = await fetch(file.path, { signal: controller.signal, redirect: 'error', credentials: 'omit' });
    if (!rsp.ok) throw Error('Media HTTP ' + rsp.status);
    const data = new Uint8Array(await rsp.arrayBuffer());
    return await verified(data, file);
  } catch (e) {
    if (!api?.media) throw e;
    return verified(await fromPackage(api, file), file);
  } finally {
    clearTimeout(handle);
  }
}
