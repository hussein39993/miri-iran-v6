'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=__dirname, content=p=>fs.readFileSync(path.join(root,p),'utf8');
assert(content('public/index.html').includes('js/vpn.js'));
assert(content('server.cjs').includes('"/js/vpn.js"'));
assert(content('server.cjs').includes('vpnSales:false'));
assert(content('public/js/views.js').includes("s.flow === 'vpn'"));
const src=content('public/js/vpn.js');
const nodes=[];
function el(tag,text,cls,attrs){const n={tag,text,cls,attrs:{...attrs},children:[],append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items},setAttribute(k,v){this.attrs[k]=v}};nodes.push(n);return n;}
const T={ar:{svc:{}},fa:{svc:{}},en:{svc:{}}},MI={SERVICES:[]},UI={el,S:{lang:'ar'},svg:k=>k};
const ctx={T,MI,UI,window:{},fetch(){throw Error('network must not be used')}};
vm.runInNewContext(src,ctx);
assert.equal(MI.SERVICES.filter(x=>x.id==='vpn').length,1);
assert.equal(MI.SERVICES[0].group,'digital');
assert.deepEqual(Array.from(ctx.window.MiriVpn.plans,p=>p.months),[1,3,6,12]);
for(const p of ctx.window.MiriVpn.plans){assert.equal(p.iqd,null);assert.equal(p.toman,null);assert.equal(p.available,false)}
for(const lang of ['ar','fa','en']){
 UI.S.lang=lang;nodes.length=0;const div=el('div');ctx.window.MiriVpn.render(div);
 const buttons=nodes.filter(n=>n.tag==='button');
 assert.equal(buttons.length,4);assert.equal(buttons[0].attrs['aria-pressed'],'true');
 buttons[3].onclick();assert.equal(buttons[0].attrs['aria-pressed'],'false');assert.equal(buttons[3].attrs['aria-pressed'],'true');
 assert(!nodes.some(n=>['form','input'].includes(n.tag)));
 assert(T[lang].svc.vpn);
}
assert.equal(UI.svg('vpn'),'insurance');
console.log('PASS: registry, languages, four unavailable plans, null pricing, selection, no form/network, icon, assets and fail-closed sales.');
