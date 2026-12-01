'use strict';
// MOCKED test of tools/playwright-local-chrome.js (no browser is started, nothing is downloaded).
const { applyLocalChrome, nodeOptionsFor, nodeArgsFor, loadPlaywright } = require('../tools/playwright-local-chrome');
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
  ok('NODE_OPTIONS: Windows backslashes become forward slashes (they would be eaten as escapes)', nodeOptionsFor('C:\\Users\\Me User\\miri\\tools\\playwright-local-chrome.js', '') === '--require "C:/Users/Me User/miri/tools/playwright-local-chrome.js"');
  ok('NODE_OPTIONS: existing options are kept', nodeOptionsFor('/a/b.js', '--max-old-space-size=512') === '--max-old-space-size=512 --require "/a/b.js"');
  ok('RUNNER: the preload is passed as separate arguments (no NODE_OPTIONS, no quoting, spaces and backslashes are safe)', JSON.stringify(nodeArgsFor('C:\\Users\\Me User\\x\\p.js', 'tests/a.js')) === JSON.stringify(['--require', 'C:\\Users\\Me User\\x\\p.js', 'tests/a.js']));
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'tools', 'run-all-tests.js'), 'utf8');
  ok('RUNNER: run-all-tests.js no longer sets NODE_OPTIONS', !/NODE_OPTIONS/.test(src.replace(/\/\/.*$/gm, '')) && /argsFor\(file, browser\)/.test(src));
  const seen = []; const fakeReq = Object.assign(m => { seen.push('direct'); throw new Error('not here'); }, { resolve: (m, o) => { if (o.paths[0] !== '/d/pw') throw new Error('no'); return '/d/pw/node_modules/playwright'; } });
  const viaPath = loadPlaywright(Object.assign(m => { if (m === '/d/pw/node_modules/playwright') return { chromium: 1 }; throw new Error('missing'); }, { resolve: fakeReq.resolve }), { NODE_PATH: '/d/pw' }, 'C:/cwd');
  ok('PLAYWRIGHT: found through NODE_PATH when the plain require fails', viaPath && viaPath.chromium === 1);
  ok('PLAYWRIGHT: a clear error is thrown when it is nowhere', (() => { try { loadPlaywright(Object.assign(() => { throw new Error('missing'); }, { resolve: () => { throw new Error('no'); } }), {}, 'C:/cwd'); return false; } catch (e) { return /missing/.test(e.message); } })());
  console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' LOCAL-CHROME CONFIG TESTS PASSED (MOCKED)'); process.exit(fails ? 1 : 0);
})();
