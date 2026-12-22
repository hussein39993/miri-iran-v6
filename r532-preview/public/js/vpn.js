'use strict';
// R7.1 VPN plans (owner request 2026-12-22): plans managed by the owner in the admin panel, ordered MANUALLY over WhatsApp.
// Nothing is charged to the wallet and no subscription is created; the button opens WhatsApp with a prepared message
// (plan name, plan number, GB, months, IQD and Toman prices). The server records the press (no personal data).
(function () {
  const { el, S } = UI;
  const copy = {
    ar: { name: 'اشتراكات VPN', title: 'باقات Miri VPN', intro: 'اختر الباقة المناسبة واطلبها عبر واتساب. يتم التواصل والدفع يدوياً مع فريقنا، ولا يُخصم أي مبلغ من محفظتك.',
      gb: 'غيغابايت', months: n => n === 1 ? 'شهر واحد' : n === 2 ? 'شهران' : n <= 10 ? n + ' أشهر' : n + ' شهراً', iqd: 'دينار عراقي', toman: 'تومان', no: 'رقم الباقة',
      order: 'اطلب عبر واتساب', opening: 'جارٍ فتح واتساب…', empty: 'لا توجد باقات متاحة حالياً. يرجى المحاولة لاحقاً.', noWa: 'الطلب عبر واتساب غير متاح حالياً. يرجى المحاولة لاحقاً.',
      fail: 'تعذّر تجهيز الطلب. حاول مرة أخرى.', manual: 'الدفع وتفعيل الاشتراك يتمان يدوياً بعد التواصل مع الفريق.', back: 'العودة للرئيسية', loading: 'جارٍ تحميل الباقات…', popup: 'إذا لم يُفتح واتساب، اضغط هنا' },
    fa: { name: 'اشتراک VPN', title: 'بسته‌های Miri VPN', intro: 'بستهٔ مناسب را انتخاب کنید و از طریق واتس‌اپ سفارش دهید. هماهنگی و پرداخت به‌صورت دستی با تیم ما انجام می‌شود و مبلغی از کیف پول شما کسر نمی‌شود.',
      gb: 'گیگابایت', months: n => n + ' ماه', iqd: 'دینار عراق', toman: 'تومان', no: 'شمارهٔ بسته',
      order: 'سفارش از طریق واتس‌اپ', opening: 'در حال باز کردن واتس‌اپ…', empty: 'در حال حاضر بسته‌ای موجود نیست. لطفاً بعداً دوباره تلاش کنید.', noWa: 'سفارش از طریق واتس‌اپ فعلاً در دسترس نیست. لطفاً بعداً تلاش کنید.',
      fail: 'آماده‌سازی سفارش ممکن نشد. دوباره تلاش کنید.', manual: 'پرداخت و فعال‌سازی اشتراک پس از گفت‌وگو با تیم به‌صورت دستی انجام می‌شود.', back: 'بازگشت به خانه', loading: 'در حال بارگذاری بسته‌ها…', popup: 'اگر واتس‌اپ باز نشد، اینجا را بزنید' },
    en: { name: 'VPN subscriptions', title: 'Miri VPN plans', intro: 'Pick a plan and order it on WhatsApp. Our team arranges payment and activation manually; nothing is charged to your wallet.',
      gb: 'GB', months: n => n === 1 ? '1 month' : n + ' months', iqd: 'IQD', toman: 'Toman', no: 'Plan no.',
      order: 'Order on WhatsApp', opening: 'Opening WhatsApp…', empty: 'No plans are available right now. Please try again later.', noWa: 'Ordering on WhatsApp is not available right now. Please try again later.',
      fail: 'Could not prepare the order. Please try again.', manual: 'Payment and activation are handled manually after you contact the team.', back: 'Back to home', loading: 'Loading plans…', popup: 'If WhatsApp did not open, tap here' }
  };
  for (const [language, strings] of Object.entries(copy)) T[language].svc.vpn = strings.name;
  if (!MI.SERVICES.some(s => s.id === 'vpn')) MI.SERVICES.push({ id: 'vpn', group: 'digital', flow: 'vpn', spec: '' });
  const originalSvg = UI.svg;
  UI.svg = function (k) { return originalSvg(k === 'vpn' ? 'insurance' : k); };
  const num = v => new Intl.NumberFormat(S.lang === 'fa' ? 'fa-IR' : S.lang === 'ar' ? 'ar-IQ' : 'en-US').format(v);

  function planCard(p, c, wa) {
    const card = el('article', undefined, 'card vpn-plan', { 'data-vpn-plan': p.planNo });
    const name = p.name[S.lang] || p.name.en, desc = p.description && (p.description[S.lang] || p.description.en);
    const msg = el('p', '', 'note', { role: 'status', 'aria-live': 'polite' });
    const no = el('p', c.no + ': ', 'muted'); no.append(el('bdi', p.planNo, 'nowrap', { dir: 'ltr' }));
    card.append(el('h3', name), no,
      el('p', num(p.dataGb) + ' ' + c.gb + ' · ' + c.months(p.months), 'vpn-spec'),
      el('p', num(p.priceIqd) + ' ' + c.iqd, 'price'), el('p', num(p.priceToman) + ' ' + c.toman, 'price muted'));
    if (desc) card.append(el('p', desc, 'muted'));
    const b = el('button', c.order, 'cta', { 'data-vpn-whatsapp': p.planNo }); b.type = 'button'; b.disabled = !wa;
    b.onclick = async () => {
      // open the tab synchronously (popup blockers), then point it at WhatsApp once the server prepared the message
      const w = window.open('', '_blank'); b.disabled = true; msg.textContent = c.opening;
      const r = await Api.post('/api/vpn/inquiries', { planId: p.id, lang: S.lang }, { auth: false, retries: 0, timeout: 15000 });
      b.disabled = false;
      if (!r.ok || !r.data.url) { if (w) w.close(); msg.textContent = r.error && r.error.code === 'WHATSAPP_NOT_SET' ? c.noWa : c.fail; return; }
      if (w) { try { w.opener = null; w.location.href = r.data.url; } catch (_) { /* ignore */ } }
      const a = el('a', c.popup, 'ghost2', { href: r.data.url, target: '_blank', rel: 'noopener noreferrer', 'data-vpn-wa-link': '' });
      msg.replaceChildren(a);
    };
    card.append(b, msg); return card;
  }
  function render(root) {
    const c = copy[S.lang] || copy.ar;
    const section = el('section', undefined, 'card', { 'aria-label': c.title, 'data-vpn-catalogue': 'plans' });
    const grid = el('div', undefined, 'vpn-plans'), status = el('p', c.loading, 'muted', { role: 'status' });
    const back = el('a', c.back, 'ghost2'); back.href = '#/home';
    section.append(el('h2', c.title), el('p', c.intro, 'muted'), status, grid, el('p', c.manual, 'note'), back);
    root.append(section);
    Api.get('/api/vpn/plans', { auth: false, retries: 1 }).then(r => {
      if (!section.isConnected) return;
      if (!r.ok) { status.textContent = c.fail; return; }
      const list = Array.isArray(r.data.plans) ? r.data.plans : [];
      if (!list.length) { status.textContent = c.empty; return; }
      status.textContent = r.data.whatsapp ? '' : c.noWa; status.hidden = !!r.data.whatsapp;
      grid.replaceChildren(...list.map(p => planCard(p, c, !!r.data.whatsapp)));
    });
  }
  window.MiriVpn = Object.freeze({ render });
})();
