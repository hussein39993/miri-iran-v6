'use strict';
// Preview-only adapter. No database, booking routes, payments, passenger PII or production credentials.
const { loadConfig, validateBaseUrl, CapabilityRegistry } = require('./vendor/core');
const { createTransport, FLIGHT_OPS } = require('./vendor/transport');
const { SnappFlightClient } = require('./vendor/flight/client');
const { IR_AIRPORTS, validateSearch } = require('./vendor/flight/validate');
const { flightOfferDto } = require('./vendor/public');
const crypto = require('node:crypto');
const HOST = 'https://b2bapiv2.st-beta.dev/flight';
const CODES = new Set(['THR','IKA','MHD','KIH','SYZ','IFN','AWZ','TBZ','KSH','AFZ','BGW','NJF','BSR','EBL','ISU']);
const iran = new Set([...IR_AIRPORTS, 'AFZ']);
const error = (status, code) => ({status, body:{ok:false, code, testMode:true}});
const success = (results, excluded=0) => ({status:200, body:{ok:true, testMode:true, source:'snapptrip-sandbox', fictional:false, results, returnResults:[], meta:{excluded:{routeMismatch:excluded}}}});
const displayCode = s => typeof s === 'string' && /^[A-Z0-9 -]{1,16}$/i.test(s) ? s : '';
const dateTime = s => typeof s==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(s) && Number.isFinite(Date.parse(s));
function project(offer, query, index) {
  const dto = flightOfferDto('preview-'+index,offer,{mode:'sandbox',evidence:'SANDBOX_VERIFIED'});
  if(dto.priceBlocked || !['IRR','IRT'].includes(dto.price.currency) || !Number.isSafeInteger(dto.price.total) || dto.price.total < 0 || dto.legs.length !== query.legs.length) return null;
  for (let n=0;n<dto.legs.length;n++) {
    const leg=dto.legs[n], req=query.legs[n], s=leg.segments;
    if(!s.length || s[0].from!==req.origin || s.at(-1).to!==req.destination || s[0].departs.slice(0,10)!==req.date ||
      !Number.isSafeInteger(leg.stops)||leg.stops<0 || s.some((x,i)=>!dateTime(x.departs)||!dateTime(x.arrives)||!displayCode(x.marketingCarrier)||!displayCode(x.flightNumber)||!displayCode(x.operatingCarrier)||(i&&s[i-1].to!==x.from))) return null;
  }
  const first=dto.legs[0], segments=first.segments, start=segments[0], end=segments.at(-1);
  const ret=dto.legs[1], retStart=ret?.segments[0], retEnd=ret?.segments.at(-1);
  const duration=offer.legs[0].segments.every(s=>Number.isSafeInteger(s.durationMin)&&s.durationMin>=0&&s.durationMin<=14400) ?
     offer.legs[0].segments.reduce((n,s)=>n+s.durationMin,0) : null;
  return {id:'preview-'+index, source:'snapptrip-sandbox', fictional:false, testMode:true,
    airline:segments.map(s=>displayCode(s.marketingCarrier)).join(' / '),
    operatingCarrier:segments.map(s=>displayCode(s.operatingCarrier)).join(' / '),
    flightNumber:segments.map(s=>displayCode(s.flightNumber)).join(' / '),
    from:start.from,to:end.to,departureDate:start.departs.slice(0,10),routeVerified:true,
    departure:start.departs.slice(11,16),arrival:end.arrives.slice(11,16),durationMinutes:duration,stops:Math.max(...dto.legs.map(l=>l.stops)),
    baggage:typeof start.baggage==='string'&&/^\d{1,3}\s*(?:KG|K|PC)$/i.test(start.baggage)?start.baggage:'-',cabin:displayCode(start.cabin)||query.cabin,
    returnSummary:ret ? retStart.from+' → '+retEnd.to+' · '+retStart.departs.slice(0,10)+' · '+retStart.departs.slice(11,16)+'–'+retEnd.arrives.slice(11,16) : null,
    price:{amountToman:dto.price.currency==='IRR'?dto.price.total/10:dto.price.total,currency:'IRT'},
    supplierPrice:{amount:dto.price.total,currency:dto.price.currency}};
}
async function boundedSend(req) {
  if(req.method!=='POST'||req.url!==HOST+'/api/v1/search') throw Error('refused');
  const r=await fetch(req.url,{method:'POST',headers:req.headers,body:req.body,redirect:'manual',signal:req.signal});
  if(r.status<200||r.status>=300) { await r.body?.cancel();return {status:r.status,body:''}; }
  const chunks=[];let size=0;
  for await(const c of r.body){size+=c.length;if(size>1048576)throw Error('response limit');chunks.push(c);}
  return {status:r.status,body:Buffer.concat(chunks).toString('utf8')};
}
function createSandboxSearch({env=process.env,send=boundedSend,now=Date.now}={}) {
  let cfg,client; const budget=[];
  const cache=new Map();
  try {
    cfg=loadConfig(env);
    if(cfg.mode==='sandbox'&&cfg.flightEnabled&&cfg.readApproved&&!cfg.mutationsApproved&&!cfg.hotelEnabled&&cfg.secret('flight')) {
      const base=validateBaseUrl('flight',cfg.flightBaseUrl);
      const registry=new CapabilityRegistry();
      registry.register({service:'flight',supplier:'snapptrip',environment:'sandbox',operations:['search'],evidence:'SANDBOX_VERIFIED'});
      const transport=createTransport({service:'flight',base,ops:{search:FLIGHT_OPS.search},send,apiKey:()=>cfg.secret('flight'),gates:{reads:true,mutations:false},limits:{ratePerMin:3,maxConcurrent:1,maxRetries:0,timeoutMs:20000},now});
      client=new SnappFlightClient({transport,registry,environment:'sandbox',now});
    }
  } catch { /* fail closed without logging configuration or secrets */ }
  let busy=false;
  async function search(raw) {
    if(!client)return error(503,'SANDBOX_NOT_CONFIGURED');
    if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!['adult','child','infant','tripType','legs','cabin'].includes(k)))return error(400,'SEARCH_INVALID');
    if(!Array.isArray(raw.legs)||raw.legs.some(l=>!l||typeof l!=='object'||Object.keys(l).some(k=>!['origin','destination','date'].includes(k))||!CODES.has(l.origin)||!CODES.has(l.destination)||!/^\d{4}-\d{2}-\d{2}$/.test(l.date)))return error(400,'SEARCH_INVALID');
    // AFZ is not in the original verified mapper's domestic classification. Refuse rather than send the wrong route type.
    if(raw.legs.some(l=>[l.origin,l.destination].includes('AFZ')))return error(400,'ROUTE_NOT_VERIFIED');
    let v;try{v=validateSearch(raw,{now:now(),iranAirports:iran});}catch{return error(400,'SEARCH_INVALID');}
    if(!['ECONOMY','BUSINESS'].includes(raw.cabin))return error(400,'SEARCH_INVALID');
    const ts=now(), key=crypto.createHash('sha256').update(JSON.stringify(v.body)).digest('hex');
    for(const [k,x] of cache)if(ts-x.ts>300000)cache.delete(k);
    if(cache.has(key))return cache.get(key).result;
    while(budget.length&&ts-budget[0]>=86400000)budget.shift();
    if(budget.length>=30||budget.filter(t=>ts-t<60000).length>=3||busy)return error(429,'SANDBOX_QUOTA');
    budget.push(ts);busy=true;
    try {
      const r=await client.search(raw);
      if(r.outcome==='no_results') {const result=success([]);cache.set(key,{ts,result});return result;}
      if(r.outcome!=='success')return error(502,'SANDBOX_UNAVAILABLE');
      const results=r.offers.slice(0,100).map((o,i)=>project(o,raw,i)).filter(Boolean);
      if(!results.length&&r.offers.length)return error(502,'SANDBOX_UNVERIFIED_RESULTS');
      const result=success(results,r.offers.length-results.length);cache.set(key,{ts,result});return result;
    } catch {return error(502,'SANDBOX_UNAVAILABLE');}
    finally{busy=false;}
  }
  return {configured:!!client,search};
}
module.exports={createSandboxSearch,project};
