/*
 * Magical lilies for you
 * A 3D bouquet of stargazer lilies made of ~165,000 points of light, with an
 * iridescent shimmer, glowing auras, spiralling stardust, sparkle bursts and
 * twinkling stars. Responsive: it fits any screen and works with touch.
 *
 * Settings you can change:
 */
const SETTINGS = {
  palette: 'stargazer',   // 'stargazer' | 'snow' | 'lilac'
  magic: 0.7,             // 0 … 1: strength of the rainbow shimmer and stardust
  detail: 'auto'          // 'auto' | 'rich' | 'light' (light = fewer points, for slow phones)
};

(() => {
  const canvas = document.getElementById('garden');
  const stage = document.getElementById('stage');
  const textEl = document.getElementById('message');
  const replayBtn = document.getElementById('replay');
  const ctx = canvas.getContext('2d');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let W = 0, H = 0, scale = 1, img = null, acc = null, stars = [];
  let start = performance.now();
  let px = 0, py = 0, yawP = 0, pitchP = 0;
  let N = 0, K, C, R, G, WG, PH, BF, flowers;
  let bursts = [], bloomed = [false, false, false, false], dust = [];

  /* iridescent colour ring: rose → violet → aqua → gold → rose */
  const LUT = new Float32Array(256 * 3);
  (() => {
    const stops = [[1, 0.42, 0.74], [0.72, 0.48, 1], [0.4, 0.86, 1], [1, 0.84, 0.42], [1, 0.42, 0.74]];
    for (let i = 0; i < 256; i++) {
      const f = i / 256 * 4, k = Math.floor(f), w = f - k, a = stops[k], b = stops[k + 1];
      for (let c = 0; c < 3; c++) LUT[i * 3 + c] = a[c] + (b[c] - a[c]) * w;
    }
  })();

  const seeded = (s) => () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };

  /* ---------------- sizing ---------------- */

  function resize() {
    const cw = Math.max(1, canvas.clientWidth), ch = Math.max(1, canvas.clientHeight);
    // sharper on high-density phone screens, capped so large screens stay fast
    const s = Math.max(0.6, Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(1500000 / (cw * ch))));
    const w = Math.round(cw * s), h = Math.round(ch * s);
    if (w === W && h === H) return;
    scale = s; W = w; H = h;
    canvas.width = w; canvas.height = h;
    img = ctx.createImageData(w, h);
    acc = new Float32Array(w * h * 3);
    const r = seeded(77);
    stars = Array.from({ length: Math.round(w * h / 5000) }, () =>
      [r() * w | 0, r() * h * 0.85 | 0, r() * 6.28, 0.6 + r() * 2.2, r()]);
  }

  /* ---------------- particles ---------------- */

  function burst(x, y, count, power) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * 6.283, sp = (0.6 + Math.random() * 3.2) * power * scale;
      bursts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.6, life: 0,
        max: 40 + Math.random() * 45, hue: Math.random() * 256 | 0, s: 0.6 + Math.random() * 1.6 });
    }
    if (bursts.length > 1600) bursts.splice(0, bursts.length - 1600);
  }

  function makeDust() {
    const r = seeded(5);
    const count = window.innerWidth < 600 ? 320 : 520;
    dust = Array.from({ length: count }, () => ({
      a: r() * 6.283, rad: 0.5 + r() * 1.7, y: -2.4 + r() * 4.8, vy: 0.08 + r() * 0.3,
      va: (0.15 + r() * 0.45) * (r() < 0.5 ? -1 : 1), ph: r() * 6.28, hue: r() * 256 | 0
    }));
  }

  /* ---------------- building the bouquet ---------------- */

  const PALETTES = {
    stargazer: { a: [0.98, 0.18, 0.5], b: [0.66, 0.08, 0.4], edge: [0.92, 0.82, 1.0], stripe: [0.95, 0.88, 0.3], spot: [0.32, 0.03, 0.16], pale: [1, 0.75, 0.92] },
    snow:      { a: [0.96, 0.94, 1.0], b: [0.8, 0.8, 0.95],  edge: [0.8, 0.9, 1.0],   stripe: [0.9, 0.92, 0.45], spot: [0.6, 0.3, 0.5],    pale: [1, 1, 1] },
    lilac:     { a: [0.74, 0.5, 1.0],  b: [0.45, 0.25, 0.88], edge: [0.95, 0.86, 1.0], stripe: [0.95, 0.85, 0.45], spot: [0.25, 0.08, 0.42], pale: [0.92, 0.84, 1] }
  };

  function build() {
    const P = PALETTES[SETTINGS.palette] || PALETTES.stargazer;
    const area = Math.min(1, Math.max(0.55, (canvas.clientWidth * canvas.clientHeight) / (1280 * 800)));
    let detail = SETTINGS.detail;
    if (detail === 'auto') detail = (navigator.hardwareConcurrency || 8) <= 4 ? 'light' : 'rich';
    const target = Math.round((detail === 'light' ? 90000 : 165000) * area);
    const cap = target + 20000;

    K = new Float32Array(cap * 9);  // bud / half-open / open positions
    C = new Float32Array(cap * 3);  // base colour
    R = new Float32Array(cap);      // time it appears
    G = new Uint8Array(cap);        // which flower it follows
    WG = new Float32Array(cap);     // how much rainbow shimmer it takes
    PH = new Float32Array(cap);     // where it sits in the shimmer wave
    BF = new Float32Array(cap);     // brightness (dimmer where points crowd together)
    let n = 0;

    let seed = 20261207;
    const rnd = () => {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    const mix = (x, y, k) => [x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k];
    const add = (k0, k1, k2, col, rev, g, wg, ph, bf = 1) => {
      if (n >= cap) return;
      const o = n * 9;
      K[o] = k0[0]; K[o + 1] = k0[1]; K[o + 2] = k0[2];
      K[o + 3] = k1[0]; K[o + 4] = k1[1]; K[o + 5] = k1[2];
      K[o + 6] = k2[0]; K[o + 7] = k2[1]; K[o + 8] = k2[2];
      C[n * 3] = col[0]; C[n * 3 + 1] = col[1]; C[n * 3 + 2] = col[2];
      R[n] = rev; G[n] = g; WG[n] = wg; PH[n] = ph; BF[n] = bf; n++;
    };
    const basis = (d) => {
      const l = Math.hypot(d[0], d[1], d[2]), Y = [d[0] / l, d[1] / l, d[2] / l];
      let X = [Y[1], -Y[0], 0], xl = Math.hypot(X[0], X[1]);
      if (xl < 1e-3) { X = [1, 0, 0]; xl = 1; }
      X = [X[0] / xl, X[1] / xl, 0];
      return { X, Y, Z: [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]] };
    };
    const toWorld = (f, l) => [0, 1, 2].map((a) => f.p[a] + f.s * (l[0] * f.M.X[a] + l[1] * f.M.Y[a] + l[2] * f.M.Z[a]));
    const shape = (u) => Math.pow(Math.sin(Math.PI * u), 0.8) * (1 - 0.25 * u);
    const petal = (u, v, o, phi, L, Wd) => {
      const a0 = 0.1 + 0.5 * o, k = 0.25 + 2.3 * o, a = a0 + k * u;
      const Rr = L * (Math.cos(a0) - Math.cos(a)) / k, U = L * (Math.sin(a) - Math.sin(a0)) / k;
      const w = Wd * shape(u) * (0.5 + 0.5 * o);
      const cup = 0.9 * v * v * w * (0.4 + 0.6 * o) + 0.035 * Math.sin(u * 38 + phi * 5) * Math.pow(Math.abs(v), 4) * o;
      const r = Rr - Math.cos(a) * cup, up = U + Math.sin(a) * cup, lat = v * w;
      return [Math.cos(phi) * r - Math.sin(phi) * lat, up, Math.sin(phi) * r + Math.cos(phi) * lat];
    };

    flowers = [
      { p: [-0.62, 0.55, 0.05], d: [-0.55, 0.75, 0.4], spin: 0.3, s: 0.82, delay: 1.0 },
      { p: [0.66, 0.3, -0.1],   d: [0.6, 0.7, 0.35],   spin: 1.1, s: 0.8,  delay: 1.8 },
      { p: [-0.05, -0.5, 0.4],  d: [-0.1, 0.45, 0.9],  spin: 2.0, s: 0.86, delay: 2.6 },
      { p: [0.22, 1.35, -0.25], d: [0.15, 1, -0.05],   spin: 0.7, s: 0.72, delay: 3.2, bud: true }
    ];
    flowers.forEach((f) => { f.M = basis(f.d); f.c = toWorld(f, [0, 0.25, 0]); });
    const gather = [0.05, -2.35, 0.05];

    // stems
    flowers.forEach((f, gi) => {
      const base = toWorld(f, [0, -0.06, 0]), ctrl = [base[0] * 0.35, (base[1] + gather[1]) * 0.5, base[2] * 0.5];
      const m = Math.round(target * 0.03);
      for (let i = 0; i < m; i++) {
        const s = rnd(), q = 1 - s;
        const pt = [0, 1, 2].map((a) => q * q * gather[a] + 2 * q * s * ctrl[a] + s * s * base[a]);
        const ang = rnd() * 6.283, rad = 0.016 * Math.sqrt(rnd());
        pt[0] += Math.cos(ang) * rad; pt[2] += Math.sin(ang) * rad;
        const edge = Math.abs(Math.cos(ang)) > 0.85;
        add(pt, pt, pt, edge ? [0.45, 0.95, 0.65] : [0.16, 0.55, 0.3], 0.1 + s * 1.3 + gi * 0.15, 4, edge ? 0.35 : 0.08, s * 0.8 + gi * 0.2);
      }
    });

    // leaves: [start x,y,z, direction x,y,z, length]
    const leaves = [[-0.35, -1.3, 0.2, -1, 0.3, 0.5, 1.2], [0.4, -1.1, 0, 1, 0.2, -0.3, 1.1], [0.1, -1.7, 0.3, -0.4, 0.1, 1, 0.9], [0.25, -1.55, -0.2, 1, 0.5, 0.2, 1.0], [-0.2, -0.9, 0, -1, 0.6, -0.4, 0.8]];
    leaves.forEach((lf, li) => {
      const dl = Math.hypot(lf[3], lf[4], lf[5]), dir = [lf[3] / dl, lf[4] / dl, lf[5] / dl];
      const side = [-dir[2], 0, dir[0]], sl = Math.hypot(side[0], side[2]) || 1; side[0] /= sl; side[2] /= sl;
      const L = lf[6], m = Math.round(target * 0.016);
      for (let i = 0; i < m; i++) {
        const u = rnd(); let v = rnd() * 2 - 1;
        if (rnd() < 0.2) v = (v < 0 ? -1 : 1) * (0.9 + rnd() * 0.1);
        const w = 0.1 * Math.pow(Math.sin(Math.PI * u), 0.7);
        const pt = [lf[0] + dir[0] * u * L + side[0] * v * w, lf[1] + dir[1] * u * L - 0.4 * u * u * L + v * w * 0.15, lf[2] + dir[2] * u * L + side[2] * v * w];
        const av = Math.abs(v);
        add(pt, pt, pt, av < 0.08 ? [0.55, 0.95, 0.5] : av > 0.88 ? [0.45, 0.95, 0.75] : [0.12, 0.48, 0.25],
          0.9 + u * 0.9 + li * 0.12, 4, av > 0.88 ? 0.45 : 0.1, u * 0.7 + li * 0.15);
      }
    });

    // lilies
    flowers.forEach((f, gi) => {
      const budget = f.bud ? target * 0.05 : target * 0.25;
      const petals = f.bud ? 3 : 6, per = Math.round(budget * (f.bud ? 1 : 0.9) / petals);
      for (let k = 0; k < petals; k++) {
        const outer = k % 2 === 0, phi = k * (Math.PI * 2 / petals) + f.spin;
        const L = f.bud ? 0.75 : (outer ? 1 : 0.93), Wd = f.bud ? 0.3 : (outer ? 0.26 : 0.33);
        const spots = [];
        for (let s = 0; s < 30; s++) spots.push([0.12 + rnd() * 0.55, (rnd() * 2 - 1) * 0.7, 0.012 + rnd() * 0.018]);
        for (let i = 0; i < per; i++) {
          let u, v, tries = 0;
          do { u = rnd(); v = rnd() * 2 - 1; tries++; } while (rnd() > shape(u) && tries < 20);
          if (rnd() < 0.24) v = (v < 0 ? -1 : 1) * (0.9 + rnd() * 0.1);
          const av = Math.abs(v);
          let col, wg = 0.4;
          if (f.bud) {
            col = mix([0.3, 0.7, 0.45], P.a, Math.min(1, u * 1.3));
            if (av > 0.9) col = mix(col, P.edge, 0.6);
            wg = 0.6;
          } else if (av > 0.88) {
            col = P.edge.map((x) => x * 1.45); wg = 1;          // glowing edge
          } else {
            col = mix(P.a, P.b, u * 0.8);
            if (av > 0.6) { col = mix(col, P.pale, (av - 0.6) / 0.28 * 0.7); wg = 0.65; }
            if (av < 0.16 && u < 0.6) col = mix(col, P.stripe, (1 - av / 0.16) * (1 - u / 0.6));
            if (u > 0.75) wg = 0.8;
            if (u < 0.1) col = mix(col, [0.75, 1, 0.7], 1 - u / 0.1);
            const wv = v * Wd * shape(u);
            for (let s = 0; s < spots.length; s++) {
              const sp = spots[s], du = u - sp[0], dv = wv - sp[1] * Wd * shape(sp[0]);
              if (du * du + dv * dv < sp[2] * sp[2]) { col = P.spot; wg = 0.15; break; }
            }
          }
          const ks = f.bud ? [0, 0.04, 0.08] : [0, 0.5, 1];
          add(toWorld(f, petal(u, v, ks[0], phi, L, Wd)), toWorld(f, petal(u, v, ks[1], phi, L, Wd)), toWorld(f, petal(u, v, ks[2], phi, L, Wd)),
            col, f.delay + 0.3 + u * 1.6 + rnd() * 0.25, gi, wg, u * 0.9 + k * 0.17 + gi * 0.29,
            u < 0.22 ? 0.3 + 3.2 * u : 1);   // petal bases overlap in the centre, so dim them
        }
      }
      if (f.bud) return;

      // stamens and pistil
      const sm = Math.round(budget * 0.1);
      for (let i = 0; i < sm; i++) {
        const j = i % 7, pist = j === 6, psi = j * Math.PI / 3 + f.spin + 0.5;
        const anther = !pist && rnd() < 0.3, s = anther ? 1 : rnd();
        const keys = [0, 0.5, 1].map((o) => {
          const len = 0.6 * (0.55 + 0.45 * o);
          let r, up;
          if (pist) { r = 0.05 * s * o; up = 0.66 * s * (0.6 + 0.4 * o); }
          else { r = len * (0.12 + 0.3 * o) * s + 0.18 * o * s * s * len; up = len * (0.95 * s - 0.25 * o * s * s) + 0.04; }
          let lx = Math.cos(psi) * r, lz = Math.sin(psi) * r, ly = up;
          if (anther) { const t = (rnd() - 0.5) * 0.11; lx += -Math.sin(psi) * t; lz += Math.cos(psi) * t; ly += (rnd() - 0.5) * 0.025; }
          else { lx += (rnd() - 0.5) * 0.008; lz += (rnd() - 0.5) * 0.008; }
          return toWorld(f, [lx, ly, lz]);
        });
        add(keys[0], keys[1], keys[2], anther ? [1, 0.55, 0.15] : pist ? [0.6, 0.95, 0.5] : [0.75, 0.95, 0.6],
          f.delay + 1.4 + s * 0.9, gi, anther ? 0.5 : 0.25, s + gi * 0.3, anther ? 0.7 : 0.4);
      }
    });

    N = n;
    if (acc) acc.fill(0);
  }

  /* ---------------- drawing ---------------- */

  const ease = (x) => { x = Math.min(1, Math.max(0, x)); return 1 - Math.pow(1 - x, 3); };

  function frame(now) {
    if (!img) return;
    const data = img.data;
    const t = reduceMotion ? 60 : (now - start) / 1000;
    const magic = SETTINGS.magic;

    const O = [0, 0, 0, 0, 0];
    flowers.forEach((f, i) => { O[i] = ease((t - f.delay - 0.6) / 3.4); });

    yawP += (px * 0.6 - yawP) * 0.05;
    pitchP += (py * 0.25 - pitchP) * 0.05;
    const yaw = (reduceMotion ? 0 : Math.sin(t * 0.32) * 0.32) + yawP, pitch = 0.1 + pitchP;
    const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);

    // fit the bouquet into the space above the text, whatever the screen shape
    const textH = textEl.offsetHeight * scale;
    const pad = H * 0.03, avail = Math.max(H * 0.45, H - textH * 0.8 - pad);
    const D = 7, f = Math.min(0.94 * avail * D / 4.4, 0.94 * W * D / 3.4), span = 4.4 * f / D;
    const cx = W * 0.5, cy = pad + 2.3 * f / D + Math.max(0, (avail - pad - span) / 2);
    const proj = (x, y, z) => {
      const x1 = x * cyw + z * syw, z1 = -x * syw + z * cyw;
      const y2 = (y + 0.3) * cp - z1 * sp, z2 = (y + 0.3) * sp + z1 * cp, s = f / (D - z2);
      return [cx + x1 * s, cy - y2 * s, z2, s];
    };

    // fade the last frame → soft light trails
    const decay = reduceMotion ? 0.6 : 0.8;
    for (let i = 0, l = acc.length; i < l; i++) acc[i] *= decay;

    // twinkling stars
    for (const st of stars) {
      const b = 0.05 + 0.05 * st[3] * (0.5 + 0.5 * Math.sin(t * st[3] + st[2]));
      const q = (st[1] * W + st[0]) * 3, h = (st[4] * 256 | 0) * 3;
      acc[q] += (0.8 + LUT[h] * 0.2) * b; acc[q + 1] += (0.8 + LUT[h + 1] * 0.2) * b; acc[q + 2] += b;
    }

    // the lilies, with a rainbow shimmer travelling across the petals
    // keep brightness steady: based on how many points land on each pixel of the bouquet
    const gain = Math.min(3, Math.max(0.25, 0.4 * span * span / N)), drift = t * 0.11;
    for (let i = 0; i < N; i++) {
      const rv = R[i]; if (rv > t) continue;
      const o = O[G[i]], b = i * 9;
      let x, y, z;
      if (o < 0.5) {
        const w = o * 2;
        x = K[b] + (K[b + 3] - K[b]) * w; y = K[b + 1] + (K[b + 4] - K[b + 1]) * w; z = K[b + 2] + (K[b + 5] - K[b + 2]) * w;
      } else {
        const w = (o - 0.5) * 2;
        x = K[b + 3] + (K[b + 6] - K[b + 3]) * w; y = K[b + 4] + (K[b + 7] - K[b + 4]) * w; z = K[b + 5] + (K[b + 8] - K[b + 5]) * w;
      }
      const x1 = x * cyw + z * syw, z1 = -x * syw + z * cyw;
      const y2 = (y + 0.3) * cp - z1 * sp, z2 = (y + 0.3) * sp + z1 * cp, s = f / (D - z2);
      const sx = (cx + x1 * s) | 0, sy = (cy - y2 * s) | 0;
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
      const age = t - rv;
      const br = 0.17 * gain * BF[i] * (1 + (age < 0.4 ? (0.4 - age) * 9 : 0)) * (0.7 + 0.3 * Math.min(1, Math.max(0, (z2 + 1.2) / 2.4)));
      const m = magic * WG[i], l3 = ((((PH[i] + drift) * 256) | 0) & 255) * 3, c = i * 3;
      const q = (sy * W + sx) * 3;
      acc[q]     += (C[c]     + (LUT[l3]     * 1.2 - C[c])     * m) * br;
      acc[q + 1] += (C[c + 1] + (LUT[l3 + 1] * 1.2 - C[c + 1]) * m) * br;
      acc[q + 2] += (C[c + 2] + (LUT[l3 + 2] * 1.2 - C[c + 2]) * m) * br;
    }

    // stardust spiralling up around the bouquet
    if (t > 1 && magic > 0) {
      const dt = reduceMotion ? 0 : 1 / 60;
      for (const d of dust) {
        d.a += d.va * dt; d.y += d.vy * dt; if (d.y > 2.5) d.y = -2.4;
        const p = proj(Math.cos(d.a) * d.rad, d.y, Math.sin(d.a) * d.rad);
        const sx = p[0] | 0, sy = p[1] | 0;
        if (sx < 1 || sy < 1 || sx >= W - 1 || sy >= H - 1) continue;
        const tw = 0.5 + 0.5 * Math.sin(t * 3 + d.ph), br = 0.9 * magic * tw * Math.min(1, t - 1), h = d.hue * 3;
        const q = (sy * W + sx) * 3;
        for (const off of [0, 3, -3, W * 3, -W * 3]) {
          const k = off === 0 ? br : br * 0.35;
          acc[q + off] += LUT[h] * k; acc[q + off + 1] += LUT[h + 1] * k; acc[q + off + 2] += LUT[h + 2] * k;
        }
      }
    }

    // glow buffer → pixels
    for (let p = 0, q = 0, l = W * H; p < l; p++, q += 3) {
      const r = acc[q], g = acc[q + 1], bl = acc[q + 2], d = p * 4;
      data[d] = 255 * r / (1 + r); data[d + 1] = 255 * g / (1 + g); data[d + 2] = 255 * bl / (1 + bl); data[d + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);

    // glowing aura behind each open flower + sparkle bursts
    ctx.globalCompositeOperation = 'lighter';
    flowers.forEach((fl, i) => {
      const op = O[i];
      if (fl.bud || op <= 0.02) return;
      const p = proj(fl.c[0], fl.c[1], fl.c[2]);
      if (op > 0.35 && !bloomed[i]) { bloomed[i] = true; if (!reduceMotion) burst(p[0], p[1], 80, 1.6); }
      const hue = (t * 40 + i * 120) % 360, rad = p[3] * 0.95, pulse = 0.75 + 0.25 * Math.sin(t * 1.6 + i);
      const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], rad);
      g.addColorStop(0, `hsla(${hue},95%,65%,${0.1 * op * pulse * (0.4 + magic)})`);
      g.addColorStop(1, `hsla(${hue},95%,60%,0)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p[0], p[1], rad, 0, 6.283); ctx.fill();
    });
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.life++; b.x += b.vx; b.y += b.vy; b.vx *= 0.965; b.vy = b.vy * 0.965 - 0.012 * scale;
      if (b.life > b.max) { bursts.splice(i, 1); continue; }
      const k = 1 - b.life / b.max, h = b.hue * 3;
      const col = `rgba(${LUT[h] * 255 | 0},${LUT[h + 1] * 255 | 0},${LUT[h + 2] * 255 | 0},`;
      ctx.fillStyle = col + (0.07 * k) + ')'; ctx.beginPath(); ctx.arc(b.x, b.y, 3.5 * b.s * scale, 0, 6.283); ctx.fill();
      ctx.fillStyle = col + (0.9 * k) + ')'; ctx.beginPath(); ctx.arc(b.x, b.y, 1.2 * b.s * scale, 0, 6.283); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /* ---------------- input ---------------- */

  function onMove(e) {
    const r = stage.getBoundingClientRect();
    px = ((e.clientX - r.left) / r.width - 0.5) * 2;
    py = ((e.clientY - r.top) / r.height - 0.5) * 2;
  }
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerdown', (e) => {
    onMove(e);
    if (e.target.closest('button')) return;
    const r = canvas.getBoundingClientRect();
    burst((e.clientX - r.left) * scale, (e.clientY - r.top) * scale, 90, 1);   // tap → stardust
  });
  const recenter = (e) => { if (e.pointerType !== 'mouse') { px = 0; py = 0; } };
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => stage.addEventListener(ev, recenter));

  replayBtn.addEventListener('click', () => { start = performance.now(); bloomed = [false, false, false, false]; });

  /* ---------------- start ---------------- */

  resize();
  build();
  makeDust();
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
  else window.addEventListener('resize', resize);

  const loop = (now) => { frame(now); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
})();
