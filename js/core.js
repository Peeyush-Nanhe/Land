/* PlotMap 360 data core: plot measurement, status/price rules, CSV and GeoJSON. Pure functions. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./geo.js'));
  else {
    root.PM360 = root.PM360 || {};
    root.PM360.core = factory(root.PM360.geo);
  }
})(typeof self !== 'undefined' ? self : this, function (geo) {
  'use strict';

  const STATUSES = ['available', 'hold', 'reserved', 'sold'];
  const STATUS_LABEL = { available: 'Available', hold: 'On hold', reserved: 'Reserved', sold: 'Sold' };
  /** Status names used by the PlotView platform; 'reserved' there is 'booked'. */
  const PLOTVIEW_STATUS = { available: 'available', hold: 'hold', reserved: 'booked', sold: 'sold' };
  const DEFAULT_PATTERN = ['available', 'available', 'available', 'hold', 'available', 'sold', 'available', 'available', 'reserved', 'available', 'available', 'sold', 'available', 'hold', 'available', 'reserved'];
  const FACINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

  const defaultStatus = (index, row) => DEFAULT_PATTERN[(index + row) % DEFAULT_PATTERN.length];

  const FRONT_EDGE = { top: 0, right: 1, bottom: 2, left: 3 };

  /**
   * Turns generated plots into display plots: measured area and size, facing from the road-facing edge,
   * default status and price, then saved overrides on top. Dimensions are measured, never assumed.
   */
  function buildPlots(gen, settings, overrides) {
    const rate = Number(settings && settings.ratePerSqft) || 0;
    const ov = overrides || {};
    return gen.plots.map((p) => {
      const areaM2 = geo.areaM2(p.ring);
      const edges = geo.edgeLengthsM(p.ring);
      const frontEdge = FRONT_EDGE[p.front] ?? 2;
      const sideFront = frontEdge === 1 || frontEdge === 3;
      const widthM = sideFront ? (edges[1] + edges[3]) / 2 : (edges[0] + edges[2]) / 2;
      const depthM = sideFront ? (edges[0] + edges[2]) / 2 : (edges[1] + edges[3]) / 2;
      const facing = geo.compass8(geo.outwardBearing(p.ring, frontEdge));
      const areaSqft = areaM2 * geo.SQFT_PER_M2;
      const o = ov[p.id] || {};
      return {
        id: p.id, row: p.row, col: p.col, index: p.index, front: p.front, frontEdge, ring: p.ring, edges,
        areaM2, areaSqft, widthM, depthM, widthFt: widthM * geo.FT_PER_M, depthFt: depthM * geo.FT_PER_M,
        block: p.block,
        frontRoad: p.frontRoad || '', adjacentRoads: p.adjacentRoads || '', plotType: p.plotType || '', parkFacing: !!p.parkFacing, frontageSpec: p.frontageSpec || '',
        zone: typeof o.zone === 'string' && o.zone ? o.zone : p.zone || p.block,
        facing: FACINGS.includes(o.facing) ? o.facing : facing,
        status: STATUSES.includes(o.status) ? o.status : defaultStatus(p.index, p.row),
        price: o.price === null ? null : Number.isFinite(o.price) && o.price >= 0 ? o.price : rate > 0 ? Math.round((areaSqft * rate) / 1000) * 1000 : null,
        notes: typeof o.notes === 'string' ? o.notes : '',
        edited: Object.keys(o).length > 0,
      };
    });
  }

  function summarise(plots) {
    const byStatus = { available: 0, hold: 0, reserved: 0, sold: 0 };
    let saleable = 0;
    for (const p of plots) {
      byStatus[p.status]++;
      saleable += p.areaM2;
    }
    return { count: plots.length, byStatus, saleableM2: saleable };
  }

  // ---------------------------------------------------------------- CSV
  const CSV_COLUMNS = ['plot_id', 'block', 'zone', 'status', 'area_sqft', 'area_sqm', 'width_ft', 'depth_ft', 'facing', 'price_inr', 'notes'];

  /** Quotes a CSV field and neutralises spreadsheet formulas (=, +, -, @ at the start of text). */
  function csvField(v) {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(plots) {
    const rows = [CSV_COLUMNS.join(',')];
    for (const p of plots) {
      rows.push([
        p.id, p.block, p.zone, p.status, Math.round(p.areaSqft), Math.round(p.areaM2 * 10) / 10,
        p.widthFt.toFixed(1), p.depthFt.toFixed(1), p.facing, p.price === null ? '' : p.price, p.notes,
      ].map(csvField).join(','));
    }
    return rows.join('\n') + '\n';
  }

  /** RFC 4180 style parser: quoted fields, doubled quotes, CRLF or LF, optional BOM. */
  function parseCsv(text) {
    const src = String(text).replace(/^﻿/, '');
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
        } else field += ch;
      } else if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else field += ch;
    }
    if (field !== '' || row.length) { row.push(field); if (row.length > 1 || row[0] !== '') rows.push(row); }
    return rows;
  }

  /**
   * Reads status, price, zone, facing and notes from a CSV. Rows are matched by plot_id; derived
   * columns (area, size) are ignored. Returns validated overrides plus a per-row error report.
   */
  function csvToOverrides(text, plots) {
    const rows = parseCsv(text);
    const result = { overrides: {}, errors: [], matched: 0, unknown: 0 };
    if (rows.length < 2) { result.errors.push({ row: 1, message: 'The file needs a header row and at least one plot' }); return result; }
    const header = rows[0].map((h) => h.trim().toLowerCase());
    const idx = (name) => header.indexOf(name);
    if (idx('plot_id') < 0) { result.errors.push({ row: 1, message: 'Missing the plot_id column' }); return result; }
    const known = new Set(plots.map((p) => p.id));
    const seen = new Set();
    for (let r = 1; r < rows.length; r++) {
      const cells = rows[r];
      const get = (name) => (idx(name) >= 0 && cells[idx(name)] !== undefined ? cells[idx(name)].trim() : '');
      const id = get('plot_id');
      const rowNo = r + 1;
      if (!id) { result.errors.push({ row: rowNo, message: 'plot_id is empty' }); continue; }
      if (seen.has(id)) { result.errors.push({ row: rowNo, message: `Duplicate plot_id ${id}` }); continue; }
      seen.add(id);
      if (!known.has(id)) { result.unknown++; continue; }
      const o = {};
      const status = get('status').toLowerCase();
      if (status) { if (!STATUSES.includes(status)) { result.errors.push({ row: rowNo, message: `${id}: invalid status "${status}"` }); continue; } o.status = status; }
      if (idx('price_inr') >= 0) {
        const raw = get('price_inr').replace(/[,₹\s]/g, '');
        if (raw === '') o.price = null;
        else { const n = Number(raw); if (!Number.isFinite(n) || n < 0) { result.errors.push({ row: rowNo, message: `${id}: invalid price "${get('price_inr')}"` }); continue; } o.price = Math.round(n); }
      }
      const facing = get('facing').toUpperCase();
      if (facing) { if (!FACINGS.includes(facing)) { result.errors.push({ row: rowNo, message: `${id}: invalid facing "${facing}"` }); continue; } o.facing = facing; }
      const zone = get('zone');
      if (zone) { if (zone.length > 40) { result.errors.push({ row: rowNo, message: `${id}: zone is longer than 40 characters` }); continue; } o.zone = zone; }
      if (idx('notes') >= 0) o.notes = get('notes').replace(/^'/, '').slice(0, 500);
      result.overrides[id] = o;
      result.matched++;
    }
    return result;
  }

  // ---------------------------------------------------------------- GeoJSON (PlotView-compatible)
  /**
   * FeatureCollection with plots (plot_number, status, price_inr, area, facing, zone), roads and the boundary.
   * The PlotView layout importer accepts this shape directly. Coordinates are WGS84 longitude/latitude, so create
   * the PlotView layout with coordinate system EPSG:4326. No extra top-level members: PlotView rejects unknown fields.
   */
  function toGeoJSON(gen, plots, corners, projectName) {
    const features = plots.map((p) => ({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [p.ring] },
      properties: {
        plot_number: p.id, status: PLOTVIEW_STATUS[p.status], area_value: Math.round(p.areaSqft), area_unit: 'sqft',
        ...(p.price !== null ? { price_inr: p.price } : {}), facing: p.facing, zone: p.zone, description: p.notes || undefined,
      },
    }));
    gen.roads.forEach((r, i) => {
      const coords = Array.isArray(r[0][0]) ? r : [r];
      features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: coords }, properties: { kind: 'road', name: `Road ${i + 1}` } });
    });
    (gen.facilities || []).forEach((f) => {
      features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [f.ring] }, properties: { kind: f.kind || 'facility', name: f.name || undefined } });
    });
    features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [geo.cornersRing(corners)] }, properties: { kind: 'boundary', name: projectName || 'Parcel boundary' } });
    return { type: 'FeatureCollection', features };
  }

  return { STATUSES, STATUS_LABEL, PLOTVIEW_STATUS, FACINGS, DEFAULT_PATTERN, defaultStatus, buildPlots, summarise, CSV_COLUMNS, csvField, toCsv, parseCsv, csvToOverrides, toGeoJSON };
});
