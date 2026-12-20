'use strict';
const assert=require('node:assert/strict');
const {createSandboxSearch}=require('./sandbox-search.cjs');
const seg = (o = {}) => ({ departureAirportLocationCode: 'THR', arrivalAirportLocationCode: 'MHD', departureDateTime: '2027-02-10T08:00:00+03:30', arrivalDateTime: '2027-02-10T09:30:00+03:30', flightNumber: 'XY100', marketingAirlineCode: 'XY', operatingAirline: { code: 'XY', flightNumber: '100', equipment: 'A320' }, cabinClassCode: 'ECONOMY', resBookDesigCode: 'Y', journeyDurationPerMinute: 90, connectionTimePerMinute: 0, seatsRemaining: 5, stopQuantity: 0, baggage: '20KG', isCharter: false, isReturn: false, ...o });
const fare = (o = {}) => ({ baseFare: 9000000, totalFare: 10000000, totalTax: 1000000, totalCommission: 300000, totalChargeable: 9700000, serviceTax: 0, currency: 'IRR', ...o });
const itin = (o = {}) => ({ fareSourceCode: 'FSC-SYN-' + (o.n || 1) + '-' + 'a'.repeat(30), directionInd: 'ONE_WAY', validatingAirlineCode: 'XY', originDestinationOptions: [{ flightSegments: [seg(o.seg)] }],
  airItineraryPricingInfo: { itinTotalFare: fare(o.fare), ptcFareBreakdowns: [{ passengerTypeQuantity: { passengerType: 'ADT', quantity: 1 }, passengerFare: { baseFare: 9000000, totalFare: 10000000, serviceTax: 0, commission: 300000, priceCitizen: 7777, currency: 'IRR', taxes: [{ amount: 1000000, currency: 'IRR' }] } }] },
  cancellationPolicies: [{ origin: 'THR', destination: 'MHD', description: 'Synthetic policy text', adultPenaltyPercentage: 10, childPenaltyPercentage: 10, infantPenaltyPercentage: 0 }] });
const searchOk = (items) => ({ success: true, searchId: 4242, resultStatus: 'FOUND', pricedItineraries: items || [itin()] });
const searchNone = { success: true, searchId: 4243, resultStatus: 'NO_RESULTS', pricedItineraries: [] };
const SEARCH_REQ = { adult: 1, child: 0, infant: 0, tripType: 'ONE_WAY', legs: [{ origin: 'THR', destination: 'MHD', date: '2027-02-10' }] };
const F={seg,fare,itin,searchOk,searchNone,SEARCH_REQ};
const base={...F.SEARCH_REQ,cabin:'ECONOMY'};
const env={SNAPPTRIP_MODE:'sandbox',SNAPPTRIP_FLIGHT_ENABLED:'true',SNAPPTRIP_SANDBOX_READ_APPROVED:'true',SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED:'false',SNAPPTRIP_HOTEL_ENABLED:'false',SNAPPTRIP_FLIGHT_SANDBOX_BASE_URL:'https://b2bapiv2.st-beta.dev/flight',SNAPPTRIP_FLIGHT_SANDBOX_API_KEY:'synthetic-unit-test-only'};
const now=()=>Date.parse('2026-12-20T00:00:00Z');
let calls=0;
const sample=F.itin();delete sample.airItineraryPricingInfo.itinTotalFare.baseFare;delete sample.airItineraryPricingInfo.ptcFareBreakdowns[0].passengerFare.baseFare;sample.airItineraryPricingInfo.ptcFareBreakdowns.push({passengerTypeQuantity:{passengerType:'CHD',quantity:0},passengerFare:{currency:'IRR',totalFare:0}});
const inject=doc=>async req=>{calls++;assert.equal(req.url,'https://b2bapiv2.st-beta.dev/flight/api/v1/search');assert.equal(req.method,'POST');return {status:200,body:JSON.stringify(doc)};};
(async()=>{
 const svc=createSandboxSearch({env,now,send:inject(F.searchOk([sample]))});
 assert(svc.configured);
 const r=await svc.search(base);assert.equal(r.status,200);assert.equal(r.body.results[0].price.amountToman,1000000);assert.equal(r.body.results[0].testMode,true);assert.equal(r.body.results[0].source,'snapptrip-sandbox');assert(!JSON.stringify(r.body).includes('FSC-SYN'));assert(!JSON.stringify(r.body).includes('synthetic-unit-test-only'));
 assert.equal((await svc.search(base)).status,200);assert.equal(calls,1);
 assert.equal((await svc.search({...base,phone:'fake'})).status,400);assert.equal(calls,1);
 assert.equal((await svc.search({...base,legs:[{origin:'BGW',destination:'NJF',date:'2027-02-10'}]})).status,400);
 assert.equal((await createSandboxSearch({env:{...env,SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED:'true'},send:inject({}),now}).search(base)).status,503);
 assert.equal((await createSandboxSearch({env:{...env,SNAPPTRIP_MODE:'production'},send:inject({}),now}).search(base)).status,503);
 assert.equal((await createSandboxSearch({env:{...env,SNAPPTRIP_FLIGHT_SANDBOX_BASE_URL:'https://b2bapiv2.snapptrip.com/flight'},send:inject({}),now}).search(base)).status,503);
 assert.equal((await createSandboxSearch({env:{},send:inject({}),now}).search(base)).status,503);
 const invalid=F.itin({seg:{arrivalAirportLocationCode:'KIH'}});assert.equal((await createSandboxSearch({env,now,send:inject(F.searchOk([invalid]))}).search(base)).status,502);
 const no=await createSandboxSearch({env,now,send:inject(F.searchNone)}).search(base);assert.equal(no.status,200);assert.equal(no.body.results.length,0);
 const rt=F.itin();rt.originDestinationOptions.push({flightSegments:[F.seg({departureAirportLocationCode:'MHD',arrivalAirportLocationCode:'THR',departureDateTime:'2027-02-12T08:00:00+03:30',arrivalDateTime:'2027-02-12T09:30:00+03:30'})]});let rr=await createSandboxSearch({env,now,send:inject(F.searchOk([rt]))}).search({...base,tripType:'RETURN',legs:[...base.legs,{origin:'MHD',destination:'THR',date:'2027-02-12'}]});assert.equal(rr.status,200);assert(rr.body.results[0].returnSummary.includes('2027-02-12'));assert.equal(rr.body.results[0].price.amountToman,1000000);
 const budget=createSandboxSearch({env,now,send:inject(F.searchNone)});for(let x=0;x<3;x++)assert.equal((await budget.search({...base,legs:[{...base.legs[0],date:'2027-02-'+(10+x)}]})).status,200);
 assert.equal((await budget.search({...base,legs:[{...base.legs[0],date:'2027-02-13'}]})).status,429);
 console.log('PASS: sandbox configuration, missing-base-fare, cache, no PII/ref exposure, route validation, no-results, round-trip total, quota, production refused.');
})().catch(e=>{console.error(e);process.exitCode=1;});
