'use strict';
// CP7-VPN: read-only catalogue. No orders, credential collection, payment or provider activation.
(function () {
  const { el, S } = UI;
  const copy = {
    ar: { name:'اشتراكات VPN', title:'Miri VPN', intro:'اختر مدة الاشتراك للاطلاع على الباقات المخطط لها. البيع غير متاح حالياً.', months:['شهر واحد','3 أشهر','6 أشهر','سنة واحدة'], price:'السعر لم يُحدد بعد', iqd:'الدينار العراقي', toman:'التومان الإيراني', choose:'عرض الباقة', selection:'الباقة المختارة', unavailable:'الشراء غير متاح حالياً', warning:'هذه معاينة للباقات فقط؛ لا دفع أو تفعيل أو إنشاء اشتراك حقيقي.', back:'العودة إلى الخدمات' },
    fa: { name:'اشتراک VPN', title:'Miri VPN', intro:'مدت اشتراک را برای مشاهده بسته‌های برنامه‌ریزی‌شده انتخاب کنید. فروش فعلاً فعال نیست.', months:['یک ماه','۳ ماه','۶ ماه','یک سال'], price:'قیمت هنوز تعیین نشده', iqd:'دینار عراق', toman:'تومان ایران', choose:'مشاهده بسته', selection:'بسته انتخاب‌شده', unavailable:'خرید فعلاً در دسترس نیست', warning:'این فقط پیش‌نمایش بسته‌هاست؛ پرداخت، فعال‌سازی یا اشتراک واقعی انجام نمی‌شود.', back:'بازگشت به خدمات' },
    en: { name:'VPN subscriptions', title:'Miri VPN', intro:'Choose a duration to view the planned plans. Sales are not available yet.', months:['1 month','3 months','6 months','1 year'], price:'Price not set', iqd:'Iraqi dinar', toman:'Iranian toman', choose:'View plan', selection:'Selected plan', unavailable:'Purchases not available yet', warning:'Catalogue preview only: no payment, activation or real subscription is created.', back:'Back to services' }
  };
  const plans = Object.freeze([1,3,6,12].map(months=>Object.freeze({months,iqd:null,toman:null,available:false})));
  for (const [language, strings] of Object.entries(copy)) T[language].svc.vpn=strings.name;
  if (!MI.SERVICES.some(s=>s.id==='vpn')) MI.SERVICES.push({id:'vpn',group:'digital',flow:'vpn',spec:''});
  const originalSvg=UI.svg;
  UI.svg=function(k){return originalSvg(k==='vpn'?'insurance':k);};
  function render(root, catalog = plans, loaded = false) {
    const c=copy[S.lang]||copy.ar;
    const section=el('section',undefined,'card',{'aria-label':c.title,'data-vpn-catalogue':'preview'});
    section.append(el('h2',c.title),el('p',c.intro,'muted'));
    const grid=el('div',undefined,'grid');
    const detail=el('div',undefined,'note',{'aria-live':'polite'});
    const controls=[];
    const cost = (value) => value === null ? c.price : new Intl.NumberFormat(S.lang).format(value);
    function select(i) {
      controls.forEach((button,j)=>button.setAttribute('aria-pressed',String(i===j)));
      detail.replaceChildren(el('strong',c.selection+': '+c.months[i]),el('p',c.iqd+': '+cost(catalog[i].iqd)+' / '+c.toman+': '+cost(catalog[i].toman)),el('p',c.unavailable));
    }
    catalog.forEach((plan,i)=>{
      const card=el('article',undefined,'card');
      card.append(el('h3',c.months[i]),el('p',c.iqd+': '+cost(plan.iqd),'muted'),el('p',c.toman+': '+cost(plan.toman),'muted'));
      const b=el('button',c.choose,'ghost2',{'aria-pressed':'false','data-vpn-months':String(plan.months)});
      b.type='button'; b.onclick=()=>select(i); controls.push(b); card.append(b);grid.append(card);
    });
    const back=el('a',c.back,'ghost2');back.href='#/home';
    section.append(grid,detail,el('p',c.warning,'note',{role:'status'}),back);
    root.append(section); select(0);
    if (window.MI_UNIFIED_CANDIDATE && !loaded) Api.get('/api/vpn/packages',{auth:false,retries:0}).then(r=>{
      if (!section.isConnected || !r.ok || !r.data.configured || r.data.salesEnabled !== false ||
          !Array.isArray(r.data.packages) || r.data.packages.length !== 4) return;
      root.removeChild(section); render(root,r.data.packages,true);
    });
  }
  window.MiriVpn=Object.freeze({plans,render});
})();
