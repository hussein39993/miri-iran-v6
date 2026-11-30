'use strict';
// MOCKED test of tools/playwright-local-chrome.js (no browser is started, nothing is downloaded).
const { applyLocalChrome } = require('../tools/playwright-local-chrome');
let n = 0, fails = 0; const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };
const fake = () => { const calls = []; return { calls, launch: async o => { calls.push(o); return { fake: true }; } }; };
(async () => {
  let c = fake(); ok('off by default: launch() is not touched', applyLocalChrome(c, {}) === false && c.__miriLocalChrome === undefined); await c.launch(); ok('off by default: options stay undefined', c.calls[0] === undefined);
  c = fake(); applyLocalChrome(c, { MIRI_LOCAL_CHROME: '1' }); await c.launch(); ok('MIRI_LOCAL_CHROME=1 -> channel "chrome"', c.calls[0].channel === 'chrome' && !c.calls[0].executablePath);
  c = fake(); applyLocalChrome(c, { MIRI_LOCAL_CHROME: 'msedge' }); await c.launch({ headless: true }); ok('MIRI_LOCAL_CHROME=msedge -> channel "msedge", other options kept', c.calls[0].channel === 'msedge' && c.calls[0].headless === true);
  c = fake(); applyLocalChrome(c, { CHROME_PATH: 'C:\\x\\chrome.exe' }); await c.launch(); ok('CHROME_PATH -> executablePath', c.calls[0].executablePath === 'C:\\x\\chrome.exe' && !c.calls[0].channel);
  c = fake(); applyLocalChrome(c, { MIRI_LOCAL_CHROME: '1' }); await c.launch({ executablePath: 'D:\\mine.exe' }); ok('a test that sets its own executablePath is never overridden', c.calls[0].executablePath === 'D:\\mine.exe' && !c.calls[0].channel);
  c = fake(); applyLocalChrome(c, { MIRI_LOCAL_CHROME: '1' }); applyLocalChrome(c, { MIRI_LOCAL_CHROME: '1' }); await c.launch(); ok('applying twice does not wrap twice', c.calls.length === 1);
  const o = { slowMo: 5 }; c = fake(); applyLocalChrome(c, { MIRI_LOCAL_CHROME: '1' }); await c.launch(o); ok('the caller\'s options object is not mutated', o.channel === undefined);
  console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' LOCAL-CHROME CONFIG TESTS PASSED (MOCKED)'); process.exit(fails ? 1 : 0);
})();
