/* TrueWall AR room capture (WebXR immersive-ar + hit-test + dom-overlay). Android Chrome with ARCore.
   SVAR.supported() -> Promise<bool>;  SVAR.start({parse, fmt, onDone(rooms), onCancel, onError}) */
(function (root) {
'use strict';
const st = { session: null };
async function supported() { try { return !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-ar')); } catch (e) { return false; } }
function qrot(q, v) { const [x, y, z, w] = [q.x, q.y, q.z, q.w], [vx, vy, vz] = v; const ix = w * vx + y * vz - z * vy, iy = w * vy + z * vx - x * vz, iz = w * vz + x * vy - y * vx, iw = -x * vx - y * vy - z * vz;
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x]; }
function mat4mulv(m, v) { return [0, 1, 2, 3].map(r => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3]); }
const CSS = `#svar{position:fixed;inset:0;z-index:99999;font:16px/1.3 system-ui,sans-serif;color:#fff;pointer-events:none}
#svar canvas{position:absolute;inset:0;width:100%;height:100%}
#svar .top{position:absolute;left:10px;right:10px;top:10px;background:rgba(0,0,0,.62);border-radius:10px;padding:10px 12px;pointer-events:auto}
#svar .top b{font-size:18px}#svar .bot{position:absolute;left:8px;right:8px;bottom:12px;display:flex;flex-wrap:wrap;gap:8px;justify-content:center;pointer-events:auto}
#svar button{min-height:52px;min-width:92px;padding:0 14px;border-radius:10px;border:2px solid #fff;background:rgba(0,0,0,.55);color:#fff;font-weight:700;font-size:16px}
#svar button.pri{background:#e4002b;border-color:#e4002b}#svar button[disabled]{opacity:.4}
#svar .dlg{position:absolute;left:12px;right:12px;top:30%;background:#fff;color:#111;border-radius:12px;padding:14px;pointer-events:auto;display:none}
#svar .dlg input{width:100%;min-height:48px;font-size:20px;border:2px solid #ccc;border-radius:8px;padding:6px 10px;margin:8px 0}
#svar .dlg button{color:#111;background:#fff;border-color:#111}#svar .dlg button.pri{color:#fff}`;
async function start(o) {
  if (!navigator.xr) throw new Error('This browser has no AR support. Use Chrome on an Android phone with Google Play Services for AR.');
  let ui = document.getElementById('svar');
  if (!ui) { ui = document.createElement('div'); ui.id = 'svar'; document.body.appendChild(ui); const s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s); }
  ui.innerHTML = `<canvas id="svarc"></canvas><div class="top"><b id="svart">Point at the floor</b><div id="svarm" style="font-size:14px;margin-top:4px"></div>
   <div id="svlz" style="display:none;margin-top:8px;gap:6px;align-items:center"><span style="font-size:14px;white-space:nowrap">Laser last wall</span><input id="svlzv" autocomplete="off" style="flex:1;min-width:0;min-height:42px;font-size:18px;border-radius:8px;border:0;padding:4px 8px"><button id="svlzok" style="min-width:64px;min-height:42px">Set</button></div><div id="svlzs" style="font-size:13px;margin-top:4px"></div></div>
   <div class="bot"><button id="svb-undo">Undo</button><button id="svb-main" class="pri">Set floor</button><button id="svb-close" disabled>Close room</button><button id="svb-door" disabled>Door</button><button id="svb-done" disabled>Done</button><button id="svb-exit">Exit</button></div>
   <div class="dlg" id="svdlg"><b>Ceiling height for this room</b><div style="font-size:14px;margin-top:4px">Type a laser reading, or aim the phone at the ceiling and tap Measure.</div><input id="svh" autocomplete="off"><div style="font-size:14px">Closing wall laser length (optional)</div><input id="svhl" autocomplete="off" placeholder="leave blank to skip"><div style="display:flex;gap:8px;flex-wrap:wrap"><button id="svhm">Measure</button><button id="svhok" class="pri">Save room</button></div></div>`;
  ui.style.display = 'block'; ui.addEventListener('beforexrselect', e => e.preventDefault());
  const $ = id => ui.querySelector('#' + id);
  const cv = $('svarc'), cx = cv.getContext('2d');
  const glc = document.createElement('canvas'), gl = glc.getContext('webgl', { xrCompatible: true });
  let session;
  try { session = await navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['hit-test', 'dom-overlay'], domOverlay: { root: ui } }); }
  catch (e) { ui.style.display = 'none'; throw new Error('Could not start AR (' + (e && e.message || e) + '). AR scanning needs Chrome on an Android phone that supports ARCore.'); }
  st.session = session;
  if (!gl) { session.end(); throw new Error('This phone could not start WebGL for AR.'); }
  try { await gl.makeXRCompatible?.(); } catch (e) {}
  session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });
  const ref = await session.requestReferenceSpace('local'), viewer = await session.requestReferenceSpace('viewer');
  const hitSrc = await session.requestHitTestSource({ space: viewer });
  const S = { floorY: null, rooms: [], cur: [], lens: [], mode: 'floor', reticle: null, hit: null, door: null, pendingRoom: null, sampling: null };
  const plan = p => [p[0], -p[2]];
  const toWorld = (q, y) => [q[0], y, -q[1]];
  const setText = (t, m) => { $('svart').textContent = t; $('svarm').textContent = m || ''; };
  const refresh = () => {
    $('svb-main').textContent = S.mode === 'floor' ? 'Set floor' : S.mode === 'door' ? (S.door ? 'Door end' : 'Door start') : 'Add corner';
    $('svb-close').disabled = !(S.mode === 'corners' && S.cur.length >= 3);
    $('svb-door').disabled = !S.rooms.length || S.mode === 'floor'; $('svb-door').textContent = S.mode === 'door' ? 'Cancel door' : 'Door';
    $('svb-done').disabled = !S.rooms.length || S.cur.length > 0;
    $('svlz').style.display = S.mode === 'corners' && S.cur.length >= 2 ? 'flex' : 'none';
    const nl = S.lens.filter(v => v > 0).length; $('svlzs').textContent = S.mode === 'corners' && S.cur.length >= 2 ? (nl ? `${nl} wall(s) laser-locked in this room` : 'Optional: laser each wall corner to corner for exact lengths') : '';
    if (S.mode === 'floor') setText('Point at the floor', 'Move the phone slowly until a dot appears on the floor, then tap Set floor.');
    else if (S.mode === 'corners') setText(S.cur.length ? `Room ${S.rooms.length + 1}: corner ${S.cur.length + 1}` : `Room ${S.rooms.length + 1}: first corner`, 'Aim the dot where the wall meets the floor at each corner, going around the room. Tap Close room after the last corner.');
    else if (S.mode === 'door') setText(S.door ? 'Tap the other side of the door' : 'Aim at one side of a doorway', 'Put the dot on the floor right at the door jamb.');
  };
  function edgeNear(p) { let best = null; S.rooms.forEach((r, ri) => { const P = r.pts; for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length], ab = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(...ab); if (L < 0.05) continue; const u = [ab[0] / L, ab[1] / L], t = (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
    const d = Math.abs((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]); if (t > -0.2 && t < L + 0.2 && (!best || d < best.d)) best = { ri, k, t: Math.max(0, Math.min(L, t)), d }; } }); return best && best.d < 0.6 ? best : null; }
  $('svb-main').onclick = () => {
    if (S.mode === 'floor') { if (!S.hit) return; S.floorY = S.hit[1]; S.mode = 'corners'; refresh(); return; }
    if (!S.reticle) return; const p = plan(S.reticle);
    if (S.mode === 'corners') { if (S.cur.length >= 3 && Math.hypot(p[0] - S.cur[0][0], p[1] - S.cur[0][1]) < 0.25) { closeRoom(); return; } if (S.sampling) return; S.sampling = { pts: [], until: performance.now() + 600 }; setText('Hold steady…', 'Averaging the corner position'); return; }
    if (S.mode === 'door') { const e = edgeNear(p); if (!e) { setText('Not near a wall', 'Aim the dot at the floor right next to a wall you already traced.'); return; }
      if (!S.door) { S.door = e; refresh(); } else { if (e.ri !== S.door.ri || e.k !== S.door.k) { setText('Both sides must be on the same wall', 'Tap Door start again.'); S.door = null; return; }
        S.rooms[e.ri].doors.push({ edge: e.k, t0: S.door.t, t1: e.t }); S.door = null; S.mode = 'corners'; refresh(); } }
  };
  $('svlzok').onclick = () => { const v = o.parse ? o.parse($('svlzv').value) : parseFloat($('svlzv').value); const k = S.cur.length - 2; if (!(v > 0.2 && v < 100) || k < 0) { $('svlzv').style.outline = '3px solid #e4002b'; return; } $('svlzv').style.outline = ''; S.lens[k] = v; $('svlzv').value = ''; refresh(); };
  function closeRoom() { if (S.cur.length < 3) return; S.pendingRoom = { pts: S.cur.slice(), lens: S.lens.slice(), doors: [], h: null }; S.cur = []; S.lens = []; $('svhl').value = ''; $('svh').value = o.fmt ? o.fmt(2.4384) : '2.44'; $('svdlg').style.display = 'block'; }
  $('svb-close').onclick = closeRoom;
  $('svhm').onclick = () => { if (S.ceilHit != null && S.floorY != null) { const h = S.ceilHit - S.floorY; if (h > 1.8 && h < 15) $('svh').value = o.fmt ? o.fmt(h) : h.toFixed(3); } };
  $('svhok').onclick = () => { const v = o.parse ? o.parse($('svh').value) : parseFloat($('svh').value); if (!v || v < 1.5 || v > 20) { $('svh').style.borderColor = '#e4002b'; return; } S.pendingRoom.h = v; const cl = $('svhl').value.trim() ? (o.parse ? o.parse($('svhl').value) : parseFloat($('svhl').value)) : null; if (cl > 0.2) S.pendingRoom.lens[S.pendingRoom.pts.length - 1] = cl; S.rooms.push(S.pendingRoom); S.pendingRoom = null; $('svdlg').style.display = 'none'; refresh(); };
  $('svb-undo').onclick = () => { if (S.mode === 'door' && S.door) { S.door = null; } else if (S.cur.length) { S.cur.pop(); S.lens.length = Math.max(0, S.cur.length - 1); } else if (S.rooms.length && S.rooms[S.rooms.length - 1].doors.length) S.rooms[S.rooms.length - 1].doors.pop(); else if (S.rooms.length) { const r = S.rooms.pop(); S.cur = r.pts; S.lens = (r.lens || []).slice(0, r.pts.length - 1); } refresh(); };
  $('svb-door').onclick = () => { S.mode = S.mode === 'door' ? 'corners' : 'door'; S.door = null; refresh(); };
  let finished = false;
  $('svb-done').onclick = () => { finished = true; session.end(); };
  $('svb-exit').onclick = () => { session.end(); };
  session.addEventListener('end', () => { st.session = null; ui.style.display = 'none'; if (finished && S.rooms.length) o.onDone && o.onDone(S.rooms); else o.onCancel && o.onCancel(S.rooms); });
  refresh();
  const onFrame = (t, frame) => {
    session.requestAnimationFrame(onFrame);
    const layer = session.renderState.baseLayer; if (layer) { gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    const pose = frame.getViewerPose(ref); const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, H);
    if (!pose) { setText('Tracking lost', 'Move the phone slowly and keep the floor in view.'); return; }
    const hits = frame.getHitTestResults(hitSrc); S.hit = hits.length ? (() => { const p = hits[0].getPose(ref); return p ? [p.transform.position.x, p.transform.position.y, p.transform.position.z] : null; })() : null;
    const o3 = pose.transform.position, fwd = qrot(pose.transform.orientation, [0, 0, -1]); const org = [o3.x, o3.y, o3.z];
    S.ceilHit = S.hit && S.floorY != null && S.hit[1] > S.floorY + 1.5 ? S.hit[1] : (S.ceilHit ?? null);
    if (S.floorY == null) S.reticle = S.hit;
    else { S.reticle = null; if (fwd[1] < -0.03) { const tt = (S.floorY - org[1]) / fwd[1]; if (tt > 0 && tt < 20) S.reticle = [org[0] + fwd[0] * tt, S.floorY, org[2] + fwd[2] * tt]; } }
    if (S.sampling) { if (S.reticle) S.sampling.pts.push(S.reticle); if (performance.now() >= S.sampling.until && S.sampling.pts.length >= 3) { const Q = S.sampling.pts, m = [0, 0]; Q.forEach(q => { const p = plan(q); m[0] += p[0] / Q.length; m[1] += p[1] / Q.length; });
        const sd = Math.sqrt(Q.reduce((a, q) => { const p = plan(q); return a + (p[0] - m[0]) ** 2 + (p[1] - m[1]) ** 2; }, 0) / Q.length); S.sampling = null; S.cur.push(m); refresh(); if (sd > 0.03) setText('Corner added (phone moved)', 'Hold the phone still for a moment when you tap; Undo and redo if the dot jumped.'); } }
    const view = pose.views[0], P = view.projectionMatrix, V = view.transform.inverse.matrix;
    const proj = w => { const c = mat4mulv(P, mat4mulv(V, [w[0], w[1], w[2], 1])); if (c[3] <= 0.01) return null; return [(c[0] / c[3] + 1) / 2 * W, (1 - c[1] / c[3]) / 2 * H]; };
    const line = (a, b, col, wd) => { const A = proj(a), B = proj(b); if (!A || !B) return; cx.strokeStyle = col; cx.lineWidth = wd; cx.beginPath(); cx.moveTo(A[0], A[1]); cx.lineTo(B[0], B[1]); cx.stroke(); };
    const dot = (a, col, r) => { const A = proj(a); if (!A) return; cx.fillStyle = col; cx.beginPath(); cx.arc(A[0], A[1], r, 0, 7); cx.fill(); };
    const label = (a, s) => { const A = proj(a); if (!A) return; cx.font = 'bold 16px system-ui'; const w = cx.measureText(s).width + 12; cx.fillStyle = 'rgba(0,0,0,.7)'; cx.fillRect(A[0] - w / 2, A[1] - 26, w, 22); cx.fillStyle = '#fff'; cx.fillText(s, A[0] - w / 2 + 6, A[1] - 10); };
    const y = S.floorY ?? 0, fmt = o.fmt || (m => m.toFixed(2) + ' m');
    for (const r of S.rooms) { const Q = r.pts.map(q => toWorld(q, y)); Q.forEach((q, k) => { const q2 = Q[(k + 1) % Q.length]; line(q, q2, '#ffffff', 5); line(q, q2, '#e4002b', 2.5); });
      if (r.h) Q.forEach((q, k) => { const top = [q[0], y + r.h, q[2]]; line(q, top, 'rgba(255,255,255,.6)', 1.5); line(top, [Q[(k + 1) % Q.length][0], y + r.h, Q[(k + 1) % Q.length][2]], 'rgba(255,255,255,.6)', 1.5); });
      for (const d of r.doors) { const a = r.pts[d.edge], b = r.pts[(d.edge + 1) % r.pts.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
        line(toWorld([a[0] + u[0] * d.t0, a[1] + u[1] * d.t0], y), toWorld([a[0] + u[0] * d.t1, a[1] + u[1] * d.t1], y), '#38a3ff', 7); } }
    const C = S.cur.map(q => toWorld(q, y)); C.forEach((q, k) => { dot(q, '#e4002b', 7); if (k) { line(C[k - 1], q, '#e4002b', 4); } });
    if (S.reticle) { dot(S.reticle, '#fff', 9); dot(S.reticle, S.mode === 'floor' ? '#2ecc71' : '#e4002b', 5);
      if (C.length) { line(C[C.length - 1], S.reticle, '#ffffff', 2); const L = Math.hypot(S.reticle[0] - C[C.length - 1][0], S.reticle[2] - C[C.length - 1][2]); label([(S.reticle[0] + C[C.length - 1][0]) / 2, y, (S.reticle[2] + C[C.length - 1][2]) / 2], fmt(L));
        if (C.length >= 3 && Math.hypot(S.reticle[0] - C[0][0], S.reticle[2] - C[0][2]) < 0.25) label(C[0], 'Tap to close room'); }
      if (S.mode === 'door' && S.door) { const r = S.rooms[S.door.ri], a = r.pts[S.door.k], b = r.pts[(S.door.k + 1) % r.pts.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); dot(toWorld([a[0] + (b[0] - a[0]) * S.door.t / L, a[1] + (b[1] - a[1]) * S.door.t / L], y), '#38a3ff', 8); } }
    else if (S.mode !== 'floor') { cx.fillStyle = 'rgba(0,0,0,.6)'; cx.fillRect(W / 2 - 120, H / 2 - 14, 240, 28); cx.fillStyle = '#fff'; cx.font = '15px system-ui'; cx.fillText('Tilt the phone down at the floor', W / 2 - 110, H / 2 + 6); }
  };
  session.requestAnimationFrame(onFrame);
}
root.SVAR = { supported, start, stop() { st.session && st.session.end(); } };
})(typeof self !== 'undefined' ? self : this);
