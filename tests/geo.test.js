const test = require('node:test');
const assert = require('node:assert/strict');
const geo = require('../js/geo.js');
const layout = require('../js/layout.js');
const core = require('../js/core.js');

const CORNERS = {
  A: { lat: 21.007809, lng: 77.771785 }, B: { lat: 21.007483, lng: 77.774107 },
  C: { lat: 21.006387, lng: 77.774038 }, D: { lat: 21.006684, lng: 77.771829 },
};

function rectRing(lng, lat, widthM, depthM) {
  const pr = geo.projector(lng, lat);
  const a = [lng, lat];
  const b = pr.toLL([widthM, 0]);
  const c = pr.toLL([widthM, depthM]);
  const d = pr.toLL([0, depthM]);
  return [a, b, c, d, a];
}

test('area and edge lengths of a 12 m x 7 m rectangle at 21 N', () => {
  const ring = rectRing(77.77, 21.0, 12, 7);
  assert.ok(Math.abs(geo.areaM2(ring) - 84) < 0.5);
  const e = geo.edgeLengthsM(ring);
  assert.ok(Math.abs(e[0] - 12) < 0.05 && Math.abs(e[1] - 7) < 0.05);
});

test('the supplied parcel measures about 7.15 acres', () => {
  const a = geo.areaM2(geo.cornersRing(CORNERS));
  assert.ok(a > 28500 && a < 29400, `area ${a}`);
  assert.ok(Math.abs(a / geo.ACRE_M2 - 7.15) < 0.15);
});

test('compass and bearings', () => {
  assert.equal(geo.compass8(0), 'N');
  assert.equal(geo.compass8(44), 'NE');
  assert.equal(geo.compass8(181), 'S');
  assert.equal(geo.compass8(-90), 'W');
  const b = geo.bearingDeg([77, 21], [77.001, 21]);
  assert.ok(Math.abs(b - 90) < 0.1);
});

test('front edge of a plot faces away from its centre', () => {
  const ring = rectRing(77.77, 21.0, 12, 7); // vertex order: SW, SE, NE, NW
  // edge 0 runs along the south side, so it faces south
  assert.equal(geo.compass8(geo.outwardBearing(ring, 0)), 'S');
  assert.equal(geo.compass8(geo.outwardBearing(ring, 2)), 'N');
  assert.equal(geo.compass8(geo.outwardBearing(ring, 1)), 'E');
});

test('label angle stays upright', () => {
  for (const [a, b] of [[[0, 0], [0.001, 0]], [[0.001, 0], [0, 0]], [[0, 0], [0, 0.001]], [[0, 0.001], [0, 0]]]) {
    const ang = geo.labelAngle(a, b);
    assert.ok(ang >= -90 && ang <= 90, `angle ${ang}`);
  }
});

test('corner validation catches typos and crossed corners', () => {
  assert.equal(geo.validateCorners(CORNERS), null);
  assert.match(geo.validateCorners({ ...CORNERS, A: { lat: 211.007809, lng: 77.771785 } }), /latitude must be between/);
  assert.match(geo.validateCorners({ ...CORNERS, A: CORNERS.B, B: CORNERS.A }), /cross/);
  assert.match(geo.validateCorners({ ...CORNERS, A: { lat: NaN, lng: 1 } }), /numeric/);
  const far = { A: { lat: 21, lng: 77 }, B: { lat: 21, lng: 78 }, C: { lat: 20, lng: 78 }, D: { lat: 20, lng: 77 } };
  assert.match(geo.validateCorners(far), /20 km/);
});

test('formatters', () => {
  assert.equal(geo.fmtINR(625000), '₹6,25,000');
  assert.equal(geo.fmtINR(null), 'On request');
  assert.equal(geo.fmtArea(116.1, 'sqft'), '1,250 sq ft');
  assert.equal(geo.fmtArea(4046.8564224, 'acre'), '1.00 acre');
  assert.equal(geo.fmtLen(10, 'sqm'), '10.0 m');
});

