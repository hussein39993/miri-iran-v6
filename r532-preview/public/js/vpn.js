'use strict';
// CP7-VPN: catalogue + (R6.4) SANDBOX test orders paid from the wallet when the server reports testOrders:true. Real sales stay disabled (salesEnabled:false).
(function () {
  const { el, S } = UI;
  const copy = {
    ar: { name:'اشتراكات VPN', title:'Miri VPN', intro:'اختر مدة الاشتراك للاطلاع على الباقات المخطط لها. البيع غير متاح حالياً.', months:['شهر واحد','3 أشهر','6 أشهر','سنة واحدة'], price:'السعر لم يُحدد بعد', iqd:'الدينار العراقي', toman:'التومان الإيراني', choose:'عرض الباقة', selection:'الباقة المختارة', unavailable:'الشراء غير متاح حالياً', warning:'هذه معاينة للباقات فقط؛ لا دفع أو تفعيل أو إنشاء اشتراك حقيقي.', back:'العودة إلى الخدمات' },
    fa: { name:'اشتراک VPN', title:'Miri VPN', intro:'مدت اشتراک را برای مشاهده بسته‌های برنامه‌ریزی‌شده انتخاب کنید. فروش فعلاً فعال نیست.', months:['یک ماه','۳ ماه','۶ ماه','یک سال'], price:'قیمت هنوز تعیین نشده', iqd:'دینار عراق', toman:'تومان ایران', choose:'مشاهده بسته', selection:'بسته انتخاب‌شده', unavailable:'خرید فعلاً در دسترس نیست', warning:'این فقط پیش‌نمایش بسته‌هاست؛ پرداخت، فعال‌سازی یا اشتراک واقعی انجام نمی‌شود.', back:'بازگشت به خدمات' },
    en: { name:'VPN subscriptions', title:'Miri VPN', intro:'Choose a duration to view the planned plans. Sales are not available yet.', months:['1 month','3 months','6 months','1 year'], price:'Price not set', iqd:'Iraqi dinar', toman:'Iranian toman', choose:'View plan', selection:'Selected plan', unavailable:'Purchases not available yet', warning:'Catalogue preview only: no payment, activation or real subscription is created.', back:'Back to services' }
  };
  const OC = {
    ar: { order: 'طلب تجريبي من المحفظة (Sandbox)', login: 'سجّل الدخول لطلب اشتراك تجريبي.', confirm: 'تأكيد طلب تجريبي بقيمة {p} تومان من محفظتك؟ (بيئة اختبار: الإعدادات وهمية وليست VPN حقيقياً)', mine: 'اشتراكاتي التجريبية', show: 'عرض الإعدادات', retry: 'لم يصل الرد. أعد المحاولة بنفس الطلب (لن يُخصم مرتين).', st: { delivered: 'مُسلَّم', failed: 'فشل (أُعيد المبلغ)', provision_unknown: 'قيد التأكيد (المبلغ محجوز)', refunded: 'مُسترد', funds_held: 'قيد التنفيذ', provisioning: 'قيد التنفيذ' }, err: { INSUFFICIENT_FUNDS: 'رصيد المحفظة غير كافٍ.', PRICE_CHANGED: 'تغيّر السعر. راجع السعر الجديد.', VPN_SALES_DISABLED: 'البيع غير متاح.' } },
    fa: { order: 'سفارش آزمایشی از کیف پول (Sandbox)', login: 'برای سفارش آزمایشی وارد شوید.', confirm: 'سفارش آزمایشی به مبلغ {p} تومان از کیف پول تأیید شود؟ (محیط آزمایشی: تنظیمات ساختگی است)', mine: 'اشتراک‌های آزمایشی من', show: 'نمایش تنظیمات', retry: 'پاسخ نرسید. همان سفارش را دوباره بفرستید (دوبار کسر نمی‌شود).', st: { delivered: 'تحویل شد', failed: 'ناموفق (مبلغ برگشت)', provision_unknown: 'در انتظار تأیید (مبلغ رزرو)', refunded: 'بازپرداخت شد', funds_held: 'در حال انجام', provisioning: 'در حال انجام' }, err: { INSUFFICIENT_FUNDS: 'موجودی کافی نیست.', PRICE_CHANGED: 'قیمت تغییر کرد.', VPN_SALES_DISABLED: 'فروش فعال نیست.' } },
    en: { order: 'Test order from wallet (Sandbox)', login: 'Sign in to place a test order.', confirm: 'Confirm a test order of {p} toman from your wallet? (Sandbox: the configuration is fake, not a working VPN)', mine: 'My test subscriptions', show: 'Show configuration', retry: 'No answer received. Retry the same order (you will not be charged twice).', st: { delivered: 'Delivered', failed: 'Failed (refunded to wallet)', provision_unknown: 'Being confirmed (amount reserved)', refunded: 'Refunded', funds_held: 'In progress', provisioning: 'In progress' }, err: { INSUFFICIENT_FUNDS: 'Not enough wallet balance.', PRICE_CHANGED: 'The price changed.', VPN_SALES_DISABLED: 'Sales are not available.' } }
  };
  const newKey = () => 'vpn-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
  function ordersBox(c, oc) {
    const box = el('div', undefined, 'card', { 'data-vpn-orders': '' }), list = el('div');
    box.append(el('h3', oc.mine), list);
    async function load() {
      const r = await Api.get('/api/vpn/orders', { retries: 1 }); if (!r.ok) { list.replaceChildren(); return; }
      list.replaceChildren(...r.data.orders.map(o => {
        const row = el('div', undefined, 'note', { 'data-vpn-order': o.orderNo }), out = el('pre', '', 'ltr');
        row.append(el('strong', o.orderNo + ' · ' + c.months[[1, 3, 6, 12].indexOf(o.months)]), el('p', (oc.st[o.status] || o.status) + ' · ' + new Intl.NumberFormat(S.lang).format(o.priceToman) + ' ' + c.toman, 'muted'));
        if (o.deliveryAvailable) { const b = el('button', oc.show, 'ghost2'); b.type = 'button'; b.onclick = async () => { const d = await Api.get('/api/vpn/orders/' + o.orderNo + '/delivery', { retries: 0 }); out.textContent = d.ok ? d.data.config : (d.error.message || d.error.code); }; row.append(b, out); }
        return row;
      }));
    }
    box.load = load; load(); return box;
  }
  const plans = Object.freeze([1,3,6,12].map(months=>Object.freeze({months,iqd:null,toman:null,available:false})));
  for (const [language, strings] of Object.entries(copy)) T[language].svc.vpn=strings.name;
  if (!MI.SERVICES.some(s=>s.id==='vpn')) MI.SERVICES.push({id:'vpn',group:'digital',flow:'vpn',spec:''});
  const originalSvg=UI.svg;
  UI.svg=function(k){return originalSvg(k==='vpn'?'insurance':k);};
  function render(root, catalog = plans, loaded = false, testOrders = false) {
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
      if (testOrders && catalog[i].toman !== null) detail.append(orderButton(catalog[i]));
    }
    // R6.4 sandbox test order: one Idempotency-Key per intention, kept for retries until the server gives a definite answer.
    let pendingKey = null, orders = null;
    function orderButton(plan) {
      const oc = OC[S.lang] || OC.ar, msg = el('p', '', 'note', { role: 'status' });
      if (!Api.token.get()) { const a = el('a', oc.login, 'ghost2'); a.href = '#/profile'; const d = el('div'); d.append(a); return d; }
      const b = el('button', oc.order, 'cta', { 'data-vpn-order-button': String(plan.months) }); b.type = 'button';
      b.onclick = async () => {
        if (!confirm(oc.confirm.replace('{p}', new Intl.NumberFormat(S.lang).format(plan.toman)))) return;
        b.disabled = true; pendingKey = pendingKey || newKey();
        const r = await Api.post('/api/vpn/orders', { months: plan.months, expectedPriceToman: plan.toman }, { idempotencyKey: pendingKey, timeout: 30000 });
        b.disabled = false;
        if (r.status === 0 || r.status >= 500) { msg.textContent = oc.retry; return; }   // unknown: keep the same key
        pendingKey = null;
        msg.textContent = r.ok ? (oc.st[r.data.status] || r.data.status) + ' · ' + r.data.orderNo : (oc.err[r.error.code] || r.error.message || r.error.code);
        if (orders) orders.load();
      };
      const d = el('div'); d.append(b, msg); return d;
    }
    catalog.forEach((plan,i)=>{
      const card=el('article',undefined,'card');
      card.append(el('h3',c.months[i]),el('p',c.iqd+': '+cost(plan.iqd),'muted'),el('p',c.toman+': '+cost(plan.toman),'muted'));
      const b=el('button',c.choose,'ghost2',{'aria-pressed':'false','data-vpn-months':String(plan.months)});
      b.type='button'; b.onclick=()=>select(i); controls.push(b); card.append(b);grid.append(card);
    });
    const back=el('a',c.back,'ghost2');back.href='#/home';
    section.append(grid,detail,el('p',c.warning,'note',{role:'status'}),back);
    if (testOrders && Api.token.get()) { orders = ordersBox(c, OC[S.lang] || OC.ar); section.append(orders); }
    root.append(section); select(0);
    if (window.MI_UNIFIED_CANDIDATE && !loaded) Api.get('/api/vpn/packages',{auth:false,retries:0}).then(r=>{
      if (!section.isConnected || !r.ok || !r.data.configured || r.data.salesEnabled !== false ||
          !Array.isArray(r.data.packages) || r.data.packages.length !== 4) return;
      root.removeChild(section); render(root,r.data.packages,true,r.data.testOrders === true);
    });
  }
  window.MiriVpn=Object.freeze({plans,render});
})();
