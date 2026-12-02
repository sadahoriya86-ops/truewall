/* ScanVerify exporters: DXF (R12, opens in every CAD program), IFC4 (Revit), HTML report. */
(function (root) {
'use strict';
const E = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : root.SVEngine;
const { frame, angdiff } = E;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1], sub = (a, b) => [a[0] - b[0], a[1] - b[1]], add = (a, b) => [a[0] + b[0], a[1] + b[1]], mul = (a, k) => [a[0] * k, a[1] * k], norm = a => Math.hypot(a[0], a[1]);
const ascii = s => String(s ?? '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '');

// ------------------------------------------------------------- DXF
const LAYERS = [['A-WALL', 7], ['A-WALL-INFILL', 30], ['A-WALL-3D', 8], ['A-DOOR', 4], ['A-GLAZ', 5], ['S-COLS', 3], ['P-PIPE', 1], ['M-DUCT', 140], ['S-BEAM', 32], ['E-EQPM', 200],
  ['V-CONTROL', 3], ['V-CONTROL-FLAG', 1], ['V-FLOOR-SPOT', 6], ['V-CEIL-HT', 150], ['A-ANNO', 2], ['A-ANNO-ID', 9], ['REF-SCAN', 9]];
const OFF = new Set(['A-WALL-3D', 'A-ANNO-ID', 'REF-SCAN']);
function dxf(M, pack, log, title) {
  const out = []; const g = (c, v) => out.push(String(c), String(v)); const f = v => (Math.round(v * 1e6) / 1e6).toString();
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSBASE'); g(10, 0); g(20, 0); g(30, 0); g(9, '$LUNITS'); g(70, 2); g(9, '$LUPREC'); g(70, 3); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 3);
  for (const [n, d, pat] of [['CONTINUOUS', 'Solid line', []], ['DASHED', '__ __ __', [0.5, -0.25]], ['CENTER', '____ _ ____', [1.25, -0.25, 0.25, -0.25]]]) {
    g(0, 'LTYPE'); g(2, n); g(70, 0); g(3, d); g(72, 65); g(73, pat.length); g(40, f(pat.reduce((a, b) => a + Math.abs(b), 0))); for (const p of pat) g(49, f(p)); }
  g(0, 'ENDTAB'); g(0, 'TABLE'); g(2, 'LAYER'); g(70, LAYERS.length + 1);
  g(0, 'LAYER'); g(2, '0'); g(70, 0); g(62, 7); g(6, 'CONTINUOUS');
  for (const [n, c] of LAYERS) { g(0, 'LAYER'); g(2, n); g(70, 0); g(62, OFF.has(n) ? -c : c); g(6, 'CONTINUOUS'); }
  g(0, 'ENDTAB'); g(0, 'ENDSEC'); g(0, 'SECTION'); g(2, 'ENTITIES');
  const line = (L, a, b, za = 0, zb = za, lt) => { g(0, 'LINE'); g(8, L); if (lt) g(6, lt); g(10, f(a[0])); g(20, f(a[1])); g(30, f(za)); g(11, f(b[0])); g(21, f(b[1])); g(31, f(zb)); };
  const point = (L, p, z) => { g(0, 'POINT'); g(8, L); g(10, f(p[0])); g(20, f(p[1])); g(30, f(z)); };
  const circle = (L, p, r, z) => { g(0, 'CIRCLE'); g(8, L); g(10, f(p[0])); g(20, f(p[1])); g(30, f(z)); g(40, f(r)); };
  const text = (L, s, p, h = 0.12, rot = 0, z = 0) => { g(0, 'TEXT'); g(8, L); g(10, f(p[0])); g(20, f(p[1])); g(30, f(z)); g(40, f(h)); g(1, ascii(s)); if (rot) g(50, f(rot)); };
  const face = (L, P) => { g(0, '3DFACE'); g(8, L); P.forEach((p, k) => { g(10 + k, f(p[0])); g(20 + k, f(p[1])); g(30 + k, f(p[2])); }); };
  const S = M.walls, z0 = M.z0, end = (i, e) => S[i][e];
  const readable = (p, q) => { let a = Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI; if (a > 90) a -= 180; if (a < -90) a += 180; return a; };
  const labelAt = (L, s, p, q, h = 0.13) => { const a = readable(p, q), m = mul(add(p, q), 0.5), u = [Math.cos(a * Math.PI / 180), Math.sin(a * Math.PI / 180)], w = ascii(s).length * h * 0.75; text(L, s, add(sub(m, mul(u, w / 2)), mul([-u[1], u[0]], 0.05)), h, a, z0); };
  for (const s of S) { line('A-WALL', s.a, s.b, z0); const zt = Math.min(s.ztop ?? z0 + 2.4, z0 + 8); face('A-WALL-3D', [[...s.a, z0], [...s.b, z0], [...s.b, zt], [...s.a, zt]]); text('A-ANNO-ID', s.id, mul(add(s.a, s.b), 0.5), 0.1, 0, z0); }
  const ex = M.extras || {};
  for (const o of M.openings) { const p = end(o.w1, o.e1), q = end(o.w2, o.e2); line('A-DOOR', p, q, z0, z0, 'DASHED'); const w = o.field_width ?? norm(sub(q, p)), hd = o.field_head ?? o.head; labelAt('A-ANNO', `OPG ${(w * 1000).toFixed(0)}` + (hd ? ` HD ${(hd * 1000).toFixed(0)}` : '') + (o.field_width != null ? ' (FIELD)' : ''), p, q); }
  for (const o of ex.doorways || []) { const p = end(o.w1, o.e1), q = end(o.w2, o.e2); line('A-DOOR', p, q, z0, z0, 'DASHED'); labelAt('A-ANNO', `DOORWAY ${(norm(sub(q, p)) * 1000).toFixed(0)} (FIELD)`, p, q); }
  for (const o of ex.glazing || []) { const p = end(o.w1, o.e1), q = end(o.w2, o.e2); line('A-GLAZ', p, q, z0); labelAt('A-ANNO', `GLAZING ${(norm(sub(q, p)) * 1000).toFixed(0)} (FIELD)`, p, q); }
  for (const o of ex.infill || []) line('A-WALL-INFILL', end(o.w1, o.e1), end(o.w2, o.e2), z0);
  M.columns.forEach((c, k) => { const [x, y] = c.c, r = c.r; circle('S-COLS', c.c, r, z0); point('S-COLS', c.c, z0); line('S-COLS', [x - r * 1.3, y], [x + r * 1.3, y], z0, z0, 'CENTER'); line('S-COLS', [x, y - r * 1.3], [x, y + r * 1.3], z0, z0, 'CENTER'); text('A-ANNO', `C${k + 1} DIA ${(2 * r * 1000).toFixed(0)}`, [x + r + 0.1, y + r], 0.12, 0, z0); });
  const LAY = { pipe: 'P-PIPE', riser: 'P-PIPE', duct: 'M-DUCT', beam: 'S-BEAM', equipment: 'E-EQPM' };
  for (const it of M.items || []) { const L = LAY[it.type];
    if (it.p0) { const p0 = it.p0, p1 = it.p1, u = mul(sub(p1, p0), 1 / norm(sub(p1, p0))), n = [-u[1], u[0]]; const half = (it.dia ? +it.dia : +(it.w || 0.1)) / 2; const zc = it.z + (it.type === 'beam' && it.h ? +it.h / 2 : 0);
      line(L, p0, p1, zc, zc, 'CENTER'); for (const sg of [1, -1]) line(L, add(p0, mul(n, sg * half)), add(p1, mul(n, sg * half)), zc);
      const size = it.dia ? `DIA ${(+it.dia * 1000).toFixed(0)}` : `${(+(it.w || 0) * 1000).toFixed(0)}x${(+(it.h || 0) * 1000).toFixed(0)}`;
      labelAt('A-ANNO', `${it.type.toUpperCase()} ${it.label || ''} ${size} ${it.material || ''} ${it.type === 'beam' ? 'U/S' : 'CL'} ${((it.z - z0) * 1000).toFixed(0)}`.replace(/\s+/g, ' '), add(p0, mul(n, half + 0.05)), add(p1, mul(n, half + 0.05)), 0.11); }
    else if (it.type === 'riser') { const r = +it.dia / 2; circle(L, it.p, r, z0); point(L, it.p, z0); line(L, it.p, it.p, it.z0, it.z1); text('A-ANNO', `RISER ${it.label || ''} DIA ${(r * 2000).toFixed(0)}`, add(it.p, [r + 0.05, r]), 0.12, 0, z0); }
    else { const w = +(it.w || 0.6), d = +(it.d || 0.6), P = [it.p, add(it.p, mul(it.ub, w)), add(add(it.p, mul(it.ub, w)), mul(it.ua, d)), add(it.p, mul(it.ua, d))]; for (let k = 0; k < 4; k++) line(L, P[k], P[(k + 1) % 4], z0); text('A-ANNO', `EQPT ${it.label || ''} ${(w * 1000).toFixed(0)}x${(d * 1000).toFixed(0)}`, P[2], 0.12, 0, z0); } }
  if (pack && log) { const T = {}; pack.targets.forEach(t => T[t.tid] = t);
    for (const r of log) { const t = T[r.tid]; if (!t || !('measured' in r) || !t.p || !t.q) continue; const L = r.flag ? 'V-CONTROL-FLAG' : 'V-CONTROL'; line(L, t.p, t.q, z0 + 1, z0 + 1); point(L, t.p, z0 + 1); point(L, t.q, z0 + 1);
      labelAt(L, `${t.tid} LASER ${(r.measured * 1000).toFixed(0)}${r.flag ? ' CHECK' : ''}`, t.p, t.q, 0.1); }
    for (const c of M.ceiling_heights || []) { point('V-CEIL-HT', c.xy, z0 + c.h); text('V-CEIL-HT', `CLG ${(c.h * 1000).toFixed(0)}`, c.xy, 0.14, 0, z0); } }
  for (const [x, y, z] of M.floor_spots) { point('V-FLOOR-SPOT', [x, y], z); text('V-FLOOR-SPOT', `${(z - z0) * 1000 >= 0 ? '+' : ''}${((z - z0) * 1000).toFixed(0)}`, [x + 0.05, y + 0.05], 0.1, 0, z); }
  let ymax = -Infinity, xmin = Infinity; for (const s of S) { ymax = Math.max(ymax, s.a[1], s.b[1]); xmin = Math.min(xmin, s.a[0], s.b[0]); }
  text('A-ANNO', title, [xmin, ymax + 2], 0.4, 0, z0);
  g(0, 'ENDSEC'); g(0, 'EOF');
  return out.join('\r\n') + '\r\n';
}

// ------------------------------------------------------------- IFC4
const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
function guid() { let s = B64[Math.floor(Math.random() * 4)]; for (let i = 0; i < 21; i++) s += B64[Math.floor(Math.random() * 64)]; return s; }
function ifc(M, title) {
  const L = []; let n = 0; const e = s => { L.push(`#${++n}=${s};`); return '#' + n; };
  const r = v => { const s = (Math.round(v * 1e6) / 1e6).toString(); return /[.eE]/.test(s) ? s.replace('e', 'E') : s + '.'; };
  const str = s => `'${ascii(s).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
  const P3 = p => e(`IFCCARTESIANPOINT((${r(p[0])},${r(p[1])},${r(p[2])}))`), P2 = p => e(`IFCCARTESIANPOINT((${r(p[0])},${r(p[1])}))`), D3 = d => e(`IFCDIRECTION((${r(d[0])},${r(d[1])},${r(d[2])}))`);
  const O = P3([0, 0, 0]), Z = D3([0, 0, 1]), X = D3([1, 0, 0]), A0 = e(`IFCAXIS2PLACEMENT3D(${O},${Z},${X})`);
  const ctx = e(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${A0},$)`), body = e(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const u1 = e(`IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`), u2 = e(`IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)`), u3 = e(`IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)`), u4 = e(`IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)`);
  const ua = e(`IFCUNITASSIGNMENT((${u1},${u2},${u3},${u4}))`);
  const proj = e(`IFCPROJECT('${guid()}',$,${str(title)},$,$,$,$,(${ctx}),${ua})`);
  const sitePl = e(`IFCLOCALPLACEMENT($,${A0})`), site = e(`IFCSITE('${guid()}',$,'Site',$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  const bPl = e(`IFCLOCALPLACEMENT(${sitePl},${A0})`), bld = e(`IFCBUILDING('${guid()}',$,${str(title)},$,$,${bPl},$,$,.ELEMENT.,$,$,$)`);
  const sPl = e(`IFCLOCALPLACEMENT(${bPl},${A0})`), sto = e(`IFCBUILDINGSTOREY('${guid()}',$,${str(M.level || 'Level 1')},$,$,${sPl},$,$,.ELEMENT.,${r(M.z0)})`);
  e(`IFCRELAGGREGATES('${guid()}',$,$,$,${proj},(${site}))`); e(`IFCRELAGGREGATES('${guid()}',$,$,$,${site},(${bld}))`); e(`IFCRELAGGREGATES('${guid()}',$,$,$,${bld},(${sto}))`);
  const elems = [];
  const place = (org, zax, xax) => e(`IFCLOCALPLACEMENT(${sPl},${e(`IFCAXIS2PLACEMENT3D(${P3(org)},${D3(zax)},${D3(xax)})`)})`);
  const solid = (prof, depth) => { const s = e(`IFCEXTRUDEDAREASOLID(${prof},${A0},${Z},${r(depth)})`); const rep = e(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${s}))`); return e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`); };
  const rect = (x, y, cx = 0, cy = 0) => e(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${e(`IFCAXIS2PLACEMENT2D(${P2([cx, cy])},$)`)},${r(x)},${r(y)})`);
  const circ = rad => e(`IFCCIRCLEPROFILEDEF(.AREA.,$,${e(`IFCAXIS2PLACEMENT2D(${P2([0, 0])},$)`)},${r(rad)})`);
  const pset = (el, props) => { const ps = Object.entries(props).map(([k, v]) => e(`IFCPROPERTYSINGLEVALUE(${str(k)},$,${typeof v === 'boolean' ? `IFCBOOLEAN(.${v ? 'T' : 'F'}.)` : typeof v === 'number' ? `IFCREAL(${r(v)})` : `IFCLABEL(${str(v)})`},$)`));
    const s = e(`IFCPROPERTYSET('${guid()}',$,'ScanVerify',$,(${ps.join(',')}))`); e(`IFCRELDEFINESBYPROPERTIES('${guid()}',$,$,$,(${el}),${s})`); };
  const S = M.walls, z0 = M.z0, used = new Set();
  S.forEach((s, i) => {
    if (used.has(i)) return; let a = s.a, b = s.b; const Ln = norm(sub(b, a)); if (Ln < 0.02) return;
    const [nv, tv] = frame(s.dir), behind = mul(nv, -(s.side || 1)); let th = s.is_return ? 0.1 : 0.15, partner = null;
    if (!s.is_return) for (let j = 0; j < S.length; j++) { const o = S[j]; if (j === i || used.has(j) || o.is_return || angdiff(s.dir, o.dir) > 1.5) continue; const sg = dot(frame(o.dir)[0], nv) > 0 ? 1 : -1, d = sg * o.off - s.off;
      if (d * dot(behind, nv) > 0.05 && d * dot(behind, nv) < 0.6) { const r1 = [dot(a, tv), dot(b, tv)].sort((x, y) => x - y), r2 = [dot(o.a, tv), dot(o.b, tv)].sort((x, y) => x - y); if (Math.min(r1[1], r2[1]) - Math.max(r1[0], r2[0]) > 0.5 * Math.min(r1[1] - r1[0], r2[1] - r2[0])) { partner = [j, Math.abs(d)]; break; } } }
    if (partner) { th = partner[1]; used.add(partner[0]); } used.add(i);
    let x = mul(sub(b, a), 1 / Ln); if (x[0] * behind[1] - x[1] * behind[0] < 0) { [a, b] = [b, a]; x = mul(x, -1); }
    const h = Math.max((s.ztop ?? z0 + 2.4) - z0, 0.3);
    const w = e(`IFCWALL('${guid()}',$,${str(s.id)},$,$,${place([a[0], a[1], z0], [0, 0, 1], [x[0], x[1], 0])},${solid(rect(Ln, th, Ln / 2, th / 2), h)},$,.NOTDEFINED.)`);
    pset(w, { FaceID: s.id, PairedFaceID: partner ? S[partner[0]].id : '', Thickness: th, ThicknessSource: partner ? 'scan (paired faces)' : 'assumed', FieldVerified: !!s.verified, ScanFlatnessRMS_mm: Math.round((s.rms || 0) * 10000) / 10 });
    elems.push(w); });
  M.columns.forEach((c, k) => { const el = e(`IFCCOLUMN('${guid()}',$,'C${k + 1}',$,$,${place([c.c[0], c.c[1], z0], [0, 0, 1], [1, 0, 0])},${solid(circ(c.r), Math.max((c.ztop ?? z0 + 3) - z0, 0.3))},$,.COLUMN.)`); pset(el, { Diameter_mm: Math.round(2 * c.r * 10000) / 10 }); elems.push(el); });
  const CLS = { pipe: 'IFCPIPESEGMENT', riser: 'IFCPIPESEGMENT', duct: 'IFCDUCTSEGMENT', beam: 'IFCBEAM', equipment: 'IFCBUILDINGELEMENTPROXY' };
  for (const it of M.items || []) { let pl, shp;
    if (it.p0) { const Ln = norm(sub(it.p1, it.p0)), u = mul(sub(it.p1, it.p0), 1 / Ln); let prof, zc; if (it.dia) { prof = circ(+it.dia / 2); zc = it.z; } else { prof = rect(+(it.w || 0.2), +(it.h || 0.2)); zc = it.z + (it.type === 'beam' ? +(it.h || 0.2) / 2 : 0); }
      pl = place([it.p0[0], it.p0[1], zc], [u[0], u[1], 0], [0, 0, 1]); shp = solid(prof, Ln); }
    else if (it.type === 'riser') { pl = place([it.p[0], it.p[1], it.z0], [0, 0, 1], [1, 0, 0]); shp = solid(circ(+it.dia / 2), it.z1 - it.z0); }
    else { const w = +(it.w || 0.6), d = +(it.d || 0.6), c = add(add(it.p, mul(it.ua, d / 2)), mul(it.ub, w / 2)); pl = place([c[0], c[1], it.z0], [0, 0, 1], [it.ub[0], it.ub[1], 0]); shp = solid(rect(w, d), it.z1 - it.z0); }
    const pdt = it.type === 'beam' ? '.BEAM.' : it.type === 'equipment' ? '.NOTDEFINED.' : '.RIGIDSEGMENT.';
    const el = e(`${CLS[it.type]}('${guid()}',$,${str((it.type + ' ' + (it.label || '')).trim())},$,$,${pl},${shp},$,${pdt})`); pset(el, { Material: it.material || '', Source: 'field measurement' }); elems.push(el); }
  for (const o of (M.extras || {}).glazing || []) { const p = S[o.w1][o.e1], q = S[o.w2][o.e2], Ln = norm(sub(q, p)); if (Ln < 0.05) continue; const sill = +(o.sill || 0), head = +(o.head || 2.4), u = mul(sub(q, p), 1 / Ln);
    elems.push(e(`IFCWINDOW('${guid()}',$,'Glazing (field)',$,$,${place([p[0], p[1], z0 + sill], [0, 0, 1], [u[0], u[1], 0])},${solid(rect(Ln, 0.05, Ln / 2, 0), Math.max(head - sill, 0.1))},$,${r(head - sill)},${r(Ln)},.WINDOW.,.NOTDEFINED.,$)`)); }
  if (elems.length) e(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid()}',$,$,$,(${elems.join(',')}),${sto})`);
  const now = new Date().toISOString().slice(0, 19);
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [DesignTransferView]'),'2;1');\nFILE_NAME(${str(title + '.ifc')},'${now}',(''),(''),'ScanVerify','ScanVerify','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n${L.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}

// ------------------------------------------------------------- report
function summary(log, info) {
  const good = log.filter(r => 'final_res' in r && !r.flag && !['ceiling', 'opening'].includes(r.type)); const rms = a => a.length ? Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length) * 1000 : 0;
  const cv = info.cv || [];
  return { n: good.length, before: rms(good.map(r => r.scan_err)), after: rms(good.map(r => r.final_res)), cv_before: rms(cv.map(c => c[0])), cv_after: rms(cv.map(c => c[1])), scale: info.scale || 1, kz: info.kz,
    flags: log.filter(r => r.flag).length, open_ends: log.filter(r => r.type === 'open_end').length, ceilings: log.filter(r => r.type === 'ceiling').length, items: log.filter(r => ['pipe', 'duct', 'beam', 'riser', 'equipment'].includes(r.type) && !r.flag).length, max_shift: (info.max_wall_shift || 0) * 1000 };
}
function report(M, log, info, title, note) {
  const s = summary(log, info), h = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const row = r => { const c = [r.tid, r.type.replace('_', ' '), r.ref || '']; if ('measured' in r) c.push((r.scan * 1000).toFixed(0), (r.measured * 1000).toFixed(0), (r.scan_err * 1000 >= 0 ? '+' : '') + (r.scan_err * 1000).toFixed(0), 'final_res' in r ? (r.final_res * 1000).toFixed(1) : '-'); else c.push('', '', '', '');
    c.push(r.flag || r.answer || ('measured' in r ? 'OK' : '')); return `<tr${r.flag ? ' class="flag"' : ''}>${c.map(x => `<td>${h(x)}</td>`).join('')}</tr>`; };
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${h(title)} - Accuracy Report</title>
<style>body{font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:1100px;margin:32px auto;padding:0 20px;color:#111}h1{font-size:26px;margin:0 0 4px}.sub{color:#666;margin-bottom:20px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:18px 0 24px}.card{border:1px solid #ddd;border-radius:10px;padding:14px}.card b{display:block;font-size:24px}.card span{color:#666;font-size:13px}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{padding:6px 8px;border-bottom:1px solid #eee;text-align:left}th{background:#f6f6f6}tr.flag td{background:#fff0f0}.note{background:#fff7e0;border:1px solid #f0c36d;padding:10px 14px;border-radius:8px}</style></head><body>
<h1>${h(title)} - Scan Accuracy Report</h1><div class="sub">${h(M.level)} · ${new Date().toLocaleString()} · all values in mm</div>${note ? `<p class="note">${h(note)}</p>` : ''}
<div class="cards"><div class="card"><b>${s.before.toFixed(1)} mm</b><span>Raw scan vs laser (RMS of ${s.n} checks)</span></div><div class="card"><b>${s.after.toFixed(1)} mm</b><span>Final model vs laser (fit residual)</span></div>
<div class="card"><b>${s.cv_before.toFixed(1)} → ${s.cv_after.toFixed(1)} mm</b><span>Held-out check: room widths left out of the fit, before → after</span></div><div class="card"><b>${((s.scale - 1) * 100).toFixed(2)}%</b><span>Overall scan scale correction</span></div></div>
<p><b>How to read this.</b> Each laser reading is compared with the same dimension in the raw scan. The model is then adjusted by least squares: laser readings weigh about 10x more than the scan, walls on the same plane move together, readings that do not fit are rejected, and every corner is rebuilt as an exact intersection so all geometry still snaps. The held-out check refits without 1 in 5 room widths and predicts them, which is the best estimate of accuracy for dimensions nobody measured.</p>
<p>Rejected readings: <b>${s.flags}</b> · scan gaps answered: <b>${s.open_ends}</b> · ceiling heights: <b>${s.ceilings}</b>${s.kz ? ` (vertical scale ${s.kz.toFixed(4)})` : ''} · items placed: <b>${s.items}</b> · largest wall move: <b>${s.max_shift.toFixed(0)} mm</b></p>
<h2>All checks</h2><table><tr><th>ID</th><th>Type</th><th>Reference</th><th>Scan</th><th>Laser</th><th>Scan error</th><th>Final residual</th><th>Status</th></tr>${log.map(row).join('')}</table></body></html>`;
}
// ------------------------------------------------------------- drywall takeoff
const SHEETS = { '4x8': 32, '4x10': 40, '4x12': 48 };
function wallBodies(M) {
  const S = M.walls, used = new Set(), out = [];
  S.forEach((s, i) => { if (used.has(i)) return; const L = norm(sub(s.b, s.a)); if (L < 0.05) { used.add(i); return; }
    const [nv, tv] = frame(s.dir), behind = mul(nv, -(s.side || 1)); let partner = null;
    if (!s.is_return) for (let j = 0; j < S.length; j++) { const o = S[j]; if (j === i || used.has(j) || o.is_return || angdiff(s.dir, o.dir) > 1.5) continue; const sg = dot(frame(o.dir)[0], nv) > 0 ? 1 : -1, d = sg * o.off - s.off;
      if (d * dot(behind, nv) > 0.05 && d * dot(behind, nv) < 0.6) { const r1 = [dot(s.a, tv), dot(s.b, tv)].sort((x, y) => x - y), r2 = [dot(o.a, tv), dot(o.b, tv)].sort((x, y) => x - y); if (Math.min(r1[1], r2[1]) - Math.max(r1[0], r2[0]) > 0.5 * Math.min(r1[1] - r1[0], r2[1] - r2[0])) { partner = [j, Math.abs(d)]; break; } } }
    used.add(i); if (partner) used.add(partner[0]);
    const faces = [i].concat(partner ? [partner[0]] : []), H = f => Math.max((S[f].ztop ?? M.z0 + 2.4) - M.z0, 0);
    out.push({ ids: faces.map(f => S[f].id), length: Math.max(...faces.map(f => norm(sub(S[f].b, S[f].a)))), height: Math.max(...faces.map(H)), thickness: partner ? partner[1] : null,
      faces: faces.length, face_area: faces.reduce((a, f) => a + norm(sub(S[f].b, S[f].a)) * H(f), 0), verified: faces.some(f => S[f].verified), is_return: !!s.is_return }); });
  return out;
}
function takeoff(M, info, o = {}) {
  const sheet = SHEETS[o.sheet || '4x8'] * 0.092903, waste = o.waste ?? 0.1, oc = (o.oc || 16) * 0.0254, kz = (info && info.kz) || 1, k2 = ((info && info.scale) || 1) ** 2;
  const walls = wallBodies(M), S = M.walls;
  // header strips above openings (gap in both faces), default door head 7'-0"
  let header = 0, openings = 0;
  const ops = (M.openings || []).concat((M.extras || {}).doorways || []);
  for (const op of ops) { const p = S[op.w1][op.e1], q = S[op.w2][op.e2], w = op.field_width ?? norm(sub(q, p)), hw = Math.max((S[op.w1].ztop ?? M.z0 + 2.4) - M.z0, 0), hd = op.field_head ?? op.head ?? 2.134;
    if (hw > hd) header += w * (hw - hd) * 2; openings++; }
  for (const f of (M.extras || {}).infill || []) { const p = S[f.w1][f.e1], q = S[f.w2][f.e2], L = norm(sub(q, p)), h = Math.max((S[f.w1].ztop ?? M.z0 + 2.4) - M.z0, 0);
    if (L > 0.05) walls.push({ ids: [S[f.w1].id + '>' + S[f.w2].id + ' (field infill)'], length: L, height: h, thickness: null, faces: 1, face_area: L * h, verified: true, is_return: false }); }
  const board_walls = walls.reduce((a, w) => a + w.face_area, 0) + header;
  const ceil = (M.areas && M.areas.ceilings || []).map(b => ({ h: b.h * kz, m2: b.m2 * k2 })); const board_ceil = ceil.reduce((a, b) => a + b.m2, 0);
  const track = walls.filter(w => !w.is_return || w.length > 0.3).reduce((a, w) => a + 2 * w.length, 0);
  const studs = walls.reduce((a, w) => a + Math.ceil(w.length / oc) + 1, 0) + openings * 4;
  const total = board_walls + board_ceil;
  return { walls, ceil, header, openings, board_walls, board_ceil, track, studs, total, sheets: Math.ceil(total * (1 + waste) / sheet), sheet: o.sheet || '4x8', waste, oc: o.oc || 16, floor_m2: (M.areas && M.areas.floor_m2 || 0) * k2 };
}
const ft = m => m / 0.3048, sf = m2 => m2 / 0.092903;
function ftinS(m) { let x = Math.round(m / 0.0254 * 4); const f = Math.floor(x / 48); x -= f * 48; const i = Math.floor(x / 4), q = x - i * 4; return `${f}' ${i}${q ? ' ' + ['', '1/4', '1/2', '3/4'][q] : ''}"`; }
function takeoffCSV(M, t, title, imperial = true) {
  const L = imperial ? m => ftinS(m) : m => m.toFixed(3), A = imperial ? m2 => sf(m2).toFixed(1) : m2 => m2.toFixed(2), LF = imperial ? m => ft(m).toFixed(1) : m => m.toFixed(2);
  const uA = imperial ? 'sq ft' : 'm2', uL = imperial ? 'ft' : 'm', q = v => `"${String(v).replace(/"/g, '""')}"`;
  const rows = [[title], [`Sheet ${t.sheet}, waste ${(t.waste * 100).toFixed(0)}%, studs @ ${t.oc}" o.c.`], [],
    ['SUMMARY'], ['Wall board (both faces, net of openings, incl. headers)', A(t.board_walls), uA], ['Ceiling board', A(t.board_ceil), uA], ['Total board', A(t.total), uA],
    [`Sheets ${t.sheet} incl. waste`, t.sheets, 'sheets'], ['Top + bottom track', LF(t.track), uL], ['Studs (approx.)', t.studs, 'pcs'], ['Openings', t.openings, ''], ['Floor area (scan)', A(t.floor_m2), uA], [],
    ['CEILINGS BY HEIGHT'], ['Height', 'Area (' + uA + ')'], ...t.ceil.map(c => [L(c.h), A(c.m2)]), [],
    ['WALLS'], ['Wall faces', 'Length', 'Height', 'Thickness', 'Faces', 'Board area (' + uA + ')', 'Field-verified'],
    ...t.walls.map(w => [w.ids.join(' + '), L(w.length), L(w.height), w.thickness ? L(w.thickness) : 'single face', w.faces, A(w.face_area), w.verified ? 'yes' : 'scan only'])];
  return '﻿' + rows.map(r => r.map(c => typeof c === 'number' ? c : q(c)).join(',')).join('\r\n');
}
const api = { dxf, ifc, report, summary, takeoff, takeoffCSV, ftinS };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SVExport = api;
})(typeof self !== 'undefined' ? self : this);