test('grid mode reproduces the original 16 x 4 concept (64 plots) inside the parcel', () => {
  const gen = layout.generate(CORNERS, { mode: 'grid' });
  assert.equal(gen.plots.length, 64);
  assert.equal(gen.plots[0].id, 'A-01');
  assert.equal(gen.plots[63].id, 'D-16');
  assert.equal(new Set(gen.plots.map((p) => p.id)).size, 64);
  assert.equal(gen.roads.length, 3);
});

test('measured plot size is NOT the 25 x 50 ft the old panel claimed', () => {
  const gen = layout.generate(CORNERS, { mode: 'grid' });
  const plots = core.buildPlots(gen, { ratePerSqft: 500 }, {});
  const p = plots[0];
  assert.ok(p.areaSqft > 2000 && p.areaSqft < 3200, `area ${p.areaSqft}`);
  assert.ok(p.widthFt > 35 && p.widthFt < 45, `width ${p.widthFt}`);
});

test('fit mode lays out true 25 x 50 ft plots', () => {
  const gen = layout.generate(CORNERS, { mode: 'fit', plotWidthFt: 25, plotDepthFt: 50, roadWidthFt: 30, marginFt: 15, crossEvery: 10 });
  assert.ok(gen.plots.length > 120 && gen.plots.length < 220, `count ${gen.plots.length}`);
  const plots = core.buildPlots(gen, { ratePerSqft: 500 }, {});
  for (const p of plots) {
    assert.ok(Math.abs(p.widthFt - 25) < 1.5, `${p.id} width ${p.widthFt}`);
    assert.ok(Math.abs(p.depthFt - 50) < 2, `${p.id} depth ${p.depthFt}`);
    assert.ok(p.areaSqft > 1100 && p.areaSqft < 1400, `${p.id} area ${p.areaSqft}`);
  }
  assert.equal(new Set(plots.map((p) => p.id)).size, plots.length);
  assert.ok(gen.roads.length >= 2);
});

test('fit mode keeps every plot inside the parcel and never overlaps', () => {
  const gen = layout.generate(CORNERS, { mode: 'fit' });
  const ring = geo.cornersRing(CORNERS);
  const inside = (pt) => {
    let c = false;
    for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  for (const p of gen.plots) for (const v of p.ring.slice(0, 4)) assert.ok(inside(v), `${p.id} vertex outside`);
  // No two plots may overlap. Exact test: clip convex quads (Sutherland-Hodgman) in a local metre frame.
  const pr = geo.projector(CORNERS.A.lng, CORNERS.A.lat);
  const quads = gen.plots.map((p) => ({ id: p.id, pts: p.ring.slice(0, 4).map(pr.toM), box: geo.bbox(p.ring.slice(0, 4).map(pr.toM)) }));
  const clip = (subject, a, b) => {
    const inside = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0;
    const cut = (p, q) => {
      const d1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      const d2 = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
      const t = d1 / (d1 - d2);
      return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
    };
    const out = [];
    for (let i = 0; i < subject.length; i++) {
      const cur = subject[i];
      const prev = subject[(i + subject.length - 1) % subject.length];
      if (inside(cur)) { if (!inside(prev)) out.push(cut(prev, cur)); out.push(cur); } else if (inside(prev)) out.push(cut(prev, cur));
    }
    return out;
  };
  const orient = (pts) => { let s2 = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s2 += p[0] * q[1] - q[0] * p[1]; }); return s2 >= 0 ? pts : pts.slice().reverse(); };
  const area = (pts) => { let s2 = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s2 += p[0] * q[1] - q[0] * p[1]; }); return Math.abs(s2) / 2; };
  let checked = 0;
  for (let i = 0; i < quads.length; i++) {
    for (let j = i + 1; j < quads.length; j++) {
      const a = quads[i].box;
      const b = quads[j].box;
      if (a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]) continue;
      let poly = orient(quads[i].pts);
      const clipper = orient(quads[j].pts);
      for (let k = 0; k < clipper.length && poly.length; k++) poly = clip(poly, clipper[k], clipper[(k + 1) % clipper.length]);
      checked++;
      assert.ok(poly.length < 3 || area(poly) < 0.01, `${quads[i].id} overlaps ${quads[j].id} by ${poly.length ? area(poly) : 0} m2`);
    }
  }
  assert.ok(checked > 100, 'expected to compare many neighbouring pairs');
});

