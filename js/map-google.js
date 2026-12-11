/* PlotMap 360 map engine: Google Maps JavaScript API (optional, needs your own key).
 * Exposes PM360.createGoogle(container, opts) with the same interface as map-maplibre.js.
 *
 * NOTE: adapted from the original PlotMap 360 page. It could not be run against a live key while it was
 * written, so treat it as untested. If it fails to load, the app reports the reason and uses the free engine.
 */
(function (root) {
  'use strict';
  const PM = (root.PM360 = root.PM360 || {});

  const AUTH_MSG = 'Google rejected the API key. Check billing, the enabled Maps JavaScript API and referrer restrictions.';
  let authFailed = null;

  function loadGoogle(key) {
    return new Promise((resolve, reject) => {
      if (root.google && root.google.maps) { resolve(); return; }
      const timer = setTimeout(() => reject(new Error('Google Maps timed out')), 15000);
      root.__pm360GoogleReady = () => { clearTimeout(timer); resolve(); };
      // Google calls this after the map has loaded when the key is invalid, so it can arrive late.
      root.gm_authFailure = () => { clearTimeout(timer); reject(new Error(AUTH_MSG)); if (authFailed) authFailed(AUTH_MSG); };
      const s = document.createElement('script');
      s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) + '&callback=__pm360GoogleReady&loading=async&v=weekly';
      s.async = true;
      s.onerror = () => { clearTimeout(timer); reject(new Error('The Google Maps script could not be loaded')); };
      document.head.appendChild(s);
    });
  }

  PM.createGoogle = function (container, opts) {
    return loadGoogle(opts.key).then(() => {
      const g = root.google.maps;
      const handlers = {};
      const emit = (name, ...args) => (handlers[name] || []).forEach((fn) => fn(...args));
      const map = new g.Map(container, {
        center: { lat: opts.center[1], lng: opts.center[0] }, zoom: opts.zoom || 18, mapTypeId: 'satellite',
        streetViewControl: false, fullscreenControl: false, mapTypeControl: false, rotateControl: true, tilt: 0, gestureHandling: 'greedy',
      });
      const polys = new Map();
      const labels = new Map();
      const roadPolys = [];
      const facPolys = [];
      const facLabels = [];
      let boundary = null;
      let selTexts = [];
      let handles = [];
      let userMarker = null;
      let entranceMarker = null;
      let labelsOn = true;
      let roadsOn = true;
      let is3D = false;
      let selectedId = null;
      let lastFc = { features: [] };

      const ll = (c) => ({ lat: c[1], lng: c[0] });
      const centroid = (ring) => { let x = 0; let y = 0; const n = ring.length - 1; for (let i = 0; i < n; i++) { x += ring[i][0]; y += ring[i][1]; } return ll([x / n, y / n]); };
      const hide = { path: g.SymbolPath.CIRCLE, scale: 0 };

      function styleFor(props, selected) {
        const dim = props.dim === 1;
        return { fillColor: selected ? '#3f86e0' : props.color, fillOpacity: dim ? 0.1 : selected ? 0.9 : 0.78, strokeColor: '#ffffff', strokeOpacity: dim ? 0.2 : 0.9, strokeWeight: selected ? 3 : 1, zIndex: selected ? 3 : 1 };
      }

      function updateLabelVisibility() {
        const show = labelsOn && map.getZoom() >= 18;
        labels.forEach((m) => m.setMap(show ? map : null));
        facLabels.forEach((m) => m.setMap(labelsOn ? map : null));
      }

      map.addListener('zoom_changed', updateLabelVisibility);
      map.addListener('heading_changed', () => emit('bearing', map.getHeading() || 0));
      map.addListener('click', () => emit('select', null));

      authFailed = (msg) => emit('error', new Error(msg));
      const api = {
        name: 'google',
        on(name, fn) { (handlers[name] = handlers[name] || []).push(fn); },
        setBoundary(fc) {
          if (boundary) boundary.setMap(null);
          const f = fc.features[0];
          if (!f) return;
          boundary = new g.Polygon({ map, paths: f.geometry.coordinates[0].map(ll), strokeColor: opts.brandColor || '#7fd0a4', strokeWeight: 3, fillColor: opts.brandColor || '#7fd0a4', fillOpacity: 0.05, clickable: false });
        },
        setRoads(fc) {
          roadPolys.splice(0).forEach((p) => p.setMap(null));
          fc.features.forEach((f) => roadPolys.push(new g.Polygon({ map: roadsOn ? map : null, paths: f.geometry.coordinates.map((ring) => ring.map(ll)), strokeWeight: 0, fillColor: '#2b312d', fillOpacity: 0.84, clickable: false })));
        },
        setRoadLabels() {},
        setFacilities(fc, labelFc) {
          facPolys.splice(0).forEach((p) => p.setMap(null));
          facLabels.splice(0).forEach((m) => m.setMap(null));
          ((fc && fc.features) || []).forEach((f) => facPolys.push(new g.Polygon({ map, paths: f.geometry.coordinates[0].map(ll), strokeColor: '#ffffff', strokeOpacity: 0.65, strokeWeight: 1, fillColor: f.properties.color, fillOpacity: 0.8, clickable: false })));
          ((labelFc && labelFc.features) || []).forEach((f) => facLabels.push(new g.Marker({ map: labelsOn ? map : null, position: ll(f.geometry.coordinates), icon: hide, clickable: false, label: { text: f.properties.name, color: '#ffffff', fontSize: '10px', fontWeight: 'bold' } })));
        },
        setPlots(fc) {
          lastFc = fc;
          const ids = fc.features.map((f) => f.properties.id).join('|');
          if (ids !== Array.from(polys.keys()).join('|')) {
            polys.forEach((p) => p.setMap(null));
            labels.forEach((m) => m.setMap(null));
            polys.clear();
            labels.clear();
            fc.features.forEach((f) => {
              const id = f.properties.id;
              const ring = f.geometry.coordinates[0];
              const poly = new g.Polygon({ map, paths: ring.map(ll), ...styleFor(f.properties, false) });
              poly.addListener('click', () => emit('select', id));
              polys.set(id, poly);
              labels.set(id, new g.Marker({ position: centroid(ring), icon: hide, clickable: false, label: { text: f.properties.label, color: '#ffffff', fontSize: '10px', fontWeight: 'bold' } }));
            });
          } else {
            fc.features.forEach((f) => polys.get(f.properties.id).setOptions(styleFor(f.properties, f.properties.id === selectedId)));
          }
          updateLabelVisibility();
        },
        setSelection(id, textFc) {
          selectedId = id;
          lastFc.features.forEach((f) => { const p = polys.get(f.properties.id); if (p) p.setOptions(styleFor(f.properties, f.properties.id === id)); });
          selTexts.forEach((m) => m.setMap(null));
          selTexts = ((textFc && textFc.features) || []).filter((f) => f.geometry.type === 'Point').map((f) => new g.Marker({ map, position: ll(f.geometry.coordinates), icon: hide, clickable: false, label: { text: String(f.properties.text).replace(/\n/g, ' · '), color: '#ffffff', fontSize: '11px', fontWeight: 'bold' } }));
        },
        setBasemap(name) { map.setMapTypeId(name === 'streets' ? 'roadmap' : 'satellite'); },
        set3D(on) { is3D = !!on; map.setTilt(is3D ? 45 : 0); },
        is3D() { return is3D; },
        setLabels(on) { labelsOn = !!on; updateLabelVisibility(); },
        setRoadsVisible(on) { roadsOn = !!on; roadPolys.forEach((p) => p.setMap(roadsOn ? map : null)); },
        setTheme(theme) {
          const t = theme || {};
          if (t.accent && boundary) boundary.setOptions({ strokeColor: t.accent, fillColor: t.accent });
          if (t.roadColor) roadPolys.forEach((p) => p.setOptions({ fillColor: t.roadColor }));
        },
        fitBounds(b, o) { const pad = (o && o.padding) || 40; map.fitBounds({ west: b[0], south: b[1], east: b[2], north: b[3] }, typeof pad === 'number' ? pad : { top: pad.top, right: pad.right, bottom: pad.bottom, left: pad.left }); g.event.addListenerOnce(map, 'idle', () => { if (map.getZoom() > 20) map.setZoom(20); }); },
        flyTo(center, zoom, bottomPx) { map.panTo(ll(center)); map.setZoom(Math.max(map.getZoom(), Math.min(zoom || 19, 20))); if (bottomPx) setTimeout(() => map.panBy(0, bottomPx / 2), 400); },
        focus(center, bottomPx) {
          if (!center) return;
          map.panTo(ll(center));
          if (bottomPx) setTimeout(() => map.panBy(0, bottomPx / 2), 350);
        },
        resetNorth() { map.setHeading(0); map.setTilt(is3D ? 45 : 0); },
        rotateBy(deg) { map.setHeading(((map.getHeading() || 0) + deg) % 360); },
        setBearing(deg) { map.setHeading(deg); },
        setAutoRotate(on) { if (on) emit('autorotate', false); },
        setUser(lngLat) {
          if (userMarker) { userMarker.setMap(null); userMarker = null; }
          if (lngLat) userMarker = new g.Marker({ map, position: ll(lngLat), icon: { path: g.SymbolPath.CIRCLE, scale: 8, fillColor: '#3b82f6', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 3 } });
        },
        setEntrance(lngLat, label) {
          if (entranceMarker) { entranceMarker.setMap(null); entranceMarker = null; }
          if (lngLat) entranceMarker = new g.Marker({ map, position: ll(lngLat), title: label || 'Entrance', label: { text: 'E', color: '#201400', fontWeight: 'bold' }, icon: { path: g.SymbolPath.CIRCLE, scale: 9, fillColor: '#ffbf35', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 } });
        },
        editCorners(corners) {
          handles.forEach((m) => m.setMap(null));
          handles = [];
          if (!corners) return;
          for (const key of ['A', 'B', 'C', 'D']) {
            const m = new g.Marker({ map, draggable: true, position: { lat: corners[key].lat, lng: corners[key].lng }, label: { text: key, fontWeight: 'bold' } });
            m.addListener('drag', () => { const p = m.getPosition(); emit('corner', key, { lat: p.lat(), lng: p.lng() }, false); });
            m.addListener('dragend', () => { const p = m.getPosition(); emit('corner', key, { lat: p.lat(), lng: p.lng() }, true); });
            handles.push(m);
          }
        },
        moveCornerHandles(corners) { handles.forEach((m, i) => { const k = 'ABCD'[i]; m.setPosition({ lat: corners[k].lat, lng: corners[k].lng }); }); },
        resize() { g.event.trigger(map, 'resize'); },
        getBearing() { return map.getHeading() || 0; },
        raw: map,
      };
      return api;
    });
  };
})(typeof self !== 'undefined' ? self : this);
