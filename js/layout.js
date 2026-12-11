/* PlotMap 360 layout generator. Pure functions, no DOM.
 *
 * Two modes, both mapped onto the four user-supplied parcel corners:
 *  - 'grid': the original concept (cols x rows plots with road gaps between rows).
 *  - 'fit' : real plot sizes in feet. Blocks of two back-to-back rows, roads between blocks and cross roads
 *            every N plots, so plot counts and dimensions follow the parcel size instead of being assumed.
 * Plot dimensions are always measured from the final polygons (see core.js), never taken from the inputs.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./geo.js'), require('./township-data.js'), require('./township-v2-data.js'));
  else {
    root.PM360 = root.PM360 || {};
    root.PM360.layout = factory(root.PM360.geo, root.PM360.township, root.PM360.townshipV2);
  }
})(typeof self !== 'undefined' ? self : this, function (geo, township, townshipV2) {
  'use strict';

  const FT = 0.3048;
  const DEFAULTS = { mode: 'grid', cols: 16, rows: 4, plotWidthFt: 25, plotDepthFt: 50, roadWidthFt: 30, marginFt: 15, crossEvery: 10 };

  function clamp(n, lo, hi, fallback) {
    const v = Number(n);
    if (!Number.isFinite(v)) return fallback;
    return Math.min(hi, Math.max(lo, v));
  }

  function normalise(o) {
    const d = Object.assign({}, DEFAULTS, o || {});
    const mode = d.mode === 'fit' ? 'fit'
      : d.mode === 'master' && townshipV2 ? 'master'
      : d.mode === 'concept' && township ? 'concept'
      : 'grid';
    return {
      mode,
      cols: Math.round(clamp(d.cols, 1, 60, DEFAULTS.cols)),
      rows: Math.round(clamp(d.rows, 1, 26, DEFAULTS.rows)),
      plotWidthFt: clamp(d.plotWidthFt, 10, 200, DEFAULTS.plotWidthFt),
      plotDepthFt: clamp(d.plotDepthFt, 10, 300, DEFAULTS.plotDepthFt),
      roadWidthFt: clamp(d.roadWidthFt, 10, 100, DEFAULTS.roadWidthFt),
      marginFt: clamp(d.marginFt, 0, 100, DEFAULTS.marginFt),
      crossEvery: Math.round(clamp(d.crossEvery, 0, 60, DEFAULTS.crossEvery)),
    };
  }

  function rowLetter(i) {
    if (i < 26) return String.fromCharCode(65 + i);
    return String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
  }

  const pad2 = (n) => String(n).padStart(2, '0');

  function uvRing(c, uL, uR, vT, vB) {
    return [geo.quadPoint(c, uL, vT), geo.quadPoint(c, uR, vT), geo.quadPoint(c, uR, vB), geo.quadPoint(c, uL, vB), geo.quadPoint(c, uL, vT)];
  }

  function meta(c) {
    const A = [c.A.lng, c.A.lat];
    const B = [c.B.lng, c.B.lat];
    const C = [c.C.lng, c.C.lat];
    const D = [c.D.lng, c.D.lat];
    return {
      lengthU: (geo.distM(A, B) + geo.distM(D, C)) / 2,
      lengthV: (geo.distM(A, D) + geo.distM(B, C)) / 2,
      parcelAreaM2: geo.areaM2(geo.cornersRing(c)),
    };
  }

  function gridMode(c, o) {
    const u0 = 0.045, u1 = 0.955, v0 = 0.1, v1 = 0.9, rowGap = 0.055, colGap = 0.006;
    const cellH = (v1 - v0 - (o.rows - 1) * rowGap) / o.rows;
    const cellW = (u1 - u0 - (o.cols - 1) * colGap) / o.cols;
    const plots = [];
    const roads = [];
    for (let r = 0; r < o.rows; r++) {
      const vT = v0 + r * (cellH + rowGap);
      const vB = vT + cellH;
      for (let col = 0; col < o.cols; col++) {
        const uL = u0 + col * (cellW + colGap);
        const letter = rowLetter(r);
        plots.push({
          id: `${letter}-${pad2(col + 1)}`, row: r, col, index: r * o.cols + col, block: `Block ${letter}`,
          front: r < o.rows - 1 ? 'bottom' : 'top', ring: uvRing(c, uL, uL + cellW, vT, vB),
        });
      }
      if (r < o.rows - 1) roads.push(uvRing(c, 0, 1, vB, vB + rowGap));
    }
    return { plots, roads, warnings: [] };
  }

  function fitMode(c, o, m) {
    const w = o.plotWidthFt * FT;
    const d = o.plotDepthFt * FT;
    const road = o.roadWidthFt * FT;
    const margin = o.marginFt * FT;
    const Lu = m.lengthU;
    const Lv = m.lengthV;
    const usableW = Lu - 2 * margin;
    const usableH = Lv - 2 * margin;
    const pitchY = 2 * d + road;
    const nBlocks = Math.floor((usableH + road) / pitchY + 1e-9);
    if (nBlocks < 1 || usableW < w) {
      return { plots: [], roads: [], warnings: ['The parcel is too small for two rows of plots at this size. Reduce the plot size, road width or margin.'] };
    }
    const usedH = nBlocks * 2 * d + (nBlocks - 1) * road;
    const y0 = margin + (usableH - usedH) / 2;

    const xs = [];
    const cross = [];
    let x = 0;
    let run = 0;
    while (x + w <= usableW + 1e-9) {
      xs.push(x);
      x += w;
      run++;
      if (o.crossEvery > 0 && run === o.crossEvery && x + road + w <= usableW + 1e-9) {
        cross.push([x, x + road]);
        x += road;
        run = 0;
      }
    }
    const shift = margin + (usableW - x) / 2;

    const plots = [];
    const roads = [];
    let index = 0;
    for (let b = 0; b < nBlocks; b++) {
      for (let k = 0; k < 2; k++) {
        const rowIdx = b * 2 + k;
        const yT = y0 + b * pitchY + k * d;
        const vT = yT / Lv;
        const vB = (yT + d) / Lv;
        const letter = rowLetter(rowIdx);
        xs.forEach((px, col) => {
          const uL = (shift + px) / Lu;
          const uR = (shift + px + w) / Lu;
          plots.push({
            id: `${letter}-${pad2(col + 1)}`, row: rowIdx, col, index: index++, block: `Block ${b + 1}`,
            front: k === 0 ? 'top' : 'bottom', ring: uvRing(c, uL, uR, vT, vB),
          });
        });
      }
      if (b < nBlocks - 1) {
        const yR = y0 + b * pitchY + 2 * d;
        roads.push(uvRing(c, 0, 1, yR / Lv, (yR + road) / Lv));
      }
    }
    for (const [cx0, cx1] of cross) roads.push(uvRing(c, (shift + cx0) / Lu, (shift + cx1) / Lu, 0, 1));
    return { plots, roads, facilities: [], roadLabels: [], warnings: [] };
  }

  function sameCorners(a, b) {
    for (const k of ['A', 'B', 'C', 'D']) {
      if (Math.abs(a[k].lat - b[k].lat) > 1e-7 || Math.abs(a[k].lng - b[k].lng) > 1e-7) return false;
    }
    return true;
  }

  /** Maps a point [lng, lat] from src corners onto dst corners via bilinear UV. */
  function remapPoint(pt, src, dst) {
    const pr = geo.projector(src.A.lng, src.A.lat);
    const A = pr.toM([src.A.lng, src.A.lat]), B = pr.toM([src.B.lng, src.B.lat]);
    const C = pr.toM([src.C.lng, src.C.lat]), D = pr.toM([src.D.lng, src.D.lat]);
    const P = pr.toM(pt);
    let u = 0.5, v = 0.5;
    for (let it = 0; it < 6; it++) {
      const top = [A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u];
      const bot = [D[0] + (C[0] - D[0]) * u, D[1] + (C[1] - D[1]) * u];
      const fx = top[0] + (bot[0] - top[0]) * v - P[0];
      const fy = top[1] + (bot[1] - top[1]) * v - P[1];
      const dux = (B[0] - A[0]) * (1 - v) + (C[0] - D[0]) * v;
      const duy = (B[1] - A[1]) * (1 - v) + (C[1] - D[1]) * v;
      const dvx = bot[0] - top[0], dvy = bot[1] - top[1];
      const det = dux * dvy - duy * dvx || 1;
      u -= (fx * dvy - fy * dvx) / det;
      v -= (dux * fy - duy * fx) / det;
    }
    return geo.quadPoint(dst, u, v);
  }

  function datasetMode(c, ds) {
    const src = ds.CORNERS;
    const exact = sameCorners(c, src);
    const mapPt = exact ? (p) => p.slice() : (p) => remapPoint(p, src, c);
    const mapRing = (r) => r.map(mapPt);
    const plots = ds.PLOTS.map((p) => Object.assign({}, p, { ring: mapRing(p.ring) }));
    const roads = ds.ROADS.map((poly) => (Array.isArray(poly[0][0]) ? poly.map(mapRing) : mapRing(poly)));
    const facilities = ds.FACILITIES.map((f) => Object.assign({}, f, { ring: mapRing(f.ring) }));
    const roadLabels = ds.ROAD_LABELS.map((l) => Object.assign({}, l, { coords: mapPt(l.coords) }));
    return { plots, roads, facilities, roadLabels, warnings: [] };
  }

  /** Returns { plots, roads, facilities, roadLabels, meta, options }. plots[].ring is a closed [lng, lat] ring. */
  function generate(corners, options) {
    const o = normalise(options);
    const m = meta(corners);
    const res = o.mode === 'fit' ? fitMode(corners, o, m)
      : o.mode === 'master' ? datasetMode(corners, townshipV2)
      : o.mode === 'concept' ? datasetMode(corners, township)
      : gridMode(corners, o);
    return {
      plots: res.plots,
      roads: res.roads,
      facilities: res.facilities || [],
      roadLabels: res.roadLabels || [],
      warnings: res.warnings,
      options: o,
      meta: Object.assign(m, { count: res.plots.length }),
    };
  }

  return { DEFAULTS, normalise, generate, rowLetter };
});