test('fit mode reports a too-small parcel instead of crashing', () => {
  const tiny = { A: { lat: 21.0, lng: 77.0 }, B: { lat: 21.0, lng: 77.0003 }, C: { lat: 20.9997, lng: 77.0003 }, D: { lat: 20.9997, lng: 77.0 } };
  const gen = layout.generate(tiny, { mode: 'fit', plotWidthFt: 25, plotDepthFt: 50 });
  assert.equal(gen.plots.length, 0);
  assert.ok(gen.warnings.length >= 1);
});

test('options are clamped to safe ranges', () => {
  const o = layout.normalise({ cols: 9999, rows: -5, plotWidthFt: 'abc', crossEvery: 1000 });
  assert.equal(o.cols, 60);
  assert.equal(o.rows, 1);
  assert.equal(o.plotWidthFt, 25);
  assert.equal(o.crossEvery, 60);
});

test('facing follows the road-facing edge', () => {
  const gen = layout.generate(CORNERS, { mode: 'fit' });
  const plots = core.buildPlots(gen, { ratePerSqft: 500 }, {});
  const top = plots.find((p) => p.front === 'top');
  const bottom = plots.find((p) => p.front === 'bottom');
  // The parcel's A->B edge runs roughly east-west, so top-row plots face north-ish and bottom-row south-ish.
  assert.ok(['N', 'NE', 'NW'].includes(top.facing), top.facing);
  assert.ok(['S', 'SE', 'SW'].includes(bottom.facing), bottom.facing);
});

test('default status pattern and price rule', () => {
  const gen = layout.generate(CORNERS, { mode: 'grid' });
  const plots = core.buildPlots(gen, { ratePerSqft: 500 }, {});
  const counts = core.summarise(plots).byStatus;
  assert.equal(counts.available + counts.hold + counts.reserved + counts.sold, 64);
  assert.ok(counts.available > 30);
  assert.equal(plots[0].price % 1000, 0);
  assert.equal(core.buildPlots(gen, { ratePerSqft: 0 }, {})[0].price, null);
});

test('overrides win over defaults and bad values are ignored', () => {
  const gen = layout.generate(CORNERS, { mode: 'grid' });
  const plots = core.buildPlots(gen, { ratePerSqft: 500 }, { 'A-01': { status: 'sold', price: 123456, zone: 'Premium', notes: 'Corner', facing: 'E' }, 'A-02': { status: 'flying', price: -5, facing: 'UP' } });
  assert.deepEqual([plots[0].status, plots[0].price, plots[0].zone, plots[0].notes, plots[0].facing], ['sold', 123456, 'Premium', 'Corner', 'E']);
  assert.notEqual(plots[1].status, 'flying');
  assert.ok(plots[1].price >= 0);
  assert.ok(core.FACINGS.includes(plots[1].facing));
  assert.equal(core.buildPlots(gen, { ratePerSqft: 500 }, { 'A-03': { price: null } })[2].price, null);
});

test('CSV round trip keeps edits', () => {
  const gen = layout.generate(CORNERS, { mode: 'grid' });
  const plots = core.buildPlots(gen, { ratePerSqft: 500 }, { 'A-01': { notes: 'Says "hello", ok' } });
  const csv = core.toCsv(plots);
  assert.equal(csv.split('\n')[0], core.CSV_COLUMNS.join(','));
  assert.equal(csv.trim().split('\n').length, 65);
  const edited = csv.replace('A-01,Block A,Block A,available', 'A-01,Block A,Block A,sold');
  const res = core.csvToOverrides(edited, plots);
  assert.equal(res.errors.length, 0);
  assert.equal(res.matched, 64);
  assert.equal(res.overrides['A-01'].status, 'sold');
  assert.equal(res.overrides['A-01'].notes, 'Says "hello", ok');
});

