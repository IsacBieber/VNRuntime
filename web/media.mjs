import { DecodedCache, readMedia } from './resources.mjs';

export class Stage {
  constructor(canvas, assets, host = null) {
    this.host = host;
    this.width = canvas.width;
    this.height = canvas.height;
    canvas.addEventListener?.('contextrestored', () => {
      this.previous = this.key = null;
      this.releaseBackdrop();
    });
    this.previous = null;
    this.stats = { full: 0, partial: 0, clipped: 0, pixels: 0 };
    this.canvas = canvas;
    this.assets = assets;
    this.images = new DecodedCache(
      48 * 1024 * 1024,
      k => this.load(k),
      im => im.naturalWidth * im.naturalHeight * 4
    );
    this.context = canvas.getContext('2d');
    this.cache = [];
    this.key = null;
    this.drawCount = 0;
    this.backdrop = null;
  }
  async load(key) {
    const v = this.assets[key];
    if (!v?.mime.startsWith('image/')) throw Error('缺少图片 ' + key);
    const data = await readMedia(v);
    const url = URL.createObjectURL(new Blob([data], { type: v.mime }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (!(img.naturalWidth && img.naturalHeight)) throw Error('缺少图片 ' + key);
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  async prepare(f, poster) {
    const needed = new Set();
    if (f.phase === 'title') needed.add(poster);
    else for (const layer of [...f.layers, ...(f.before || [])]) if (layer.asset) needed.add(layer.asset);
    this.images.pin(needed);
    await Promise.all([...needed].map(k => this.images.request(k)));
  }
  scene(ctx, layers) {
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const { asset, x, y, opacity } of layers) {
      if (!asset || !opacity) continue;
      const img = this.images.get(asset);
      if (!img) throw Error('未绑定图层 ' + asset);
      ctx.globalAlpha = opacity / 255;
      ctx.drawImage(img, x, y);
    }
    ctx.globalAlpha = 1;
  }
  geometry(layers) {
    // Snapshot scalars only. Retaining decoded images would defeat the LRU.
    return layers.map(({ asset, x, y, opacity }) => {
      if (!asset || !opacity) return null;
      const image = this.images.get(asset);
      if (!image) throw Error('未绑定图层 ' + asset);
      const crop = this.assets[asset]?.crop;
      if (
        crop &&
        Number.isInteger(x) &&
        Number.isInteger(y) &&
        crop[0] === image.naturalWidth &&
        crop[1] === image.naturalHeight
      ) {
        const [, , sx, sy, w, h] = crop;
        return { asset, x: x + sx, y: y + sy, sx, sy, opacity, w, h };
      }
      return { asset, x, y, sx: 0, sy: 0, opacity, w: image.naturalWidth, h: image.naturalHeight };
    });
  }
  releaseBackdrop() {
    if (!this.backdrop) return;
    this.backdrop.canvas.width = this.backdrop.canvas.height = 1;
    this.backdrop = this.previous = null;
  }
  // A stationary beam of light behind a moving sprite used to expand every
  // dirty rect to the whole beam. Flatten only the immutable bottom prefix
  // once for this animation. Never reorder a layer above a moving object.
  flatten(frame, next) {
    const tracks = frame.tracks || frame.motion;
    const width = this.canvas.width,
      height = this.canvas.height;
    const first = frame.motion
      ? frame.motion.index
      : frame.tracks?.reduce((n, t) => Math.min(n, t.index), next.length);
    if (
      !tracks ||
      first < 2 ||
      width * height > 2097152 ||
      !next.slice(1, first).some(g => g && g.w * g.h >= (width * height) / 16)
    ) {
      this.releaseBackdrop();
      return;
    }
    if (this.backdrop?.tracks !== tracks) {
      this.releaseBackdrop();
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      this.scene(ctx, frame.layers.slice(0, first));
      const current = (this.backdrop = { tracks, canvas });
      canvas.addEventListener('contextlost', () => {
        if (this.backdrop === current) {
          this.releaseBackdrop();
          this.key = null;
        }
      });
      this.previous = null;
    }
    next.fill(null, 0, first);
    next[0] = { asset: this.backdrop.canvas, x: 0, y: 0, sx: 0, sy: 0, w: width, h: height, opacity: 255 };
  }
  paint(layers, frame) {
    const { width, height } = this.canvas;
    const ctx = this.context;
    const next = this.host && this.geometry(layers);
    if (next) this.flatten(frame, next);
    const damage = this.host?.regions(width, height, this.previous, next);
    // Never trust a partially painted frame after a decode or context failure.
    this.previous = this.key = null;
    if (!damage) {
      if (!this.backdrop) this.scene(ctx, layers);
      else {
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(this.backdrop.canvas, 0, 0);
        for (let k = 1; k < next.length; k++) {
          if (!next[k]) continue;
          const { asset, x, y, opacity } = layers[k];
          ctx.globalAlpha = opacity / 255;
          ctx.drawImage(this.images.get(asset), x, y);
        }
        ctx.globalAlpha = 1;
      }
      this.stats.full++;
      this.stats.pixels += width * height;
    } else if (damage.rects.length) {
      // Clear before composing in z order. Replaying the background for
      // each box keeps intersections from blending a translucent layer twice.
      const r = damage.rects;
      for (let i = 0; i < r.length; i += 4) {
        ctx.clearRect(r[i], r[i + 1], r[i + 2] - r[i], r[i + 3] - r[i + 1]);
        for (const g of next) {
          if (!g) continue;
          const x = Math.max(r[i], g.x),
            y = Math.max(r[i + 1], g.y);
          const w = Math.min(r[i + 2], g.x + g.w) - x,
            h = Math.min(r[i + 3], g.y + g.h) - y;
          if (w <= 0 || h <= 0) continue;
          const img = typeof g.asset === 'string' ? this.images.get(g.asset) : g.asset;
          ctx.globalAlpha = g.opacity / 255;
          const full =
            x <= Math.max(0, g.x) &&
            y <= Math.max(0, g.y) &&
            x + w >= Math.min(width, g.x + g.w) &&
            y + h >= Math.min(height, g.y + g.h);
          // A clipped, translucent draw can round differently in Chromium.
          // Retain the original origin and full source for those sprites.
          if (
            full &&
            (g.opacity !== 255 ||
              (!g.sx &&
                !g.sy &&
                g.w === (img.naturalWidth ?? img.width) &&
                g.h === (img.naturalHeight ?? img.height)))
          )
            ctx.drawImage(img, g.x - g.sx, g.y - g.sy);
          else ctx.drawImage(img, g.sx + x - g.x, g.sy + y - g.y, w, h, x, y, w, h);
        }
        ctx.globalAlpha = 1;
      }
      this.stats.partial++;
      this.stats.pixels += damage.pixels;
    } else {
      this.stats.clipped++;
    }
    this.previous = next;
  }
  poster(asset) {
    this.releaseBackdrop();
    this.previous = this.key = null;
    this.scene(this.context, [{ asset, x: 0, y: 0, opacity: 255 }]);
    this.cache = [];
    this.drawCount++;
  }
  draw(f) {
    const ctx = this.context;
    if (this.canvas.width !== this.width || this.canvas.height !== this.height) {
      this.releaseBackdrop();
      this.width = this.canvas.width;
      this.height = this.canvas.height;
      this.previous = this.key = null;
    }
    if (this.backdrop && this.backdrop.tracks !== (f.tracks || f.motion)) this.releaseBackdrop();
    const stamp = layers => JSON.stringify(layers.map(l => [l.asset, l.x, l.y, l.opacity]));
    const key = this.canvas.width + 'x' + this.canvas.height + ':' + stamp(f.layers);
    if (f.before) {
      // Cache both flattened layers for the duration of a dissolve.
      this.previous = null;
      const id = stamp(f.before) + '>' + key;
      if (this.key !== id) {
        this.key = null;
        const sources = [f.before, f.layers];
        for (let k = 0; k < 2; k++) {
          const c = this.cache[k] ?? document.createElement('canvas');
          c.width = this.canvas.width;
          c.height = this.canvas.height;
          this.scene(c.getContext('2d'), sources[k]);
          this.cache[k] = c;
        }
        this.key = id;
      }
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1 - f.mix;
      ctx.drawImage(this.cache[0], 0, 0);
      ctx.globalAlpha = f.mix;
      ctx.drawImage(this.cache[1], 0, 0);
      ctx.restore();
    } else {
      if (key === this.key) return;
      this.paint(f.layers, f);
      this.key = key;
      if (this.cache.length) {
        for (const c of this.cache) c.width = c.height = 1;
        this.cache = [];
      }
    }
    this.drawCount++;
  }
}

export class Mixer {
  constructor(assets, report) {
    this.assets = assets;
    this.report = report;
    this.buffers = new DecodedCache(
      16 * 1024 * 1024,
      async key => {
        const file = this.assets[key];
        if (!file?.mime.startsWith('audio/')) throw Error(key);
        const bytes = await readMedia(file);
        return this.ctx.decodeAudioData(bytes.buffer);
      },
      pcm => pcm.length * pcm.numberOfChannels * 4
    );
    this.live = new Set();
    this.musicKey = '';
    this.voiceKey = '';
    this.music = null;
    this.voice = null;
    this.mute = false;
    this.frozen = false;
  }
  start() {
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.connect(this.ctx.destination);
        this.master.gain.value = this.mute ? 0 : 0.68;
      }
      if (!this.frozen && this.ctx.state === 'suspended')
        this.ctx.resume().catch(() => this.report('音频等待用户操作'));
    } catch {
      this.report('此设备未开启音频');
    }
  }
  silence(v) {
    this.mute = v;
    if (this.master) this.master.gain.value = v ? 0 : 0.68;
  }
  freeze(v) {
    this.frozen = v;
    if (!this.ctx) return;
    const request = v ? this.ctx.suspend() : this.ctx.resume();
    request.catch(() => this.report('音频暂停，请点按继续'));
  }
  stop(item, fade = 0) {
    if (!item || !this.live.delete(item)) return;
    if (!item.source) return;
    const now = this.ctx.currentTime;
    item.gain.gain.cancelScheduledValues(now);
    item.gain.gain.setValueAtTime(item.gain.gain.value, now);
    item.gain.gain.linearRampToValueAtTime(0, now + fade / 1000);
    item.source.stop(now + fade / 1000 + 0.002);
  }
  clear() {
    for (const item of this.live) this.stop(item);
    this.musicKey = '';
    this.voiceKey = '';
    this.music = this.voice = null;
  }
  play(asset, volume, loop = false, fade = 0) {
    if (!this.ctx || !asset) return null;
    const item = {};
    this.live.add(item);
    const ctx = this.ctx;
    const load = async () => {
      const buffer = await this.buffers.request(asset);
      if (!this.live.has(item)) return;
      const src = (item.source = ctx.createBufferSource()),
        gain = (item.gain = ctx.createGain());
      src.buffer = buffer;
      src.loop = loop;
      gain.gain.value = fade ? 0 : volume / 100;
      if (fade) gain.gain.linearRampToValueAtTime(volume / 100, ctx.currentTime + fade / 1000);
      src.connect(gain);
      gain.connect(this.master);
      src.onended = () => {
        src.disconnect();
        gain.disconnect();
        this.live.delete(item);
      };
      src.start();
    };
    load().catch(() => {
      if (this.live.delete(item)) this.report('无法解码音频 ' + asset);
    });
    return item;
  }
  replay(asset, volume) {
    this.stop(this.voice);
    this.voice = this.play(asset, volume);
  }
  sync(f, reloaded) {
    if (reloaded) this.clear();
    const mk = f.music.asset + '-' + f.music.revision;
    if (mk !== this.musicKey) {
      this.musicKey = mk;
      this.stop(this.music, f.music.fade);
      this.music = this.play(f.music.asset, f.music.volume, true, f.music.fade);
    }
    if (!reloaded) for (const v of f.effects) this.play(v.asset, v.volume);
    const vk = f.voice.asset;
    if (vk !== this.voiceKey || (vk && f.phase === 'text' && this.lastPhase === 'text')) {
      this.voiceKey = vk;
      this.replay(f.voice.asset, f.voice.volume);
    }
    this.lastPhase = f.phase;
  }
}
