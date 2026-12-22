// Keys for photo pixels are content-addressed. Two versions of the same photo
// can still have different exposure data, so grids are keyed by version.
const edges = [64, 256, 512, 1024, 2048];
const budget = 128 * 1024 * 1024;

function request(args) {
  const { port1, port2 } = new MessageChannel();
  return new Promise((resolve, reject) => {
    port1.onmessage = ({ data }) => {
      port1.close();
      if (data instanceof ArrayBuffer) resolve(data);
      else reject(new Error(String(data)));
    };
    parent.postMessage({ type: 'skyData', ...args }, location.origin, [port2]);
  });
}

async function load({ image, edge, grid, width, height }) {
  const { path, work, src } = image;
  if (grid) {
    const values = image.grid
      ? new Uint16Array(await request({ grid: true, work, id: src || work, path }))
      : null;
    if (values && values.length !== width * height) throw new Error('曝光网格尺寸不符');
    return { values, close() { if (this.overlay) this.overlay.width = 0; } };
  }
  if (!edge) {
    const original = new Image();
    original.src = image.url;
    await original.decode();
    if (original.naturalWidth !== width || original.naturalHeight !== height)
      throw new Error('原图尺寸不符');
    return createImageBitmap(original);
  }
  for (const refresh of [false, true]) {
    const bytes = await request({ path, edge, refresh });
    try {
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
      if (bitmap.width === width && bitmap.height === height) return bitmap;
      bitmap.close();
      throw new Error('贴图尺寸不符');
    } catch (error) {
      // Regenerate a damaged preview from its original once.
      if (refresh) throw error;
    }
  }
}

function levels(image) {
  const [w, h] = image.size, long = Math.max(w, h);
  return [...edges.filter(edge => edge < long), 0].map(edge => {
    const scale = edge ? edge / long : 1;
    const width = Math.max(1, Math.round(w * scale));
    const height = Math.max(1, Math.round(h * scale));
    return { key: image.path + ':' + edge, image, edge, width, height, bytes: width * height * 4 };
  });
}

export class AtlasTextures {
  constructor(redraw, decode = load, limit = budget) {
    this.redraw = redraw;
    this.decode = decode;
    this.limit = limit;
    this.bytes = 0;
    this.cache = new Map();
    this.levels = new WeakMap();
    this.pending = new Set();
    this.failed = new Set();
    this.plan = new Map();
    this.wanted = new Map();
  }

  moving() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.redraw(); }, 150);
  }

  touch(key) {
    const entry = this.cache.get(key);
    if (!entry) return;
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  photo(image, pixels, priority) {
    const key = image.path;
    let item = this.wanted.get(key);
    if (!item) {
      if (!this.levels.has(image)) this.levels.set(image, levels(image));
      item = { levels: this.levels.get(image), pixels: 0, priority };
      this.wanted.set(key, item);
    }
    item.pixels = Math.max(item.pixels, pixels);
    item.priority = Math.max(item.priority, priority);
    // Keep drawing the nearest available resolution while its replacement loads.
    let best;
    for (const level of item.levels) {
      if (!this.cache.has(level.key)) continue;
      best = level;
      if (!level.edge || level.edge >= pixels) break;
    }
    if (best) return this.touch(best.key);
  }

  grid(image, priority) {
    const key = 'grid:' + (image.src || image.work);
    if (this.failed.has(key)) return null;
    if (priority === undefined) return this.touch(key);
    const [width, height] = image.grid || [64, 64];
    // Reserve the RGBA overlay as well as the optional Uint16 exposure cells.
    const level = { key, image, grid: true, width, height, bytes: width * height * (image.grid ? 6 : 4) };
    this.wanted.set(key, { levels: [level], priority: Math.max(priority, this.wanted.get(key)?.priority ?? 0) });
    return this.touch(key);
  }

  // Rebuild the queue from this frame only. Budget the whole visible set before
  // decoding so that overlapping large photos cannot continually evict each other.
  commit() {
    if (this.disposed) return;
    let remaining = this.limit;
    this.plan.clear();
    const items = [...this.wanted.values()].sort((a, b) => b.priority - a.priority);
    this.wanted.clear();
    // Reserve the coarsest visible levels first. A single 128 MiB original
    // should not crowd out an adjacent photo or its own exposure grid.
    for (const item of items) {
      const first = item.levels.find(l => !this.failed.has(l.key));
      if (!first || first.bytes > remaining || !item.priority) continue;
      item.reserve = first.bytes;
      remaining -= item.reserve;
    }
    for (const { levels, pixels, reserve = 0 } of items) {
      remaining += reserve;
      const target = this.timer ? Math.min(pixels, 256) : pixels;
      let choice;
      for (const level of levels) {
        if (level.bytes <= remaining && !this.failed.has(level.key)) choice = level;
        if (!level.edge || level.edge >= target) break;
      }
      if (!choice) continue;
      remaining -= choice.bytes;
      if (!choice.grid && Math.max(choice.width, choice.height) > 256 &&
          !levels.some(l => this.cache.has(l.key))) {
        const quick = levels.find(l => l.edge === 256 && !this.failed.has(l.key));
        if (quick) choice = quick;
      }
      this.plan.set(choice.key, choice);
    }
    for (const task of this.plan.values()) {
      if (this.pending.size >= 2) break;
      if (!this.cache.has(task.key) && !this.pending.has(task.key)) void this.start(task);
    }
  }

  async start(task) {
    const { key, bytes } = task;
    this.pending.add(key);
    try {
      const value = await this.decode(task);
      if (!this.plan.has(key)) { value.close(); return; }
      for (const [oldKey, old] of this.cache) {
        if (this.bytes + bytes <= this.limit) break;
        if (this.plan.has(oldKey)) continue;
        old.value.close();
        this.bytes -= old.bytes;
        this.cache.delete(oldKey);
      }
      this.cache.set(key, { value, bytes });
      this.bytes += bytes;
    } catch (error) {
      this.failed.add(key);
      console.warn('星图贴图读取失败', error);
    } finally {
      this.pending.delete(key);
      if (!this.disposed) this.redraw();
    }
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    this.plan.clear();
    for (const { value } of this.cache.values()) value.close();
    this.cache.clear();
    this.bytes = 0;
  }
}
