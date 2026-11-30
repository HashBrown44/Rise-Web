// Slow Current: a seeded flow-field renderer (see art/slow-current.md).
// Framework-free so the explorer (art/slow-current-explorer.html) and the
// site hero run identical code: the same seed always gives the same artwork.

const TAU = Math.PI * 2;

/** Small, fast, well-distributed seeded PRNG. Returns floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded 3D gradient noise (improved Perlin). Output is roughly in [-1, 1]. */
export function createNoise3(rng) {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];

  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + t * (b - a);
  const grad = (h, x, y, z) => {
    h &= 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
    return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
  };

  return function noise(x, y, z) {
    const xf = Math.floor(x);
    const yf = Math.floor(y);
    const zf = Math.floor(z);
    const X = xf & 255;
    const Y = yf & 255;
    const Z = zf & 255;
    x -= xf;
    y -= yf;
    z -= zf;
    const u = fade(x);
    const v = fade(y);
    const w = fade(z);
    const A = perm[X] + Y;
    const AA = perm[A] + Z;
    const AB = perm[A + 1] + Z;
    const B = perm[X + 1] + Y;
    const BA = perm[B] + Z;
    const BB = perm[B + 1] + Z;
    return lerp(
      lerp(
        lerp(grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z), u),
        lerp(grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z), u),
        v,
      ),
      lerp(
        lerp(grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1), u),
        lerp(grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1), u),
        v,
      ),
      w,
    );
  };
}

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixRgb(a, b, t) {
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
}

export const SLOW_CURRENT_DEFAULTS = {
  seed: 12345,
  lines: 5000, // filament count
  speed: 1, // travel speed and how fast the field evolves
  trail: 28, // points of history per filament
  turbulence: 0.85, // how far the noise layer turns the current
  cursorRadius: 180, // px radius of the parting zone around the pointer
  repel: 1, // strength of the parting
  lineWidth: 0.8,
  opacity: 1,
  background: "#08080f", // null = transparent (let the page show through)
  sand: "#e6dccb",
  accent: "#938f87",
  // Quiet box where filaments fade so overlaid text stays readable: centre and half-extents
  // as fractions of the canvas, plus a soft falloff band of `pad` px around it.
  calm: { x: 0.5, y: 0.4, rx: 0.25, ry: 0.15, pad: 90, strength: 0 },
};

// Opacity levels for the life envelope, quantised so each colour needs only a few stroke calls.
const ALPHA_LEVELS = [0.07, 0.16, 0.28, 0.42, 0.58];
const COLOURS = 3; // sand, accent, highlight
// How far past the canvas edge a filament may travel before it is recycled. Wide enough
// that a whole trail is off-screen first, so lines never vanish mid-view.
const EDGE_MARGIN = 70;

export class SlowCurrent {
  constructor(options = {}) {
    this.o = { ...SLOW_CURRENT_DEFAULTS, ...options, calm: { ...SLOW_CURRENT_DEFAULTS.calm, ...(options.calm || {}) } };
    this.w = 0;
    this.h = 0;
    this.pointer = { x: 0, y: 0, tx: 0, ty: 0, active: false, presence: 0 };
    this.setColours();
  }

  /** Update options. Returns true if the system was rebuilt. */
  set(options) {
    const rebuild = ["seed", "lines", "trail"].some((k) => k in options && options[k] !== this.o[k]);
    const calm = options.calm ? { ...this.o.calm, ...options.calm } : this.o.calm;
    Object.assign(this.o, options);
    this.o.calm = calm;
    if (["sand", "accent", "opacity"].some((k) => k in options)) this.setColours();
    if (rebuild && this.w) this.init(this.w, this.h);
    return rebuild;
  }

  setColours() {
    const sand = hexToRgb(this.o.sand);
    const accent = hexToRgb(this.o.accent);
    const highlight = mixRgb(sand, [255, 255, 255], 0.55);
    this.styles = [];
    for (const rgb of [sand, accent, highlight]) {
      for (const a of ALPHA_LEVELS) {
        this.styles.push(`rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.min(1, a * this.o.opacity).toFixed(3)})`);
      }
    }
  }

