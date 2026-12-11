/* PlotMap 360 geometry helpers. Pure functions, no DOM, usable in the browser and in Node tests.
 *
 * Coordinates are [lng, lat] (GeoJSON order). Measurements use a local equirectangular
 * projection around the polygon's own centroid, which is accurate to well under 0.1% at plot scale.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.PM360 = root.PM360 || {};
    root.PM360.geo = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FT_PER_M = 3.280839895;
  const SQFT_PER_M2 = 10.763910417;
  const SQYD_PER_M2 = 1.195990046;
  const ACRE_M2 = 4046.8564224;

  /** Metres per degree of latitude and longitude at a latitude (WGS84 series expansions). */
  function metersPerDegree(lat) {
    const p = (lat * Math.PI) / 180;
    return {
      lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p) - 0.0023 * Math.cos(6 * p),
      lon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p),
    };
  }

  function projector(refLng, refLat) {
    const k = metersPerDegree(refLat);
    return {
      toM: (p) => [(p[0] - refLng) * k.lon, (p[1] - refLat) * k.lat],
      toLL: (p) => [refLng + p[0] / k.lon, refLat + p[1] / k.lat],
    };
  }

  /** Bilinear point inside quadrilateral A(top-left) B(top-right) C(bottom-right) D(bottom-left); u,v in [0,1]. */
  function quadPoint(c, u, v) {
    const w00 = (1 - u) * (1 - v);
    const w10 = u * (1 - v);
    const w11 = u * v;
    const w01 = (1 - u) * v;
    return [
      w00 * c.A.lng + w10 * c.B.lng + w11 * c.C.lng + w01 * c.D.lng,
      w00 * c.A.lat + w10 * c.B.lat + w11 * c.C.lat + w01 * c.D.lat,
    ];
  }

  function openRing(ring) {
    const r = ring.slice();
    const f = r[0];
    const l = r[r.length - 1];
    if (r.length > 1 && f[0] === l[0] && f[1] === l[1]) r.pop();
    return r;
  }

  function closeRing(pts) {
    return pts.concat([pts[0]]);
  }

  function centroid(ring) {
    const p = openRing(ring);
    let x = 0;
    let y = 0;
    for (const q of p) {
      x += q[0];
      y += q[1];
    }
    return [x / p.length, y / p.length];
  }

  function planar(ring) {
    const c = centroid(ring);
    const pr = projector(c[0], c[1]);
    return { pts: openRing(ring).map(pr.toM), pr, c };
  }

  function areaM2(ring) {
    const { pts } = planar(ring);
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(s) / 2;
  }

  /** Length in metres of every edge, edge i runs from vertex i to vertex i+1. */
  function edgeLengthsM(ring) {
    const { pts } = planar(ring);
    return pts.map((a, i) => {
      const b = pts[(i + 1) % pts.length];
      return Math.hypot(b[0] - a[0], b[1] - a[1]);
    });
  }

  function distM(a, b) {
    const pr = projector((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    const p = pr.toM(a);
    const q = pr.toM(b);
    return Math.hypot(q[0] - p[0], q[1] - p[1]);
  }

  /** Compass bearing in degrees (0 = north, 90 = east) from a to b. */
  function bearingDeg(a, b) {
    const q = projector(a[0], a[1]).toM(b);
    return (((Math.atan2(q[0], q[1]) * 180) / Math.PI) + 360) % 360;
  }

  function compass8(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
  }

  /** Bearing of the outward normal of one edge (the direction the plot "faces" through that edge). */
  function outwardBearing(ring, edgeIndex) {
    const { pts } = planar(ring);
    const a = pts[edgeIndex];
    const b = pts[(edgeIndex + 1) % pts.length];
    let nx = b[1] - a[1];
    let ny = -(b[0] - a[0]);
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    if (mx * nx + my * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    return ((Math.atan2(nx, ny) * 180) / Math.PI + 360) % 360;
  }

  /** Upright rotation (degrees, clockwise) for a text label placed along edge a->b. */
  function labelAngle(a, b) {
    const q = projector(a[0], a[1]).toM(b);
    let ang = (-Math.atan2(q[1], q[0]) * 180) / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang < -90) ang += 180;
    return ang;
  }

  function midpoint(a, b) {
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }

  function bbox(points) {
    let w = Infinity;
    let s = Infinity;
    let e = -Infinity;
    let n = -Infinity;
    for (const p of points) {
      w = Math.min(w, p[0]);
      e = Math.max(e, p[0]);
      s = Math.min(s, p[1]);
      n = Math.max(n, p[1]);
    }
    return [w, s, e, n];
  }

  function cornersRing(c) {
    return closeRing([
      [c.A.lng, c.A.lat],
      [c.B.lng, c.B.lat],
      [c.C.lng, c.C.lat],
      [c.D.lng, c.D.lat],
    ]);
  }

  function segmentsCross(p1, p2, q1, q2) {
    const o = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    return o(p1, p2, q1) * o(p1, p2, q2) < 0 && o(q1, q2, p1) * o(q1, q2, p2) < 0;
  }

  /** Validates user-entered corners. Returns an error string or null. */
  function validateCorners(c) {
    for (const k of ['A', 'B', 'C', 'D']) {
      const p = c[k];
      if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return `Corner ${k} needs numeric latitude and longitude`;
      if (Math.abs(p.lat) > 90) return `Corner ${k} latitude must be between -90 and 90`;
      if (Math.abs(p.lng) > 180) return `Corner ${k} longitude must be between -180 and 180`;
    }
    const A = [c.A.lng, c.A.lat];
    const B = [c.B.lng, c.B.lat];
    const C = [c.C.lng, c.C.lat];
    const D = [c.D.lng, c.D.lat];
    if (segmentsCross(A, B, C, D) || segmentsCross(B, C, D, A)) return 'Corners cross each other; order them around the parcel (A top-left, B top-right, C bottom-right, D bottom-left)';
    if (areaM2(cornersRing(c)) < 100) return 'The parcel is smaller than 100 m²; check the coordinates';
    if (distM(A, C) > 20000) return 'The corners are more than 20 km apart; check the coordinates';
    return null;
  }

  function fmtArea(m2, unit) {
    if (m2 === null || m2 === undefined || !Number.isFinite(m2)) return '—';
    const f = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
    switch (unit) {
      case 'sqm': return `${f.format(m2)} m²`;
      case 'sqyd': return `${f.format(m2 * SQYD_PER_M2)} sq yd`;
      case 'acre': return `${(m2 / ACRE_M2).toFixed(2)} acre`;
      default: return `${f.format(m2 * SQFT_PER_M2)} sq ft`;
    }
  }

  function fmtLen(m, unit) {
    return unit === 'sqm' ? `${m.toFixed(1)} m` : `${(m * FT_PER_M).toFixed(1)} ft`;
  }

  function fmtINR(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return 'On request';
    return '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n);
  }

  return {
    FT_PER_M, SQFT_PER_M2, SQYD_PER_M2, ACRE_M2,
    metersPerDegree, projector, quadPoint, openRing, closeRing, centroid, areaM2, edgeLengthsM, distM, bearingDeg, compass8,
    outwardBearing, labelAngle, midpoint, bbox, cornersRing, validateCorners, fmtArea, fmtLen, fmtINR,
  };
});
