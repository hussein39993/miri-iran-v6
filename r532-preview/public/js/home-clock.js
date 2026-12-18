'use strict';
// Stage 3C M3 UI - homepage clocks: PURE logic, no DOM (testable in Node, like core.js).
// Time zones are IANA names resolved by the browser's own tz database through Intl. There is NO hardcoded offset anywhere:
// the "UTC+3:30" label and the "Tehran is 30 minutes ahead" sentence are both computed from the zones at the moment shown,
// so a future rule change (for example daylight saving) is picked up by a browser update, not by editing this file.
(function () {
  const ZONES = Object.freeze({ baghdad: 'Asia/Baghdad', tehran: 'Asia/Tehran' });

  // Whole-number parts of the wall-clock time in a zone. Latin digits on purpose: this is arithmetic input, never shown.
  const numFmt = new Map();
  function numericParts(tz, date) {
    let f = numFmt.get(tz);
    if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', numberingSystem: 'latn', calendar: 'gregory', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); numFmt.set(tz, f); }
    const o = {};
    for (const p of f.formatToParts(date)) if (p.type !== 'literal') o[p.type] = Number(p.value);
    if (o.hour === 24) o.hour = 0; // some engines print midnight as 24
    return o;
  }

  // Offset from UTC in minutes, derived from what the zone's wall clock shows at that instant (works for any IANA zone and any date).
  function offsetMinutes(tz, date) {
    const t = Math.floor(date.getTime() / 1000) * 1000, p = numericParts(tz, new Date(t));
    return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t) / 60000);
  }

  // Formatters are cached: the clock repaints every second and should not rebuild Intl objects each time.
  const cache = new Map();
  const memo = (key, make) => { let v = cache.get(key); if (!v) { v = make(); cache.set(key, v); } return v; };

  // WESTERN DIGITS (0-9) in every language. The clocks use the "latn" numbering system through a Unicode locale extension on each
  // formatter ("ar-IQ-u-nu-latn"). The words and the calendar stay in the reader's language; the global application locale is not touched
  // (js/ui.js LANGS keeps ar-IQ / fa-IR, so every other page keeps its own numerals).
  const latn = (loc, extra) => loc + '-u-' + (extra ? extra + '-' : '') + 'nu-latn';
  const two = (loc) => memo('two|' + loc, () => new Intl.NumberFormat(latn(loc), { minimumIntegerDigits: 2, useGrouping: false }));
  function clockParts(tz, date, loc) {
    const p = numericParts(tz, date), n = two(loc);
    return { hour: p.hour, minute: p.minute, second: p.second, hh: n.format(p.hour), mm: n.format(p.minute), ss: n.format(p.second) };
  }

  // "Sunday 6 December" in the reader's language. Persian readers get the Solar Hijri calendar (same rule as the rest of the app).
  function dateText(tz, date, loc, lang) {
    try { return memo('date|' + loc + '|' + lang + '|' + tz, () => new Intl.DateTimeFormat(latn(loc, lang === 'fa' ? 'ca-persian' : ''), { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' })).format(date); } catch (_) { return ''; }
  }

  // "UTC+3" / "UTC+3:30" / "UTC-5" with Western digits. Returned as plain text; the caller isolates it as LTR.
  function offsetLabel(mins, loc) {
    const sign = mins < 0 ? '-' : '+', a = Math.abs(mins), h = Math.floor(a / 60), m = a % 60;
    const nf = memo('plain|' + loc, () => new Intl.NumberFormat(latn(loc), { useGrouping: false })), nf2 = two(loc);
    return 'UTC' + sign + nf.format(h) + (m ? ':' + nf2.format(m) : '');
  }

  // "30 minutes" with Western digits and correct plural ("1 minute"). Falls back to a plain "30 min" if unit formatting is unsupported.
  function durationText(mins, loc) {
    try { return memo('dur|' + loc, () => new Intl.NumberFormat(latn(loc), { style: 'unit', unit: 'minute', unitDisplay: 'long' })).format(Math.abs(mins)); } catch (_) { return Math.abs(mins) + ' min'; }
  }

  // Tehran minus Baghdad, in minutes, at this instant.
  const diffMinutes = (date, a = ZONES.baghdad, b = ZONES.tehran) => offsetMinutes(b, date) - offsetMinutes(a, date);

  // Milliseconds until the next whole second, so the digits change exactly when the real second does (and never drift).
  const nextDelay = (nowMs) => { const d = 1000 - (nowMs % 1000); return d < 20 ? d + 1000 : d; };

  const api = { ZONES, numericParts, offsetMinutes, clockParts, dateText, offsetLabel, durationText, diffMinutes, nextDelay };
  if (typeof module !== 'undefined') module.exports = api; else window.HomeClock = api;
})();
