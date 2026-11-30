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
module.exports = { applyLocalChrome };
if (require.main !== module && (process.env.MIRI_LOCAL_CHROME || process.env.CHROME_PATH)) {
  try { applyLocalChrome(require('playwright').chromium); console.log('[local-chrome] browser tests will use ' + (process.env.CHROME_PATH ? process.env.CHROME_PATH : 'the installed ' + (/edge/i.test(process.env.MIRI_LOCAL_CHROME) ? 'Microsoft Edge' : 'Google Chrome'))); }
  catch (e) { console.log('[local-chrome] could not enable it: ' + e.message); }
}
