/* PlotMap 360 map engine: MapLibre GL JS (no API key needed). Exposes PM360.createMapLibre(container, opts).
 *
 * Engine interface (shared with map-google.js):
 *   on(event, fn)   events: select(id|null), bearing(deg), corner(key, {lat,lng}, final)
 *   setBoundary(fc) setRoads(fc) setPlots(fc) setSelection(id, edgeFc)
 *   setBasemap(name) set3D(bool) setLabels(bool) setRoadsVisible(bool)
 *   fitBounds([w,s,e,n], {padding, maxZoom, animate}) flyTo([lng,lat], zoom) resetNorth()
 *   setUser([lng,lat]|null) setEntrance([lng,lat]|null, label) editCorners(corners|null) resize()
 */
(function (root) {
  'use strict';
  const PM = (root.PM360 = root.PM360 || {});
  const EMPTY = { type: 'FeatureCollection', features: [] };
  const FONT = ['Open Sans Semibold'];
  const NO_SELECTION = ['==', ['get', 'id'], ''];

  PM.createMapLibre = function (container, opts) {
    const ml = root.maplibregl;
    if (!ml) return Promise.reject(new Error('MapLibre GL JS did not load. Check your internet connection.'));
    const handlers = {};
    const emit = (name, ...args) => (handlers[name] || []).forEach((fn) => fn(...args));
    const brand = opts.brandColor || '#7fd0a4';
    let is3D = false;
    let hoverId = null;
    let userMarker = null;
    let entranceMarker = null;
    let handles = [];
    let autoRaf = null;
    let autoLast = 0;

    function stopAuto() {
      if (!autoRaf) return;
      cancelAnimationFrame(autoRaf);
      autoRaf = null;
      autoLast = 0;
      emit('autorotate', false);
    }

    const map = new ml.Map({
      container,
      style: {
        version: 8,
        glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
        sources: {
          imagery: { type: 'raster', tiles: [opts.imagery.url], tileSize: 256, maxzoom: opts.imagery.maxNativeZoom || 18, attribution: opts.imagery.attribution },
          streets: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' },
        },
        layers: [
          { id: 'imagery', type: 'raster', source: 'imagery' },
          { id: 'streets', type: 'raster', source: 'streets', layout: { visibility: 'none' } },
        ],
      },
      center: opts.center,
      zoom: opts.zoom || 17,
      minZoom: 3,
      maxZoom: 21,
      maxPitch: 70,
      attributionControl: false,
      fadeDuration: 0,
    });
    map.addControl(new ml.AttributionControl({ compact: true }), 'bottom-left');

    function addLayers() {
      map.addSource('boundary', { type: 'geojson', data: EMPTY });
      map.addSource('roads', { type: 'geojson', data: EMPTY });
      map.addSource('road-labels', { type: 'geojson', data: EMPTY });
      map.addSource('facilities', { type: 'geojson', data: EMPTY });
      map.addSource('facility-labels', { type: 'geojson', data: EMPTY });
      map.addSource('plots', { type: 'geojson', data: EMPTY, promoteId: 'id' });
      map.addSource('sel-text', { type: 'geojson', data: EMPTY });

      map.addLayer({ id: 'boundary-fill', type: 'fill', source: 'boundary', paint: { 'fill-color': brand, 'fill-opacity': 0.05 } });
      map.addLayer({ id: 'boundary-line', type: 'line', source: 'boundary', paint: { 'line-color': brand, 'line-width': 2.5, 'line-opacity': 0.95 } });
      map.addLayer({ id: 'roads-fill', type: 'fill', source: 'roads', paint: { 'fill-color': '#2b312d', 'fill-opacity': 0.84 } });
      map.addLayer({
        id: 'road-labels', type: 'symbol', source: 'road-labels', minzoom: 16.5,
        layout: {
          'text-field': ['get', 'text'], 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 16.5, 8, 18, 10.5, 20, 15],
          'text-rotate': ['get', 'angle'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
          'text-allow-overlap': true, 'text-ignore-placement': true,
        },
        paint: { 'text-color': '#cfd9d3', 'text-halo-color': 'rgba(20,25,22,0.85)', 'text-halo-width': 1.2, 'text-opacity': 0.78 },
      });
      map.addLayer({
        id: 'facilities-fill', type: 'fill', source: 'facilities',
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.8 },
      });
      map.addLayer({
        id: 'facilities-3d', type: 'fill-extrusion', source: 'facilities', layout: { visibility: 'none' },
        paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.9 },
      });
      map.addLayer({
        id: 'facilities-line', type: 'line', source: 'facilities',
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.3, 19, 1.1],
          'line-opacity': 0.65,
        },
      });
      map.addLayer({
        id: 'facility-labels', type: 'symbol', source: 'facility-labels', minzoom: 16.3,
        layout: {
          'text-field': ['get', 'name'], 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 16.3, 7.5, 18, 10, 20, 14],
          'text-max-width': 8,
          'text-rotation-alignment': 'viewport', 'text-pitch-alignment': 'map',
          'text-allow-overlap': false, 'text-padding': 2,
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,0.8)', 'text-halo-width': 1.4 },
      });
      map.addLayer({
        id: 'plots-fill', type: 'fill', source: 'plots',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['case', ['==', ['get', 'dim'], 1], 0.1, ['boolean', ['feature-state', 'hover'], false], 0.92, 0.74],
        },
      });
      map.addLayer({
        id: 'plots-3d', type: 'fill-extrusion', source: 'plots', layout: { visibility: 'none' },
        paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.9 },
      });
      map.addLayer({
        id: 'plots-line', type: 'line', source: 'plots',
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.3, 19, 1.3],
          'line-opacity': ['case', ['==', ['get', 'dim'], 1], 0.15, 0.8],
        },
      });
      map.addLayer({ id: 'sel-fill', type: 'fill', source: 'plots', filter: NO_SELECTION, paint: { 'fill-color': '#3f86e0', 'fill-opacity': 0.93 } });
      map.addLayer({ id: 'sel-line', type: 'line', source: 'plots', filter: NO_SELECTION, paint: { 'line-color': '#ffffff', 'line-width': 1.5, 'line-dasharray': [2.5, 2] } });
      map.addLayer({
        id: 'plot-labels', type: 'symbol', source: 'plots', minzoom: 16.8,
        layout: {
          'text-field': ['get', 'label'], 'text-font': FONT,
          'text-size': ['interpolate', ['exponential', 2], ['zoom'], 16.8, 4, 18, 9.5, 19, 19, 20, 36, 21, 50],
          'text-rotate': ['get', 'rot'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
          'text-allow-overlap': false, 'text-padding': 0,
        },
        paint: { 'text-color': ['get', 'tc'], 'text-halo-color': ['get', 'th'], 'text-halo-width': 1.4, 'text-opacity': ['case', ['==', ['get', 'dim'], 1], 0.2, 1] },
      });
      // Selected plot: white corner ticks, edge lengths just outside each edge, large number with area and facing.
      map.addLayer({
        id: 'sel-ticks', type: 'line', source: 'sel-text', minzoom: 18.2, filter: ['==', ['get', 'kind'], 'tick'],
        paint: { 'line-color': '#ffffff', 'line-width': 1.6 },
      });
      map.addLayer({
        id: 'sel-edges', type: 'symbol', source: 'sel-text', minzoom: 18.3, filter: ['==', ['get', 'kind'], 'edge'],
        layout: {
          'text-field': ['get', 'text'], 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 16, 8, 19, 11, 21, 16],
          'text-rotate': ['get', 'angle'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
          'text-allow-overlap': true, 'text-ignore-placement': true,
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,0.9)', 'text-halo-width': 1.6 },
      });
      map.addLayer({
        id: 'sel-center', type: 'symbol', source: 'sel-text', minzoom: 18.8, filter: ['==', ['get', 'kind'], 'center'],
        layout: {
          'text-field': ['format',
            ['get', 'id'], { 'font-scale': 1.9 }, '\n', {},
            ['get', 'a1'], { 'font-scale': 0.7 }, '\n', {},
            ['get', 'a2'], { 'font-scale': 0.7 }, '\n', {},
            ['get', 'facing'], { 'font-scale': 0.7 }],
          'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 16, 8, 18, 12, 19.5, 17, 21, 24],
          'text-rotate': ['get', 'angle'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
          'text-allow-overlap': true, 'text-ignore-placement': true, 'text-line-height': 1.15,
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(10,30,70,0.55)', 'text-halo-width': 1 },
      });
      map.addLayer({
        id: 'sel-id', type: 'symbol', source: 'sel-text', maxzoom: 18.8, filter: ['==', ['get', 'kind'], 'center'],
        layout: {
          'text-field': ['get', 'id'], 'text-font': FONT,
          'text-size': ['interpolate', ['exponential', 2], ['zoom'], 14, 6, 18, 11, 18.8, 19],
          'text-rotate': ['get', 'angle'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
          'text-allow-overlap': true, 'text-ignore-placement': true,
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(10,30,70,0.7)', 'text-halo-width': 1.2 },
      });
    }

    function plotLayers() {
      return is3D ? ['plots-3d'] : ['plots-fill'];
    }

    function wireInteraction() {
      map.on('click', (e) => {
        if (handles.length && e.originalEvent && e.originalEvent.target.closest && e.originalEvent.target.closest('.corner-handle')) return;
        const f = map.queryRenderedFeatures(e.point, { layers: plotLayers() });
        emit('select', f.length ? f[0].properties.id : null);
      });
      map.on('mousemove', (e) => {
        const f = map.queryRenderedFeatures(e.point, { layers: plotLayers() });
        const id = f.length ? f[0].properties.id : null;
        map.getCanvas().style.cursor = id ? 'pointer' : '';
        if (id === hoverId) return;
        if (hoverId !== null) map.setFeatureState({ source: 'plots', id: hoverId }, { hover: false });
        hoverId = id;
        if (id !== null) map.setFeatureState({ source: 'plots', id }, { hover: true });
      });
      map.on('mouseout', () => {
        if (hoverId !== null) map.setFeatureState({ source: 'plots', id: hoverId }, { hover: false });
        hoverId = null;
      });
      map.on('rotate', () => emit('bearing', map.getBearing()));
      map.on('mousedown', stopAuto);
      map.on('touchstart', stopAuto);
      map.on('wheel', stopAuto);
    }

    const api = {
      name: 'maplibre',
      on(name, fn) { (handlers[name] = handlers[name] || []).push(fn); },
      setBoundary(fc) { map.getSource('boundary').setData(fc); },
      setRoads(fc) { map.getSource('roads').setData(fc); },
      setRoadLabels(fc) { map.getSource('road-labels').setData(fc || EMPTY); },
      setFacilities(fc, labelFc) {
        map.getSource('facilities').setData(fc || EMPTY);
        map.getSource('facility-labels').setData(labelFc || EMPTY);
      },
      setPlots(fc) { map.getSource('plots').setData(fc); },
      setSelection(id, textFc) {
        const filter = id ? ['==', ['get', 'id'], id] : NO_SELECTION;
        map.setFilter('sel-fill', filter);
        map.setFilter('sel-line', filter);
        map.setFilter('plot-labels', id ? ['!=', ['get', 'id'], id] : null);
        map.setLayoutProperty('sel-fill', 'visibility', is3D ? 'none' : 'visible');
        map.getSource('sel-text').setData(textFc || EMPTY);
      },
      setBasemap(name) {
        map.setLayoutProperty('imagery', 'visibility', name === 'imagery' ? 'visible' : 'none');
        map.setLayoutProperty('streets', 'visibility', name === 'streets' ? 'visible' : 'none');
      },
      set3D(on) {
        is3D = !!on;
        map.setLayoutProperty('plots-fill', 'visibility', is3D ? 'none' : 'visible');
        map.setLayoutProperty('plots-3d', 'visibility', is3D ? 'visible' : 'none');
        map.setLayoutProperty('facilities-fill', 'visibility', is3D ? 'none' : 'visible');
        map.setLayoutProperty('facilities-3d', 'visibility', is3D ? 'visible' : 'none');
        map.setLayoutProperty('sel-fill', 'visibility', is3D ? 'none' : 'visible');
        map.easeTo({ pitch: is3D ? 58 : 0, duration: 700 });
      },
      is3D() { return is3D; },
      setLabels(on) {
        const vis = on ? 'visible' : 'none';
        map.setLayoutProperty('plot-labels', 'visibility', vis);
        map.setLayoutProperty('facility-labels', 'visibility', vis);
      },
      setRoadsVisible(on) {
        const vis = on ? 'visible' : 'none';
        map.setLayoutProperty('roads-fill', 'visibility', vis);
        map.setLayoutProperty('road-labels', 'visibility', vis);
      },
      setTheme(theme) {
        const t = theme || {};
        if (t.accent) {
          map.setPaintProperty('boundary-fill', 'fill-color', t.accent);
          map.setPaintProperty('boundary-line', 'line-color', t.accent);
        }
        if (t.roadColor) map.setPaintProperty('roads-fill', 'fill-color', t.roadColor);
      },
      fitBounds(b, o) {
        const opt = o || {};
        map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: opt.padding || 40, maxZoom: opt.maxZoom || 19, duration: opt.animate === false ? 0 : 700, bearing: opt.keepBearing ? map.getBearing() : 0 });
      },
      flyTo(center, zoom, bottomPx) { map.easeTo({ center, zoom: Math.max(map.getZoom(), zoom || 18.5), padding: { top: 0, bottom: bottomPx || 0, left: 0, right: 0 }, duration: 600 }); },
      focus(center, bottomPx) {
        const pad = { top: 0, bottom: center ? bottomPx || 0 : 0, left: 0, right: 0 };
        if (center) map.easeTo({ center, padding: pad, duration: 400 });
        else map.easeTo({ padding: pad, duration: 300 });
      },
      resetNorth() { stopAuto(); map.easeTo({ bearing: 0, pitch: is3D ? 58 : 0, duration: 500 }); },
      rotateBy(deg) { stopAuto(); map.easeTo({ bearing: map.getBearing() + deg, duration: 350 }); },
      setBearing(deg) { stopAuto(); map.easeTo({ bearing: deg, duration: 400 }); },
      setAutoRotate(on) {
        if (!on) { stopAuto(); return; }
        if (autoRaf) return;
        emit('autorotate', true);
        autoLast = performance.now();
        const step = (now) => {
          const dt = Math.min(0.1, (now - autoLast) / 1000);
          autoLast = now;
          map.setBearing((map.getBearing() + dt * 14) % 360);
          autoRaf = requestAnimationFrame(step);
        };
        autoRaf = requestAnimationFrame(step);
      },
      setUser(lngLat) {
        if (userMarker) { userMarker.remove(); userMarker = null; }
        if (!lngLat) return;
        const el = document.createElement('div');
        el.className = 'user-dot';
        userMarker = new ml.Marker({ element: el }).setLngLat(lngLat).addTo(map);
      },
      setEntrance(lngLat, label) {
        if (entranceMarker) { entranceMarker.remove(); entranceMarker = null; }
        if (!lngLat) return;
        const el = document.createElement('div');
        el.className = 'entrance';
        el.textContent = label || 'Entrance';
        entranceMarker = new ml.Marker({ element: el }).setLngLat(lngLat).addTo(map);
      },
      editCorners(corners) {
        handles.forEach((m) => m.remove());
        handles = [];
        if (!corners) return;
        for (const key of ['A', 'B', 'C', 'D']) {
          const el = document.createElement('div');
          el.className = 'corner-handle';
          el.textContent = key;
          el.setAttribute('aria-label', 'Drag corner ' + key);
          const m = new ml.Marker({ element: el, draggable: true }).setLngLat([corners[key].lng, corners[key].lat]).addTo(map);
          m.on('drag', () => { const p = m.getLngLat(); emit('corner', key, { lat: p.lat, lng: p.lng }, false); });
          m.on('dragend', () => { const p = m.getLngLat(); emit('corner', key, { lat: p.lat, lng: p.lng }, true); });
          el.dataset.corner = key;
          handles.push(m);
        }
      },
      moveCornerHandles(corners) {
        handles.forEach((m, i) => { const k = 'ABCD'[i]; m.setLngLat([corners[k].lng, corners[k].lat]); });
      },
      resize() { map.resize(); },
      getBearing() { return map.getBearing(); },
      raw: map,
    };

    return new Promise((resolve, reject) => {
      let settled = false;
      map.once('style.load', () => {
        try {
          addLayers();
          wireInteraction();
          settled = true;
          resolve(api);
        } catch (err) { reject(err); }
      });
      map.on('error', (e) => {
        if (!settled && e && e.error && !/tile|404|Failed to fetch|NetworkError/i.test(String(e.error.message))) reject(e.error);
      });
    });
  };
})(typeof self !== 'undefined' ? self : this);
