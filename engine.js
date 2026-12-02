/* TrueWall engine (browser + node). Port of the Python engine.
   prepare(V,F,opts) -> {model, pack}; finalize(model, pack, results) -> {model, info, log} */
(function (root) {
'use strict';
const R2D = 180 / Math.PI, D2R = Math.PI / 180;
const mod = (a, n) => ((a % n) + n) % n;
const frame = d => { const t = d * D2R, nv = [Math.cos(t), Math.sin(t)]; return [nv, [-nv[1], nv[0]]]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const norm = a => Math.hypot(a[0], a[1]);
const angdiff = (a, b) => Math.abs(mod(a - b + 90, 180) - 90);
function lineInter(w1, w2) {
  const n1 = frame(w1.dir)[0], n2 = frame(w2.dir)[0], det = n1[0] * n2[1] - n1[1] * n2[0];
  if (Math.abs(det) < 0.1) return null;
  return [(w1.off * n2[1] - n1[1] * w2.off) / det, (n1[0] * w2.off - w1.off * n2[0]) / det];
}
function distseg(p, a, b) { const ab = sub(b, a), l = Math.max(dot(ab, ab), 1e-12); let u = dot(sub(p, a), ab) / l; u = Math.max(0, Math.min(1, u)); return norm(sub(add(a, mul(ab, u)), p)); }
function percentile(arr, q) { if (!arr.length) return NaN; const s = Float64Array.from(arr).sort(); const p = (s.length - 1) * q / 100, lo = Math.floor(p), hi = Math.ceil(p); return s[lo] + (s[hi] - s[lo]) * (p - lo); }
const median = a => percentile(a, 50);
function gauss1d(h, sigma, wrap) {
  const r = Math.ceil(4 * sigma), k = []; let s = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-0.5 * (i / sigma) ** 2); k.push(v); s += v; }
  const n = h.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) { let a = 0; for (let j = -r; j <= r; j++) { let x = i + j; if (wrap) x = mod(x, n); else { while (x < 0 || x >= n) { if (x < 0) x = -x - 1; if (x >= n) x = 2 * n - x - 1; } } a += h[x] * k[j + r]; } out[i] = a / s; }
  return out;
}
let _seed = 12345; function rand() { _seed = (_seed * 1103515245 + 12345) & 0x7fffffff; return _seed / 0x7fffffff; }

// ---------------------------------------------------------------- mesh
function parseOBJ(text) {
  const V = [], F = []; let i = 0; const n = text.length;
  while (i < n) {
    let e = text.indexOf('\n', i); if (e < 0) e = n;
    const c0 = text.charCodeAt(i), c1 = text.charCodeAt(i + 1);
    if (c0 === 118 && c1 === 32) { const p = text.slice(i + 2, e).trim().split(/\s+/); V.push(+p[0], +p[1], +p[2]); }
    else if (c0 === 102 && c1 === 32) { const p = text.slice(i + 2, e).trim().split(/\s+/); if (p.length >= 3) { const a = parseInt(p[0]) - 1; for (let k = 1; k + 1 < p.length; k++) F.push(a, parseInt(p[k]) - 1, parseInt(p[k + 1]) - 1); } }
    i = e + 1;
  }
  return { V: Float64Array.from(V), F: Int32Array.from(F) };
}
// Phone scanner apps export Y-up and sometimes cm/mm. Rotate to Z-up metres.
function orientMesh(V, F, up = 'auto') {
  const nf = F.length / 3, acc = [0, 0, 0];
  for (let f = 0; f < nf; f++) { const a = F[3 * f] * 3, b = F[3 * f + 1] * 3, c = F[3 * f + 2] * 3;
    const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], L = Math.hypot(n[0], n[1], n[2]); if (!(L > 0)) continue;
    for (let k = 0; k < 3; k++) if (Math.abs(n[k] / L) > 0.95) acc[k] += L / 2; }
  let ax = up === 'y' ? 1 : up === 'z' ? 2 : up === 'x' ? 0 : acc.indexOf(Math.max(...acc));
  const n = V.length / 3, out = new Float64Array(V.length);
  // map chosen axis to Z, keep right-handed: x->(1,2,0) cyclic so (a+1,a+2,a) becomes (x,y,z)
  const i1 = (ax + 1) % 3, i2 = (ax + 2) % 3;
  for (let i = 0; i < n; i++) { out[3 * i] = V[3 * i + i1]; out[3 * i + 1] = V[3 * i + i2]; out[3 * i + 2] = V[3 * i + ax]; }
  // flip if floors face down: the lowest big horizontal surfaces should have +Z normals
  let zmin = Infinity, zmax = -Infinity; for (let i = 0; i < n; i++) { const z = out[3 * i + 2]; if (z < zmin) zmin = z; if (z > zmax) zmax = z; }
  let low = 0; const span = zmax - zmin || 1;
  for (let f = 0; f < nf; f++) { const a = F[3 * f] * 3, b = F[3 * f + 1] * 3, c = F[3 * f + 2] * 3;
    const ux = out[b] - out[a], uy = out[b + 1] - out[a + 1], vx = out[c] - out[a], vy = out[c + 1] - out[a + 1], nz = ux * vy - uy * vx;
    const zc = (out[a + 2] + out[b + 2] + out[c + 2]) / 3; if ((zc - zmin) / span < 0.25) low += nz; }
  if (low < 0) for (let i = 0; i < n; i++) { out[3 * i + 2] = -out[3 * i + 2]; out[3 * i + 1] = -out[3 * i + 1]; }
  // units: a storey is 2-10 m tall; bigger means cm or mm
  let k = 1; if (span > 30) k = [0.01, 0.001].sort((a, b) => Math.abs(Math.log(span * a / 3.5)) - Math.abs(Math.log(span * b / 3.5)))[0];
  if (k !== 1) for (let i = 0; i < out.length; i++) out[i] *= k;
  return { V: out, upAxis: 'xyz'[ax], flipped: low < 0, scale: k };
}
function sampleMesh(V, F, densV = 500, densH = 100) {
  _seed = 12345;
  const nf = F.length / 3; const pv = [], nvv = [], ph = [], nh = [];
  for (let f = 0; f < nf; f++) {
    const a = F[3 * f] * 3, b = F[3 * f + 1] * 3, c = F[3 * f + 2] * 3;
    const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const L = Math.hypot(nx, ny, nz); if (!(L > 2e-9)) continue;
    const area = L / 2; nx /= L; ny /= L; nz /= L;
    let P, N, d;
    if (Math.abs(nz) < 0.15) { P = pv; N = nvv; d = densV; } else if (Math.abs(nz) > 0.9) { P = ph; N = nh; d = densH; } else continue;
    const k = Math.floor(area * d + rand());
    for (let j = 0; j < k; j++) {
      const r1 = Math.sqrt(rand()), r2 = rand(), w0 = 1 - r1, w1 = r1 * (1 - r2), w2 = r1 * r2;
      P.push(w0 * V[a] + w1 * V[b] + w2 * V[c], w0 * V[a + 1] + w1 * V[b + 1] + w2 * V[c + 1], w0 * V[a + 2] + w1 * V[b + 2] + w2 * V[c + 2]); N.push(nx, ny, nz);
    }
  }
  return { Pv: Float32Array.from(pv), Nv: Float32Array.from(nvv), Ph: Float32Array.from(ph), Nh: Float32Array.from(nh) };
}
// grid index of points by xy (cell size c)
function grid(P, c, filter) {
  const m = new Map(), n = P.length / 3;
  for (let i = 0; i < n; i++) { if (filter && !filter(i)) continue; const k = Math.floor(P[3 * i] / c) * 100003 + Math.floor(P[3 * i + 1] / c); let a = m.get(k); if (!a) m.set(k, a = []); a.push(i); }
  return { m, c, near(x0, y0, x1, y1, cb) { const ax = Math.floor(Math.min(x0, x1) / c), bx = Math.floor(Math.max(x0, x1) / c), ay = Math.floor(Math.min(y0, y1) / c), by = Math.floor(Math.max(y0, y1) / c); for (let x = ax; x <= bx; x++) for (let y = ay; y <= by; y++) { const a = m.get(x * 100003 + y); if (a) for (const i of a) cb(i); } } };
}