test('CSV import reports bad rows and unknown plots', () => {
  const gen = layout.generate(CORNERS, { mode: 'grid' });
  const plots = core.buildPlots(gen, { ratePerSqft: 500 }, {});
  const csv = ['plot_id,status,price_inr,facing', 'A-01,flying,100,N', 'A-02,sold,"₹7,50,000",E', 'ZZ-99,sold,1,N', 'A-02,sold,1,N', 'A-03,available,abc,N', ',sold,1,N', 'A-04,sold,5,UP'].join('\n');
  const res = core.csvToOverrides(csv, plots);
  assert.equal(res.matched, 1);
  assert.equal(res.overrides['A-02'].price, 750000);
  assert.equal(res.unknown, 1);
  const msgs = res.errors.map((e) => e.message).join(' | ');
  assert.match(msgs, /invalid status "flying"/);
  assert.match(msgs, /Duplicate plot_id A-02/);
  assert.match(msgs, /invalid price/);
  assert.match(msgs, /plot_id is empty/);
  assert.match(msgs, /invalid facing "UP"/);
  assert.match(core.csvToOverrides('a,b\n1,2', plots).errors[0].message, /plot_id/);
  assert.match(core.csvToOverrides('plot_id\n', plots).errors[0].message, /header row/);
});

test('CSV parser handles quotes, CRLF and BOM', () => {
  const rows = core.parseCsv('﻿a,b,c\r\n1,"x,y","he said ""hi"""\r\n\r\n3,4,5');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['1', 'x,y', 'he said "hi"'], ['3', '4', '5']]);
});

