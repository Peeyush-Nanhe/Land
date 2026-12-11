/* PlotMap 360 application: state, persistence, UI wiring. Depends on geo.js, layout.js, core.js and a map engine. */
(function () {
  'use strict';
  const PM = window.PM360;
  const { geo, layout, core } = PM;
  const CFG = window.PLOTMAP_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'plotmap360:v3:' + (CFG.projectId || 'default');
  const GKEY = 'plotmap360:googleKey';
  const THEMES = {
    default: {
      accent: CFG.brandColor || '#7fd0a4',
      roadColor: '#2b312d',
      subtitle: CFG.tagline || 'Residential township · 92 plots',
      status: { available: '#4fb984', hold: '#e0b04a', reserved: '#a07be0', sold: '#d6615a' },
      zone: { Small: '#e6c875', Medium: '#e59652', Premium: '#9f82db' },
      zoneLabel: { Small: 'Small · 25×36 ft', Medium: 'Medium · 25×40 ft', Premium: 'Premium · 25×50 ft' },
      darkTextZones: ['Small'],
      spaces: [['#4ea865', 'Open space / Garden'], ['#7ab382', 'Temple + Landscape'], ['#d97c78', 'Clubhouse'], ['#568cb8', 'Shops · Parking · Utilities']],
    },
    master: {
      accent: '#5eb0f7',
      roadColor: '#3d444d',
      subtitle: 'Master layout plan · 107 plots',
      status: { available: '#14b8a6', hold: '#f59e0b', reserved: '#6366f1', sold: '#f43f5e' },
      zone: { Small: '#f5dc88', Medium: '#8fd7df', Premium: '#9cc3f5', 'Park-Facing': '#65b7f3' },
      zoneLabel: { Small: 'Small · 25×36 ft', Medium: 'Medium · 25×40 ft', Premium: 'Premium · 25×50 ft', 'Park-Facing': 'Park-Facing Prem.' },
      darkTextZones: ['Small', 'Medium', 'Premium', 'Park-Facing'],
      spaces: [['#68c977', 'Central Park / Garden (RG)'], ['#c084fc', 'Community Hall / Clubhouse'], ['#f0a35e', 'Temple (Mandir)'], ['#ec828a', 'Commercial Plaza'], ['#6fd3e6', 'STP · Water · Utilities'], ['#78c97a', 'RWH · Greenways']],
    },
  };
  const ZONE_COLORS = ['#4fb984', '#e0b04a', '#c98bb9', '#d6615a', '#9aa0e8', '#4cc3d9', '#e58f5a', '#9bbf5a'];
  const theme = () => (S.layoutOpts.mode === 'master' ? THEMES.master : THEMES.default);
  const statusColor = (s) => theme().status[s];
  const NEUTRAL = '#d7cfb6';
  const MODES = ['status', 'zones', 'none'];
  const UNITS = ['sqft', 'sqm', 'sqyd'];
  const clone = (o) => JSON.parse(JSON.stringify(o));

  const S = {
    corners: clone(CFG.corners), layoutOpts: layout.normalise(CFG.layout), rate: Number.isFinite(CFG.ratePerSqft) ? CFG.ratePerSqft : 500,
    overrides: {}, gallery: [], colorMode: 'status', units: 'sqft', basemap: 'imagery', labels: true, roads: true,
    filters: { statuses: new Set(core.STATUSES), q: '', min: null, max: null, facing: '' },
    selectedId: null, manage: false, threeD: false, gen: null, plots: [], byId: new Map(), zones: [], engine: null,
  };

  // ------------------------------------------------------------------ helpers
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'value') e.value = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return e;
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const safeGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const safeSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } };
  const safeUrl = (u) => { try { const x = new URL(String(u), location.href); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null; } catch (e) { return null; } };
  const openExternal = (url) => window.open(url, '_blank', 'noopener,noreferrer');
  const fmtN = (n) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n);

  let toastTimer = null;
  function toast(msg, ms) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms || 3200);
  }

  let modalOpener = null;
  function openModal(nodes, opener) {
    modalOpener = opener || document.activeElement;
    const card = $('modalCard');
    card.replaceChildren(...nodes);
    $('modal').hidden = false;
    const first = card.querySelector('button, input, a[href]');
    if (first) first.focus();
  }
  function closeModal() {
    if ($('modal').hidden) return false;
    $('modal').hidden = true;
    $('modalCard').replaceChildren();
    if (modalOpener && modalOpener.focus) modalOpener.focus();
    return true;
  }
  function confirmDialog(title, text, okLabel) {
    return new Promise((resolve) => {
      const done = (v) => { $('modal').hidden = true; $('modalCard').replaceChildren(); resolve(v); };
      openModal([
        h('h2', { text: title }), h('p', { class: 'muted', text }),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: () => done(true) }, okLabel || 'Confirm'), h('button', { type: 'button', class: 'btn', onclick: () => done(false) }, 'Cancel')),
      ]);
    });
  }
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ------------------------------------------------------------------ persistence
  function sanitizeOverrides(o) {
    const out = {};
    for (const [id, v] of Object.entries(o || {})) {
      if (typeof id !== 'string' || id.length > 20 || !v || typeof v !== 'object') continue;
      const c = {};
      if (core.STATUSES.includes(v.status)) c.status = v.status;
      if (v.price === null || (Number.isFinite(v.price) && v.price >= 0)) c.price = v.price;
      if (typeof v.zone === 'string' && v.zone) c.zone = v.zone.slice(0, 40);
      if (typeof v.notes === 'string') c.notes = v.notes.slice(0, 500);
      if (core.FACINGS.includes(v.facing)) c.facing = v.facing;
      if (Object.keys(c).length) out[id] = c;
    }
    return out;
  }

  function loadSaved() {
    let s = null;
    try { s = JSON.parse(safeGet(STORE_KEY) || 'null'); } catch (e) { s = null; }
    if (!s || typeof s !== 'object') return;
    if (s.corners && !geo.validateCorners(s.corners)) S.corners = s.corners;
    if (s.layoutOpts) S.layoutOpts = layout.normalise(s.layoutOpts);
    if (Number.isFinite(s.rate) && s.rate >= 0) S.rate = s.rate;
    S.overrides = sanitizeOverrides(s.overrides);
    if (Array.isArray(s.gallery)) S.gallery = s.gallery.filter((g) => g && safeUrl(g.url)).map((g) => ({ url: safeUrl(g.url), caption: String(g.caption || '').slice(0, 120) })).slice(0, 40);
    if (MODES.includes(s.colorMode)) S.colorMode = s.colorMode;
    if (UNITS.includes(s.units)) S.units = s.units;
    if (s.basemap === 'streets' || s.basemap === 'imagery') S.basemap = s.basemap;
    if (typeof s.labels === 'boolean') S.labels = s.labels;
    if (typeof s.roads === 'boolean') S.roads = s.roads;
  }

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      safeSet(STORE_KEY, JSON.stringify({ corners: S.corners, layoutOpts: S.layoutOpts, rate: S.rate, overrides: S.overrides, gallery: S.gallery, colorMode: S.colorMode, units: S.units, basemap: S.basemap, labels: S.labels, roads: S.roads }));
    }, 150);
  }

  // ------------------------------------------------------------------ data to map
  const boundaryFC = () => ({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [geo.cornersRing(S.corners)] } }] });
  const roadsFC = () => ({ type: 'FeatureCollection', features: S.gen.roads.map((r) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: Array.isArray(r[0][0]) ? r : [r] } })) });
  const roadLabelsFC = () => ({ type: 'FeatureCollection', features: (S.gen.roadLabels || []).map((l) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: l.coords }, properties: { text: l.text, angle: l.angle || 0 } })) });
  const facilitiesFC = () => ({ type: 'FeatureCollection', features: (S.gen.facilities || []).map((f) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [f.ring] }, properties: { id: f.id, name: f.name, kind: f.kind, color: f.color, height: f.height || 0.4 } })) });
  const facilityLabelsFC = () => ({ type: 'FeatureCollection', features: (S.gen.facilities || []).filter((f) => f.name && f.id !== 'temple-sanctum').map((f) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: geo.centroid(f.ring) }, properties: { name: f.name, kind: f.kind } })) });
  const zoneColor = (z) => theme().zone[z] || ZONE_COLORS[Math.max(0, S.zones.indexOf(z)) % ZONE_COLORS.length];
  const colorFor = (p) => (S.colorMode === 'status' ? statusColor(p.status) : S.colorMode === 'zones' ? zoneColor(p.zone) : NEUTRAL);

  function matches(p) {
    const f = S.filters;
    if (!f.statuses.has(p.status)) return false;
    if (f.q && !p.id.toLowerCase().includes(f.q.toLowerCase())) return false;
    if (f.min !== null && (p.price === null || p.price < f.min)) return false;
    if (f.max !== null && (p.price === null || p.price > f.max)) return false;
    if (f.facing && p.facing !== f.facing) return false;
    return true;
  }
  const filtersActive = () => S.filters.statuses.size < core.STATUSES.length || !!S.filters.q || S.filters.min !== null || S.filters.max !== null || !!S.filters.facing;

  function plotsFC() {
    const t = theme();
    return {
      type: 'FeatureCollection',
      features: S.plots.map((p) => {
        const darkText = S.colorMode === 'none' || (S.colorMode === 'zones' && t.darkTextZones.includes(p.zone));
        return {
          type: 'Feature', geometry: { type: 'Polygon', coordinates: [p.ring] },
          properties: {
            id: p.id, label: p.id, color: colorFor(p), dim: matches(p) ? 0 : 1, height: p.id === S.selectedId ? 6 : matches(p) ? 1.5 : 0.3,
            rot: geo.labelAngle(p.ring[0], p.ring[1]),
            tc: darkText ? '#1d211e' : '#ffffff',
            th: darkText ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.7)',
          },
        };
      }),
    };
  }

  const FACING_NAME = { N: 'North', NE: 'North-East', E: 'East', SE: 'South-East', S: 'South', SW: 'South-West', W: 'West', NW: 'North-West' };
  const fmtSqm = (m2) => `${m2.toFixed(2)} m²`;

  /**
   * Selected-plot overlay: white corner ticks, an edge length just outside each edge, and a centre label with
   * the plot number, area in two units and facing, all rotated to follow the plot.
   */
  function selectionFC() {
    const p = S.byId.get(S.selectedId);
    if (!p) return { type: 'FeatureCollection', features: [] };
    const c = geo.centroid(p.ring);
    const pr = geo.projector(c[0], c[1]);
    const pts = p.ring.slice(0, 4).map(pr.toM);
    const unit = S.units === 'sqm' ? 'sqm' : 'ft';
    const unitLen = (v) => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
    const features = [];
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 4];
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let n = unitLen([b[1] - a[1], -(b[0] - a[0])]);
      if (mid[0] * n[0] + mid[1] * n[1] < 0) n = [-n[0], -n[1]];
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: pr.toLL([mid[0] + n[0] * 1.3, mid[1] + n[1] * 1.3]) }, properties: { kind: 'edge', text: geo.fmtLen(p.edges[i], unit), angle: geo.labelAngle(p.ring[i], p.ring[i + 1]) } });
      // tick marks: each corner is crossed by the extension of both edges that meet there
      const v = pts[i];
      for (const other of [pts[(i + 3) % 4], pts[(i + 1) % 4]]) {
        const d = unitLen([v[0] - other[0], v[1] - other[1]]);
        features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [pr.toLL([v[0] - d[0] * 0.7, v[1] - d[1] * 0.7]), pr.toLL([v[0] + d[0] * 1.5, v[1] + d[1] * 1.5])] }, properties: { kind: 'tick' } });
      }
    }
    const a1 = S.units === 'sqm' ? fmtSqm(p.areaM2) : geo.fmtArea(p.areaM2, S.units);
    const a2 = S.units === 'sqm' ? geo.fmtArea(p.areaM2, 'sqft') : fmtSqm(p.areaM2);
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { kind: 'center', id: p.id, a1, a2, facing: FACING_NAME[p.facing] || p.facing, text: `${p.id} · ${a1}`, angle: geo.labelAngle(p.ring[0], p.ring[1]) } });
    return { type: 'FeatureCollection', features };
  }

  function entranceInfo() {
    if (S.layoutOpts.mode === 'master' && PM.townshipV2) {
      const e = PM.townshipV2.ENTRANCE;
      return { point: [e.lng, e.lat], label: e.label };
    }
    const e = CFG.entrance;
    if (e && Number.isFinite(e.lat) && Number.isFinite(e.lng)) return { point: [e.lng, e.lat], label: e.label || 'Entrance' };
    return { point: geo.quadPoint(S.corners, 1, 0.5), label: 'Entrance' };
  }
  const entrancePoint = () => entranceInfo().point;

  function applyTheme() {
    const t = theme();
    if (/^#[0-9a-f]{6}$/i.test(t.accent)) document.documentElement.style.setProperty('--accent', t.accent);
    $('brandSub').textContent = t.subtitle;
    if ($('btnVer1')) $('btnVer1').setAttribute('aria-pressed', String(S.layoutOpts.mode === 'concept'));
    if ($('btnVer2')) $('btnVer2').setAttribute('aria-pressed', String(S.layoutOpts.mode === 'master'));
    if (S.engine && S.engine.setTheme) S.engine.setTheme(t);
  }

  function rebuild() {
    S.gen = layout.generate(S.corners, S.layoutOpts);
    S.plots = core.buildPlots(S.gen, { ratePerSqft: S.rate }, S.overrides);
    S.byId = new Map(S.plots.map((p) => [p.id, p]));
    S.zones = Array.from(new Set(S.plots.map((p) => p.zone)));
    if (S.selectedId && !S.byId.has(S.selectedId)) S.selectedId = null;
    applyTheme();
    if (S.engine) {
      const ent = entranceInfo();
      S.engine.setBoundary(boundaryFC());
      S.engine.setRoads(roadsFC());
      if (S.engine.setRoadLabels) S.engine.setRoadLabels(roadLabelsFC());
      if (S.engine.setFacilities) S.engine.setFacilities(facilitiesFC(), facilityLabelsFC());
      S.engine.setEntrance(ent.point, ent.label);
    }
    repaint();
  }

  function repaint() {
    if (S.engine) {
      S.engine.setPlots(plotsFC());
      S.engine.setSelection(S.selectedId, selectionFC());
    }
    renderLegend();
    renderStatusChips();
    if (!$('searchPanel').hidden) renderResults();
    renderDetail();
    updateWa();
    updateHash();
  }

  function fit(animate) {
    const mobile = window.innerWidth <= 900;
    S.engine.fitBounds(geo.bbox(geo.cornersRing(S.corners)), {
      padding: mobile ? { top: 90, bottom: 270, left: 20, right: 70 } : { top: 80, bottom: 190, left: 60, right: 110 }, maxZoom: 19, animate,
    });
  }

  // ------------------------------------------------------------------ rendering
  function renderLegend() {
    const box = $('legend');
    box.replaceChildren();
    if (S.colorMode === 'none') { box.hidden = true; return; }
    box.hidden = false;
    box.classList.toggle('compact', !!S.selectedId);
    const t = theme();
    const sum = core.summarise(S.plots);
    box.append(h('h3', { text: S.colorMode === 'status' ? `Status · ${sum.count} plots` : `Zones · ${sum.count} plots` }));
    if (S.colorMode === 'status') {
      for (const s of core.STATUSES) box.append(h('div', { class: 'row' }, h('i', { class: 'dot', style: `background:${statusColor(s)}` }), core.STATUS_LABEL[s], h('span', { class: 'n', text: sum.byStatus[s] })));
    } else {
      for (const z of S.zones) box.append(h('div', { class: 'row' }, h('i', { class: 'dot', style: `background:${zoneColor(z)}` }), t.zoneLabel[z] || z, h('span', { class: 'n', text: S.plots.filter((p) => p.zone === z).length })));
    }
    if (!S.selectedId && S.gen && S.gen.facilities && S.gen.facilities.length) {
      box.append(
        h('h3', { style: 'margin-top:6px', text: S.layoutOpts.mode === 'master' ? 'Master plan spaces' : 'Township spaces' }),
        ...t.spaces.map(([col, label]) => h('div', { class: 'row' }, h('i', { class: 'dot', style: `background:${col}` }), label)),
      );
    }
  }

  function renderStatusChips() {
    const box = $('statusChips');
    box.replaceChildren(...core.STATUSES.map((s) => {
      const on = S.filters.statuses.has(s);
      return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(on), onclick: () => {
        if (S.filters.statuses.has(s)) S.filters.statuses.delete(s); else S.filters.statuses.add(s);
        repaint();
      } }, h('i', { class: 'dot', style: `background:${statusColor(s)}` }), core.STATUS_LABEL[s]);
    }));
  }

  function renderResults() {
    const list = S.plots.filter(matches);
    $('resultMeta').textContent = filtersActive() ? `${list.length} of ${S.plots.length} plots match` : `${S.plots.length} plots`;
    const frag = list.slice(0, 400).map((p) => h('li', {}, h('button', { type: 'button', 'aria-current': p.id === S.selectedId ? 'true' : null, onclick: () => { selectPlot(p.id, { fly: true }); if (window.innerWidth <= 900) closePanel('searchPanel'); } },
      h('span', { class: 'dot', style: `background:${statusColor(p.status)}` }),
      h('span', {}, h('b', { text: p.id }), ' ', h('span', { class: 'muted', text: `${geo.fmtArea(p.areaM2, S.units)} · ${p.facing}` })),
      h('span', { class: 'muted', text: geo.fmtINR(p.price) }))));
    if (list.length === 0) frag.push(h('li', { class: 'muted', style: 'padding:8px', text: 'No plots match these filters.' }));
    $('results').replaceChildren(...frag);
  }

  const fact = (label, value) => h('div', { class: 'fact' }, h('small', { text: label }), h('b', { text: value }));

  function renderDetail() {
    const box = $('detail');
    const p = S.byId.get(S.selectedId);
    if (!p) { box.hidden = true; box.replaceChildren(); return; }
    box.hidden = false;
    const perSqft = p.price !== null && p.areaSqft > 0 ? `${geo.fmtINR(Math.round(p.price / p.areaSqft))} per sq ft` : 'Indicative price';
    const sizeText = p.frontageSpec ? `${p.frontageSpec} ft` : `${p.widthFt.toFixed(0)} × ${p.depthFt.toFixed(0)} ft`;
    const facts = [fact('Area', geo.fmtArea(p.areaM2, S.units)), fact('Size', sizeText), fact('Facing', p.facing), fact('Zone', p.zone)];
    if (p.adjacentRoads || p.frontRoad) facts.push(fact('Road access', p.adjacentRoads || p.frontRoad));
    if (p.plotType) facts.push(fact('Type', p.parkFacing ? `${p.plotType} · Park-facing` : p.plotType));
    const kids = [
      h('div', { class: 'detail-head' }, h('h2', { text: 'Plot ' + p.id }), h('span', { class: 'badge st-' + p.status, text: core.STATUS_LABEL[p.status] }),
        h('button', { type: 'button', class: 'x', 'aria-label': 'Close plot details', onclick: () => selectPlot(null) }, '×')),
      h('div', { class: 'facts' }, facts),
      h('div', { class: 'price', text: geo.fmtINR(p.price) }), h('div', { class: 'price-sub', text: perSqft }),
    ];
    if (p.notes) kids.push(h('p', { class: 'note', text: p.notes }));
    kids.push(h('div', { class: 'actions' },
      h('button', { type: 'button', class: p.status === 'available' ? 'btn primary' : 'btn', onclick: () => whatsapp(p) }, 'Enquire on WhatsApp'),
      h('button', { type: 'button', class: 'btn', onclick: () => copyDetails(p) }, 'Copy'),
      h('button', { type: 'button', class: 'btn', onclick: () => share(p) }, 'Share')));
    kids.push(h('p', { class: 'note', text: 'Size and area are measured from the drawn polygon. Price and status are indicative.' }));
    if (S.manage) kids.push(editorFor(p));
    box.replaceChildren(...kids);
  }

  function setOverride(id, patch) {
    const next = Object.assign({}, S.overrides[id], patch);
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    if (Object.keys(next).length) S.overrides[id] = next; else delete S.overrides[id];
    save();
    rebuild();
  }

  function editorFor(p) {
    const status = h('div', { class: 'seg', role: 'group', 'aria-label': 'Status' }, core.STATUSES.map((s) => h('button', { type: 'button', 'aria-pressed': String(p.status === s), onclick: () => setOverride(p.id, { status: s }) }, core.STATUS_LABEL[s])));
    const price = h('input', { type: 'number', min: '0', step: '1000', value: p.price === null ? '' : String(p.price), 'aria-label': 'Price in rupees', placeholder: 'On request' });
    price.addEventListener('change', () => {
      const raw = price.value.trim();
      if (raw === '') return setOverride(p.id, { price: null });
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) { toast('Enter a price of 0 or more'); price.value = p.price === null ? '' : String(p.price); return; }
      setOverride(p.id, { price: Math.round(n) });
    });
    const zone = h('input', { type: 'text', maxlength: '40', value: p.zone, 'aria-label': 'Zone' });
    zone.addEventListener('change', () => setOverride(p.id, { zone: zone.value.trim() || undefined }));
    const notes = h('textarea', { maxlength: '500', 'aria-label': 'Notes', placeholder: 'Notes shown on the plot card' });
    notes.value = p.notes;
    notes.addEventListener('change', () => setOverride(p.id, { notes: notes.value.trim() || undefined }));
    return h('div', { class: 'editor' }, h('small', { class: 'muted', text: 'EDIT THIS PLOT (saved in this browser)' }), status,
      h('div', { class: 'grid2' }, h('label', {}, 'Price (₹)', price), h('label', {}, 'Zone', zone)), h('label', {}, 'Notes', notes),
      p.edited ? h('button', { type: 'button', class: 'btn small', onclick: () => { delete S.overrides[p.id]; save(); rebuild(); } }, 'Reset this plot to defaults') : null);
  }

  // ------------------------------------------------------------------ actions
  function selectPlot(id, o) {
    S.selectedId = id && S.byId.has(id) ? id : null;
    repaint();
    if (!S.engine) return;
    const mobile = window.innerWidth <= 900;
    if (S.selectedId) {
      const c = geo.centroid(S.byId.get(S.selectedId).ring);
      if (o && o.fly) S.engine.flyTo(c, 19, mobile ? 300 : 0);
      else if (mobile) S.engine.focus(c, 300);
    } else if (mobile) S.engine.focus(null);
  }

  function updateWa() {
    $('waSub').textContent = S.selectedId ? 'Inquire plot ' + S.selectedId : 'Inquire project';
  }

  function whatsapp(p) {
    const number = String(CFG.whatsappNumber || '').replace(/\D/g, '');
    const text = p
      ? `Hello, I am interested in plot ${p.id} (${geo.fmtArea(p.areaM2, 'sqft')}, ${core.STATUS_LABEL[p.status]}) at ${CFG.name}. Please share details.`
      : `Hello, I would like to know more about ${CFG.name}.`;
    if (!number) toast('No sales number is set (config.js → whatsappNumber). Choose a contact in WhatsApp.', 5000);
    openExternal(`https://wa.me/${number}?text=${encodeURIComponent(text)}`);
  }

  function plotSummary(p) {
    return `${CFG.name} · Plot ${p.id} · ${geo.fmtArea(p.areaM2, 'sqft')} (${p.widthFt.toFixed(0)} × ${p.depthFt.toFixed(0)} ft) · ${p.facing} facing · ${geo.fmtINR(p.price)} · ${core.STATUS_LABEL[p.status]}`;
  }

  async function copyText(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg); } catch (e) { toast(text, 6000); }
  }
  const copyDetails = (p) => copyText(plotSummary(p), 'Plot details copied');

  async function share(p) {
    const url = location.href.split('#')[0] + (p ? '#plot=' + encodeURIComponent(p.id) : '');
    if (navigator.share) {
      try { await navigator.share({ title: CFG.name, text: p ? plotSummary(p) : CFG.name, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    copyText(url, 'Link copied');
  }

  function gps() {
    if (!navigator.geolocation) { toast('Location is not available in this browser'); return; }
    toast('Finding your location…');
    navigator.geolocation.getCurrentPosition((pos) => {
      const here = [pos.coords.longitude, pos.coords.latitude];
      const site = geo.centroid(geo.cornersRing(S.corners));
      const km = geo.distM(here, site) / 1000;
      S.engine.setUser(here);
      const b = geo.bbox([here, site]);
      if (km < 30) S.engine.fitBounds(b, { padding: 90, maxZoom: 18 });
      toast(km < 1 ? `You are ${Math.round(km * 1000)} m from the site` : `You are ${km.toFixed(1)} km from the site`);
    }, (err) => toast(err && err.code === 1 ? 'Location permission was denied' : 'Could not get your location'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  }

  function locate() {
    const p = entrancePoint();
    openExternal(`https://www.google.com/maps/dir/?api=1&destination=${p[1]},${p[0]}`);
  }

  function openInfo() {
    const area = geo.areaM2(geo.cornersRing(S.corners));
    const sum = core.summarise(S.plots);
    const modeLabel = S.layoutOpts.mode === 'master'
      ? 'Master Layout Plan V2 (107 plots · UDCPR RG & Amenities)'
      : S.layoutOpts.mode === 'concept'
        ? 'Township Concept V1 (92 plots · 12 m roads & amenities)'
        : S.layoutOpts.mode === 'fit'
          ? `True plot size (${S.layoutOpts.plotWidthFt} × ${S.layoutOpts.plotDepthFt} ft)`
          : `Original concept grid (${S.layoutOpts.cols} × ${S.layoutOpts.rows})`;
    const rows = [['Parcel area', `${(area / geo.ACRE_M2).toFixed(2)} acres (${fmtN(area * geo.SQFT_PER_M2)} sq ft)`], ['Plots in layout', String(sum.count)], ['Available now', `${sum.byStatus.available} of ${sum.count}`], ['Layout mode', modeLabel]];
    openModal([
      h('div', { class: 'detail-head' }, h('h2', { text: CFG.name }), h('button', { type: 'button', class: 'x', 'aria-label': 'Close', onclick: closeModal }, '×')),
      h('p', { text: CFG.description || '' }),
      h('div', { class: 'facts' }, rows.map(([k, v]) => fact(k, v))),
      h('p', { class: 'note', text: CFG.disclaimer || '' }),
      h('p', { class: 'note', text: 'Imagery: ' + (CFG.imagery.attribution || '') + '. Streets © OpenStreetMap contributors. Map engine: MapLibre GL JS.' }),
    ], $('btnInfo'));
  }

  function openGallery() {
    const items = (CFG.gallery || []).map((g) => ({ url: safeUrl(g.url), caption: String(g.caption || '') })).filter((g) => g.url).concat(S.gallery);
    const big = h('img', { class: 'lightbox', alt: '', hidden: true, referrerpolicy: 'no-referrer' });
    const nodes = [h('div', { class: 'detail-head' }, h('h2', { text: 'Gallery' }), h('button', { type: 'button', class: 'x', 'aria-label': 'Close', onclick: closeModal }, '×')), big];
    if (items.length) {
      nodes.push(h('div', { class: 'gallery' }, items.map((g) => h('img', { src: g.url, alt: g.caption || 'Project photo', loading: 'lazy', referrerpolicy: 'no-referrer', onclick: (e) => { big.src = e.target.src; big.alt = e.target.alt; big.hidden = false; } }))));
    } else nodes.push(h('p', { class: 'muted', text: 'No images yet. Add image links in config.js (gallery) or, in Manage → Data, paste an image URL.' }));
    openModal(nodes, $('btnGallery'));
  }

  function buildSheet() {
    const rows = S.plots.map((p) => `<tr><td>${esc(p.id)}</td><td>${esc(core.STATUS_LABEL[p.status])}</td><td>${esc(p.widthFt.toFixed(0))} × ${esc(p.depthFt.toFixed(0))} ft</td><td>${esc(geo.fmtArea(p.areaM2, 'sqft'))}</td><td>${esc(p.facing)}</td><td>${esc(p.zone)}</td><td>${esc(geo.fmtINR(p.price))}</td></tr>`).join('');
    const sum = core.summarise(S.plots);
    return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${esc(CFG.name)} · Price and availability</title><style>body{font:13px/1.45 system-ui,Arial;margin:28px;color:#16201a}h1{margin:0 0 4px}table{border-collapse:collapse;width:100%;margin-top:14px}th,td{border-bottom:1px solid #d9e0db;padding:5px 8px;text-align:left}th{background:#f1f5f2}.note{color:#566;font-size:11px;margin-top:14px}button{padding:8px 14px;margin:10px 0}@media print{button{display:none}}</style><body><h1>${esc(CFG.name)}</h1><div>${esc(CFG.tagline || '')} · ${sum.count} plots · ${sum.byStatus.available} available · ${new Date().toLocaleDateString('en-IN')}</div><button onclick="print()">Print</button><table><thead><tr><th>Plot</th><th>Status</th><th>Size (measured)</th><th>Area</th><th>Facing</th><th>Zone</th><th>Indicative price</th></tr></thead><tbody>${rows}</tbody></table><p class="note">${esc(CFG.disclaimer || '')}</p></body></html>`;
  }

  function openBrochure() {
    const url = safeUrl(CFG.brochureUrl);
    if (url) { openExternal(url); return; }
    const u = URL.createObjectURL(new Blob([buildSheet()], { type: 'text/html' }));
    window.open(u, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  }

  // ------------------------------------------------------------------ panels and toggles
  const PANELS = { searchPanel: 'btnSearch', layersPanel: 'btnLayers', managePanel: null };
  function openPanel(id) {
    const popovers = ['searchPanel', 'layersPanel'];
    const mobile = window.innerWidth <= 900;
    for (const other of Object.keys(PANELS)) {
      if (other === id) continue;
      if (id === 'managePanel' || mobile || (popovers.includes(id) && popovers.includes(other))) closePanel(other);
    }
    if (id === 'managePanel') { S.manage = true; refreshManage(); renderDetail(); }
    $(id).hidden = false;
    if (PANELS[id]) $(PANELS[id]).setAttribute('aria-expanded', 'true');
    if (id === 'searchPanel') { renderResults(); $('q').focus(); }
  }
  function closePanel(id) {
    if ($(id).hidden) return;
    $(id).hidden = true;
    if (PANELS[id]) $(PANELS[id]).setAttribute('aria-expanded', 'false');
    if (id === 'managePanel') { S.manage = false; S.engine && S.engine.editCorners(null); $('chkHandles').checked = false; renderDetail(); }
  }
  const togglePanel = (id) => ($(id).hidden ? openPanel(id) : closePanel(id));

  function setMode(mode) {
    S.colorMode = MODES.includes(mode) ? mode : 'status';
    $('tgStatus').setAttribute('aria-checked', String(S.colorMode === 'status'));
    $('tgZones').setAttribute('aria-checked', String(S.colorMode === 'zones'));
    save();
    repaint();
  }

  function applyViewSettings() {
    $('basemapSel').value = S.basemap;
    $('chkLabels').checked = S.labels;
    $('chkRoads').checked = S.roads;
    $('unitsSel').value = S.units;
    S.engine.setBasemap(S.basemap);
    S.engine.setLabels(S.labels);
    S.engine.setRoadsVisible(S.roads);
    setMode(S.colorMode);
  }

  // ------------------------------------------------------------------ manage panel
  const num = (id) => Number($(id).value);
  let draftMode = 'grid';

  function refreshManage() {
    const o = S.layoutOpts;
    draftMode = o.mode;
    $('lCols').value = o.cols; $('lRows').value = o.rows; $('lW').value = o.plotWidthFt; $('lD').value = o.plotDepthFt;
    $('lRoad').value = o.roadWidthFt; $('lMargin').value = o.marginFt; $('lCross').value = o.crossEvery; $('lRate').value = S.rate;
    setDraftMode(o.mode);
    fillCornerInputs();
    const bs = $('bulkStatus');
    if (!bs.options.length) core.STATUSES.forEach((s) => bs.append(h('option', { value: s, text: core.STATUS_LABEL[s] })));
  }

  function draftOpts() {
    return layout.normalise({ mode: draftMode, cols: num('lCols'), rows: num('lRows'), plotWidthFt: num('lW'), plotDepthFt: num('lD'), roadWidthFt: num('lRoad'), marginFt: num('lMargin'), crossEvery: num('lCross') });
  }

  function setDraftMode(mode) {
    draftMode = mode;
    $('modeConcept').setAttribute('aria-pressed', String(mode === 'concept'));
    $('modeMaster').setAttribute('aria-pressed', String(mode === 'master'));
    $('modeGrid').setAttribute('aria-pressed', String(mode === 'grid'));
    $('modeFit').setAttribute('aria-pressed', String(mode === 'fit'));
    $('conceptFields').hidden = mode !== 'concept';
    $('masterFields').hidden = mode !== 'master';
    $('gridFields').hidden = mode !== 'grid';
    $('fitFields').hidden = mode !== 'fit';
    previewLayout();
  }

  function switchVersion(mode) {
    if (S.layoutOpts.mode === mode) return;
    S.layoutOpts = layout.normalise(Object.assign({}, S.layoutOpts, { mode }));
    S.selectedId = null;
    save();
    rebuild();
    if (S.manage) refreshManage();
    toast(mode === 'master' ? 'Master Plan V2 · 107 plots' : 'Township Plan V1 · 92 plots');
  }

  function previewLayout() {
    const gen = layout.generate(S.corners, draftOpts());
    const rate = num('lRate') >= 0 ? num('lRate') : 0;
    const plots = core.buildPlots(gen, { ratePerSqft: rate }, {});
    const sum = core.summarise(plots);
    const avg = plots.length ? plots.reduce((a, p) => a + p.areaSqft, 0) / plots.length : 0;
    $('layoutStats').textContent = plots.length
      ? `${plots.length} plots · average ${fmtN(avg)} sq ft · plots cover ${(100 * sum.saleableM2 / gen.meta.parcelAreaM2).toFixed(0)}% of the ${(gen.meta.parcelAreaM2 / geo.ACRE_M2).toFixed(2)} acre parcel`
      : 'No plots fit with these settings.';
    const msg = $('layoutMsg');
    msg.hidden = gen.warnings.length === 0;
    msg.textContent = gen.warnings.join(' ');
    return gen;
  }

  async function applyLayout() {
    const opts = draftOpts();
    const rate = num('lRate') >= 0 ? num('lRate') : S.rate;
    const gen = layout.generate(S.corners, opts);
    if (!gen.plots.length) { toast(gen.warnings[0] || 'No plots fit with these settings'); return; }
    const ids = new Set(gen.plots.map((p) => p.id));
    const lost = Object.keys(S.overrides).filter((id) => !ids.has(id));
    if (lost.length && !(await confirmDialog('Apply this layout?', `${lost.length} edited plot(s) no longer exist in the new layout and their changes will be dropped.`, 'Apply layout'))) return;
    for (const id of lost) delete S.overrides[id];
    S.layoutOpts = opts;
    S.rate = rate;
    S.selectedId = null;
    save();
    rebuild();
    fit(true);
    toast(`Layout applied: ${gen.plots.length} plots`);
  }

  const CORNER_KEYS = ['A', 'B', 'C', 'D'];
  function fillCornerInputs() {
    const box = $('cornerFields');
    box.replaceChildren(...CORNER_KEYS.flatMap((k) => [
      h('label', {}, `${k} latitude`, h('input', { type: 'number', step: 'any', id: 'c' + k + 'lat', value: String(S.corners[k].lat) })),
      h('label', {}, `${k} longitude`, h('input', { type: 'number', step: 'any', id: 'c' + k + 'lng', value: String(S.corners[k].lng) })),
    ]));
  }

  function showMsg(id, text, ok) {
    const el = $(id);
    el.hidden = !text;
    el.textContent = text || '';
    el.className = 'msg' + (ok ? ' ok' : '');
  }

  function applyCorners() {
    const next = {};
    for (const k of CORNER_KEYS) next[k] = { lat: parseFloat($('c' + k + 'lat').value), lng: parseFloat($('c' + k + 'lng').value) };
    const err = geo.validateCorners(next);
    if (err) { showMsg('cornerMsg', err); return; }
    showMsg('cornerMsg', 'Corners applied', true);
    S.corners = next;
    save();
    rebuild();
    fit(true);
    if ($('chkHandles').checked) S.engine.moveCornerHandles(S.corners);
    previewLayout();
  }

  let dragBackup = null;
  function onCorner(key, pos, final) {
    if (!dragBackup) dragBackup = clone(S.corners);
    S.corners[key] = pos;
    S.engine.setBoundary(boundaryFC());
    if (!final) return;
    const err = geo.validateCorners(S.corners);
    if (err) {
      S.corners = dragBackup;
      S.engine.moveCornerHandles(S.corners);
      S.engine.setBoundary(boundaryFC());
      toast(err, 5000);
    } else {
      save();
      rebuild();
      fillCornerInputs();
      previewLayout();
    }
    dragBackup = null;
  }

  function importCsv(file) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { showMsg('importMsg', 'The file is larger than 2 MB'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      const res = core.csvToOverrides(String(reader.result), S.plots);
      if (res.errors.length) {
        showMsg('importMsg', `Nothing imported. ${res.errors.length} problem(s): ` + res.errors.slice(0, 4).map((e) => `row ${e.row}: ${e.message}`).join('; '));
        return;
      }
      if (!res.matched) { showMsg('importMsg', 'No plot ids in the file match this layout'); return; }
      if (!(await confirmDialog('Apply CSV?', `${res.matched} plot(s) will be updated${res.unknown ? ` (${res.unknown} unknown plot id(s) ignored)` : ''}.`, 'Import'))) return;
      for (const [id, o] of Object.entries(res.overrides)) S.overrides[id] = Object.assign({}, S.overrides[id], o);
      save();
      rebuild();
      showMsg('importMsg', `${res.matched} plot(s) updated`, true);
    };
    reader.onerror = () => showMsg('importMsg', 'The file could not be read');
    reader.readAsText(file);
  }

  async function bulkApply() {
    const status = $('bulkStatus').value;
    const list = S.plots.filter(matches);
    if (!list.length) { toast('No plots match the current filters'); return; }
    if (!(await confirmDialog(`Set ${list.length} plot(s) to ${core.STATUS_LABEL[status]}?`, 'Applies to the plots matching the current search and filters.', 'Apply'))) return;
    for (const p of list) S.overrides[p.id] = Object.assign({}, S.overrides[p.id], { status });
    save();
    rebuild();
    toast(`${list.length} plot(s) set to ${core.STATUS_LABEL[status]}`);
  }

  // ------------------------------------------------------------------ hash + engine
  function parseHash() {
    const p = new URLSearchParams(location.hash.replace(/^#/, ''));
    const q = new URLSearchParams(location.search);
    return { plot: p.get('plot'), mode: p.get('mode'), plan: p.get('plan') || q.get('plan') };
  }
  function updateHash() {
    const p = new URLSearchParams();
    if (S.selectedId) p.set('plot', S.selectedId);
    if (S.colorMode !== 'status') p.set('mode', S.colorMode);
    if (S.layoutOpts.mode === 'master') p.set('plan', 'v2');
    const next = p.toString() ? '#' + p.toString() : location.pathname + location.search;
    try { history.replaceState(null, '', next); } catch (e) { /* ignore */ }
  }

  async function createEngine() {
    const params = new URLSearchParams(location.search);
    const key = String(CFG.googleMapsKey || '') || safeGet(GKEY) || '';
    const c = geo.centroid(geo.cornersRing(S.corners));
    const opts = { center: c, zoom: 17, imagery: CFG.imagery, brandColor: CFG.brandColor, key };
    if (params.get('engine') === 'google') {
      if (!key) toast('Enter a Google Maps key in Layers first. Using free satellite for now.', 5000);
      else if (PM.createGoogle) {
        try { const g = await PM.createGoogle($('map'), opts); $('btnKeyless').hidden = false; return g; } catch (e) {
          toast('Google Maps could not load: ' + e.message + ' Using free satellite instead.', 8000);
          const el = $('map'); const fresh = el.cloneNode(false); el.replaceWith(fresh);
        }
      }
    }
    return PM.createMapLibre($('map'), opts);
  }

  function applyBranding() {
    document.title = `${CFG.name} · Interactive plot viewer`;
    $('brandName').textContent = CFG.name || 'PlotMap 360';
    $('brandSub').textContent = CFG.tagline || '';
    if (/^#[0-9a-f]{6}$/i.test(CFG.brandColor || '')) document.documentElement.style.setProperty('--accent', CFG.brandColor);
  }

  function wireUI() {
    document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closePanel(b.dataset.close)));
    $('tgStatus').addEventListener('click', () => setMode(S.colorMode === 'status' ? 'none' : 'status'));
    $('tgZones').addEventListener('click', () => setMode(S.colorMode === 'zones' ? 'none' : 'zones'));
    $('btnWa').addEventListener('click', () => whatsapp(S.byId.get(S.selectedId) || null));
    $('btnSearch').addEventListener('click', () => togglePanel('searchPanel'));
    $('btnLayers').addEventListener('click', () => togglePanel('layersPanel'));
    $('btnGallery').addEventListener('click', openGallery);
    $('btnInfo').addEventListener('click', openInfo);
    $('btnBrochure').addEventListener('click', openBrochure);
    $('btnGps').addEventListener('click', gps);
    $('btnLocate').addEventListener('click', locate);
    $('btnShare').addEventListener('click', () => share(S.byId.get(S.selectedId) || null));
    $('btnHome').addEventListener('click', () => { if (S.threeD) toggle3D(); S.engine.resetNorth(); fit(true); });
    $('btn3d').addEventListener('click', toggle3D);
    $('compass').addEventListener('click', () => S.engine.resetNorth());
    $('btnRotL').addEventListener('click', () => S.engine.rotateBy && S.engine.rotateBy(-45));
    $('btnRotR').addEventListener('click', () => S.engine.rotateBy && S.engine.rotateBy(45));
    $('btnSpin').addEventListener('click', () => {
      const next = $('btnSpin').getAttribute('aria-pressed') !== 'true';
      if (S.engine.setAutoRotate) S.engine.setAutoRotate(next);
    });
    $('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });

    $('q').addEventListener('input', (e) => { S.filters.q = e.target.value.trim(); repaint(); });
    const priceInput = (key) => (e) => { const v = e.target.value.trim(); S.filters[key] = v === '' || !(Number(v) >= 0) ? null : Number(v); repaint(); };
    $('minPrice').addEventListener('input', priceInput('min'));
    $('maxPrice').addEventListener('input', priceInput('max'));
    core.FACINGS.forEach((f) => $('facingSel').append(h('option', { value: f, text: f })));
    $('facingSel').addEventListener('change', (e) => { S.filters.facing = e.target.value; repaint(); });

    $('basemapSel').addEventListener('change', (e) => { S.basemap = e.target.value; S.engine.setBasemap(S.basemap); save(); });
    $('chkLabels').addEventListener('change', (e) => { S.labels = e.target.checked; S.engine.setLabels(S.labels); save(); });
    $('chkRoads').addEventListener('change', (e) => { S.roads = e.target.checked; S.engine.setRoadsVisible(S.roads); save(); });
    $('unitsSel').addEventListener('change', (e) => { S.units = e.target.value; save(); repaint(); });
    $('btnManage').addEventListener('click', () => openPanel('managePanel'));
    $('btnGoogle').addEventListener('click', () => {
      const key = $('gKey').value.trim();
      if (!/^[A-Za-z0-9_-]{20,80}$/.test(key)) { toast('That does not look like a Google Maps API key'); return; }
      safeSet(GKEY, key);
      location.href = location.pathname + '?engine=google' + location.hash;
    });
    $('btnKeyless').addEventListener('click', () => { location.href = location.pathname + location.hash; });
    if (safeGet(GKEY)) $('gKey').value = safeGet(GKEY);

    $('tabLayout').addEventListener('click', () => showTab('Layout'));
    $('tabCorners').addEventListener('click', () => showTab('Corners'));
    $('tabData').addEventListener('click', () => showTab('Data'));
    $('btnVer1').addEventListener('click', () => switchVersion('concept'));
    $('btnVer2').addEventListener('click', () => switchVersion('master'));
    $('modeConcept').addEventListener('click', () => setDraftMode('concept'));
    $('modeMaster').addEventListener('click', () => setDraftMode('master'));
    $('modeGrid').addEventListener('click', () => setDraftMode('grid'));
    $('modeFit').addEventListener('click', () => setDraftMode('fit'));
    ['lCols', 'lRows', 'lW', 'lD', 'lRoad', 'lMargin', 'lCross', 'lRate'].forEach((id) => $(id).addEventListener('input', previewLayout));
    $('btnApplyLayout').addEventListener('click', applyLayout);
    $('btnApplyCorners').addEventListener('click', applyCorners);
    $('btnResetCorners').addEventListener('click', () => { S.corners = clone(CFG.corners); save(); rebuild(); fit(true); fillCornerInputs(); if ($('chkHandles').checked) S.engine.moveCornerHandles(S.corners); showMsg('cornerMsg', 'Corners reset to config.js', true); });
    $('chkHandles').addEventListener('change', (e) => S.engine.editCorners(e.target.checked ? S.corners : null));
    $('btnCsv').addEventListener('click', () => download('plotmap360-plots.csv', core.toCsv(S.plots), 'text/csv'));
    $('btnGeo').addEventListener('click', () => download('plotmap360-layout.geojson', JSON.stringify(core.toGeoJSON(S.gen, S.plots, S.corners, CFG.name), null, 2), 'application/geo+json'));
    $('csvFile').addEventListener('change', (e) => { importCsv(e.target.files[0]); e.target.value = ''; });
    $('btnBulk').addEventListener('click', bulkApply);
    $('btnReset').addEventListener('click', async () => {
      if (await confirmDialog('Reset everything?', 'All local edits (statuses, prices, corners, layout) are removed from this browser.', 'Reset')) { try { localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ } location.href = location.pathname; }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (closeModal()) return;
        const open = Object.keys(PANELS).find((id) => !$(id).hidden);
        if (open) closePanel(open); else if (S.selectedId) selectPlot(null);
      } else if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        e.preventDefault();
        openPanel('searchPanel');
      }
    });
    window.addEventListener('resize', () => S.engine && S.engine.resize());
  }

  function showTab(name) {
    for (const n of ['Layout', 'Corners', 'Data']) {
      $('tab' + n).setAttribute('aria-selected', String(n === name));
      $('pane' + n).hidden = n !== name;
    }
  }

  function toggle3D() {
    S.threeD = !S.threeD;
    S.engine.set3D(S.threeD);
    const b = $('btn3d');
    b.setAttribute('aria-pressed', String(S.threeD));
    b.textContent = S.threeD ? '2D' : '3D';
    if (S.threeD && S.engine.name === 'google' && S.engine.raw.getZoom() < 18) toast('Google 3D tilt works from zoom 18 where 45° imagery exists');
    repaint();
  }

  function bootError(err) {
    $('bootMsg').textContent = 'The map could not start: ' + (err && err.message ? err.message : String(err));
    document.querySelector('.boot .spin').hidden = true;
  }

  async function start() {
    applyBranding();
    loadSaved();
    const hash = parseHash();
    if (MODES.includes(hash.mode)) S.colorMode = hash.mode;
    if (hash.plan === 'v2') S.layoutOpts = layout.normalise(Object.assign({}, S.layoutOpts, { mode: 'master' }));
    else if (hash.plan === 'v1') S.layoutOpts = layout.normalise(Object.assign({}, S.layoutOpts, { mode: 'concept' }));
    try { S.engine = await createEngine(); } catch (err) { bootError(err); return; }
    S.engine.on('select', (id) => selectPlot(id));
    S.engine.on('bearing', (deg) => $('compass').style.setProperty('--rot', -deg + 'deg'));
    S.engine.on('autorotate', (on) => $('btnSpin').setAttribute('aria-pressed', String(!!on)));
    S.engine.on('corner', onCorner);
    S.engine.on('error', (err) => {
      toast((err && err.message ? err.message : 'The map engine failed') + ' Switching back to free satellite…', 6000);
      setTimeout(() => { location.href = location.pathname + location.hash; }, 4500);
    });
    wireUI();
    applyViewSettings();
    rebuild();
    fit(false);
    $('boot').hidden = true;
    if (hash.plot && S.byId.has(hash.plot)) selectPlot(hash.plot, { fly: true });
    window.PM360_APP = { S, rebuild, selectPlot, setMode };
  }

  start();
})();