// ---------------------------------------------------------------- detect
function floorLevel(Ph, Nh) {
  const n = Ph.length / 3; let zmin = Infinity, zmax = -Infinity; const zs = [];
  for (let i = 0; i < n; i++) if (Nh[3 * i + 2] > 0.9) { const z = Ph[3 * i + 2]; zs.push(z); if (z < zmin) zmin = z; if (z > zmax) zmax = z; }
  const nb = Math.ceil((zmax - zmin) / 0.05) + 1, h = new Float64Array(nb); for (const z of zs) h[Math.min(nb - 1, Math.floor((z - zmin) / 0.05))]++;
  let bi = 0; for (let i = 1; i < nb; i++) if (h[i] > h[bi]) bi = i; const c = zmin + bi * 0.05 + 0.025;
  return median(zs.filter(z => Math.abs(z - c) < 0.08));
}
function detectWalls(Pv, Nv, z0, zlo = 0.3, zhi = 2.3, minLen = 0.5, dens = 500) {
  const n = Pv.length / 3, X = [], Y = [], Z = [], NX = [], NY = [], ANG = [];
  for (let i = 0; i < n; i++) { const z = Pv[3 * i + 2]; if (z <= z0 + zlo || z >= z0 + zhi) continue; let nx = Nv[3 * i], ny = Nv[3 * i + 1]; const l = Math.hypot(nx, ny); if (!(l > 0)) continue; nx /= l; ny /= l; X.push(Pv[3 * i]); Y.push(Pv[3 * i + 1]); Z.push(z); NX.push(nx); NY.push(ny); ANG.push(mod(Math.atan2(ny, nx) * R2D, 180)); }
  const w = 1 / dens, m = X.length;
  const h = new Float64Array(360); for (let i = 0; i < m; i++) h[Math.min(359, Math.floor(ANG[i] / 0.5))] += w;
  const hs = gauss1d(h, 2, true); const order = [...hs.keys()].sort((a, b) => hs[b] - hs[a]); const mx = hs[order[0]]; let dirs = [];
  for (const i of order) { const d = (i + 0.5) * 0.5; if (hs[i] < 0.012 * mx) break; if (dirs.every(x => angdiff(d, x) > 6)) dirs.push(d); }
  dirs = dirs.map(d => { let sw = 0, s = 0; for (let i = 0; i < m; i++) { const dd = mod(ANG[i] - d + 90, 180) - 90; if (Math.abs(dd) < 3) { sw += w; s += w * dd; } } return sw >= 4 ? d + s / sw : null; }).filter(d => d !== null);
  const segs = [];
  for (const d of dirs) {
    const [nv, tv] = frame(d); const off = [], t = [], zm = [], ns = [];
    for (let i = 0; i < m; i++) { const dd = mod(ANG[i] - d + 90, 180) - 90; if (Math.abs(dd) >= 5) continue; off.push(X[i] * nv[0] + Y[i] * nv[1]); t.push(X[i] * tv[0] + Y[i] * tv[1]); zm.push(Z[i]); ns.push(NX[i] * nv[0] + NY[i] * nv[1]); }
    if (!off.length) continue;
    let omin = Infinity, omax = -Infinity; for (const o of off) { if (o < omin) omin = o; if (o > omax) omax = o; }
    const e0 = omin - 0.1, nb = Math.ceil((omax + 0.1 - e0) / 0.01); const hh0 = new Float64Array(nb);
    for (const o of off) hh0[Math.min(nb - 1, Math.floor((o - e0) / 0.01))] += w;
    const hh = gauss1d(hh0, 1.5, false); const pk = [];
    for (let i = 1; i < nb - 1; i++) if (hh[i] >= hh[i - 1] && hh[i] >= hh[i + 1] && hh[i] > 0.25) pk.push(i);
    pk.sort((a, b) => hh[b] - hh[a]); const used = [];
    for (const i of pk) {
      let o = e0 + i * 0.01 + 0.005; if (used.some(u => Math.abs(o - u) < 0.05)) continue;
      let sw = 0, so = 0; for (let k = 0; k < off.length; k++) if (Math.abs(off[k] - o) < 0.05) { sw += w; so += w * off[k]; }
      if (sw < 0.5) continue; o = so / sw; used.push(o);
      const ts = [], zs = [], nss = [], os = []; for (let k = 0; k < off.length; k++) if (Math.abs(off[k] - o) < 0.035) { ts.push(t[k]); zs.push(zm[k]); nss.push(ns[k]); os.push(off[k]); }
      if (!ts.length) continue;
      let tmin = Infinity, tmax = -Infinity; for (const v of ts) { if (v < tmin) tmin = v; if (v > tmax) tmax = v; }
      const tb0 = tmin - 0.05, nc = Math.ceil((tmax + 0.1 - tb0) / 0.05) - 1; if (nc < 1) continue;
      const occ = new Uint8Array(nc * 20);
      for (let k = 0; k < ts.length; k++) { const ci = Math.max(0, Math.min(nc - 1, Math.floor((ts[k] - tb0) / 0.05))); const zb = Math.max(0, Math.min(19, Math.floor((zs[k] - z0 - zlo) / 0.1))); occ[ci * 20 + zb] = 1; }
      const ok = new Uint8Array(nc); for (let c = 0; c < nc; c++) { let s = 0; for (let b = 0; b < 20; b++) s += occ[c * 20 + b]; ok[c] = s / 20 > 0.45 ? 1 : 0; }
      const runs = []; let st = null, last = null;
      for (let k = 0; k < nc; k++) { if (ok[k]) { if (st === null) st = k; last = k; } else if (st !== null && k - last > 5) { runs.push([st, last]); st = null; } }
      if (st !== null) runs.push([st, last]);
      for (const [s, l] of runs) {
        if ((l - s + 1) * 0.05 < minLen) continue;
        const t0 = tb0 + s * 0.05, t1 = tb0 + (l + 1) * 0.05; let sn = 0, r2 = 0, rn = 0;
        for (let k = 0; k < ts.length; k++) if (ts[k] >= t0 && ts[k] <= t1) { sn += nss[k]; r2 += (os[k] - o) ** 2; rn++; }
        segs.push({ dir: d, off: o, a: add(mul(nv, o), mul(tv, t0)), b: add(mul(nv, o), mul(tv, t1)), rms: rn ? Math.sqrt(r2 / rn) : 0, side: sn >= 0 ? 1 : -1, ja: null, jb: null });
      }
    }
  }
  return { dirs, segs };
}
function wallHeights(S, Pv, Nv, G) {
  for (const s of S) {
    const [nv, tv] = frame(s.dir), zz = []; const ta = dot(s.a, tv), tb = dot(s.b, tv), t0 = Math.min(ta, tb), t1 = Math.max(ta, tb);
    G.near(Math.min(s.a[0], s.b[0]) - 0.1, Math.min(s.a[1], s.b[1]) - 0.1, Math.max(s.a[0], s.b[0]) + 0.1, Math.max(s.a[1], s.b[1]) + 0.1, i => {
      const x = Pv[3 * i], y = Pv[3 * i + 1]; if (Math.abs(x * nv[0] + y * nv[1] - s.off) >= 0.03) return; const t = x * tv[0] + y * tv[1]; if (t <= t0 || t >= t1) return;
      if (Math.abs(Nv[3 * i] * nv[0] + Nv[3 * i + 1] * nv[1]) > 0.9) zz.push(Pv[3 * i + 2]); });
    s.zbot = zz.length ? percentile(zz, 1) : 0; s.ztop = zz.length ? percentile(zz, 99) : 2.4;
  }
}
function isFreeEnd(S, i, end) { const p = S[i][end]; for (let j = 0; j < S.length; j++) { if (j === i) continue; const o = S[j]; if (norm(sub(o.a, p)) < 1e-6 || norm(sub(o.b, p)) < 1e-6 || distseg(p, o.a, o.b) < 1e-6) return false; } return true; }
function freeEnds(S) { const r = []; for (let i = 0; i < S.length; i++) for (const e of ['a', 'b']) if (isFreeEnd(S, i, e)) r.push([i, e]); return r; }
function snapCorners(S, tol = 0.4, jog = 0.6, tol2 = 0.7) {
  const setj = (i, end, j, q) => { S[i][end] = [q[0], q[1]]; S[i]['j' + end] = j; };
  for (let it = 0; it < 2; it++) for (let i = 0; i < S.length; i++) for (const end of ['a', 'b']) {
    const s = S[i], p = s[end], other = s[end === 'a' ? 'b' : 'a']; let best = null;
    for (let j = 0; j < S.length; j++) { if (i === j) continue; const o = S[j], q = lineInter(s, o); if (!q) continue; const dp = norm(sub(q, p)); if (dp > tol || distseg(q, o.a, o.b) > tol || norm(sub(q, other)) < 0.2) continue; if (!best || dp < best[0]) best = [dp, q, j]; }
    if (best) { const [, q, j] = best; setj(i, end, j, q); const o = S[j]; for (const e2 of ['a', 'b']) { const dd = norm(sub(o[e2], q)); if (dd > 1e-9 && dd < tol && norm(sub(q, o[e2 === 'a' ? 'b' : 'a'])) > 0.2) setj(j, e2, i, q); } }
  }
  const FE = freeEnds(S);
  for (const [i, end] of FE) {
    if (!isFreeEnd(S, i, end)) continue; const s = S[i], p = s[end]; let best = null;
    for (const [j, ej] of FE) { if (j === i || angdiff(s.dir, S[j].dir) > 2) continue; const d = norm(sub(S[j][ej], p)); if (d < jog && (!best || d < best[0]) && isFreeEnd(S, j, ej)) best = [d, j, ej]; }
    if (best) { const [, j, ej] = best, o = S[j], nv = frame(o.dir)[0]; const q = sub(p, mul(nv, dot(p, nv) - o.off));
      if (norm(sub(q, p)) > 0.02) { const dr = mod(s.dir + 90, 180), k = S.length; S.push({ dir: dr, off: dot(p, frame(dr)[0]), a: [p[0], p[1]], b: q, rms: 0, side: 1, ja: i, jb: j, zbot: s.zbot || 0, ztop: Math.min(s.ztop || 2.4, o.ztop || 2.4), is_return: true }); s['j' + end] = k; setj(j, ej, k, q); } }
  }
  for (const [i, end] of freeEnds(S)) {
    const s = S[i], p = s[end], other = s[end === 'a' ? 'b' : 'a']; let best = null;
    for (let j = 0; j < S.length; j++) { if (i === j) continue; const o = S[j], q = lineInter(s, o); if (!q) continue; const dp = norm(sub(q, p)); if (dp > tol2 || distseg(q, o.a, o.b) > 0.05 || norm(sub(q, other)) < 0.2) continue; if (!best || dp < best[0]) best = [dp, q, j]; }
    if (best) setj(i, end, best[2], best[1]);
  }
  return freeEnds(S);
}
function rebuildEndpoints(S) {
  for (const s of S) { const [nv, tv] = frame(s.dir);
    for (const end of ['a', 'b']) { const j = s['j' + end]; let q = null; if (j !== null && j !== undefined && S[j]) q = lineInter(s, S[j]); if (!q) { const t = dot(s[end], tv); q = add(mul(nv, s.off), mul(tv, t)); } s[end] = q; } }
}
function detectOpenings(S, Pv, z0, G) {
  const groups = new Map();
  S.forEach((s, i) => { const k = (Math.round(s.dir * 10) / 10) + '|' + (Math.round(s.off * 100) / 100); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); });
  const out = [];
  for (const g0 of groups.values()) {
    const [nv, tv] = frame(S[g0[0]].dir), o = S[g0[0]].off;
    const g = g0.slice().sort((a, b) => Math.min(dot(S[a].a, tv), dot(S[a].b, tv)) - Math.min(dot(S[b].a, tv), dot(S[b].b, tv)));
    for (let k = 0; k + 1 < g.length; k++) {
      const s1 = S[g[k]], s2 = S[g[k + 1]];
      const e1end = dot(s1.a, tv) > dot(s1.b, tv) ? 'a' : 'b', b2end = dot(s2.a, tv) < dot(s2.b, tv) ? 'a' : 'b';
      const e1 = dot(s1[e1end], tv), b2 = dot(s2[b2end], tv), gap = b2 - e1; if (!(gap >= 0.6 && gap <= 3.2)) continue;
      const pa = s1[e1end], pb = s2[b2end]; let low = 0; const hdr = [];
      G.near(Math.min(pa[0], pb[0]) - 0.1, Math.min(pa[1], pb[1]) - 0.1, Math.max(pa[0], pb[0]) + 0.1, Math.max(pa[1], pb[1]) + 0.1, i => {
        const x = Pv[3 * i], y = Pv[3 * i + 1]; if (Math.abs(x * nv[0] + y * nv[1] - o) >= 0.06) return; const t = x * tv[0] + y * tv[1]; if (t <= e1 + 0.1 || t >= b2 - 0.1) return; const z = Pv[3 * i + 2];
        if (z > z0 + 0.3 && z < z0 + 1.6) low++; if (z > z0 + 1.6) hdr.push(z); });
      if (low > 20 * gap) continue;
      out.push({ w1: g[k], e1: e1end, w2: g[k + 1], e2: b2end, width: gap, head: hdr.length > 30 ? percentile(hdr, 2) - z0 : null });
    }
  }
  return out;
}
function detectColumns(Pv, z0) {
  const n = Pv.length / 3, idx = []; for (let i = 0; i < n; i++) { const z = Pv[3 * i + 2]; if (z > z0 + 0.8 && z < z0 + 1.8) idx.push(i); }
  const c = 0.08, cells = new Map(); idx.forEach((i, k) => { const key = Math.floor(Pv[3 * i] / c) * 100003 + Math.floor(Pv[3 * i + 1] / c); let a = cells.get(key); if (!a) cells.set(key, a = []); a.push(k); });
  const par = Int32Array.from(idx.keys()); const f = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (const [key, a] of cells) { const cx = Math.round(key / 100003), cy = key - cx * 100003;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const b = cells.get((cx + dx) * 100003 + cy + dy); if (!b) continue;
      for (const p of a) for (const q of b) { if (q <= p) continue; const i = idx[p], j = idx[q]; if ((Pv[3 * i] - Pv[3 * j]) ** 2 + (Pv[3 * i + 1] - Pv[3 * j + 1]) ** 2 < 0.0064) { const rp = f(p), rq = f(q); if (rp !== rq) par[rp] = rq; } } } }
  const comp = new Map(); for (let k = 0; k < idx.length; k++) { const r = f(k); let a = comp.get(r); if (!a) comp.set(r, a = []); a.push(idx[k]); }
  const cols = [];
  for (const a of [...comp.values()].sort((x, y) => y.length - x.length)) {
    if (a.length < 150) break; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const i of a) { const x = Pv[3 * i], y = Pv[3 * i + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (Math.max(x1 - x0, y1 - y0) > 1.4) continue;
    // algebraic circle fit: [2x 2y 1] * [cx cy c] = x^2+y^2
    let M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
    for (const i of a) { const x = Pv[3 * i], y = Pv[3 * i + 1], r = [2 * x, 2 * y, 1], b = x * x + y * y; for (let p = 0; p < 3; p++) { v[p] += r[p] * b; for (let q = 0; q < 3; q++) M[p][q] += r[p] * r[q]; } }
    const sol = solveDense(M, v); if (!sol) continue; const [cx, cy, cc] = sol, r = Math.sqrt(cc + cx * cx + cy * cy);
    let e2 = 0; const bins = new Set(); for (const i of a) { const dx = Pv[3 * i] - cx, dy = Pv[3 * i + 1] - cy; e2 += (Math.hypot(dx, dy) - r) ** 2; bins.add(Math.trunc(Math.atan2(dy, dx) * 18 / Math.PI)); }
    const rms = Math.sqrt(e2 / a.length), cov = bins.size / 36;
    if (r > 0.1 && r < 0.7 && rms < 0.02 && cov > 0.6) { const cz = []; for (let i = 0; i < n; i++) if (Math.hypot(Pv[3 * i] - cx, Pv[3 * i + 1] - cy) < r + 0.05) cz.push(Pv[3 * i + 2]); cols.push({ c: [cx, cy], r, ztop: percentile(cz, 99) }); }
  }
  return cols;
}
function floorSpots(Ph, Nh, z0, step = 2) {
  const n = Ph.length / 3; const G = grid(Ph, 0.5, i => Nh[3 * i + 2] > 0.9 && Math.abs(Ph[3 * i + 2] - z0) < 0.35); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const a of G.m.values()) for (const i of a) { x0 = Math.min(x0, Ph[3 * i]); x1 = Math.max(x1, Ph[3 * i]); y0 = Math.min(y0, Ph[3 * i + 1]); y1 = Math.max(y1, Ph[3 * i + 1]); }
  const out = [];
  for (let x = x0; x < x1; x += step) for (let y = y0; y < y1; y += step) { const zs = []; G.near(x - 0.25, y - 0.25, x + 0.25, y + 0.25, i => { if (Math.hypot(Ph[3 * i] - x, Ph[3 * i + 1] - y) <= 0.25) zs.push(Ph[3 * i + 2]); }); if (zs.length > 15) out.push([x, y, median(zs)]); }
  return out;
}
function ceilings(Ph, Nh, z0, cell = 3) {
  const n = Ph.length / 3, cells = new Map();
  for (let i = 0; i < n; i++) { const z = Ph[3 * i + 2]; if (!(Nh[3 * i + 2] < -0.9 && z > z0 + 2 && z < z0 + 9)) continue; const k = Math.floor(Ph[3 * i] / cell) + ',' + Math.floor(Ph[3 * i + 1] / cell); let a = cells.get(k); if (!a) cells.set(k, a = []); a.push(i); }
  const out = [];
  for (const a of cells.values()) { if (a.length < 200) continue; const zs = a.map(i => Ph[3 * i + 2]); const zmin = Math.min(...zs), zmax = Math.max(...zs); const nb = Math.max(1, Math.ceil((zmax + 0.06 - zmin) / 0.05)); const h = new Uint32Array(nb); for (const z of zs) h[Math.min(nb - 1, Math.floor((z - zmin) / 0.05))]++;
    let bi = 0; for (let i = 1; i < nb; i++) if (h[i] > h[bi]) bi = i; const zz = zmin + bi * 0.05 + 0.025; const sel = a.filter(i => Math.abs(Ph[3 * i + 2] - zz) < 0.05); if (sel.length < 100) continue;
    let sx = 0, sy = 0; for (const i of sel) { sx += Ph[3 * i]; sy += Ph[3 * i + 1]; } out.push({ xy: [sx / sel.length, sy / sel.length], h: median(sel.map(i => Ph[3 * i + 2])) - z0 }); }
  return out;
}

