// ============================================================
// STEEL FURY — pure geometry helpers (geom.js)
// Coordinate transforms and ray casts. No DOM, no game state, so
// they can be unit-tested in Node (tests/geom.test.js).
// ============================================================
(function () {
  'use strict';

  function worldToLocal(wx, wy, cx, cy, angle) {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const dx = wx - cx, dy = wy - cy;
    return { x: dx * ca + dy * sa, y: -dx * sa + dy * ca };
  }
  function localToWorld(lx, ly, cx, cy, angle) {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    return { x: cx + lx * ca - ly * sa, y: cy + lx * sa + ly * ca };
  }
  function dirWorldToLocal(dx, dy, angle) {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    return { x: dx * ca + dy * sa, y: -dx * sa + dy * ca };
  }
  function dirLocalToWorld(dx, dy, angle) {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    return { x: dx * ca - dy * sa, y: dx * sa + dy * ca };
  }

  function rayOBB(px, py, dx, dy, cx, cy, angle, halfLen, halfWid, maxT) {
    const p = worldToLocal(px, py, cx, cy, angle);
    const d = dirWorldToLocal(dx, dy, angle);

    let tmin = 0, tmax = maxT;
    let hitAxis = -1, hitSign = 0;

    if (Math.abs(d.x) < 1e-9) {
      if (p.x < -halfLen || p.x > halfLen) return null;
    } else {
      let t1 = (-halfLen - p.x) / d.x;
      let t2 = (halfLen - p.x) / d.x;
      let sign = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; sign = 1; }
      if (t1 > tmin) { tmin = t1; hitAxis = 0; hitSign = sign; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
    if (Math.abs(d.y) < 1e-9) {
      if (p.y < -halfWid || p.y > halfWid) return null;
    } else {
      let t1 = (-halfWid - p.y) / d.y;
      let t2 = (halfWid - p.y) / d.y;
      let sign = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; sign = 1; }
      if (t1 > tmin) { tmin = t1; hitAxis = 1; hitSign = sign; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
    if (hitAxis < 0) return null;

    const hx = px + dx * tmin;
    const hy = py + dy * tmin;
    const hl = worldToLocal(hx, hy, cx, cy, angle);

    let lnx = 0, lny = 0;
    if (hitAxis === 0) lnx = hitSign;
    else lny = hitSign;

    const nw = dirLocalToWorld(lnx, lny, angle);

    let zone;
    if (hitAxis === 0) zone = (hitSign > 0) ? 'front' : 'rear';
    else zone = 'side';

    return {
      t: tmin, x: hx, y: hy,
      nx: nw.x, ny: nw.y,
      zone, localX: hl.x, localY: hl.y,
      faceAxis: hitAxis, faceSign: hitSign,
    };
  }

  function rayCircle(px, py, dx, dy, cx, cy, r, maxT) {
    const ox = px - cx, oy = py - cy;
    const b = ox * dx + oy * dy;
    const c = ox * ox + oy * oy - r * r;
    const disc = b * b - c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    let t = -b - sq;
    if (t < 0) t = -b + sq;
    if (t < 0) return null;
    if (maxT !== undefined && t > maxT) return null;
    const hx = px + dx * t;
    const hy = py + dy * t;
    const nx = (hx - cx) / r, ny = (hy - cy) / r;
    return { t, x: hx, y: hy, nx, ny };
  }

  function rayAABB(px, py, dx, dy, x, y, w, h, maxT) {
    let tmin = 0, tmax = maxT;
    if (Math.abs(dx) < 1e-9) {
      if (px < x || px > x + w) return null;
    } else {
      let t1 = (x - px) / dx;
      let t2 = (x + w - px) / dx;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
    if (Math.abs(dy) < 1e-9) {
      if (py < y || py > y + h) return null;
    } else {
      let t1 = (y - py) / dy;
      let t2 = (y + h - py) / dy;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
    return { t: tmin, x: px + dx * tmin, y: py + dy * tmin };
  }

  const api = { worldToLocal, localToWorld, dirWorldToLocal, dirLocalToWorld, rayOBB, rayCircle, rayAABB };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.Geom = api;
})();