test('CSV export neutralises spreadsheet formulas', () => {
  assert.equal(core.csvField('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(core.csvField('@cmd'), "'@cmd");
  assert.equal(core.csvField('-5'), '-5');
  assert.equal(core.csvField('plain'), 'plain');
  assert.equal(core.csvField('a,b'), '"a,b"');
});

test('GeoJSON export matches what the PlotView importer expects', () => {
  const gen = layout.generate(CORNERS, { mode: 'grid' });
  const plots = core.buildPlots(gen, { ratePerSqft: 500 }, { 'A-01': { status: 'reserved' } });
  const fc = core.toGeoJSON(gen, plots, CORNERS, 'PlotMap 360');
  assert.equal(fc.type, 'FeatureCollection');
  assert.deepEqual(Object.keys(fc).sort(), ['features', 'type']);
  const a1 = fc.features.find((f) => f.properties.plot_number === 'A-01');
  assert.equal(a1.properties.status, 'booked');
  assert.equal(a1.properties.area_unit, 'sqft');
  assert.equal(a1.geometry.type, 'Polygon');
  assert.equal(fc.features.filter((f) => f.properties.plot_number).length, 64);
  assert.equal(fc.features.filter((f) => f.properties.kind === 'road').length, 3);
  assert.equal(fc.features.filter((f) => f.properties.kind === 'boundary').length, 1);
});

test('metres per degree match published WGS84 values', () => {
  const eq = geo.metersPerDegree(0);
  assert.ok(Math.abs(eq.lat - 110574) < 2 && Math.abs(eq.lon - 111320) < 2, `equator ${eq.lat} ${eq.lon}`);
  const mid = geo.metersPerDegree(45);
  assert.ok(Math.abs(mid.lat - 111132) < 3 && Math.abs(mid.lon - 78847) < 5, `45N ${mid.lat} ${mid.lon}`);
  const here = geo.metersPerDegree(21);
  // exact ellipsoid values at 21N: 110716.9 m (latitude), 103973.2 m (longitude)
  assert.ok(Math.abs(here.lat - 110716.9) < 3 && Math.abs(here.lon - 103973.2) < 6, `21N ${here.lat} ${here.lon}`);
});

test('concept mode loads all 92 plots, roads with 4 island holes, and 15 facilities', () => {
  const gen = layout.generate(CORNERS, { mode: 'concept' });
  assert.equal(gen.plots.length, 92);
  assert.equal(gen.plots[0].id, '1');
  assert.equal(gen.plots[91].id, '92');
  assert.equal(new Set(gen.plots.map((p) => p.id)).size, 92);
  assert.equal(gen.roads.length, 1);
  assert.equal(gen.roads[0].length, 5); // outer ring + 4 island holes
  assert.equal(gen.facilities.length, 15);
  assert.equal(gen.roadLabels.length, 6);

  const plots = core.buildPlots(gen, { ratePerSqft: 500 }, {});
  assert.equal(plots.filter((p) => p.zone === 'Small').length, 15);
  assert.equal(plots.filter((p) => p.zone === 'Medium').length, 26);
  assert.equal(plots.filter((p) => p.zone === 'Premium').length, 51);
});

test('concept mode keeps all 92 plots inside parcel and non-overlapping', () => {
  const gen = layout.generate(CORNERS, { mode: 'concept' });
  const ring = geo.cornersRing(CORNERS);
  const inside = (pt) => {
    let c = false;
    for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  for (const p of gen.plots) {
    assert.ok(inside(geo.centroid(p.ring)), `Plot ${p.id} centroid outside parcel`);
    for (const v of p.ring.slice(0, 4)) {
      // Allow vertices lying directly on the boundary edge (7-decimal CSV rounding is < 1 cm)
      const c = geo.centroid(p.ring);
      const nudged = [v[0] + (c[0] - v[0]) * 5e-3, v[1] + (c[1] - v[1]) * 5e-3];
      assert.ok(inside(nudged), `Plot ${p.id} vertex outside parcel`);
    }
  }
  const pr = geo.projector(CORNERS.A.lng, CORNERS.A.lat);
  const quads = gen.plots.map((p) => ({ id: p.id, pts: p.ring.slice(0, 4).map(pr.toM), box: geo.bbox(p.ring.slice(0, 4).map(pr.toM)) }));
  const clip = (subject, a, b) => {
    const ins = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0;
    const cut = (p, q) => {
      const d1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      const d2 = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
      const t = d1 / (d1 - d2);
      return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
    };
    const out = [];
    for (let i = 0; i < subject.length; i++) {
      const cur = subject[i];
      const prev = subject[(i + subject.length - 1) % subject.length];
      if (ins(cur)) { if (!ins(prev)) out.push(cut(prev, cur)); out.push(cur); } else if (ins(prev)) out.push(cut(prev, cur));
    }
    return out;
  };
  const orient = (pts) => { let s2 = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s2 += p[0] * q[1] - q[0] * p[1]; }); return s2 >= 0 ? pts : pts.slice().reverse(); };
  const area = (pts) => { let s2 = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s2 += p[0] * q[1] - q[0] * p[1]; }); return Math.abs(s2) / 2; };
  for (let i = 0; i < quads.length; i++) {
    for (let j = i + 1; j < quads.length; j++) {
      const a = quads[i].box, b = quads[j].box;
      if (a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]) continue;
      let poly = orient(quads[i].pts);
      const clipper = orient(quads[j].pts);
      for (let k = 0; k < clipper.length && poly.length; k++) poly = clip(poly, clipper[k], clipper[(k + 1) % clipper.length]);
      assert.ok(poly.length < 3 || area(poly) < 0.05, `${quads[i].id} overlaps ${quads[j].id}`);
    }
  }
});

test('GeoJSON export in concept mode includes 92 plots, multi-ring road, 15 facilities, and boundary', () => {
  const gen = layout.generate(CORNERS, { mode: 'concept' });
  const plots = core.buildPlots(gen, { ratePerSqft: 500 }, {});
  const fc = core.toGeoJSON(gen, plots, CORNERS, 'PlotMap 360');
  assert.equal(fc.features.filter((f) => f.properties.plot_number).length, 92);
  const road = fc.features.find((f) => f.properties.kind === 'road');
  assert.equal(road.geometry.coordinates.length, 5);
  assert.equal(fc.features.filter((f) => !f.properties.plot_number && f.properties.kind !== 'road' && f.properties.kind !== 'boundary').length, 15);
  assert.equal(fc.features.filter((f) => f.properties.kind === 'boundary').length, 1);
});