function areas(Ph, Nh, z0, c = 0.25) {
  const n = Ph.length / 3, fl = new Set(), ce = new Map();
  for (let i = 0; i < n; i++) { const z = Ph[3 * i + 2], k = Math.floor(Ph[3 * i] / c) * 100003 + Math.floor(Ph[3 * i + 1] / c);
    if (Nh[3 * i + 2] > 0.9 && Math.abs(z - z0) < 0.15) fl.add(k);
    else if (Nh[3 * i + 2] < -0.9 && z > z0 + 2 && z < z0 + 12) { const a = ce.get(k); if (a === undefined || z < a) ce.set(k, z); } }
  const bands = new Map(); for (const [k, z] of ce) { if (!fl.has(k)) continue; const h = Math.round((z - z0) / 0.1) * 0.1; bands.set(h, (bands.get(h) || 0) + c * c); }
  const ceil = [...bands].map(([h, m2]) => ({ h: Math.round(h * 100) / 100, m2: Math.round(m2 * 10) / 10 })).filter(b => b.m2 >= 1).sort((a, b) => b.m2 - a.m2);
  return { floor_m2: Math.round(fl.size * c * c * 10) / 10, ceiling_m2: Math.round(ceil.reduce((a, b) => a + b.m2, 0) * 10) / 10, ceilings: ceil };
}
// ---------------------------------------------------------------- survey
const wid = i => 'W' + String(i + 1).padStart(3, '0');
function cross(p, q, a, b) { const o = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]); return o(p, q, a) * o(p, q, b) < 0 && o(a, b, p) * o(a, b, q) < 0; }
function clearLine(S, p, q, skip) { const u = mul(sub(q, p), 1 / Math.max(norm(sub(q, p)), 1e-9)); const p2 = add(p, mul(u, 0.03)), q2 = sub(q, mul(u, 0.03)); for (let k = 0; k < S.length; k++) { if (skip.has(k)) continue; if (cross(p2, q2, S[k].a, S[k].b)) return false; } return true; }
const tanRange = (s, tv) => [dot(s.a, tv), dot(s.b, tv)].sort((a, b) => a - b);
const slen = s => norm(sub(s.b, s.a));
const sgnOf = (s, o) => dot(frame(o.dir)[0], frame(s.dir)[0]) > 0 ? 1 : -1;
function buildTargets(S, openings, cols, ceil, free, maxSpans = 90) {
  const T = [], cand = [];
  S.forEach((s, i) => {
    if (s.is_return || slen(s) < 1) return; const [nv, tv] = frame(s.dir), r1 = tanRange(s, tv); let best = null;
    S.forEach((o, j) => {
      if (j === i || o.is_return || angdiff(s.dir, o.dir) > 1.5) return; const sg = sgnOf(s, o), d = sg * o.off - s.off;
      if (d * s.side <= 0.8 || Math.abs(d) > 45) return; if (sg * o.side * s.side > 0) return;
      const r2 = tanRange(o, tv), lo = Math.max(r1[0], r2[0]), hi = Math.min(r1[1], r2[1]); if (hi - lo < 0.5) return;
      let okT = null; for (const f of [0.5, 0.3, 0.7, 0.15, 0.85]) { const t = lo + f * (hi - lo), p0 = add(mul(nv, s.off), mul(tv, t)), q0 = add(p0, mul(nv, s.side * Math.abs(d))); if (clearLine(S, p0, q0, new Set([i, j]))) { okT = t; break; } }
      if (okT === null) return; if (!best || Math.abs(d) < best[0]) best = [Math.abs(d), j, okT];
    });
    if (best) { const [d, j, t] = best, p = add(mul(nv, s.off), mul(tv, t)); cand.push({ w: [i, j], d, p, q: add(p, mul(nv, s.side * d)), prio: slen(s) + slen(S[j]) }); }
  });
  const seen = new Set(), spans = [];
  for (const c of cand.sort((a, b) => b.prio - a.prio)) { const k = [...c.w].sort((a, b) => a - b).join(','); if (seen.has(k)) continue; seen.add(k); spans.push(c); }
  for (const c of spans.slice(0, maxSpans)) T.push({ type: 'span', walls: [wid(c.w[0]), wid(c.w[1])], scan: +c.d.toFixed(4), p: c.p, q: c.q, text: `Room width: wall ${wid(c.w[0])} to wall ${wid(c.w[1])}. Hold the laser square to the wall at the marked spot, about 1 m off the floor.` });
  let nth = 0;
  for (let i = 0; i < S.length && nth < 40; i++) { const s = S[i]; if (s.is_return) continue; const [nv, tv] = frame(s.dir), r1 = tanRange(s, tv);
    for (let j = i + 1; j < S.length && nth < 40; j++) { const o = S[j]; if (o.is_return || angdiff(s.dir, o.dir) > 1.5) continue; const d = sgnOf(s, o) * o.off - s.off;
      if (!(Math.abs(d) > 0.05 && Math.abs(d) < 0.6)) continue; if (s.side * Math.sign(d) > 0) continue; const r2 = tanRange(o, tv), lo = Math.max(r1[0], r2[0]), hi = Math.min(r1[1], r2[1]); if (hi - lo < 0.3) continue;
      const p = add(mul(nv, s.off), mul(tv, (lo + hi) / 2)); T.push({ type: 'thickness', walls: [wid(i), wid(j)], scan: +Math.abs(d).toFixed(4), p, q: add(p, mul(nv, d)), text: `Wall thickness between ${wid(i)} and ${wid(j)}. Measure at the nearest doorway or opening edge (tape or calipers).` }); nth++; } }
  openings.forEach((o, k) => { const id = 'O' + String(k + 1).padStart(2, '0'); T.push({ type: 'opening', id, walls: [wid(o.w1), wid(o.w2)], scan: +o.width.toFixed(4), scan_head: o.head != null ? +o.head.toFixed(3) : null, p: S[o.w1][o.e1], q: S[o.w2][o.e2], text: `Opening ${id}: clear width jamb to jamb, then height from floor to the underside of the head.` }); });
  cols.forEach((c, k) => { const id = 'C' + (k + 1); T.push({ type: 'column', id, scan: +(2 * c.r).toFixed(4), xy: c.c, text: `Column ${id}: diameter (tape the circumference and choose Circumference, or measure the diameter).` });
    const C = c.c, got = []; const order = S.map((s, i) => [distseg(C, s.a, s.b), i]).sort((a, b) => a[0] - b[0]);
    for (const [, i] of order) { const s = S[i]; if (s.is_return || slen(s) < 1.5) continue; if (got.some(g => angdiff(s.dir, S[g].dir) < 30)) continue; const [nv, tv] = frame(s.dir), t = dot(C, tv), r = tanRange(s, tv); if (!(r[0] < t && t < r[1])) continue;
      const d = Math.abs(dot(C, nv) - s.off) - c.r; if (d > 20) continue; const foot = add(mul(nv, s.off), mul(tv, t)); const u = mul(sub(C, foot), 1 / norm(sub(C, foot))), q = sub(C, mul(u, c.r));
      if (!clearLine(S, foot, q, new Set([i]))) continue; got.push(i);
      T.push({ type: 'column_offset', id, walls: [wid(i)], scan: +d.toFixed(4), p: foot, q, text: `Column ${id}: face of column to wall ${wid(i)}, square to the wall.` }); if (got.length === 2) break; } });
  const pick = []; for (const c of ceil.slice().sort((a, b) => b.h - a.h)) if (pick.every(p => Math.hypot(c.xy[0] - p.xy[0], c.xy[1] - p.xy[1]) > 7)) pick.push(c);
  pick.slice(0, 30).forEach((c, k) => { const id = 'H' + String(k + 1).padStart(2, '0'); T.push({ type: 'ceiling', id, scan: +c.h.toFixed(4), xy: c.xy, text: `Ceiling height ${id}: floor to ceiling at the marked spot (laser pointing straight up).` }); });
  for (const [i, end] of free) { const s = S[i], p = s[end], other = s[end === 'a' ? 'b' : 'a'], u = mul(sub(p, other), 1 / Math.max(norm(sub(p, other)), 1e-9)); const joins = [];
    S.forEach((o, j) => { if (j === i) return; const q = lineInter(s, o); if (!q) return; const ahead = dot(sub(q, p), u); if (ahead > -0.05 && ahead < 4 && distseg(q, o.a, o.b) < 1.5) joins.push([ahead, wid(j)]); });
    joins.sort((a, b) => a[0] - b[0]); let nxt = null;
    S.forEach((o, j) => { if (j === i || angdiff(s.dir, o.dir) > 1 || Math.abs(Math.abs(o.off) - Math.abs(s.off)) > 0.03) return; for (const e2 of ['a', 'b']) { const g = dot(sub(o[e2], p), u); if (g > 0.3 && g < 8 && Math.abs(dot(sub(o[e2], p), [-u[1], u[0]])) < 0.05 && (!nxt || g < nxt[0])) nxt = [g, wid(j), e2]; } });
    T.push({ type: 'open_end', walls: [wid(i)], end, p, dirv: u, joins: joins.slice(0, 4).map(x => x[1]), next: nxt ? { wall: nxt[1], end: nxt[2], gap: +nxt[0].toFixed(3) } : null, text: `The scan loses wall ${wid(i)} here. What is really there?` }); }
  T.forEach((t, k) => t.tid = 'T' + String(k + 1).padStart(3, '0'));
  return T;
}