  /** (Re)build every filament for a canvas of w x h CSS pixels. Deterministic for a given seed and size. */
  init(w, h) {
    this.w = w;
    this.h = h;
    const o = this.o;
    const rng = mulberry32(o.seed);
    this.rng = rng;
    this.noise = createNoise3(mulberry32(o.seed ^ 0x9e3779b9));

    // Composition is set per seed: the current's heading, the field's grain and the overtone phases.
    this.heading = (rng() - 0.5) * 0.7; // radians around "left to right"
    this.freq = 1.05 + rng() * 0.85;
    this.fundamental = 0.55 + rng() * 0.5;
    this.phases = [0, rng() * TAU, rng() * TAU, rng() * TAU];
    this.skews = [0, (rng() - 0.5) * 2.2, (rng() - 0.5) * 2.2, (rng() - 0.5) * 2.2];
    this.t = rng() * 100;
    this.unit = 1 / Math.max(1, Math.min(w, h) * 0.9 + Math.max(w, h) * 0.1);

    const n = Math.max(1, Math.floor(o.lines));
    const L = Math.max(4, Math.floor(o.trail));
    this.n = n;
    this.L = L;
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n);
    this.pace = new Float32Array(n);
    this.colour = new Uint8Array(n);
    this.trailXY = new Float32Array(n * L * 2);
    this.head = 0;
    this.bucketCount = new Int32Array(COLOURS * ALPHA_LEVELS.length);
    this.bucketItems = new Int32Array(n);
    this.bucketStart = new Int32Array(COLOURS * ALPHA_LEVELS.length + 1);
    this.bucketOf = new Int16Array(n);

