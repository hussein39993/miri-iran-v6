'use strict';
// Standalone display-only R5.3.2 preview. No production backend imports or database access.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const publicRoot = path.join(__dirname, 'public');
const files = new Set(["/img/hero/imam-reza-dome-1280.avif", "/img/hero/imam-reza-dome-1280.jpg", "/img/hero/imam-reza-dome-1280.webp", "/img/hero/imam-reza-dome-1920.avif", "/img/hero/imam-reza-dome-1920.jpg", "/img/hero/imam-reza-dome-1920.webp", "/img/hero/imam-reza-dome-480.avif", "/img/hero/imam-reza-dome-480.jpg", "/img/hero/imam-reza-dome-480.webp", "/img/hero/imam-reza-dome-800.avif", "/img/hero/imam-reza-dome-800.jpg", "/img/hero/imam-reza-dome-800.webp", "/index.html", "/js/account.js", "/js/airport-combobox.js", "/js/api.js", "/js/app.js", "/js/boot-check.js", "/js/core.js", "/js/home-art.js", "/js/home-clock.js", "/js/home-config.js", "/js/home-flags.js", "/js/home-photo-lite.js", "/js/home-preload.js", "/js/home-style.js", "/js/home.js", "/js/i18n-home.js", "/js/i18n-r2.js", "/js/i18n.js", "/js/i18n3.js", "/js/i18n4.js", "/js/i18n5.js", "/js/i18n6.js", "/js/i18n7.js", "/js/i18n8.js", "/js/live-flights.js", "/js/map.js", "/js/mi-identity.js", "/js/preview-mode-r532.js", "/js/providers.js", "/js/taxi.js", "/js/ui.js", "/js/views.js", "/js/wallet-core.js", "/js/wallet-me-core.js", "/js/wallet-me.js", "/js/wallet.js", "/js/wizard.js", "/styles.css", "/wallet.css"]);
const types = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.jpg':'image/jpeg','.webp':'image/webp','.avif':'image/avif','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
const security = {'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Cache-Control':'no-store','Content-Security-Policy':"connect-src 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"};
const health = JSON.stringify({ok:true,status:'ok',mode:'preview',revision:'R5.3.2',database:false,bookings:false,payments:false});
function respond(req,res,status,type,body,extra={}) {
  const data=Buffer.isBuffer(body)?body:Buffer.from(body);
  res.writeHead(status,{...security,'Content-Type':type,'Content-Length':data.length,...extra});
  res.end(req.method==='HEAD'?undefined:data);
}
// Fail at startup if any public asset is missing, before advertising readiness.
const assets=new Map([...files].map(p=>[p,fs.readFileSync(path.join(publicRoot,p.slice(1)))]));
const server=http.createServer((req,res)=>{
  if(req.method!=='GET' && req.method!=='HEAD') return respond(req,res,405,'text/plain; charset=utf-8','Preview is read-only.',{'Allow':'GET, HEAD'});
  const raw=(req.url||'').split('?')[0];
  if(raw==='/api/health') return respond(req,res,200,'application/json; charset=utf-8',health);
  if(raw==='/api'||raw.startsWith('/api/')) return respond(req,res,503,'application/json; charset=utf-8',JSON.stringify({ok:false,error:'PREVIEW_ONLY',message:'Live services are disabled.'}));
  const p=raw==='/'?'/index.html':raw;
  if(!assets.has(p)) return respond(req,res,404,'text/plain; charset=utf-8','Not found.');
  return respond(req,res,200,types[path.extname(p)]||'application/octet-stream',assets.get(p));
});
server.listen(Number(process.env.PORT||10000),'0.0.0.0',()=>console.log('R5.3.2 preview ready; database, payments and booking disabled.'));