// ---------------------------------------------------------------- prepare
async function prepare(V, F, opts = {}, progress = async () => {}) {
  await progress('Sampling the scan surfaces', 0.1);
  const d = sampleMesh(V, F);
  await progress('Finding the floor and walls', 0.25);
  const z0 = floorLevel(d.Ph, d.Nh);
  const { dirs, segs: S } = detectWalls(d.Pv, d.Nv, z0);
  await progress('Measuring wall heights', 0.45);
  const G = grid(d.Pv, 1.0); wallHeights(S, d.Pv, d.Nv, G);
  await progress('Joining corners', 0.55);
  const free = snapCorners(S); rebuildEndpoints(S);
  await progress('Finding openings and columns', 0.7);
  const openings = detectOpenings(S, d.Pv, z0, G); const cols = detectColumns(d.Pv, z0);
  await progress('Floor levels and ceilings', 0.82);
  const spots = floorSpots(d.Ph, d.Nh, z0), ceil = ceilings(d.Ph, d.Nh, z0), ar = areas(d.Ph, d.Nh, z0);
  await progress('Building the measurement checklist', 0.92);
  const T = buildTargets(S, openings, cols, ceil, free);
  S.forEach((s, i) => s.id = wid(i));
  const created = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const model = { project: opts.name || 'Project', level: opts.level || 'Level 1', z0, units: 'm', created, walls: S, openings, columns: cols, floor_spots: spots, ceilings: ceil, areas: ar, free_ends: free, directions: dirs };
  const r4 = v => Math.round(v * 1e4) / 1e4;
  const pack = { kind: 'scanverify-survey-pack', version: 1, project: model.project, level: model.level, created, units: 'm',
    walls: S.map(s => ({ id: s.id, a: s.a.map(r4), b: s.b.map(r4), ret: !!s.is_return })), columns: cols.map((c, k) => ({ id: 'C' + (k + 1), c: c.c.map(r4), r: r4(c.r) })), targets: roundDeep(T) };
  return { model: compactModel(model), pack, stats: { walls: S.length, openings: openings.length, columns: cols.length, targets: T.length, open_ends: free.length } };
}
// ---------------------------------------------------------------- AR room capture -> model
// rooms: [{pts:[[x,y],...] (floor corners in metres, plan coords), h: ceiling height m, doors:[{edge:k, t0, t1, head}] (t along edge from corner k, metres)}]
function fromRooms(rooms, opts = {}) {
  const S = [], openings = [], ceil = [], snapDeg = opts.square === false ? 0 : 4, lock = [];
  // dominant direction from the longest edge across all rooms, used for squaring walls
  let best = null; for (const r of rooms) for (let k = 0; k < r.pts.length; k++) { const a = r.pts[k], b = r.pts[(k + 1) % r.pts.length], L = norm(sub(b, a)); if (!best || L > best[0]) best = [L, Math.atan2(b[1] - a[1], b[0] - a[0]) * R2D]; }
  const base = best ? best[1] : 0;
  let floorA = 0; const bands = new Map();
  for (const r of rooms) {
    const P = r.pts, n = P.length; if (n < 3) continue; let A2 = 0; for (let k = 0; k < n; k++) { const a = P[k], b = P[(k + 1) % n]; A2 += a[0] * b[1] - b[0] * a[1]; } const ccw = A2 > 0;
    floorA += Math.abs(A2) / 2; const h = r.h || 2.44, hk = Math.round(h * 1e4) / 1e4; bands.set(hk, (bands.get(hk) || 0) + Math.abs(A2) / 2);
    let cx = 0, cy = 0; P.forEach(p => { cx += p[0]; cy += p[1]; }); ceil.push({ xy: [cx / n, cy / n], h });
    const first = S.length, edgePieces = [];
    for (let k = 0; k < n; k++) {
      const a = P[k], b = P[(k + 1) % n], e = sub(b, a), L = norm(e); if (L < 0.05) { edgePieces.push([]); continue; }
      let ang = Math.atan2(e[1], e[0]) * R2D; if (snapDeg) { const rel = mod(ang - base + 45, 90) - 45; if (Math.abs(rel) < snapDeg) ang -= rel; }
      const u = [Math.cos(ang * D2R), Math.sin(ang * D2R)], left = [-u[1], u[0]], dir = mod(Math.atan2(left[1], left[0]) * R2D, 180), nv = frame(dir)[0];
      const mid = mul(add(a, b), 0.5), off = dot(mid, nv), inward = ccw ? left : mul(left, -1), side = dot(inward, nv) > 0 ? 1 : -1;
      const ds = (r.doors || []).filter(d => d.edge === k).map(d => [Math.max(0, Math.min(d.t0, d.t1)), Math.min(L, Math.max(d.t0, d.t1)), d.head]).sort((x, y) => x[0] - y[0]);
      const cuts = [0]; for (const d of ds) cuts.push(d[0], d[1]); cuts.push(L);
      const pieces = [];
      for (let q = 0; q + 1 < cuts.length; q += 2) { if (cuts[q + 1] - cuts[q] < 0.02) { pieces.push(null); continue; }
        const pa = add(a, mul(u, cuts[q])), pb = add(a, mul(u, cuts[q + 1])), tv = frame(dir)[1];
        S.push({ dir, off, a: add(mul(nv, off), mul(tv, dot(pa, tv))), b: add(mul(nv, off), mul(tv, dot(pb, tv))), rms: 0, side, ja: null, jb: null, zbot: 0, ztop: h }); pieces.push(S.length - 1); }
      // openings between consecutive pieces
      for (let q = 0; q < ds.length; q++) { const w1 = pieces[q], w2 = pieces[q + 1]; if (w1 != null && w2 != null) openings.push({ w1, e1: 'b', w2, e2: 'a', width: ds[q][1] - ds[q][0], head: ds[q][2] ?? null }); }
      edgePieces.push(pieces);
    }
    // laser lengths: edge k length = distance between the walls of edge k-1 and edge k+1 (when those are parallel)
    if (r.lens) for (let k = 0; k < n; k++) { const L = r.lens[k]; if (!(L > 0.2)) continue; const A = (edgePieces[(k - 1 + n) % n] || []).filter(x => x != null), B = (edgePieces[(k + 1) % n] || []).filter(x => x != null);
      if (!A.length || !B.length) continue; const i = A[A.length - 1], j = B[0]; if (angdiff(S[i].dir, S[j].dir) < 1.5) lock.push([i, j, L]); }
    // join corners: last piece of edge k to first piece of edge k+1
    for (let k = 0; k < n; k++) { const A = (edgePieces[k] || []).filter(x => x != null), B = (edgePieces[(k + 1) % n] || []).filter(x => x != null); if (!A.length || !B.length) continue;
      const i = A[A.length - 1], j = B[0]; S[i].jb = j; S[j].ja = i; }
  }
  rebuildEndpoints(S);
  S.forEach((s, i) => s.id = wid(i));
  let locked = 0;
  if (lock.length) { const M0 = { walls: S, columns: [], floor_spots: [] }; const meas = lock.map(([i, j, L]) => [{ type: 'span', walls: [S[i].id, S[j].id] }, L]);
    const [M1] = solve(M0, meas, { sigScan: 0.15 }); M1.walls.forEach((w, k) => { S[k].off = w.off; S[k].a = w.a; S[k].b = w.b; }); rebuildEndpoints(S); locked = lock.length; }
  const free = freeEnds(S).filter(([i, e]) => !openings.some(o => (o.w1 === i && o.e1 === e) || (o.w2 === i && o.e2 === e)));
  const lockedPairs = new Set(lock.map(([i, j]) => [S[i].id, S[j].id].sort().join('|')));
  const T = buildTargets(S, openings, [], ceil, free).filter(t => !(t.type === 'span' && lockedPairs.has([...t.walls].sort().join('|'))));
  T.forEach((t, k) => t.tid = 'T' + String(k + 1).padStart(3, '0'));
  const created = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const areas = { floor_m2: Math.round(floorA * 10) / 10, ceiling_m2: Math.round(floorA * 10) / 10, ceilings: [...bands].map(([h, m2]) => ({ h, m2: Math.round(m2 * 10) / 10 })) };
  const model = { project: opts.name || 'Project', level: opts.level || 'Level 1', z0: 0, units: 'm', created, source: 'ar', laser_locked: locked, walls: S, openings, columns: [], floor_spots: [], ceilings: ceil, areas, free_ends: free, directions: [] };
  const r4 = v => Math.round(v * 1e4) / 1e4;
  const pack = { kind: 'scanverify-survey-pack', version: 1, project: model.project, level: model.level, created, units: 'm', source: 'ar',
    walls: S.map(s => ({ id: s.id, a: s.a.map(r4), b: s.b.map(r4), ret: false })), columns: [], targets: roundDeep(T) };
  return { model: compactModel(model), pack, stats: { walls: S.length, openings: openings.length, columns: 0, targets: T.length, open_ends: free.length, rooms: rooms.length, laser_locked: locked } };
}
function roundDeep(x) { if (typeof x === 'number') return Math.round(x * 1e4) / 1e4; if (Array.isArray(x)) return x.map(roundDeep); if (x && typeof x === 'object') { const o = {}; for (const k in x) o[k] = roundDeep(x[k]); return o; } return x; }
function compactModel(m) { const M = roundDeep(m); M.walls.forEach(s => { s.off = Math.round(s.off * 1e6) / 1e6; }); M.areas = m.areas; M.ceilings = M.ceilings.map(c => ({ xy: c.xy.map(v => Math.round(v * 100) / 100), h: Math.round(c.h * 10000) / 10000 })); M.floor_spots = M.floor_spots.map(p => p.map(v => Math.round(v * 1000) / 1000)); return M; }