test('master V2 mode loads 107 plots, 9 roads, and 18 facilities without replacing V1', () => {
  const v1 = layout.generate(CORNERS, { mode: 'concept' });
  const v2 = layout.generate(CORNERS, { mode: 'master' });
  assert.equal(v1.plots.length, 92);
  assert.equal(v2.plots.length, 107);
  assert.equal(v2.plots[0].id, 'P-001');
  assert.equal(v2.plots[106].id, 'P-107');
  assert.equal(new Set(v2.plots.map((p) => p.id)).size, 107);
  assert.equal(v2.roads.length, 9);
  assert.equal(v2.facilities.length, 18);

  const plots = core.buildPlots(v2, { ratePerSqft: 500 }, {});
  assert.equal(plots.filter((p) => p.block === 'Small').length, 28);
  assert.equal(plots.filter((p) => p.block === 'Medium').length, 27);
  assert.equal(plots.filter((p) => p.block === 'Premium').length, 52);
  assert.equal(plots.filter((p) => p.zone === 'Park-Facing').length, 16);

  // Side-facing plot P-018 (facing East onto R_ST_E1) measures 25 x 36 ft and faces E-ish
  const p18 = plots.find((p) => p.id === 'P-018');
  assert.ok(Math.abs(p18.widthFt - 25) < 0.5, `width ${p18.widthFt}`);
  assert.ok(Math.abs(p18.depthFt - 36) < 0.5, `depth ${p18.depthFt}`);
  assert.ok(['E', 'NE', 'SE'].includes(p18.facing), `facing ${p18.facing}`);

  const fc = core.toGeoJSON(v2, plots, CORNERS, 'PlotMap 360 V2');
  assert.equal(fc.features.filter((f) => f.properties.plot_number).length, 107);
  assert.equal(fc.features.filter((f) => f.properties.kind === 'road').length, 9);
});

test('master V2 mode keeps all 107 plots inside parcel and non-overlapping', () => {
  const gen = layout.generate(CORNERS, { mode: 'master' });
  const ring = geo.cornersRing(CORNERS);
  const inside = (pt) => {
    let c = false;
    for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  for (const p of gen.plots) {
    assert.ok(inside(geo.centroid(p.ring)), `Plot ${p.id} centroid outside parcel`);
    for (const v of p.ring.slice(0, 4)) {
      const c = geo.centroid(p.ring);
      const nudged = [v[0] + (c[0] - v[0]) * 5e-3, v[1] + (c[1] - v[1]) * 5e-3];
      assert.ok(inside(nudged), `Plot ${p.id} vertex outside parcel`);
    }
  }
  const pr = geo.projector(CORNERS.A.lng, CORNERS.A.lat);
  const quads = gen.plots.map((p) => ({ id: p.id, pts: p.ring.slice(0, 4).map(pr.toM), box: geo.bbox(p.ring.slice(0, 4).map(pr.toM)) }));
  const clip = (subject, a, b) => {
    const ins = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0;
    const cut = (p, q) => {
      const d1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      const d2 = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
      const t = d1 / (d1 - d2);
      return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
    };
    const out = [];
    for (let i = 0; i < subject.length; i++) {
      const cur = subject[i];
      const prev = subject[(i + subject.length - 1) % subject.length];
      if (ins(cur)) { if (!ins(prev)) out.push(cut(prev, cur)); out.push(cur); } else if (ins(prev)) out.push(cut(prev, cur));
    }
    return out;
  };
  const orient = (pts) => { let s2 = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s2 += p[0] * q[1] - q[0] * p[1]; }); return s2 >= 0 ? pts : pts.slice().reverse(); };
  const area = (pts) => { let s2 = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s2 += p[0] * q[1] - q[0] * p[1]; }); return Math.abs(s2) / 2; };
  for (let i = 0; i < quads.length; i++) {
    for (let j = i + 1; j < quads.length; j++) {
      const a = quads[i].box, b = quads[j].box;
      if (a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]) continue;
      let poly = orient(quads[i].pts);
      const clipper = orient(quads[j].pts);
      for (let k = 0; k < clipper.length && poly.length; k++) poly = clip(poly, clipper[k], clipper[(k + 1) % clipper.length]);
      assert.ok(poly.length < 3 || area(poly) < 0.05, `${quads[i].id} overlaps ${quads[j].id}`);
    }
  }
});
