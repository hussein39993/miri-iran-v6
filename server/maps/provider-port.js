'use strict';
// R7.1 maps provider port (geocoding, reverse geocoding, road routing) for taxi and hotel locations.
// Today the browser shows OpenStreetMap tiles (demo policy, no SLA) and the server estimates distance as great-circle x 1.3.
// A licensed provider (e.g. Neshan, Map.ir, Google Maps Platform, Mapbox) implements this port SERVER-SIDE, so its key never reaches the browser:
//   geocode(text, { country, lang })      -> { outcome:'success', results:[{ label, lat, lng }] } | { outcome:'failure', reason }
//   reverse({ lat, lng }, { lang })        -> { outcome:'success', label } | { outcome:'failure', reason }
//   route(from, to, { profile:'driving' }) -> { outcome:'success', km, minutes, polyline? } | { outcome:'failure', reason }
// Every call has a timeout; on failure the caller falls back to the straight-line estimate (never blocks a request).
const NOT = op => Object.assign(new Error('NOT_SUPPORTED: ' + op), { code: 'NOT_SUPPORTED' });
class MapsProviderPort {
  get name() { return 'none'; }
  async geocode() { throw NOT('geocode'); }
  async reverse() { throw NOT('reverse'); }
  async route() { throw NOT('route'); }
}
const ok = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
function km(a, b) { const R = 6371, r = x => x * Math.PI / 180, d1 = r(b.lat - a.lat), d2 = r(b.lng - a.lng);
  const h = Math.sin(d1 / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(d2 / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }
// Built-in fallback: no network, no key. Road distance ~ great-circle x 1.3, city speed ~ 28 km/h.
class StraightLineMaps extends MapsProviderPort {
  get name() { return 'straight-line'; }
  async route(from, to) { if (!ok(from) || !ok(to)) return { outcome: 'failure', reason: 'invalid_points' }; const d = Math.round(km(from, to) * 1.3 * 10) / 10; return { outcome: 'success', km: d, minutes: Math.max(1, Math.round(d / 28 * 60)), estimate: true }; }
}
module.exports = { MapsProviderPort, StraightLineMaps, km };