// ---------------------------------------------------------------- adjust
const SIG_SCAN = 0.020, SIG_LASER = 0.003, SIG_COL = 0.015;
const idxOf = M => { const W = {}; M.walls.forEach((s, i) => W[s.id] = i); return W; };
function planeGroups(S) { const g = S.map((_, i) => i); const f = i => { while (g[i] !== i) { g[i] = g[g[i]]; i = g[i]; } return i; };
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) { if (angdiff(S[i].dir, S[j].dir) > 0.6) continue; if (Math.abs(sgnOf(S[i], S[j]) * S[j].off - S[i].off) < 0.02) g[f(j)] = f(i); }
  return S.map((_, i) => f(i)); }
function modelValue(M, t, W) { const S = M.walls;
  if (t.type === 'span' || t.type === 'thickness') { const i = W[t.walls[0]], j = W[t.walls[1]]; return Math.abs(sgnOf(S[i], S[j]) * S[j].off - S[i].off); }
  if (t.type === 'column') return 2 * M.columns[+t.id.slice(1) - 1].r;
  if (t.type === 'column_offset') { const c = M.columns[+t.id.slice(1) - 1], s = S[W[t.walls[0]]], nv = frame(s.dir)[0]; return Math.abs(dot(c.c, nv) - s.off) - c.r; }
  return null; }
