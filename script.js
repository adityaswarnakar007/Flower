/*
 * Lilies for you
 * A 3D bouquet of stargazer lilies drawn from ~170,000 points of light.
 * Each point has three precomputed positions (bud, half-open, open); every
 * frame we blend between them, rotate the whole bouquet, project it to 2D
 * and add its colour into a glow buffer that slowly fades (which gives the
 * soft trails when it moves).
 *
 * Settings you can change:
 */
const SETTINGS = {
  palette: 'stargazer',   // 'stargazer' | 'snow' | 'lilac'
  detail: 'rich'          // 'rich' (170k points) | 'light' (90k, for slow phones)
};

(() => {
  const canvas = document.getElementById('garden');
  const stage = document.getElementById('stage');
  const textEl = document.getElementById('message');
  const replayBtn = document.getElementById('replay');
  const ctx = canvas.getContext('2d');

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let W = 0, H = 0, scale = 1;       // drawing buffer size and pixels per CSS px
  let img = null, acc = null;        // ImageData + float glow buffer (r,g,b)
  let start = performance.now();

  // pointer → gentle turning
  let px = 0, py = 0, yawP = 0, pitchP = 0;

  // point cloud
  let N = 0, K, C, R, G, flowers;

  /* ---------------- sizing ---------------- */

  function resize() {
    const cw = Math.max(1, canvas.clientWidth);
    const ch = Math.max(1, canvas.clientHeight);
    // sharper on phones (high-density screens), capped so big screens stay fast
    const s = Math.max(0.6, Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(1500000 / (cw * ch))));
    const w = Math.round(cw * s), h = Math.round(ch * s);
    if (w === W && h === H) return;
    scale = s; W = w; H = h;
    canvas.width = w; canvas.height = h;
    img = ctx.createImageData(w, h);
    acc = new Float32Array(w * h * 3);
  }

  /* ---------------- building the bouquet ---------------- */

  const PALETTES = {
    stargazer: { a: [0.95, 0.16, 0.42], b: [0.62, 0.05, 0.26], edge: [0.9, 0.8, 1.0], stripe: [0.8, 0.85, 0.25], spot: [0.28, 0.02, 0.09], pale: [1, 0.72, 0.88] },
    snow:      { a: [0.96, 0.94, 0.98], b: [0.8, 0.78, 0.9],   edge: [0.82, 0.86, 1.0], stripe: [0.85, 0.9, 0.4], spot: [0.6, 0.25, 0.38], pale: [1, 1, 1] },
    lilac:     { a: [0.72, 0.5, 1.0],   b: [0.42, 0.22, 0.82], edge: [0.95, 0.86, 1.0], stripe: [0.92, 0.85, 0.42], spot: [0.24, 0.07, 0.4], pale: [0.92, 0.82, 1] }
  };

  function build() {
    const P = PALETTES[SETTINGS.palette] || PALETTES.stargazer;
    const area = Math.min(1, Math.max(0.55, (canvas.clientWidth * canvas.clientHeight) / (1280 * 800)));
    const target = Math.round((SETTINGS.detail === 'light' ? 90000 : 170000) * area);
    const cap = target + 20000;

    K = new Float32Array(cap * 9);   // 3 keyframe positions per point
    C = new Float32Array(cap * 3);   // colour
    R = new Float32Array(cap);       // time (s) the point appears
    G = new Uint8Array(cap);         // which flower's open-amount it follows
    let n = 0;

    // small seeded random so the bouquet looks the same every visit
    let seed = 20261207;
    const rnd = () => {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    const mix = (x, y, k) => [x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k];

    const add = (k0, k1, k2, col, rev, g) => {
      if (n >= cap) return;
      const o = n * 9;
      K[o] = k0[0]; K[o + 1] = k0[1]; K[o + 2] = k0[2];
      K[o + 3] = k1[0]; K[o + 4] = k1[1]; K[o + 5] = k1[2];
      K[o + 6] = k2[0]; K[o + 7] = k2[1]; K[o + 8] = k2[2];
      C[n * 3] = col[0]; C[n * 3 + 1] = col[1]; C[n * 3 + 2] = col[2];
      R[n] = rev; G[n] = g; n++;
    };

    // local frame whose Y axis points along the flower's direction
    const basis = (d) => {
      const l = Math.hypot(d[0], d[1], d[2]);
      const Y = [d[0] / l, d[1] / l, d[2] / l];
      let X = [Y[1], -Y[0], 0];
      let xl = Math.hypot(X[0], X[1], X[2]);
      if (xl < 1e-3) { X = [1, 0, 0]; xl = 1; }
      X = [X[0] / xl, X[1] / xl, X[2] / xl];
      const Z = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]];
      return { X, Y, Z };
    };
    const toWorld = (f, l) => [
      f.p[0] + f.s * (l[0] * f.M.X[0] + l[1] * f.M.Y[0] + l[2] * f.M.Z[0]),
      f.p[1] + f.s * (l[0] * f.M.X[1] + l[1] * f.M.Y[1] + l[2] * f.M.Z[1]),
      f.p[2] + f.s * (l[0] * f.M.X[2] + l[1] * f.M.Y[2] + l[2] * f.M.Z[2])
    ];

    // petal outline: narrow at the base, widest past the middle, pointed tip
    const shape = (u) => Math.pow(Math.sin(Math.PI * u), 0.8) * (1 - 0.25 * u);

    // one point on a petal. u: base→tip, v: edge→edge, o: 0 bud … 1 fully open (recurved)
    const petal = (u, v, o, phi, L, Wd) => {
      const a0 = 0.1 + 0.5 * o, k = 0.25 + 2.3 * o, a = a0 + k * u;
      const Rr = L * (Math.cos(a0) - Math.cos(a)) / k;
      const U = L * (Math.sin(a) - Math.sin(a0)) / k;
      const w = Wd * shape(u) * (0.5 + 0.5 * o);
      const cup = 0.9 * v * v * w * (0.4 + 0.6 * o)
        + 0.035 * Math.sin(u * 38 + phi * 5) * Math.pow(Math.abs(v), 4) * o;   // ruffled edges
      const r = Rr - Math.cos(a) * cup, up = U + Math.sin(a) * cup, lat = v * w;
      return [Math.cos(phi) * r - Math.sin(phi) * lat, up, Math.sin(phi) * r + Math.cos(phi) * lat];
    };

    flowers = [
      { p: [-0.62, 0.55, 0.05], d: [-0.55, 0.75, 0.4], spin: 0.3, s: 0.82, delay: 1.0 },
      { p: [0.66, 0.3, -0.1],   d: [0.6, 0.7, 0.35],   spin: 1.1, s: 0.8,  delay: 1.8 },
      { p: [-0.05, -0.5, 0.4],  d: [-0.1, 0.45, 0.9],  spin: 2.0, s: 0.86, delay: 2.6 },
      { p: [0.22, 1.35, -0.25], d: [0.15, 1, -0.05],   spin: 0.7, s: 0.72, delay: 3.2, bud: true }
    ];
    flowers.forEach((f) => { f.M = basis(f.d); });

    const gather = [0.05, -2.35, 0.05];
    const stemFrac = 0.12, leafFrac = 0.08, flowerFrac = (1 - stemFrac - leafFrac - 0.05) / 3;

    // stems: curves from each flower down to where the bouquet is gathered
    flowers.forEach((f, gi) => {
      const base = toWorld(f, [0, -0.06, 0]);
      const ctrl = [base[0] * 0.35, (base[1] + gather[1]) * 0.5, base[2] * 0.5];
      const m = Math.round(target * stemFrac / 4);
      for (let i = 0; i < m; i++) {
        const s = rnd(), q = 1 - s;
        const pt = [
          q * q * gather[0] + 2 * q * s * ctrl[0] + s * s * base[0],
          q * q * gather[1] + 2 * q * s * ctrl[1] + s * s * base[1],
          q * q * gather[2] + 2 * q * s * ctrl[2] + s * s * base[2]
        ];
        const ang = rnd() * 6.283, rad = 0.016 * Math.sqrt(rnd());
        pt[0] += Math.cos(ang) * rad; pt[2] += Math.sin(ang) * rad;
        const edge = Math.abs(Math.cos(ang)) > 0.85;
        add(pt, pt, pt, edge ? [0.45, 0.8, 0.5] : [0.16, 0.48, 0.22], 0.1 + s * 1.3 + gi * 0.15, 4);
      }
    });

    // leaves: [start x,y,z, direction x,y,z, length]
    const leaves = [
      [-0.35, -1.3, 0.2, -1, 0.3, 0.5, 1.2],
      [0.4, -1.1, 0.0, 1, 0.2, -0.3, 1.1],
      [0.1, -1.7, 0.3, -0.4, 0.1, 1, 0.9],
      [0.25, -1.55, -0.2, 1, 0.5, 0.2, 1.0],
      [-0.2, -0.9, 0.0, -1, 0.6, -0.4, 0.8]
    ];
    leaves.forEach((lf, li) => {
      const st = [lf[0], lf[1], lf[2]];
      const dl = Math.hypot(lf[3], lf[4], lf[5]);
      const dir = [lf[3] / dl, lf[4] / dl, lf[5] / dl];
      const side = [-dir[2], 0, dir[0]];
      const sl = Math.hypot(side[0], side[2]) || 1; side[0] /= sl; side[2] /= sl;
      const L = lf[6], m = Math.round(target * leafFrac / leaves.length);
      for (let i = 0; i < m; i++) {
        const u = rnd();
        let v = rnd() * 2 - 1;
        if (rnd() < 0.2) v = (v < 0 ? -1 : 1) * (0.9 + rnd() * 0.1);
        const w = 0.1 * Math.pow(Math.sin(Math.PI * u), 0.7);
        const pt = [
          st[0] + dir[0] * u * L + side[0] * v * w,
          st[1] + dir[1] * u * L - 0.4 * u * u * L + v * w * 0.15,
          st[2] + dir[2] * u * L + side[2] * v * w
        ];
        const col = Math.abs(v) < 0.08 ? [0.5, 0.8, 0.4] : Math.abs(v) > 0.88 ? [0.4, 0.75, 0.5] : [0.13, 0.42, 0.18];
        add(pt, pt, pt, col, 0.9 + u * 0.9 + li * 0.12, 4);
      }
    });

    // the lilies themselves
    flowers.forEach((f, gi) => {
      const budget = f.bud ? target * 0.05 : target * flowerFrac;
      const petals = f.bud ? 3 : 6;
      const per = Math.round(budget * (f.bud ? 1 : 0.9) / petals);

      for (let k = 0; k < petals; k++) {
        const outer = k % 2 === 0, phi = k * (Math.PI * 2 / petals) + f.spin;
        const L = f.bud ? 0.75 : (outer ? 1 : 0.93);
        const Wd = f.bud ? 0.3 : (outer ? 0.26 : 0.33);
        const spots = [];
        for (let s = 0; s < 34; s++) spots.push([0.12 + rnd() * 0.55, (rnd() * 2 - 1) * 0.7, 0.012 + rnd() * 0.018]);

        for (let i = 0; i < per; i++) {
          let u, v, tries = 0;
          do { u = rnd(); v = rnd() * 2 - 1; tries++; } while (rnd() > shape(u) && tries < 20);
          if (rnd() < 0.22) v = (v < 0 ? -1 : 1) * (0.9 + rnd() * 0.1);   // extra points on the glowing edge
          const av = Math.abs(v);

          let col;
          if (f.bud) {
            col = mix([0.3, 0.6, 0.3], P.a, Math.min(1, u * 1.3));
            if (av > 0.9) col = mix(col, P.edge, 0.6);
          } else if (av > 0.88) {
            col = P.edge.map((x) => x * 1.4);
          } else {
            col = mix(P.a, P.b, u * 0.8);
            if (av > 0.6) col = mix(col, P.pale, (av - 0.6) / 0.28 * 0.7);
            if (av < 0.16 && u < 0.6) col = mix(col, P.stripe, (1 - av / 0.16) * (1 - u / 0.6));
            if (u < 0.1) col = mix(col, [0.75, 0.9, 0.6], 1 - u / 0.1);
            const wv = v * Wd * shape(u);
            for (let s = 0; s < spots.length; s++) {
              const sp = spots[s], du = u - sp[0], dv = wv - sp[1] * Wd * shape(sp[0]);
              if (du * du + dv * dv < sp[2] * sp[2]) { col = P.spot; break; }
            }
          }

          const ks = f.bud ? [0, 0.04, 0.08] : [0, 0.5, 1];
          add(
            toWorld(f, petal(u, v, ks[0], phi, L, Wd)),
            toWorld(f, petal(u, v, ks[1], phi, L, Wd)),
            toWorld(f, petal(u, v, ks[2], phi, L, Wd)),
            col, f.delay + 0.3 + u * 1.6 + rnd() * 0.25, gi
          );
        }
      }
      if (f.bud) return;

      // six stamens with orange anthers, plus the pistil
      const sm = Math.round(budget * 0.1);
      for (let i = 0; i < sm; i++) {
        const j = i % 7, pist = j === 6, psi = j * Math.PI / 3 + f.spin + 0.5;
        const anther = !pist && rnd() < 0.3;
        const s = anther ? 1 : rnd();
        const keys = [0, 0.5, 1].map((o) => {
          const len = 0.6 * (0.55 + 0.45 * o);
          let r, up;
          if (pist) { r = 0.05 * s * o; up = 0.66 * s * (0.6 + 0.4 * o); }
          else { r = len * (0.12 + 0.3 * o) * s + 0.18 * o * s * s * len; up = len * (0.95 * s - 0.25 * o * s * s) + 0.04; }
          let lx = Math.cos(psi) * r, lz = Math.sin(psi) * r, ly = up;
          if (anther) {
            const t = (rnd() - 0.5) * 0.11;
            lx += -Math.sin(psi) * t; lz += Math.cos(psi) * t; ly += (rnd() - 0.5) * 0.025;
          } else {
            lx += (rnd() - 0.5) * 0.008; lz += (rnd() - 0.5) * 0.008;
          }
          return toWorld(f, [lx, ly, lz]);
        });
        const col = anther ? [0.9, 0.38, 0.1] : pist ? (s > 0.96 ? [0.7, 0.9, 0.4] : [0.55, 0.8, 0.45]) : [0.7, 0.88, 0.55];
        add(keys[0], keys[1], keys[2], col, f.delay + 1.4 + s * 0.9, gi);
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

    // how open each flower is (index 4 = stems/leaves, unused)
    const O = [0, 0, 0, 0, 0];
    flowers.forEach((f, i) => { O[i] = ease((t - f.delay - 0.6) / 3.4); });

    yawP += (px * 0.6 - yawP) * 0.05;
    pitchP += (py * 0.25 - pitchP) * 0.05;
    const sway = reduceMotion ? 0 : Math.sin(t * 0.32) * 0.32;
    const yaw = sway + yawP, pitch = 0.1 + pitchP;
    const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);

    // fit the bouquet into the space above the text, on any screen shape
    const textH = textEl.offsetHeight * scale;
    const pad = H * 0.03, avail = Math.max(H * 0.45, H - textH * 0.8 - pad);
    const D = 7, f = Math.min(0.94 * avail * D / 4.4, 0.94 * W * D / 3.4);
    const span = 4.4 * f / D;
    const cx = W * 0.5, cy = pad + 2.3 * f / D + Math.max(0, (avail - pad - span) / 2);

    // fade the previous frame → soft light trails
    const decay = reduceMotion ? 0.6 : 0.8;
    for (let i = 0, l = acc.length; i < l; i++) acc[i] *= decay;

    // keep brightness steady whatever the point count and pixel density
    const gain = Math.min(2.2, Math.max(0.6, (W * H) / (N * 7.5)));

    for (let i = 0; i < N; i++) {
      const rv = R[i];
      if (rv > t) continue;                    // not drawn in yet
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
      const y2 = (y + 0.3) * cp - z1 * sp, z2 = (y + 0.3) * sp + z1 * cp;
      const s = f / (D - z2);
      const sx = (cx + x1 * s) | 0, sy = (cy - y2 * s) | 0;
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;

      const age = t - rv;   // new points flash as they appear
      const br = 0.2 * gain * (1 + (age < 0.4 ? (0.4 - age) * 8 : 0))
        * (0.7 + 0.3 * Math.min(1, Math.max(0, (z2 + 1.2) / 2.4)));
      const q = (sy * W + sx) * 3, c = i * 3;
      acc[q] += C[c] * br; acc[q + 1] += C[c + 1] * br; acc[q + 2] += C[c + 2] * br;
    }

    // tone-map the glow buffer to pixels
    for (let p = 0, q = 0, l = W * H; p < l; p++, q += 3) {
      const r = acc[q], g = acc[q + 1], bl = acc[q + 2], d = p * 4;
      data[d] = 255 * r / (1 + r);
      data[d + 1] = 255 * g / (1 + g);
      data[d + 2] = 255 * bl / (1 + bl);
      data[d + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  /* ---------------- input ---------------- */

  function onMove(e) {
    const r = stage.getBoundingClientRect();
    px = ((e.clientX - r.left) / r.width - 0.5) * 2;
    py = ((e.clientY - r.top) / r.height - 0.5) * 2;
  }
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerdown', onMove);
  const recenter = (e) => { if (e.pointerType !== 'mouse') { px = 0; py = 0; } };
  stage.addEventListener('pointerup', recenter);
  stage.addEventListener('pointerleave', recenter);
  stage.addEventListener('pointercancel', recenter);

  replayBtn.addEventListener('click', () => { start = performance.now(); });

  /* ---------------- start ---------------- */

  resize();
  build();
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
  else window.addEventListener('resize', resize);

  const loop = (now) => { frame(now); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
})();