    for (let i = 0; i < n; i++) {
      this.spawn(i);
      this.life[i] = rng() * this.maxLife[i]; // staggered so the field never pulses
      const r = rng();
      this.colour[i] = r < 0.78 ? 0 : r < 0.965 ? 1 : 2;
      this.pace[i] = 0.75 + rng() * 0.5;
    }
    // Pre-roll so the first frame already shows full trails.
    for (let k = 0; k < L; k++) this.step();
  }

  spawn(i) {
    const rng = this.rng;
    const m = 30;
    const x = -m + rng() * (this.w + m * 2);
    const y = -m + rng() * (this.h + m * 2);
    this.px[i] = x;
    this.py[i] = y;
    this.vx[i] = 0;
    this.vy[i] = 0;
    this.life[i] = 0;
    this.maxLife[i] = 90 + rng() * 260;
    const L = this.L;
    const base = i * L * 2;
    for (let k = 0; k < L; k++) {
      this.trailXY[base + k * 2] = x;
      this.trailXY[base + k * 2 + 1] = y;
    }
  }

  /** Direction of the current at (x, y): drifting heading + noise + a faint overtone series. */
  angle(x, y) {
    const u = x * this.unit;
    const v = y * this.unit;
    const f = this.freq;
    const t = this.t;
    const n =
      this.noise(u * f, v * f, t) +
      0.45 * this.noise(u * f * 2.03 + 19.1, v * f * 2.03 - 7.3, t * 1.6);
    // Fundamental plus overtones at 1/k amplitude, like a plucked string.
    let harmonic = 0;
    for (let k = 1; k <= 3; k++) {
      harmonic += Math.sin(k * (v * TAU * this.fundamental + this.phases[k]) + u * this.skews[k] + t * k * 0.9) / k;
    }
    return this.heading + n * this.o.turbulence * Math.PI + harmonic * 0.2;
  }

  /**
   * Translate every filament (scroll parallax). Filaments pushed past the top or bottom
   * wrap to the opposite edge instead of respawning, so density stays even while
   * scrolling and nothing pops in mid-screen.
   */
  shift(dx, dy) {
    if (!this.n || (!dx && !dy)) return;
    const L = this.L;
    const xy = this.trailXY;
    const m = EDGE_MARGIN;
    const span = this.h + m * 2;
    for (let i = 0; i < this.n; i++) {
      let y = this.py[i] + dy;
      // Once a filament (and its tail) has left past the margin, carry the whole line,
      // trail intact, to the far side: it enters at full length rather than regrowing.
      const wrap = y < -m ? span : y > this.h + m ? -span : 0;
      y += wrap;
      const base = i * L * 2;
      const ty = dy + wrap;
      for (let k = 0; k < L; k++) {
        xy[base + k * 2] += dx;
        xy[base + k * 2 + 1] += ty;
      }
      this.px[i] += dx;
      this.py[i] = y;
    }
  }

  pointerMove(x, y) {
    const p = this.pointer;
    if (!p.active && p.presence < 0.01) {
      p.x = x;
      p.y = y;
    }
    p.tx = x;
    p.ty = y;
    p.active = true;
  }

  pointerLeave() {
    this.pointer.active = false;
  }

  step() {
    const o = this.o;
    const n = this.n;
    const L = this.L;
    this.t += 0.0011 * o.speed;
    this.head = (this.head + 1) % L;
    const head = this.head;

    const p = this.pointer;
    p.x += (p.tx - p.x) * 0.14;
    p.y += (p.ty - p.y) * 0.14;
    p.presence += ((p.active ? 1 : 0) - p.presence) * 0.05;
    const R = o.cursorRadius;
    const R2 = R * R;
    const push = p.presence * o.repel;
    const margin = EDGE_MARGIN;

    for (let i = 0; i < n; i++) {
      let x = this.px[i];
      let y = this.py[i];
      const a = this.angle(x, y);
      const sp = 0.25 + o.speed * 1.15 * this.pace[i];
      let tx = Math.cos(a) * sp;
      let ty = Math.sin(a) * sp;

      if (push > 0.001) {
        const dx = x - p.x;
        const dy = y - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 0.001;
          const f = 1 - d / R;
          const k = f * f * push * (sp + 0.6) * 2.4;
          tx += (dx / d) * k;
          ty += (dy / d) * k;
        }
      }

      // Ease toward the target velocity so bends are curves, never kinks.
      this.vx[i] += (tx - this.vx[i]) * 0.16;
      this.vy[i] += (ty - this.vy[i]) * 0.16;
      x += this.vx[i];
      y += this.vy[i];
      this.px[i] = x;
      this.py[i] = y;
      this.life[i] += 1;

      const base = i * L * 2 + head * 2;
      this.trailXY[base] = x;
      this.trailXY[base + 1] = y;

      if (
        this.life[i] > this.maxLife[i] ||
        x < -margin || x > this.w + margin || y < -margin || y > this.h + margin
      ) {
        this.spawn(i);
      }
    }
  }

  /** 1 = full opacity. Fully quiet inside the calm box, easing back to 1 across `pad` px around it. */
  calmFactor(x, y) {
    const c = this.o.calm;
    if (!c || c.strength <= 0) return 1;
    const dx = Math.max(0, Math.abs(x - c.x * this.w) - c.rx * this.w) / c.pad;
    const dy = Math.max(0, Math.abs(y - c.y * this.h) - c.ry * this.h) / c.pad;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d >= 1) return 1;
    const s = d * d * (3 - 2 * d); // smoothstep: soft edge, quiet core
    return 1 - c.strength * (1 - s);
  }

  /** Draw into a 2D context whose transform already maps CSS pixels. */
  render(ctx) {
    const o = this.o;
    const n = this.n;
    const L = this.L;
    const levels = ALPHA_LEVELS.length;
    const buckets = COLOURS * levels;

    if (o.background) {
      ctx.fillStyle = o.background;
      ctx.fillRect(0, 0, this.w, this.h);
    } else {
      ctx.clearRect(0, 0, this.w, this.h);
    }

    // Bucket filaments by colour and opacity so the whole field is ~15 stroke calls.
    const count = this.bucketCount;
    count.fill(0);
    for (let i = 0; i < n; i++) {
      const life = this.life[i] / this.maxLife[i];
      let env = Math.sin(Math.PI * Math.min(1, life));
      env *= this.calmFactor(this.px[i], this.py[i]);
      const level = Math.min(levels - 1, Math.floor(env * levels));
      if (env < 0.04) {
        this.bucketOf[i] = -1;
        continue;
      }
      const b = this.colour[i] * levels + level;
      this.bucketOf[i] = b;
      count[b]++;
    }
    const start = this.bucketStart;
    start[0] = 0;
    for (let b = 0; b < buckets; b++) start[b + 1] = start[b] + count[b];
    const fill = count; // reuse as a write cursor
    for (let b = 0; b < buckets; b++) fill[b] = start[b];
    for (let i = 0; i < n; i++) {
      const b = this.bucketOf[i];
      if (b >= 0) this.bucketItems[fill[b]++] = i;
    }

    ctx.lineWidth = o.lineWidth;
    ctx.lineJoin = "round";
    ctx.lineCap = "butt";
    const head = this.head;
    const xy = this.trailXY;
    for (let b = 0; b < buckets; b++) {
      if (start[b] === start[b + 1]) continue;
      ctx.strokeStyle = this.styles[b];
      ctx.beginPath();
      for (let j = start[b]; j < start[b + 1]; j++) {
        const i = this.bucketItems[j];
        const base = i * L * 2;
        let k = (head + 1) % L; // oldest point
        ctx.moveTo(xy[base + k * 2], xy[base + k * 2 + 1]);
        for (let s = 1; s < L; s++) {
          k = (head + 1 + s) % L;
          ctx.lineTo(xy[base + k * 2], xy[base + k * 2 + 1]);
        }
      }
      ctx.stroke();
    }
  }
}