function applyScale(M, k, c0) { for (const s of M.walls) { const nv = frame(s.dir)[0]; s.off = dot(c0, nv) + k * (s.off - dot(c0, nv)); for (const e of ['a', 'b']) s[e] = add(c0, mul(sub(s[e], c0), k)); }
  for (const c of M.columns) { c.c = add(c0, mul(sub(c.c, c0), k)); c.r *= k; } for (const sp of M.floor_spots) { const q = add(c0, mul(sub(sp, c0), k)); sp[0] = q[0]; sp[1] = q[1]; } }
function solveDense(A, b) { const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; if (Math.abs(M[p][c]) < 1e-14) return null; [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; } }
  const x = new Array(n).fill(0); for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; } return x; }
const clone = x => JSON.parse(JSON.stringify(x));
function solve(M0, meas, o = {}) {
  const sigScan = o.sigScan || SIG_SCAN;
  const M = clone(M0), S = M.walls, W = idxOf(M), info = {}; const spans = meas.filter(([t]) => t.type === 'span'); let k = 1;
  if (spans.length >= 3) { let a = 0, b = 0; for (const [t, m] of spans) { const s = modelValue(M, t, W); a += s * m; b += s * s; } k = a / b; let cx = 0, cy = 0; for (const s of S) { cx += (s.a[0] + s.b[0]) / 2; cy += (s.a[1] + s.b[1]) / 2; } applyScale(M, k, [cx / S.length, cy / S.length]); }
  info.scale = k; const G = planeGroups(S), planes = [...new Set(G)].sort((a, b) => a - b), P = new Map(planes.map((p, n) => [p, n]));
  // walls in one plane group are the same physical plane: put them at one common position first
  for (const g of planes) { const mem = S.map((s, i) => i).filter(i => G[i] === g); if (mem.length < 2) continue; let sw = 0, so = 0;
    for (const i of mem) { const L = Math.max(norm(sub(S[i].b, S[i].a)), 0.01); sw += L; so += L * sgnOf(S[g], S[i]) * S[i].off; } const m = so / sw;
    for (const i of mem) { const tgt = sgnOf(S[g], S[i]) * m, dl = tgt - S[i].off; if (dl) { const nv = frame(S[i].dir)[0]; S[i].off = tgt; S[i].a = add(S[i].a, mul(nv, dl)); S[i].b = add(S[i].b, mul(nv, dl)); } } } const nc = M.columns.length, nu = planes.length + 3 * nc;
  // normal equations: N = sum w^2 r r^T, rhs = sum w^2 r b ; prior rows are diagonal
  const N = Array.from({ length: nu }, () => new Float64Array(nu)), rhs = new Float64Array(nu);
  for (let p = 0; p < planes.length; p++) N[p][p] += 1 / sigScan ** 2; for (let q = planes.length; q < nu; q++) N[q][q] += 1 / SIG_COL ** 2;
  const addRow = (r, b, sig) => { const w2 = 1 / sig ** 2, ks = Object.keys(r).map(Number); for (const a of ks) { rhs[a] += w2 * r[a] * b; for (const c of ks) N[a][c] += w2 * r[a] * r[c]; } };
  for (const [t, m] of meas) { const r = {};
    if (t.type === 'span' || t.type === 'thickness') { const i = W[t.walls[0]], j = W[t.walls[1]], sg = sgnOf(S[i], S[j]), d = sg * S[j].off - S[i].off, sd = Math.sign(d); const pj = P.get(G[j]), pi = P.get(G[i]); r[pj] = (r[pj] || 0) + sd * sg; r[pi] = (r[pi] || 0) - sd; addRow(r, m - Math.abs(d), SIG_LASER); }
    else if (t.type === 'column') { const c = +t.id.slice(1) - 1; r[planes.length + 3 * c + 2] = 2; addRow(r, m - 2 * M.columns[c].r, SIG_LASER); }
    else if (t.type === 'column_offset') { const c = +t.id.slice(1) - 1, col = M.columns[c], i = W[t.walls[0]], nv = frame(S[i].dir)[0], v = dot(col.c, nv) - S[i].off, sw = Math.sign(v), base = planes.length + 3 * c;
      r[base] = sw * nv[0]; r[base + 1] = sw * nv[1]; r[base + 2] = -1; const pi = P.get(G[i]); r[pi] = (r[pi] || 0) - sw; addRow(r, m - (Math.abs(v) - col.r), SIG_LASER); } }
  const x = solveDense(N.map(r => Array.from(r)), Array.from(rhs)) || new Array(nu).fill(0);
  S.forEach((s, i) => { const dl = x[P.get(G[i])]; if (dl) { const nv = frame(s.dir)[0]; s.off += dl; s.a = add(s.a, mul(nv, dl)); s.b = add(s.b, mul(nv, dl)); } });
  M.columns.forEach((col, c) => { const b = planes.length + 3 * c; col.c = [col.c[0] + x[b], col.c[1] + x[b + 1]]; col.r += x[b + 2]; });
  rebuildEndpoints(S); info.max_wall_shift = planes.length ? Math.max(...x.slice(0, planes.length).map(Math.abs)) : 0; return [M, info];
}
function finalize(M, pack, results) {
  const T = {}; pack.targets.forEach(t => T[t.tid] = t); const W = idxOf(M); const log = []; let meas = [];
  for (const r of results.results || []) { const t = T[r.tid]; if (!t || r.status !== 'done') continue;
    if (['span', 'thickness', 'column', 'column_offset'].includes(t.type) && r.value != null) { const m = +r.value, sv = modelValue(M, t, W), err = m - sv, tol = Math.max(0.05, 0.015 * sv);
      const row = { tid: t.tid, type: t.type, ref: (t.walls || [t.id]).join(' / '), scan: sv, measured: m, scan_err: err };
      if (Math.abs(err) > tol) row.flag = `Rejected: ${(err * 1000).toFixed(0)} mm from scan. Probably measured to the wrong point; re-measure.`; else meas.push([t, m]); log.push(row); } }
  let [adj, info] = solve(M, meas);
  for (let it = 0; it < 3; it++) { const Wa = idxOf(adj); const bad = meas.map(([t, m]) => [t, m - modelValue(adj, t, Wa)]).filter(([, r]) => Math.abs(r) > 0.02); if (!bad.length) break;
    const worst = bad.reduce((a, b) => Math.abs(b[1]) > Math.abs(a[1]) ? b : a)[0]; meas = meas.filter(([t]) => t !== worst);
    for (const row of log) if (row.tid === worst.tid) row.flag = `Rejected: does not fit the other readings (${(row.scan_err * 1000).toFixed(0)} mm vs scan). Re-measure.`; [adj, info] = solve(M, meas); }
  const Wa = idxOf(adj); for (const row of log) { const t = T[row.tid]; row.final = modelValue(adj, t, Wa); row.final_res = row.measured - row.final; }
  const spans = meas.filter(([t]) => t.type === 'span'), cv = [];
  if (spans.length >= 10) for (let f = 0; f < 5; f++) { const test = spans.filter((_, n) => n % 5 === f), train = meas.filter(x => !test.includes(x)); const [mm] = solve(M, train), Wm = idxOf(mm); for (const [t, m] of test) cv.push([m - modelValue(M, t, W), m - modelValue(mm, t, Wm)]); }
  info.cv = cv;
  const S = adj.walls, extras = { glazing: [], doorways: [], infill: [], verified_ends: [] };
  for (const r of results.results || []) { const t = T[r.tid]; if (!t || t.type !== 'open_end' || r.status !== 'done') continue; const res = r.resolution || {}, i = Wa[t.walls[0]], end = t.end, kind = res.kind;
    if (kind === 'joins' && res.wall in Wa) S[i]['j' + end] = Wa[res.wall];
    else if (['glazing', 'doorway', 'continues'].includes(kind) && t.next) { const key = { glazing: 'glazing', doorway: 'doorways', continues: 'infill' }[kind]; extras[key].push({ w1: i, e1: end, w2: Wa[t.next.wall], e2: t.next.end, sill: res.sill, head: res.head, width: res.width, tid: t.tid }); }
    else if (kind === 'ends') extras.verified_ends.push({ w: i, e: end, tid: t.tid }); else continue;
    log.push({ tid: t.tid, type: 'open_end', ref: t.walls[0], answer: kind + (kind === 'joins' ? ' ' + res.wall : '') }); }
  rebuildEndpoints(S);
  for (const r of results.results || []) { const t = T[r.tid]; if (t && t.type === 'opening' && r.status === 'done' && r.value != null) { const k = +t.id.slice(1) - 1; if (adj.openings[k]) { adj.openings[k].field_width = +r.value; if (r.value2) adj.openings[k].field_head = +r.value2; } log.push({ tid: t.tid, type: 'opening', ref: t.id, scan: t.scan, measured: +r.value, scan_err: +r.value - t.scan }); } }
  const hs = [];
  for (const r of results.results || []) { const t = T[r.tid]; if (t && t.type === 'ceiling' && r.status === 'done' && r.value != null) { hs.push({ xy: t.xy, h: +r.value, scan: t.scan }); log.push({ tid: t.tid, type: 'ceiling', ref: t.id, scan: t.scan, measured: +r.value, scan_err: +r.value - t.scan }); } }
  for (const c of results.extra_ceilings || []) hs.push({ xy: c.xy, h: +c.h, scan: null });
  if (hs.length) { const ws = hs.filter(c => c.scan); const kz = ws.length ? ws.reduce((a, c) => a + c.h * c.scan, 0) / ws.reduce((a, c) => a + c.scan ** 2, 0) : 1; info.kz = kz; for (const s of S) s.ztop = adj.z0 + kz * (s.ztop - adj.z0); }
  adj.ceiling_heights = hs; adj.extras = extras; adj.items = placeItems(adj, results.items || [], log);
  const G = planeGroups(S), mw = new Set(); for (const r of log) if ('final_res' in r && !r.flag) for (const w of r.ref.split(' / ')) if (w in Wa) mw.add(G[Wa[w]]);
  adj.walls.forEach((s, i) => s.verified = mw.has(G[i]));
  return { model: adj, info, log };
}
function placeItems(M, items, log) { const S = M.walls, W = idxOf(M), out = [], side = s => s.side || 1;
  for (const it of items) { const ty = it.type, z0 = M.z0;
    try {
      if (['pipe', 'duct', 'beam'].includes(ty)) { const a = S[W[it.ref_wall]], b = S[W[it.end_wall]]; if (!a || !b) throw new Error('unknown wall'); const [na, ta] = frame(a.dir), nb = frame(b.dir)[0]; if (Math.abs(dot(nb, ta)) < 0.2) throw new Error('end wall is parallel to the run wall');
        const base = mul(na, a.off + side(a) * +it.offset); const at = dist => add(base, mul(ta, (+dist / side(b) + b.off - dot(nb, base)) / dot(nb, ta)));
        out.push({ type: ty, label: it.label || '', p0: at(it.start), p1: at(it.end), z: z0 + +it.z, dia: it.dia, w: it.w, h: it.h, material: it.material || '' }); }
      else if (['riser', 'equipment'].includes(ty)) { const a = S[W[it.wall_a]], b = S[W[it.wall_b]]; if (!a || !b) throw new Error('unknown wall'); const na = frame(a.dir)[0], nb = frame(b.dir)[0];
        const p = solveDense([[na[0], na[1]], [nb[0], nb[1]]], [a.off + side(a) * +it.dist_a, b.off + side(b) * +it.dist_b]); if (!p) throw new Error('walls are parallel');
        out.push({ type: ty, label: it.label || '', p, ua: mul(na, side(a)), ub: mul(nb, side(b)), z0: z0 + +(it.z_bottom || 0), z1: z0 + +(it.z_top ?? 2.4), dia: it.dia, w: it.w, d: it.d, material: it.material || '' }); }
      else continue;
      log.push({ tid: it.id || '', type: ty, ref: it.label || '', answer: 'placed' });
    } catch (e) { log.push({ tid: it.id || '', type: ty, ref: it.label || '', flag: 'Could not place: ' + e.message }); } }
  return out; }

const api = { parseOBJ, orientMesh, sampleMesh, prepare, fromRooms, solve, planeGroups, finalize, frame, angdiff, lineInter, distseg, freeEnds, rebuildEndpoints, solveDense };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SVEngine = api;
})(typeof self !== 'undefined' ? self : this);
