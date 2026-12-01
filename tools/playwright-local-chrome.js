'use strict';
// OPTIONAL: run the browser tests with the Google Chrome / Microsoft Edge that is already installed, instead of Playwright's own
// downloaded Chromium. No test file is edited: this module is preloaded with `node -r` (or NODE_OPTIONS) and only adds
// `channel` / `executablePath` to chromium.launch() when the person asks for it. Without the switch it does nothing at all.
//   PowerShell:   $env:MIRI_LOCAL_CHROME = "1"            (uses the installed Google Chrome)
//                 $env:MIRI_LOCAL_CHROME = "msedge"       (uses the installed Microsoft Edge)
//                 $env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"   (an explicit file wins)
//   Then:         npm run test:all          (tools/run-all-tests.js preloads this file by itself)
// A test that passes a launch option of its own (executablePath / channel) is never overridden.
function applyLocalChrome(chromium, env = process.env) {
  const want = String(env.MIRI_LOCAL_CHROME || '').trim().toLowerCase(), exe = String(env.CHROME_PATH || '').trim();
  if (!want && !exe) return false;
  if (chromium.__miriLocalChrome) return true;
  const original = chromium.launch.bind(chromium), channel = want === 'msedge' || want === 'edge' ? 'msedge' : 'chrome';
  chromium.launch = function launch(options) {
    const o = Object.assign({}, options || {});
    if (!o.executablePath && !o.channel) { if (exe) o.executablePath = exe; else o.channel = channel; }
    return original(o);
  };
  chromium.__miriLocalChrome = true;
  return true;
}
// NODE_OPTIONS treats a backslash inside quotes as an escape character, so a Windows path such as C:\Users\me\app\tools\x.js would be
// mangled (and the preload silently lost). Forward slashes are valid on Windows and are never escaped.
function nodeOptionsFor(preloadPath, existing) { return ((existing || '') + ' --require "' + String(preloadPath).replace(/\\/g, '/') + '"').trim(); }
// Stage 3C prerequisite: the runner no longer uses NODE_OPTIONS at all (quoting and backslash rules differ between shells). It passes the preload
// as a normal argument: node --require <file> <test>. spawnSync with an argument array needs no quoting on any platform.
function nodeArgsFor(preloadPath, testFile) { return ['--require', String(preloadPath), testFile]; }
// Finds Playwright the same way the tests do (NODE_PATH, the project folder, the current folder), so the preload never fails where the tests work.
function loadPlaywright(req = require, env = process.env, cwd = process.cwd()) {
  const path = require('path'), extra = String(env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
  try { return req('playwright'); } catch (e1) {
    for (const dir of [cwd, path.resolve(__dirname, '..')].concat(extra)) { try { return req(req.resolve('playwright', { paths: [dir] })); } catch (_) { /* try the next folder */ } }
    throw e1;
  }
}
module.exports = { applyLocalChrome, nodeOptionsFor, nodeArgsFor, loadPlaywright };
if (require.main !== module && (process.env.MIRI_LOCAL_CHROME || process.env.CHROME_PATH)) {
  try { applyLocalChrome(loadPlaywright().chromium); console.log('[local-chrome] browser tests will use ' + (process.env.CHROME_PATH ? process.env.CHROME_PATH : 'the installed ' + (/edge/i.test(process.env.MIRI_LOCAL_CHROME) ? 'Microsoft Edge' : 'Google Chrome'))); }
  catch (e) { console.log('[local-chrome] could not enable it: ' + e.message); }
}
