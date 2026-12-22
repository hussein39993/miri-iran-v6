'use strict';
// Admin page for exchange rates. Same-origin only. All text is inserted with textContent (no innerHTML).
(function () {
  const app = document.getElementById('app');
  const h = (tag, props, ...kids) => { const e = document.createElement(tag); if (props) for (const k in props) { if (k === 'class') e.className = props[k]; else if (k.startsWith('on')) e[k] = props[k]; else if (props[k] !== undefined) e.setAttribute(k, props[k]); } kids.flat().forEach(c => { if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c))); }); return e; };
  const MSG = { invalid: 'قيمة غير صحيحة.', range: 'القيمة خارج الحدود المسموحة.', buyAboveSell: 'سعر الشراء يجب ألا يكون أكبر من سعر البيع.', spreadTooWide: 'الفرق بين الشراء والبيع كبير جداً (أكثر من 25%).', largeChange: 'تغيير كبير عن السعر الحالي (أكثر من 10%).' };
  const FIELDS = [['buyIQD', 'سعر شراء الدولار بالدينار', 'كم دينار يستلم الزبون عندما يحوّل 100 دولار إلى دينار.'], ['sellIQD', 'سعر بيع الدولار بالدينار', 'كم دينار يدفع الزبون عندما يحوّل دينار إلى 100 دولار.'], ['buyIRT', 'سعر شراء الدولار بالتومان', 'كم تومان يستلم الزبون مقابل 100 دولار. التومان وليس الريال.'], ['sellIRT', 'سعر بيع الدولار بالتومان', 'كم تومان يدفع الزبون مقابل 100 دولار. التومان وليس الريال.']];
  const FIELDS2 = [['fundingPct', 'عمولة شحن المحفظة %', 'اكتب 0 لإلغاء العمولة.'], ['exchangePct', 'عمولة تحويل العملات %', 'اكتب 0 لإلغاء العمولة.'], ['minUSD', 'أقل مبلغ للعملية (بالدولار)', ''], ['maxUSD', 'أكبر مبلغ للعملية (بالدولار)', ''], ['validHours', 'مدة صلاحية الأسعار (ساعات)', 'بعدها تتوقف التحويلات تلقائياً حتى تنشر أسعاراً جديدة. من 1 إلى 168.']];
  const fmtNum = n => new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(n);
  const fmtDate = iso => { try { return new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { timeZone: 'Asia/Baghdad', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)); } catch (_) { return ''; } };
  async function api(path, body) {
    const r = await fetch('/api/admin/' + path, { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch (_) { /* empty */ }
    return { ok: r.ok, status: r.status, j };
  }
  const errText = j => (j && j.error && (j.error.message || j.error.code)) || 'حدث خطأ. حاول مرة أخرى.';
  const pairLine = d => { let r = d.rate, left; if (d.from === 'USD') left = '100 USD = ' + fmtNum(r * 100) + ' ' + d.to; else if (d.to === 'USD') left = fmtNum(100 / r) + ' ' + d.from + ' = 100 USD'; else { let b = 1; while (r < 1 && b < 1e6) { b *= 1000; r *= 1000; } left = fmtNum(b) + ' ' + d.from + ' = ' + fmtNum(Math.round(r * 1e6) / 1e6) + ' ' + d.to; } return left; };

  function loginView(msg) {
    if (window.MI_UNIFIED_CANDIDATE) {
      const a = h('a', {href:'/#/profile'}, 'صفحة الدخول الموحدة');
      app.replaceChildren(h('section',{class:'card'},h('p',{role:'status'},msg || 'سجّل الدخول إلى حسابك.'),a));
      return;
    }
    const u = h('input', { id: 'u', autocomplete: 'username', value: 'admin' }), p = h('input', { id: 'p', type: 'password', autocomplete: 'current-password' }), out = h('p', { class: 'err', role: 'alert' }, msg || '');
    const go = h('button', { type: 'submit' }, 'دخول');
    const f = h('form', null, h('h1', null, 'لوحة إدارة أسعار الصرف'), h('p', { class: 'muted' }, 'للمسؤول فقط.'), h('label', { for: 'u' }, 'اسم المستخدم'), u, h('label', { for: 'p' }, 'كلمة المرور'), p, out, go);
    f.onsubmit = async e => { e.preventDefault(); go.disabled = true; out.textContent = ''; const r = await api('login', { username: u.value, password: p.value }); go.disabled = false; if (r.ok) { p.value = ''; boot(); } else out.textContent = r.status === 503 ? 'الدخول غير مُعدّ على الخادم بعد. راجع إعدادات Render.' : r.status === 429 ? 'محاولات كثيرة خاطئة. انتظر 15 دقيقة.' : r.status === 401 ? 'اسم المستخدم أو كلمة المرور غير صحيحة.' : errText(r.j); };
    app.replaceChildren(h('section', { class: 'card' }, f));
  }


  // ---- Stage 3A: customers (search + account status) and the sandbox mailbox ----
  const ST = { pending_verification: 'بانتظار التفعيل', active: 'نشط', restricted: 'مقيّد', suspended: 'موقوف', closed: 'مغلق' };
  function customersCard() {
    const q = h('input', { id: 'cq', type: 'text', autocomplete: 'off', placeholder: 'بحث: بريد أو اسم أو رقم العميل' }), list = h('div'), msg = h('p', { role: 'status' }), find = h('button', { type: 'button' }, 'بحث');
    async function load() {
      const r = await api('customers?limit=25&q=' + encodeURIComponent(q.value.trim()));
      if (r.status === 401) return loginView('انتهت الجلسة.');
      if (!r.ok) { list.replaceChildren(h('p', { class: 'err' }, r.status === 503 ? 'حسابات العملاء غير مفعّلة بعد على الخادم (راجع إعدادات Render).' : errText(r.j))); return; }
      list.replaceChildren(...(r.j.customers.length ? r.j.customers.map(row) : [h('p', { class: 'muted' }, 'لا يوجد عملاء.')]));
    }
    function row(c) {
      const sel = h('select', { 'aria-label': 'الحالة' }); ['active', 'restricted', 'suspended', 'closed'].forEach(s => { const o = h('option', { value: s }, ST[s]); sel.append(o); }); sel.value = c.status === 'pending_verification' ? 'active' : c.status;
      const why = h('input', { type: 'text', maxlength: '300', placeholder: 'السبب (مطلوب عند التقييد أو الإيقاف)' }), go = h('button', { type: 'button', class: 'ghost' }, 'تطبيق');
      go.onclick = async () => {
        if (!confirm('تغيير حالة حساب ' + c.email + ' إلى: ' + (ST[sel.value] || sel.value) + '؟')) return; go.disabled = true;
        const r2 = await api('customers/status', { customerId: c.id, status: sel.value, reason: why.value });
        go.disabled = false; msg.className = r2.ok ? 'banner good' : 'banner bad'; msg.textContent = r2.ok ? 'تم تغيير الحالة (وسُجّل في سجل التدقيق).' : (r2.j && r2.j.error && r2.j.error.fields ? 'تحقق من الحقول: السبب مطلوب عند التقييد أو الإيقاف.' : errText(r2.j)); if (r2.ok) load();
      };
      return h('div', { class: 'card' }, h('div', { class: 'row' }, h('strong', null, c.fullName), h('span', { class: 'ltr' }, c.customerNo)), h('div', { class: 'muted' }, h('span', { class: 'ltr' }, c.email), ' · ' + (ST[c.status] || c.status || '—') + (c.emailVerified ? ' · البريد مفعّل' : ' · البريد غير مفعّل')), ...(window.MI_UNIFIED_CANDIDATE && ME && !can('customers.manage') ? [] : [h('div', { class: 'grid' }, sel, why, go)]));   // R6.3: no controls without customers.manage (the server refuses anyway)
    }
    find.onclick = load; q.onkeydown = e => { if (e.key === 'Enter') load(); };
    load();
    return h('section', { class: 'card' }, h('h2', null, 'العملاء (تجريبي)'), h('div', { class: 'row' }, q, find), msg, list);
  }
  function mailboxCard() {
    const list = h('div'), reload = h('button', { type: 'button', class: 'ghost' }, 'تحديث');
    async function load() {
      const r = await api('sandbox/outbox?limit=10'); if (!r.ok) { list.replaceChildren(h('p', { class: 'muted' }, r.status === 503 ? 'غير مفعّل بعد.' : errText(r.j))); return; }
      list.replaceChildren(...(r.j.messages.length ? r.j.messages.map(m => { const url = (String(m.body).split('\n').find(l => /^https:\/\//.test(l)) || '').trim(); return h('div', { class: 'card' }, h('strong', null, m.subject), h('div', { class: 'muted' }, h('span', { class: 'ltr' }, m.to_email), ' · ' + fmtDate(m.at)), url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, h('span', { class: 'ltr' }, url)) : null); }) : [h('p', { class: 'muted' }, 'لا توجد رسائل بعد.')]));
    }
    reload.onclick = load; load();
    return h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', null, 'صندوق البريد التجريبي'), reload), h('p', { class: 'help' }, 'روابط التفعيل واستعادة كلمة المرور تظهر هنا في النسخة التجريبية فقط. لا تُرسل رسائل حقيقية.'), list);
  }

  function operationsCard() {
    const body=h('div'), vpn=h('div'), reload=h('button',{type:'button',class:'ghost'},'تحديث البيانات');
    const table=(rows,cols)=>{
      if(!rows.length)return h('p',{class:'muted'},'لا توجد سجلات.');
      const head=h('tr',null,cols.map(([k,l])=>h('th',null,l)));
      const cells=rows.map(r=>h('tr',null,cols.map(([k,l])=>h('td',null,h('span',{class:'ltr'},(/^(at|created_at|updated_at)$/.test(k)&&r[k])?fmtDate(r[k]):String(r[k]??'—'))))));   // R7.1: times in Baghdad time
      return h('table',null,head,cells);
    };
    const section=(label,record,cols)=>h('section',{class:'card'},h('h3',null,label),record.available?table(record.rows,cols):h('p',{class:'muted'},'البيانات غير متاحة أو الوحدة غير مفعّلة.'));
    async function load() {
      try {
        const r=await api('operations');
        if(r.status===401)return loginView('انتهت الجلسة.');
        if(!r.ok){body.replaceChildren(h('p',{class:'err'},errText(r.j)));return;}
        const d=r.j;
        body.replaceChildren(
          h('p',{class:'banner warn'},'لا حجوزات أو مدفوعات حقيقية: الطيران والفنادق والشحن تعمل بمزوّد تجريبي للحسابات التجريبية فقط، وVPN يُطلب يدوياً عبر واتساب. الأوقات بتوقيت بغداد.'),
          h('p',{class:'muted'},'قاعدة الحسابات: '+d.accounts+' · البريد: '+(window.__miriMail==='real'?'حقيقي (Resend)':d.mailMode)),
          section('حجوزات الطيران التجريبية (التفاصيل والإلغاء في بطاقة الحجوزات)',d.bookings,[['booking_no','رقم الحجز'],['status','الحالة'],['mode','الوضع'],['total_toman','المبلغ بالتومان'],['created_at','التاريخ']]),
          h('section',{class:'card'},h('h3',null,'حجوزات الفنادق'),h('p',{class:'muted'},'الفنادق وطلبات الحجز تُدار من بطاقة «الفنادق وطلبات الحجز». لا يوجد مزوّد فنادق متعاقد بعد.')),
          section('ملخص المحافظ التجريبية',d.financial,[['wallets','المحافظ'],['available_toman','متاح'],['reserved_toman','محجوز'],['pending_toman','معلق']]),
          h('section',{class:'card'},h('h3',null,'مزودو الخدمات وحالة API'),
            ...Object.entries(d.providers).map(([name,v])=>h('p',null,name+': '+Object.entries(v).map(([k,val])=>k+'='+String(val)).join(' · ')))),
          section('الإشعارات التجريبية',d.notifications,[['messages','رسائل صندوق الاختبار']]),
          section('سجل العمليات',d.audit,[['id','الرقم'],['at','التاريخ'],['actor_type','الفاعل'],['action','العملية'],['entity_type','النوع']])
        );
        vpn.replaceChildren(h('p',{class:'muted'},'باقات VPN تُدار من بطاقة «باقات VPN والطلب عبر واتساب».'));
      }catch{body.replaceChildren(h('p',{class:'err'},'تعذّر تحميل بيانات الإدارة.'));}
    }
    reload.onclick=load;load();
    return h('section',{class:'card'},h('div',{class:'row'},h('h2',null,'إدارة العمليات المركزية'),reload),body,vpn);
  }

  // ---- R6.3 central administration (candidate): every card is shown only with its permission; the server checks it again ----
  let ME = null; const can = p => !!(ME && ME.permissions && ME.permissions.includes(p));
  const ROLE_AR = { super_admin: 'المدير الرئيسي', admin: 'مدير', employee: 'موظف', agent: 'وكيل' };
  const PERM_AR = { 'customers.read': 'عرض العملاء', 'customers.manage': 'تغيير حالة العملاء', 'bookings.read': 'عرض الحجوزات', 'bookings.manage': 'إدارة الحجوزات', 'wallets.read': 'عرض مجاميع المحافظ',
    'vpn.manage': 'أسعار VPN', 'providers.read': 'حالة المزودين', 'reports.read': 'التقارير', 'audit.read': 'سجل العمليات', 'notifications.read': 'الإشعارات', 'system.read': 'حالة النظام', 'hotels.manage': 'الفنادق وطلباتها', 'commissions.manage': 'تعديل العمولات', 'telecom.manage': 'الشحن وباقات الإنترنت', 'taxi.manage': 'طلبات سيارات الأجرة' };
  const table = (cols, rows) => { const t = h('table', null, h('tr', null, cols.map(c => h('th', null, c[0])))); rows.forEach(r => t.append(h('tr', null, cols.map(c => { const v = c[1](r); return h('td', null, v == null ? '—' : v.nodeType ? v : String(v)); })))); return t; };
  function simpleCard(title, path, render) {
    const body = h('div'), reload = h('button', { type: 'button', class: 'ghost' }, 'تحديث');
    async function load() { const r = await api(path); if (r.status === 401) return loginView('انتهت الجلسة.'); body.replaceChildren(r.ok ? render(r.j) : h('p', { class: 'err' }, errText(r.j))); }
    reload.onclick = load; load(); return h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', null, title), reload), body);
  }
  const OUT_AR = { reserved: 'محجوز لدى المزوّد (بدون حركة مالية)', ticketed: 'صدرت التذكرة (يُخصم المبلغ)', failed: 'فشل (يُعاد المبلغ)' };
  function bookingDetail(no, box, reloadList, notice) {
    box.replaceChildren(h('p', { class: 'muted' }, 'جارٍ التحميل…'));
    api('bookings/detail?no=' + encodeURIComponent(no)).then(r => {
      if (!r.ok) { box.replaceChildren(h('p', { class: 'err' }, errText(r.j))); return; }
      const b = r.j.booking, msg = h('p', { role: 'status' });
      const parts = [notice ? h('p', { class: 'banner good', role: 'status' }, notice) : null, h('h3', null, b.booking_no + ' · ' + b.status), h('p', { class: 'muted' }, 'العميل ' + b.customer_no + ' · ' + b.total_toman + ' تومان · ركاب: ' + b.passengers + (b.provider_ref ? ' · مرجع المزوّد ' + b.provider_ref : '')),
        table([['الوقت', e => fmtDate(e.at)], ['الحدث', e => e.kind], ['من', e => e.from_status], ['إلى', e => e.to_status], ['المنفّذ', e => (e.actor_type || '') + ' ' + (e.actor_id || '')]], r.j.events)];
      const allowed = r.j.resolvable.filter(x => x.moneyMove ? can('wallets.manage') : can('bookings.manage'));
      if (allowed.length) {
        const out = h('select', null, ...allowed.map(x => h('option', { value: x.outcome }, OUT_AR[x.outcome] || x.outcome)));
        const ref = h('input', { type: 'text', maxlength: '60', placeholder: 'مرجع المزوّد (PNR) أو رقم التذكرة' }), ev = h('input', { type: 'text', maxlength: '500', placeholder: 'الدليل من المزوّد (10 أحرف على الأقل): مع من تواصلت، ومتى' });
        const go = h('button', { type: 'button' }, 'حسم الحالة');
        go.onclick = async () => {
          if (!confirm('حسم ' + b.booking_no + ' إلى: ' + (OUT_AR[out.value] || out.value) + '؟ سيُسجَّل في سجل التدقيق.')) return; go.disabled = true;
          const x = await api('bookings/resolve', { bookingNo: b.booking_no, outcome: out.value, evidence: ev.value, ...(out.value === 'reserved' ? { providerRef: ref.value.trim() } : {}), ...(out.value === 'ticketed' ? { ticketNo: ref.value.trim() } : {}) });
          go.disabled = false; msg.className = x.ok ? 'banner good' : 'banner bad'; msg.textContent = x.ok ? 'تم الحسم: ' + x.j.status : errText(x.j); if (x.ok) { reloadList(); bookingDetail(no, box, reloadList, 'تم الحسم: ' + x.j.status); }
        };
        parts.push(h('div', { class: 'grid' }, out, ref, ev, go), msg);
      } else if (r.j.resolvable.length) parts.push(h('p', { class: 'muted' }, 'حسم هذه الحالة يحرّك أموالاً، وهو للمدير الرئيسي فقط.'));
      // R7.0: print the e-ticket (3 languages, with/without price) and cancel for the customer (penalty applies, refund to the customer's wallet)
      if (['ticketed', 'partially_cancelled', 'cancelled', 'completed'].includes(b.status)) {
        const pr = h('div', { class: 'row', 'data-admin-ticket': b.booking_no }, h('span', { class: 'muted' }, 'التذكرة PDF: '));
        for (const [l, n] of [['ar', 'عربي'], ['fa', 'فارسي'], ['en', 'English']]) for (const wp of [1, 0]) pr.append(h('a', { class: 'ghost', href: '/api/admin/bookings/ticket?bookingNo=' + encodeURIComponent(b.booking_no) + '&lang=' + l + '&price=' + wp, target: '_blank', rel: 'noopener' }, n + (wp ? ' مع السعر' : ' بدون سعر')));
        parts.push(pr);
      }
      if (can('bookings.manage') && ['ticketed', 'reserved'].includes(b.status)) {
        const reason = h('input', { type: 'text', maxlength: '300', placeholder: 'سبب الإلغاء (يُسجّل)', 'data-admin-cancel-reason': '' }), cb = h('button', { type: 'button', 'data-admin-cancel': b.booking_no }, 'إلغاء الحجز للعميل'), cm = h('p', { role: 'status' });
        let key = null;
        cb.onclick = async () => {
          if (!confirm('إلغاء ' + b.booking_no + '؟ تُخصم غرامة المزوّد ويعاد الباقي إلى محفظة العميل.')) return; cb.disabled = true; key = key || ('adm-cancel-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now()));
          const x = await api('bookings/cancel', { bookingNo: b.booking_no, reason: reason.value, idempotencyKey: key }); cb.disabled = false;
          cm.className = x.ok ? 'banner good' : 'banner bad'; cm.textContent = x.ok ? 'تم الإلغاء: ' + x.j.booking.status + (x.j.booking.refund ? ' · المسترد ' + x.j.booking.refund.refundToman + ' تومان' : '') : errText(x.j);
          if (x.ok) { reloadList(); }
        };
        parts.push(h('div', { class: 'grid' }, reason, cb), cm);
      }
      box.replaceChildren(...parts.filter(Boolean));
    });
  }
  function bookingsCard() {
    const list = h('div'), box = h('div'), reload = h('button', { type: 'button', class: 'ghost' }, 'تحديث');
    async function load() {
      const r = await api('bookings?limit=50'); if (r.status === 401) return loginView('انتهت الجلسة.');
      if (!r.ok) { list.replaceChildren(h('p', { class: 'err' }, errText(r.j))); return; }
      if (!r.j.available) { list.replaceChildren(h('p', { class: 'muted' }, 'جداول الحجز غير مهيأة.')); return; }
      if (!r.j.bookings.length) { list.replaceChildren(h('p', { class: 'muted' }, 'لا توجد حجوزات.')); return; }
      const t = h('table', null, h('tr', null, ['رقم الحجز', 'العميل', 'الحالة', 'المبلغ (تومان)', 'التاريخ', ''].map(x => h('th', null, x))));
      r.j.bookings.forEach(b => { const d = h('button', { type: 'button', class: 'ghost', 'data-booking': b.booking_no }, 'تفاصيل'); d.onclick = () => bookingDetail(b.booking_no, box, load);
        t.append(h('tr', null, h('td', null, h('span', { class: 'ltr' }, b.booking_no)), h('td', null, h('span', { class: 'ltr' }, b.customer_no)), h('td', null, b.status), h('td', null, b.total_toman), h('td', null, fmtDate(b.created_at)), h('td', null, d))); });
      list.replaceChildren(t);
    }
    reload.onclick = load; load();
    return h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', null, 'حجوزات الطيران (تجريبي)'), reload), list, box);
  }
  // R6.7 providers: owner decision (Snapp Trip primary, Charter724 excluded), readiness and evidence per operation. No secrets are ever returned.
  const EV_AR = { SANDBOX_VERIFIED: 'مُجرَّب على بيئة الاختبار', DOC_VERIFIED: 'مطابق للوثائق الرسمية (لم يُجرَّب بعد)', BLOCKED: 'بانتظار الوثائق', MOCK: 'محاكاة' };
  const providersCard = () => simpleCard('المزوّدون', 'providers', j => h('div', null,
    j.decision ? h('p', { class: 'banner good' }, 'قرار المالك (' + j.decision.date + '): Snapp Trip هو المزوّد الأساسي. الحجوزات الحقيقية مطفأة.') : null,
    j.bookingMode ? h('p', null, 'وضع الحجز الحالي: ', h('span', { class: 'ltr' }, j.bookingMode)) : null,
    ...['flight', 'hotel'].filter(k => Array.isArray(j[k])).map(k => h('div', null, h('h3', null, k === 'flight' ? 'الطيران' : 'الفنادق'),
      table([['المزوّد', r => r.id], ['الدور', r => r.role], ['البيئة', r => r.environment], ['جاهز', r => r.ready ? 'نعم' : 'لا'],
        ['العمليات', r => r.operations ? Object.entries(r.operations).map(([op, ev]) => op + ': ' + (EV_AR[ev] || ev)).join(' · ') : '—'],
        ['ما ينقص', r => (r.problems || []).join(' · ') || '—']], j[k]))),
    Array.isArray(j.services) ? h('div', null, h('h3', null, 'بقية المزوّدين (الواجهات جاهزة، بانتظار المزوّد)'),
      table([['الخدمة', r => r.area], ['المحوّل الحالي', r => r.adapter], ['جاهز للإنتاج', r => r.ready ? 'نعم' : 'لا'], ['المطلوب من المزوّد', r => r.needs.join(' · ')], ['متغيرات الإعداد', r => r.env.join(', ')]], j.services)) : null,
    j.excluded ? h('div', null, h('h3', null, 'مستبعد من الخطة'), ...Object.entries(j.excluded).map(([n, v]) => h('p', { class: 'muted' }, n + ' — ' + v.decision + ': ' + v.reason))) : null));
  // R6.8 commission (platform fee) policy: everyone with reports.read sees it; only the owner changes it (confirmed, audited, with history).
  function commissionCard() {
    const msg = h('p', { role: 'status' }), cur = h('div'), hist = h('div'), owner = can('commissions.manage');
    const type = h('select', { id: 'cm_type' }, h('option', { value: 'none' }, 'بدون عمولة'), h('option', { value: 'percent' }, 'نسبة مئوية'), h('option', { value: 'fixed' }, 'مبلغ ثابت (تومان)'));
    const val = h('input', { id: 'cm_value', type: 'number', min: '0', inputmode: 'decimal' }), refund = h('select', { id: 'cm_refund' }, h('option', { value: 'true' }, 'تُعاد عند الإلغاء'), h('option', { value: 'false' }, 'لا تُعاد عند الإلغاء'));
    const save = h('button', { type: 'button', 'data-commission-save': '' }, 'حفظ العمولة');
    let touched = false; for (const el of [type, val, refund]) { el.addEventListener('input', () => { touched = true; }); el.addEventListener('change', () => { touched = true; }); }
    const show = p => cur.replaceChildren(h('p', null, 'العمولة الحالية: ' + (p.type === 'none' ? 'بدون' : p.type === 'percent' ? (p.bps / 100) + '%' : p.toman + ' تومان') + ' · ' + (p.refundable ? 'تُعاد عند الإلغاء' : 'لا تُعاد') + ' · المصدر: ' + (p.source === 'admin' ? 'لوحة الإدارة (' + (p.updatedBy || '') + ')' : 'إعدادات الخادم')));
    async function load() {
      const r = await api('settings/commission'); if (r.status === 401) return loginView('انتهت الجلسة.'); if (!r.ok) { cur.replaceChildren(h('p', { class: 'err' }, errText(r.j))); return; }
      // R7.1: never overwrite what the owner is already typing (the card loads after the page; a slow answer used to reset the form)
      const p = r.j.policy; show(p); if (!touched) { type.value = p.type; val.value = p.type === 'percent' ? String(p.bps / 100) : p.type === 'fixed' ? String(p.toman) : ''; refund.value = String(p.refundable !== false); }
      const hr = await api('settings/commission/history'); if (hr.ok) hist.replaceChildren(hr.j.history.length ? table([['التاريخ', x => fmtDate(x.changed_at)], ['بواسطة', x => x.changed_by], ['قبل', x => JSON.stringify(x.before)], ['بعد', x => JSON.stringify(x.after)]], hr.j.history) : h('p', { class: 'muted' }, 'لا تغييرات بعد.'));
    }
    save.onclick = async () => {
      const t = type.value, n = Number(val.value), body = { type: t, refundable: refund.value === 'true' };
      if (t === 'percent') body.bps = Math.round(n * 100); if (t === 'fixed') body.toman = Math.round(n);
      if (!confirm('تطبيق العمولة الجديدة على الحجوزات الجديدة فقط؟')) return;
      const r = await api('settings/commission', body); msg.className = r.ok ? 'banner good' : 'banner bad'; msg.textContent = r.ok ? 'تم حفظ العمولة. تُطبّق على الحجوزات الجديدة.' : errText(r.j); if (r.ok) { touched = false; load(); }
    };
    load();
    return h('section', { class: 'card', 'data-commission-card': '' }, h('h2', null, 'العمولات (رسوم المنصة على الحجوزات)'), h('p', { class: 'help' }, 'تُضاف إلى سعر التذكرة وتُحفظ مع كل حجز. الحجوزات السابقة لا تتغير. عمولة المزوّد للوكالة تظهر في التقارير.'), msg, cur,
      owner ? h('div', { class: 'grid' }, type, val, refund) : h('p', { class: 'muted' }, 'التعديل للمالك فقط.'), owner ? save : null, h('h3', null, 'سجل التغييرات'), hist);
  }
  const reportsCard = () => simpleCard('التقارير', 'reports/summary', j => h('div', null, h('h3', null, 'العملاء حسب الحالة'), table([['الحالة', r => ST[r.status] || r.status], ['العدد', r => r.n]], j.customers),
    h('h3', null, 'الحجوزات حسب الحالة'), j.bookings.length ? table([['الحالة', r => r.status], ['العدد', r => r.n], ['المجموع (تومان)', r => r.total_toman]], j.bookings) : h('p', { class: 'muted' }, 'لا توجد حجوزات.'),
    j.commissions && j.commissions.length ? h('div', null, h('h3', null, 'العمولات (حجوزات مُصدَرة)'), table([['المزوّد', r => r.provider], ['الحجوزات', r => r.bookings], ['قيمة التذاكر (تومان)', r => r.fare_toman], ['رسوم المنصة (تومان)', r => r.platform_fee_toman], ['عمولة المزوّد للوكالة (تومان)', r => r.supplier_commission_toman]], j.commissions)) : null,
    j.vpnOrders && j.vpnOrders.length ? h('div', null, h('h3', null, 'طلبات VPN'), table([['الحالة', r => VPN_ST[r.status] || r.status], ['العدد', r => r.n], ['المجموع (تومان)', r => r.total_toman]], j.vpnOrders)) : null,
    j.hotelRequests && j.hotelRequests.length ? h('div', null, h('h3', null, 'طلبات الفنادق'), table([['الحالة', r => HR_ST[r.status] || r.status], ['العدد', r => r.n]], j.hotelRequests)) : null,
    j.last7Days ? h('div', null, h('h3', null, 'العملاء الجدد (آخر 7 أيام)'), table([['اليوم', r => r.day], ['عملاء جدد', r => r.new_customers]], j.last7Days)) : null,
    j.wallets ? h('p', null, 'المحافظ: ' + j.wallets.wallets + ' · المتاح ' + j.wallets.available_toman + ' · المحجوز ' + j.wallets.reserved_toman + ' · المعلّق ' + j.wallets.pending_toman + ' تومان') : null));
  const auditCard = () => simpleCard('سجل العمليات', 'audit?limit=100', j => table([['الوقت', a => fmtDate(a.at)], ['المنفّذ', a => a.actor_id || a.actor_type], ['العملية', a => a.action], ['الكيان', a => (a.entity_type || '') + ' ' + (a.entity_id || '')]], j.audit));
  const notificationsCard = () => simpleCard('الإشعارات والرسائل المرسلة', 'notifications', j => j.outbox.length ? table([['النوع', r => r.template], ['العدد', r => r.n], ['آخر رسالة', r => fmtDate(r.last)]], j.outbox) : h('p', { class: 'muted' }, 'لا توجد رسائل.'));
  const systemCard = () => simpleCard('حالة النظام', 'system', j => h('div', null, h('p', null, 'قاعدة البيانات: ' + j.database + ' · المخطط ' + j.schema + ' · وقت التشغيل ' + j.uptimeSec + ' ث · ' + j.node),
    h('p', null, 'المصادقة الثنائية للمدير الرئيسي: ' + (j.ownerMfa ? 'مفعّلة' : 'غير مفعّلة — مطلوبة قبل النشر')),
    table([['مسار الترحيلات', r => r[0]], ['معلّقة', r => r[1].pending.join(', ') || 'لا'], ['معدّلة', r => r[1].changed.join(', ') || 'لا']], Object.entries(j.migrations)),
    h('p', { class: 'muted' }, 'الحجز الحقيقي: ' + (j.flags.bookingsEnabled ? 'مفعّل' : 'معطّل') + ' · المعاملات الحقيقية: ' + (j.flags.liveTransactions ? 'مفعّلة' : 'معطّلة') + ' · بيع VPN: معطّل')));
  const VPN_ST = { funds_held: 'قيد التنفيذ', provisioning: 'قيد التنفيذ', provision_unknown: 'قيد التأكيد (المبلغ محجوز)', delivered: 'مُسلَّم', failed: 'فشل (أُعيد المبلغ)', refunded: 'مُسترد' };
  function vpnOrdersCard() {
    const body = h('div'), msg = h('p', { role: 'status' }), reload = h('button', { type: 'button', class: 'ghost' }, 'تحديث');
    async function load() {
      const r = await api('vpn/orders?limit=100'); if (r.status === 401) return loginView('انتهت الجلسة.');
      if (!r.ok) { body.replaceChildren(h('p', { class: 'err' }, errText(r.j))); return; }
      const head = h('p', { class: 'muted' }, 'الوضع: ' + (r.j.mode === 'sandbox' ? 'تجريبي (Sandbox) — الإعدادات وهمية' : 'معطّل') + ' · البيع الحقيقي: معطّل');
      if (!r.j.orders.length) { body.replaceChildren(head, h('p', { class: 'muted' }, 'لا توجد طلبات.')); return; }
      const t = h('table', null, h('tr', null, ['الطلب', 'العميل', 'المدة', 'السعر (تومان)', 'الحالة', 'التاريخ', ''].map(x => h('th', null, x))));
      r.j.orders.forEach(o => {
        let action = '';
        if (can('wallets.manage') && o.status === 'delivered') { action = h('button', { type: 'button', class: 'ghost' }, 'استرداد'); action.onclick = async () => {
          const reason = prompt('سبب الاسترداد (مطلوب):'); if (!reason) return;
          const x = await api('vpn/orders/refund', { orderNo: o.order_no, reason }); msg.className = x.ok ? 'banner good' : 'banner bad'; msg.textContent = x.ok ? 'تم استرداد ' + o.order_no + ' إلى محفظة العميل.' : errText(x.j); load(); }; }
        t.append(h('tr', null, h('td', null, h('span', { class: 'ltr' }, o.order_no)), h('td', null, h('span', { class: 'ltr' }, o.customer_no)), h('td', null, o.months + ' شهر'), h('td', null, o.price_toman), h('td', null, VPN_ST[o.status] || o.status), h('td', null, fmtDate(o.created_at)), h('td', null, action)));
      });
      body.replaceChildren(head, t);
    }
    reload.onclick = load; load();
    return h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', null, 'طلبات اشتراكات VPN'), reload), msg, body);
  }
  const HR_ST = { new: 'جديد', contacting: 'جارٍ التواصل', confirmed_offline: 'مؤكد (خارج المنصة)', declined: 'مرفوض', cancelled: 'ملغى' };
  const HR_NEXT = { new: ['contacting', 'confirmed_offline', 'declined', 'cancelled'], contacting: ['confirmed_offline', 'declined', 'cancelled'], confirmed_offline: ['cancelled'], declined: [], cancelled: [] };
  const CITY_AR = { mashhad: 'مشهد', tehran: 'طهران', qom: 'قم', isfahan: 'أصفهان', shiraz: 'شيراز', tabriz: 'تبريز', kish: 'كيش', karbala: 'كربلاء', najaf: 'النجف', baghdad: 'بغداد', other: 'أخرى' };
  function hotelsCard() {
    const msg = h('p', { role: 'status' }), cat = h('div'), reqs = h('div');
    const say = (x, ok) => { msg.className = x.ok ? 'banner good' : 'banner bad'; msg.textContent = x.ok ? ok : errText(x.j); };
    const inp = (ph, type = 'text') => h('input', { type, placeholder: ph });
    // hotel form
    const f = { slug: inp('المعرّف (latin، مثل mashhad-razavi)'), ar: inp('الاسم بالعربية'), fa: inp('الاسم بالفارسية'), en: inp('الاسم بالإنجليزية'), addr: inp('العنوان (اختياري)'), stars: h('select', null, ...[5, 4, 3, 2, 1].map(n => h('option', { value: String(n) }, n + ' نجوم'))),
      city: h('select', null, ...Object.entries(CITY_AR).map(([v, t]) => h('option', { value: v }, t))), active: h('select', null, h('option', { value: 'false' }, 'مخفي'), h('option', { value: 'true' }, 'ظاهر للزبائن')) };
    // R7.1 optional details: coordinates, up to 6 https photo links (one per line), descriptions in three languages
    Object.assign(f, { lat: h('input', { type: 'number', step: 'any', placeholder: 'خط العرض (مثل 36.2880)', class: 'ltr' }), lng: h('input', { type: 'number', step: 'any', placeholder: 'خط الطول (مثل 59.6158)', class: 'ltr' }),
      imgs: h('textarea', { rows: '3', placeholder: 'روابط الصور https (رابط في كل سطر، حتى 6)', class: 'ltr' }), dar: inp('الوصف بالعربية (اختياري)'), dfa: inp('الوصف بالفارسية'), den: inp('الوصف بالإنجليزية') });
    const save = h('button', { type: 'button' }, 'حفظ الفندق');
    save.onclick = async () => { const ll = f.lat.value !== '' && f.lng.value !== '' ? { latitude: Number(f.lat.value), longitude: Number(f.lng.value) } : { latitude: null, longitude: null };
      const x = await api('hotels/save', { slug: f.slug.value.trim(), city: f.city.value, stars: Number(f.stars.value), nameAr: f.ar.value, nameFa: f.fa.value, nameEn: f.en.value, address: f.addr.value || null, active: f.active.value === 'true',
        ...ll, imageUrls: f.imgs.value.split(/\s+/).filter(Boolean), descriptionAr: f.dar.value || null, descriptionFa: f.dfa.value || null, descriptionEn: f.den.value || null }); say(x, 'تم حفظ الفندق.'); if (x.ok) load(); };
    // room form
    const r = { hotel: h('select'), code: inp('رمز الغرفة (latin، مثل double)'), ar: inp('اسم الغرفة بالعربية'), fa: inp('بالفارسية'), en: inp('بالإنجليزية'), cap: inp('السعة', 'number'), iqd: inp('السعر لليلة (دينار)', 'number'), irt: inp('السعر لليلة (تومان)', 'number') };
    const saveRoom = h('button', { type: 'button' }, 'حفظ الغرفة');
    const num = v => v === '' ? null : Number(v);
    saveRoom.onclick = async () => { const x = await api('hotels/room', { hotelSlug: r.hotel.value, code: r.code.value.trim(), nameAr: r.ar.value, nameFa: r.fa.value, nameEn: r.en.value, capacity: Number(r.cap.value), priceIqd: num(r.iqd.value), priceToman: num(r.irt.value), active: true }); say(x, 'تم حفظ الغرفة.'); if (x.ok) load(); };
    async function load() {
      const a = await api('hotels'); if (a.status === 401) return loginView('انتهت الجلسة.');
      if (!a.ok) { cat.replaceChildren(h('p', { class: 'err' }, errText(a.j))); return; }
      r.hotel.replaceChildren(...a.j.hotels.map(x => h('option', { value: x.slug }, x.name_ar)));
      cat.replaceChildren(a.j.hotels.length ? table([['الفندق', x => x.name_ar], ['المدينة', x => CITY_AR[x.city] || x.city], ['النجوم', x => x.stars], ['الحالة', x => x.active ? 'ظاهر' : 'مخفي'], ['الغرف', x => x.rooms.map(m => m.code + ' (' + m.capacity + ') ' + (m.price_toman || '—') + ' ت').join('، ')]], a.j.hotels) : h('p', { class: 'muted' }, 'لا توجد فنادق بعد.'));
      const q = await api('hotels/requests');
      if (!q.ok) { reqs.replaceChildren(h('p', { class: 'err' }, errText(q.j))); return; }
      if (!q.j.requests.length) { reqs.replaceChildren(h('p', { class: 'muted' }, 'لا توجد طلبات.')); return; }
      const t = h('table', null, h('tr', null, ['الطلب', 'العميل', 'الفندق', 'التاريخ', 'الضيوف / الغرف', 'السعر التقديري (تومان)', 'الحالة', 'ملاحظة العميل', ''].map(x => h('th', null, x))));
      q.j.requests.forEach(x => {
        const acts = h('div', { class: 'row' }); (HR_NEXT[x.status] || []).forEach(st => { const b = h('button', { type: 'button', class: 'ghost', 'data-hr': x.request_no + ':' + st }, HR_ST[st]);
          b.onclick = async () => { const note = st === 'confirmed_offline' || st === 'declined' ? (prompt('ملاحظة للفريق (اختياري):') || null) : null; const y = await api('hotels/requests/status', { requestNo: x.request_no, status: st, staffNote: note }); say(y, 'تم تحديث ' + x.request_no + '.'); if (y.ok) load(); }; acts.append(b); });
        if (x.status === 'confirmed_offline') for (const l of ['ar', 'fa', 'en']) acts.append(h('a', { class: 'ghost', href: '/api/admin/hotels/voucher?requestNo=' + encodeURIComponent(x.request_no) + '&lang=' + l, 'data-hr-doc': x.request_no + ':' + l }, 'مستند ' + l.toUpperCase()));   // R7.1
        t.append(h('tr', null, h('td', null, h('span', { class: 'ltr' }, x.request_no)), h('td', null, h('span', { class: 'ltr' }, x.customer_no)), h('td', null, x.name_ar + ' / ' + x.room), h('td', null, x.check_in + ' → ' + x.check_out), h('td', null, String(x.guests) + ' / ' + (x.rooms || 1)), h('td', null, x.quoted_toman || '—'), h('td', null, HR_ST[x.status] || x.status), h('td', null, x.customer_note || ''), h('td', null, acts)));
      });
      reqs.replaceChildren(t);
    }
    load();
    return h('section', { class: 'card' }, h('h2', null, 'الفنادق وطلبات الحجز (بمساعدة الفريق)'), h('p', { class: 'help' }, 'لا يوجد مزوّد فنادق متعاقد بعد: الطلب لا يخصم أي مبلغ، والفريق يتواصل مع العميل ويؤكد الحجز خارج المنصة.'), msg,
      h('h3', null, 'طلبات العملاء'), reqs, h('h3', null, 'الفنادق'), cat,
      h('h3', null, 'إضافة أو تعديل فندق'), h('div', { class: 'grid' }, f.slug, f.city, f.stars, f.ar, f.fa, f.en, f.addr, f.active, f.lat, f.lng, f.dar, f.dfa, f.den), f.imgs, save,
      h('h3', null, 'إضافة أو تعديل غرفة'), h('div', { class: 'grid' }, r.hotel, r.code, r.ar, r.fa, r.en, r.cap, r.iqd, r.irt), saveRoom);
  }
  // R7.0 telecom (top-up + internet): catalogue editing (telecom.manage), orders; refunds owner-only
  const KIND_AR = { topup: 'شحن رصيد', data: 'باقة إنترنت' }, TEL_ST = { funds_held: 'محجوز', fulfilling: 'قيد التنفيذ', fulfilled: 'منفّذ', failed: 'فشل (أُعيد)', fulfil_unknown: 'غير مؤكد (المبلغ محجوز)', refunded: 'مُسترد' };
  function telecomCard() {
    const msg = h('p', { role: 'status' }), prods = h('div'), orders = h('div');
    const say = (x, ok) => { msg.className = x.ok ? 'banner good' : 'banner bad'; msg.textContent = x.ok ? ok : errText(x.j); };
    async function load() {
      const a = await api('telecom/products'); if (a.status === 401) return loginView('انتهت الجلسة.'); if (!a.ok) { prods.replaceChildren(h('p', { class: 'err' }, errText(a.j))); return; }
      const t = h('table', null, h('tr', null, ['المنتج', 'النوع', 'السعر (تومان)', 'السعر (دينار)', 'مفعّل', ''].map(x => h('th', null, x))));
      for (const p of a.j.products) {
        const pt = h('input', { type: 'number', min: '1', value: p.priceToman == null ? '' : String(p.priceToman), 'data-tel-price': p.code }), pi = h('input', { type: 'number', min: '1', value: p.priceIqd == null ? '' : String(p.priceIqd) });
        const act = h('select', { 'data-tel-active': p.code }, h('option', { value: 'false' }, 'لا'), h('option', { value: 'true' }, 'نعم')); act.value = String(p.active);
        const sv = h('button', { type: 'button', 'data-tel-save': p.code }, 'حفظ');
        sv.onclick = async () => { const n = v => v === '' ? null : Number(v); const x = await api('telecom/products/save', { code: p.code, country: p.country, operator: p.operator, kind: p.kind, nameAr: p.name.ar, nameFa: p.name.fa, nameEn: p.name.en, faceValue: p.faceValue, dataMb: p.dataMb, validityDays: p.validityDays, priceToman: n(pt.value), priceIqd: n(pi.value), active: act.value === 'true' }); say(x, 'تم حفظ ' + p.code + '.'); if (x.ok) load(); };
        t.append(h('tr', null, h('td', null, p.name.ar), h('td', null, KIND_AR[p.kind] + ' · ' + p.operator), h('td', null, pt), h('td', null, pi), h('td', null, act), h('td', null, sv)));
      }
      prods.replaceChildren(t);
      const o = await api('telecom/orders'); if (!o.ok) return;
      orders.replaceChildren(o.j.orders.length ? table([['الطلب', x => x.order_no], ['العميل', x => x.customer_no], ['المنتج', x => x.code], ['الرقم', x => '****' + x.msisdn_last4], ['المبلغ', x => x.price_toman], ['الحالة', x => TEL_ST[x.status] || x.status],
        ['', x => { if (x.status !== 'fulfilled' || !can('wallets.manage')) return ''; const b = h('button', { type: 'button', class: 'ghost' }, 'استرداد'); b.onclick = async () => { const reason = prompt('سبب الاسترداد:'); if (!reason) return; const y = await api('telecom/orders/refund', { orderNo: x.order_no, reason }); say(y, 'تم استرداد ' + x.order_no + '.'); if (y.ok) load(); }; return b; }]], o.j.orders) : h('p', { class: 'muted' }, 'لا توجد طلبات.'));
    }
    load();
    return h('section', { class: 'card', 'data-telecom-card': '' }, h('h2', null, 'الشحن وباقات الإنترنت'), h('p', { class: 'help' }, 'الأسعار هنا هي ما يدفعه العميل من محفظته. لا يُفعّل منتج بدون سعر. البيع الحقيقي يحتاج مزوّداً معتمداً؛ في البيئة التجريبية يُنفّذ مزوّد وهمي.'), msg, h('h3', null, 'المنتجات'), prods, h('h3', null, 'الطلبات'), orders);
  }
  // R7.0 taxi requests (assisted): staff see the phone to arrange the ride, then set the status
  const TX_ST = { new: 'جديد', assigned: 'تم تعيين سائق', completed: 'مكتمل', cancelled: 'ملغى', declined: 'غير متاح' }, TX_NEXT = { new: ['assigned', 'declined', 'cancelled'], assigned: ['completed', 'cancelled'] };
  function taxiCard() {
    const msg = h('p', { role: 'status' }), list = h('div');
    async function load() {
      const r = await api('taxi/requests'); if (r.status === 401) return loginView('انتهت الجلسة.'); if (!r.ok) { list.replaceChildren(h('p', { class: 'err' }, errText(r.j))); return; }
      list.replaceChildren(r.j.requests.length ? table([['الطلب', x => x.request_no], ['العميل', x => x.full_name + ' (' + x.customer_no + ')'], ['الهاتف', x => h('span', { class: 'ltr' }, x.phone)], ['من', x => x.pickup_label], ['إلى', x => x.dest_label],
        ['كم', x => x.distance_km], ['التقدير', x => x.estimate_toman || '—'], ['الحالة', x => TX_ST[x.status] || x.status],
        ['', x => { const d = h('div', { class: 'row' }); for (const st of TX_NEXT[x.status] || []) { const b = h('button', { type: 'button', class: 'ghost', 'data-tx': x.request_no + ':' + st }, TX_ST[st]); b.onclick = async () => { const y = await api('taxi/requests/status', { requestNo: x.request_no, status: st }); msg.className = y.ok ? 'banner good' : 'banner bad'; msg.textContent = y.ok ? 'تم تحديث ' + x.request_no + '.' : errText(y.j); if (y.ok) load(); }; d.append(b); } return d; }]], r.j.requests) : h('p', { class: 'muted' }, 'لا توجد طلبات.'));
    }
    load();
    return h('section', { class: 'card', 'data-taxi-card': '' }, h('h2', null, 'طلبات سيارات الأجرة'), h('p', { class: 'help' }, 'لا يوجد ربط مع Snapp Taxi بعد: الفريق يتصل بالعميل ويرتّب السيارة. الأجرة تُدفع للسائق، والمنصة لا تخصم شيئاً.'), msg, list);
  }
  // R7.0 option C prep: real e-mail check (owner only). The provider key is never shown; only addresses on the owner's test list can receive.
  function mailCard() {
    const info = h('div'), msg = h('p', { role: 'status' }), to = h('input', { type: 'email', class: 'ltr', placeholder: 'your-address@example.com', 'aria-label': 'عنوان الاختبار' });
    const lang = h('select', { 'aria-label': 'لغة الرسالة' }, h('option', { value: 'ar' }, 'العربية'), h('option', { value: 'fa' }, 'فارسی'), h('option', { value: 'en' }, 'English'));
    const btn = h('button', { type: 'button' }, 'إرسال رسالة اختبار');
    const MODE_AR = { owner: 'المالك فقط', test: 'تجريبي (عناوين محددة)', open: 'مفتوح للجميع' };
    async function load() {
      const r = await api('mail/status'); if (!r.ok) { info.replaceChildren(h('p', { class: 'err' }, errText(r.j))); return; }
      const d = r.j;
      info.replaceChildren(h('p', null, 'مزوّد البريد: ' + (d.delivery === 'off' ? 'غير مفعّل' : d.delivery) + ' · المرسِل: ', h('span', { class: 'ltr' }, d.from || '—')),
        h('p', null, 'وضع الحسابات: ' + (MODE_AR[d.accountsMode] || d.accountsMode) + ' · عناوين الاختبار: ' + d.testAddresses),
        d.testSender ? h('p', { class: 'banner warn' }, 'المرسِل التجريبي onboarding@resend.dev يوصل الرسائل إلى بريد حساب Resend نفسه فقط. للإطلاق التجاري يلزم نطاق موثّق.') : null,
        d.worker ? h('p', { class: 'muted' }, 'المرسَل: ' + d.worker.sent + ' · الفاشل: ' + d.worker.failed + (d.worker.lastError ? ' · آخر خطأ: ' + d.worker.lastError : '')) : null);
      btn.disabled = d.delivery === 'off';
    }
    btn.onclick = async () => { btn.disabled = true; const x = await api('mail/test', { to: to.value.trim(), lang: lang.value }); msg.className = x.ok ? 'banner good' : 'banner bad';
      msg.textContent = x.ok ? 'أُرسلت الرسالة. تحقّق من صندوق الوارد (والرسائل غير المرغوب فيها).' : errText(x.j); load(); };
    load();
    return h('section', { class: 'card', 'data-mail-card': '' }, h('h2', null, 'البريد الإلكتروني'), h('p', { class: 'help' }, 'للتحقق من الحسابات واستعادة كلمات المرور. يُرسل الاختبار فقط إلى العناوين المسجّلة في إعدادات الخادم.'), info, h('div', { class: 'row' }, to, lang, btn), msg);
  }
  // R7.1 VPN plans sold manually over WhatsApp: add, edit, enable/disable, delete (never requested) or archive (requested), restore,
  // display order, independent IQD and Toman prices with an exchange-rate SUGGESTION that never overwrites a saved price.
  function vpnPlansCard() {
    const list = h('div'), form = h('div'), msg = h('p', { role: 'status' }), wa = h('input', { type: 'tel', class: 'ltr', placeholder: '+9647701234567', 'aria-label': 'رقم واتساب', autocomplete: 'off' });
    const waSave = h('button', { type: 'button' }, 'حفظ رقم واتساب'), waMsg = h('p', { role: 'status' });
    const say = (el, ok, t) => { el.className = ok ? 'banner good' : 'banner bad'; el.textContent = t; };
    waSave.onclick = async () => { waSave.disabled = true; const x = await api('vpn/settings', { whatsapp: wa.value.trim() }); waSave.disabled = false; say(waMsg, x.ok, x.ok ? (x.j.whatsapp ? 'تم حفظ الرقم: ' + x.j.whatsapp : 'تم حذف الرقم: الطلب عبر واتساب متوقف.') : errText(x.j)); if (x.ok) wa.value = x.j.whatsapp || ''; };
    let rates = null;
    async function suggest() {   // IQD -> Toman at the mid rate of the current exchange-rate sheet; a suggestion only
      if (!rates) { const r = await fetch('/api/wallet/rates', { cache: 'no-store' }); rates = r.ok ? await r.json() : null; }
      if (!rates || rates.status !== 'ok') return null;
      const mid = k => (Number(rates.buy[k]) + Number(rates.sell[k])) / 2; return mid('IRT') / mid('IQD');
    }
    function edit(p) {
      const f = k => h('input', { type: 'text', value: p ? (k.startsWith('name') ? p.name[k.slice(4).toLowerCase()] : (p.description[k.slice(11).toLowerCase()] || '')) : '', 'data-f': k });
      const n = (k, v, min, max) => h('input', { type: 'number', min: String(min), max: String(max), step: '1', value: v ?? '', 'data-f': k, class: 'ltr' });
      const F = { nameAr: f('nameAr'), nameFa: f('nameFa'), nameEn: f('nameEn'), descriptionAr: f('descriptionAr'), descriptionFa: f('descriptionFa'), descriptionEn: f('descriptionEn'),
        dataGb: n('dataGb', p && p.dataGb, 1, 100000), months: n('months', p && p.months, 1, 36), priceIqd: n('priceIqd', p && p.priceIqd, 1, 1e9), priceToman: n('priceToman', p && p.priceToman, 1, 1e9), sortOrder: n('sortOrder', p ? p.sortOrder : 100, 0, 9999) };
      const active = h('input', { type: 'checkbox' }); active.checked = p ? p.active : false;
      const hint = h('p', { class: 'muted', role: 'status' }), sug = h('button', { type: 'button', class: 'ghost' }, 'اقتراح سعر التومان من سعر الصرف');
      sug.onclick = async () => { const r = await suggest(), iqd = Number(F.priceIqd.value); if (!r || !(iqd > 0)) { hint.textContent = !r ? 'لا يوجد سعر صرف صالح حالياً.' : 'أدخل سعر الدينار أولاً.'; return; }
        const t = Math.round(iqd * r / 1000) * 1000; hint.textContent = 'السعر المقترح: ' + fmtNum(t) + ' تومان (اقتراح فقط، لا يُحفظ إلا إذا أدخلته بنفسك).'; };
      const save = h('button', { type: 'button' }, p ? 'حفظ التعديلات' : 'إضافة الباقة'), cancel = h('button', { type: 'button', class: 'ghost' }, 'إلغاء'), m = h('p', { role: 'status' });
      save.onclick = async () => {
        const b = { nameAr: F.nameAr.value, nameFa: F.nameFa.value, nameEn: F.nameEn.value, dataGb: Number(F.dataGb.value), months: Number(F.months.value), priceIqd: Number(F.priceIqd.value), priceToman: Number(F.priceToman.value),
          descriptionAr: F.descriptionAr.value, descriptionFa: F.descriptionFa.value, descriptionEn: F.descriptionEn.value, sortOrder: Number(F.sortOrder.value), active: active.checked };
        if (p) b.id = p.id; save.disabled = true; const x = await api('vpn/plans/save', b); save.disabled = false;
        if (!x.ok) { say(m, false, errText(x.j) + (x.j.error && x.j.error.fields ? ' (' + Object.keys(x.j.error.fields).join(', ') + ')' : '')); return; }
        form.replaceChildren(); say(msg, true, (p ? 'تم حفظ ' : 'تمت إضافة ') + x.j.plan.planNo); load();
      };
      cancel.onclick = () => form.replaceChildren();
      const L = (t, el) => h('label', null, t, el);
      form.replaceChildren(h('div', { class: 'card', 'data-vpn-plan-form': p ? p.planNo : 'new' }, h('h3', null, p ? 'تعديل ' + p.planNo : 'باقة جديدة'),
        h('div', { class: 'grid' }, L('الاسم بالعربية', F.nameAr), L('الاسم بالفارسية', F.nameFa), L('الاسم بالإنجليزية', F.nameEn), L('الحجم (GB)', F.dataGb), L('المدة (أشهر)', F.months),
          L('السعر بالدينار العراقي', F.priceIqd), L('السعر بالتومان', F.priceToman), L('ترتيب الظهور', F.sortOrder), L('متاحة للزبائن', active)),
        h('div', { class: 'grid' }, L('الوصف بالعربية', F.descriptionAr), L('الوصف بالفارسية', F.descriptionFa), L('الوصف بالإنجليزية', F.descriptionEn)),
        h('div', { class: 'row' }, save, sug, cancel), hint, m));
    }
    async function act(p, path, body, q) { if (q && !confirm(q)) return; const x = await api('vpn/plans/' + path, body); if (!x.ok) { say(msg, false, errText(x.j)); return; }
      say(msg, true, x.j.deleted ? 'حُذفت الباقة ' + p.planNo + '.' : x.j.archived ? 'أُرشفت الباقة ' + p.planNo + ' لأنها مرتبطة بطلبات سابقة.' : x.j.restored ? 'أُعيدت الباقة ' + p.planNo + ' من الأرشيف (غير متاحة حتى تفعّلها).' : 'تم تحديث ' + p.planNo + '.'); load(); }
    async function load() {
      const x = await api('vpn/plans'); if (!x.ok) { list.replaceChildren(h('p', { class: 'err' }, errText(x.j))); return; }
      if (document.activeElement !== wa) wa.value = x.j.whatsapp || '';
      if (!x.j.plans.length) { list.replaceChildren(h('p', { class: 'muted' }, 'لا توجد باقات بعد. أضف أول باقة.')); return; }
      list.replaceChildren(table([['الرقم', r => r.planNo], ['الاسم', r => r.name.ar], ['GB', r => fmtNum(r.dataGb)], ['الأشهر', r => r.months], ['دينار', r => fmtNum(r.priceIqd)], ['تومان', r => fmtNum(r.priceToman)],
        ['الترتيب', r => r.sortOrder], ['الحالة', r => r.archived ? 'مؤرشفة' : r.active ? 'متاحة' : 'معطلة'], ['طلبات واتساب', r => r.inquiries],
        ['إجراءات', r => h('div', { class: 'row' }, ...(r.archived ? [h('button', { type: 'button', class: 'ghost', onclick: () => act(r, 'restore', { id: r.id }) }, 'استعادة')] : [
          h('button', { type: 'button', class: 'ghost', onclick: () => edit(r) }, 'تعديل'),
          h('button', { type: 'button', class: 'ghost', onclick: () => act(r, 'status', { id: r.id, active: !r.active }) }, r.active ? 'تعطيل' : 'تفعيل'),
          h('button', { type: 'button', class: 'ghost', onclick: () => act(r, 'delete', { id: r.id }, r.inquiries ? 'هذه الباقة مرتبطة بطلبات سابقة وستُؤرشف بدلاً من حذفها. متابعة؟' : 'حذف الباقة نهائياً؟') }, r.inquiries ? 'أرشفة' : 'حذف')]))]], x.j.plans));
    }
    const add = h('button', { type: 'button' }, 'إضافة باقة'); add.onclick = () => edit(null);
    load();
    return h('section', { class: 'card', 'data-vpn-plans-card': '' }, h('h2', null, 'باقات VPN والطلب عبر واتساب'),
      h('p', { class: 'help' }, 'يطلب الزبون الباقة عبر واتساب برسالة جاهزة. لا يُخصم أي مبلغ من المحفظة ولا يُنشأ اشتراك تلقائي؛ الدفع والتفعيل يدويان.'),
      h('div', { class: 'row' }, h('label', null, 'رقم واتساب بالصيغة الدولية ', wa), waSave), waMsg, h('div', { class: 'row' }, add), form, list, msg);
  }
  function profitCard() {
    const box = h('div');
    api('reports/profit').then(r => { if (!r.ok) { box.replaceChildren(h('p', { class: 'err' }, errText(r.j))); return; }
      box.replaceChildren(r.j.months.length ? table([['الشهر', x => x.month], ['حجوزات', x => x.bookings], ['المبيعات', x => x.sales_toman], ['رسوم محصّلة', x => x.platform_fees_charged_toman], ['رسوم محتفظ بها', x => x.platform_fees_kept_toman], ['عمولة المزوّد', x => x.supplier_commission_toman], ['المسترد للعملاء', x => x.refunded_toman], ['الربح', x => x.profit_toman]], r.j.months) : h('p', { class: 'muted' }, 'لا حجوزات صادرة بعد.'),
        r.j.vpn ? h('p', null, 'VPN: ' + r.j.vpn.orders + ' طلباً · ' + r.j.vpn.sales_toman + ' تومان') : null, r.j.telecom ? h('p', null, 'الشحن: ' + r.j.telecom.orders + ' طلباً · ' + r.j.telecom.sales_toman + ' تومان') : null); });
    return h('section', { class: 'card', 'data-profit-card': '' }, h('h2', null, 'الأرباح (بالتومان)'), h('p', { class: 'help' }, 'الربح = رسوم المنصة المحتفظ بها + عمولة المزوّد للوكالة. غرامات شركات الطيران ليست ربحاً للمنصة.'), box);
  }
  function staffCard() {
    const list = h('div'), msg = h('p', { role: 'status' }), secretBox = h('div');
    const showSecret = (title, mfa) => secretBox.replaceChildren(h('div', { class: 'banner warn' }, h('strong', null, title), h('p', null, 'أدخل هذا المفتاح في تطبيق المصادقة (Google Authenticator أو Microsoft Authenticator). يظهر مرة واحدة فقط:'),
      h('p', { class: 'ltr' }, mfa.secret), h('p', { class: 'ltr muted' }, mfa.otpauth)));
    async function load() {
      const r = await api('staff'); if (!r.ok) { list.replaceChildren(h('p', { class: 'err' }, errText(r.j))); return; }
      list.replaceChildren(...(r.j.staff.length ? r.j.staff.map(row) : [h('p', { class: 'muted' }, 'لا يوجد موظفون بعد.')]));
    }
    function row(sf) {
      const st = h('select', { 'aria-label': 'الحالة' }, h('option', { value: 'active' }, 'نشط'), h('option', { value: 'disabled' }, 'معطّل')); st.value = sf.status;
      const save = h('button', { type: 'button', class: 'ghost' }, 'حفظ الحالة'), revoke = h('button', { type: 'button', class: 'ghost' }, 'إنهاء الجلسات'), reset = h('button', { type: 'button', class: 'ghost' }, 'إعادة تعيين كلمة المرور والمصادقة');
      save.onclick = async () => { const x = await api('staff/update', { id: sf.id, status: st.value }); msg.className = x.ok ? 'banner good' : 'banner bad'; msg.textContent = x.ok ? 'تم الحفظ.' : errText(x.j); load(); };
      revoke.onclick = async () => { if (!confirm('إنهاء كل جلسات ' + sf.username + '؟')) return; const x = await api('staff/revoke-sessions', { id: sf.id }); msg.className = x.ok ? 'banner good' : 'banner bad'; msg.textContent = x.ok ? 'تم إنهاء ' + x.j.revoked + ' جلسة.' : errText(x.j); load(); };
      reset.onclick = async () => { const pw = prompt('كلمة مرور جديدة (16 حرفاً على الأقل):'); if (!pw) return; const x = await api('staff/reset-credentials', { id: sf.id, password: pw }); if (x.ok) showSecret('مفتاح المصادقة الجديد لـ ' + sf.username, x.j.mfa); else { msg.className = 'banner bad'; msg.textContent = errText(x.j); } };
      return h('div', { class: 'card' }, h('div', { class: 'row' }, h('strong', null, sf.display_name), h('span', { class: 'ltr' }, sf.username), h('span', null, ROLE_AR[sf.role] || sf.role)),
        h('p', { class: 'muted' }, (sf.permissions.map(p => PERM_AR[p] || p).join('، ') || 'بدون صلاحيات') + ' · جلسات نشطة: ' + sf.active_sessions + (sf.locked_until && new Date(sf.locked_until) > new Date() ? ' · مقفل مؤقتاً' : '')),
        h('div', { class: 'row' }, st, save, revoke, reset));
    }
    const u = h('input', { type: 'text', autocomplete: 'off', placeholder: 'اسم المستخدم (a-z, 0-9)' }), n = h('input', { type: 'text', placeholder: 'الاسم الظاهر' }), pw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'كلمة المرور (16 حرفاً على الأقل)' });
    const role = h('select', null, h('option', { value: 'employee' }, 'موظف'), h('option', { value: 'agent' }, 'وكيل'), h('option', { value: 'admin' }, 'مدير')), perms = h('div', { class: 'grid' });
    let ceiling = {};
    const drawPerms = () => perms.replaceChildren(...((ceiling[role.value] || []).map(p => h('label', null, h('input', { type: 'checkbox', value: p }), ' ' + (PERM_AR[p] || p)))));
    role.onchange = drawPerms;
    api('permissions').then(r => { if (r.ok) { ceiling = r.j.ceiling; drawPerms(); } });
    const add = h('button', { type: 'button' }, 'إضافة');
    add.onclick = async () => {
      const chosen = [...perms.querySelectorAll('input:checked')].map(i => i.value);
      const x = await api('staff/create', { username: u.value.trim(), displayName: n.value.trim(), role: role.value, permissions: chosen, password: pw.value });
      pw.value = ''; if (!x.ok) { msg.className = 'banner bad'; msg.textContent = errText(x.j); return; }
      msg.className = 'banner good'; msg.textContent = 'تمت إضافة ' + x.j.staff.username + '.'; showSecret('مفتاح المصادقة الثنائية لـ ' + x.j.staff.username, x.j.mfa); u.value = ''; n.value = ''; load();
    };
    load();
    return h('section', { class: 'card' }, h('h2', null, 'الموظفون والوكلاء والصلاحيات'), h('p', { class: 'help' }, 'العمليات المالية وأسعار الصرف وإدارة الموظفين للمدير الرئيسي فقط. المصادقة الثنائية إجبارية لكل موظف.'),
      h('div', { class: 'grid' }, u, n, pw, role), perms, add, msg, secretBox, list);
  }
  function securityCard() {
    const msg = h('p', { role: 'status' });
    if (ME && ME.role === 'super_admin') {
      const b = h('button', { type: 'button', class: 'ghost' }, 'إنهاء كل جلسات المدير الرئيسي (على كل الأجهزة)');
      b.onclick = async () => { if (!confirm('سيتم تسجيل خروجك من كل الأجهزة. متابعة؟')) return; const x = await api('staff/revoke-sessions', { owner: true }); if (x.ok) location.assign('/#/profile'); else { msg.className = 'banner bad'; msg.textContent = errText(x.j); } };
      return h('section', { class: 'card' }, h('h2', null, 'الأمان'), b, msg);
    }
    const cur = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'كلمة المرور الحالية' }), nw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'كلمة المرور الجديدة (16 حرفاً على الأقل)' }), go = h('button', { type: 'button' }, 'تغيير كلمة المرور');
    go.onclick = async () => { const x = await api('session/password', { currentPassword: cur.value, newPassword: nw.value }); cur.value = ''; nw.value = ''; msg.className = x.ok ? 'banner good' : 'banner bad'; msg.textContent = x.ok ? 'تم تغيير كلمة المرور وإنهاء جلساتك الأخرى.' : errText(x.j); };
    return h('section', { class: 'card' }, h('h2', null, 'الأمان'), h('div', { class: 'grid' }, cur, nw), go, msg);
  }
  const logoutBtn = () => { const b = h('button', { type: 'button', class: 'ghost' }, 'تسجيل الخروج'); b.onclick = async () => { await api('session/logout', {}); location.assign('/#/profile'); }; return b; };
  // Owner extras shown under the existing rates screens; staff get only the cards their permissions allow.
  const centralCards = () => [can('staff.manage') ? staffCard() : null, can('bookings.read') ? bookingsCard() : null, can('vpn.manage') ? vpnOrdersCard() : null, can('hotels.manage') ? hotelsCard() : null, can('telecom.manage') ? telecomCard() : null, can('taxi.manage') ? taxiCard() : null, can('reports.read') ? profitCard() : null, can('providers.read') ? providersCard() : null, can('reports.read') ? commissionCard() : null, can('reports.read') ? reportsCard() : null,
    can('audit.read') ? auditCard() : null, can('notifications.read') ? notificationsCard() : null, can('system.read') ? systemCard() : null, can('vpn.manage') ? vpnPlansCard() : null, ME && ME.role === 'super_admin' ? mailCard() : null, securityCard()].filter(Boolean);
  function staffView() {
    app.replaceChildren(...[h('div', { class: 'row' }, h('h1', null, 'لوحة الإدارة المركزية — Miri Iran'), h('div', null, h('span', { class: 'muted' }, (ME.displayName || ME.user) + ' · ' + (ROLE_AR[ME.role] || ME.role) + ' '), logoutBtn())),
      can('reports.read') ? operationsCard() : null, can('customers.read') ? customersCard() : null].concat(centralCards()).filter(Boolean));
  }

  async function mainView(user) {
    const r = await api('rates'); if (r.status === 401) return loginView('انتهت الجلسة. سجّل الدخول من جديد.'); if (!r.ok) {
      if (!window.MI_UNIFIED_CANDIDATE) return loginView(errText(r.j));
      const logout=h('button',{type:'button',class:'ghost'},'تسجيل الخروج');
      logout.onclick=async()=>{await api('session/logout',{});location.assign('/#/profile');};
      app.replaceChildren(...[h('div',{class:'row'},h('h1',null,'لوحة الإدارة المركزية — Miri Iran'),logout),h('p',{class:'err'},'أسعار العملات غير متاحة: '+errText(r.j)),operationsCard(),customersCard()].concat(centralCards()));
      return;
    }
    const d = r.j, cur = d.current, inputs = {}, errBox = {};
    const status = h('div', { class: 'banner ' + (d.status === 'ok' ? 'good' : 'warn'), role: 'status' },
      d.status === 'ok' ? 'الأسعار الحالية سارية. آخر تحديث: ' + fmtDate(cur.updatedAt) + ' بواسطة ' + (cur.updatedBy || '—') + '. تنتهي: ' + fmtDate(cur.validUntil) : d.status === 'expired' ? 'الأسعار منتهية. التحويلات متوقفة عند الزبائن حتى تنشر أسعاراً جديدة.' : 'لم يتم نشر أسعار بعد. التحويلات متوقفة عند الزبائن.');
    const store = d.storage.durable ? null : h('div', { class: 'banner bad', role: 'alert' }, 'تنبيه: التخزين الحالي مؤقت وقد تضيع الأسعار عند إعادة تشغيل Render. اربط Upstash Redis (انظر التعليمات).');
    const def = { fundingPct: '0', exchangePct: '0', minUSD: '1', maxUSD: '10000', validHours: '24' };
    const val = k => cur ? ({ buyIQD: cur.buy.IQD, sellIQD: cur.sell.IQD, buyIRT: cur.buy.IRT, sellIRT: cur.sell.IRT, fundingPct: cur.fees.fundingPct, exchangePct: cur.fees.exchangePct, minUSD: cur.limits.minUSD, maxUSD: cur.limits.maxUSD, validHours: cur.hours || 24 })[k] : (def[k] || '');
    const fieldEl = ([k, label, help]) => { inputs[k] = h('input', { id: 'f_' + k, type: 'text', inputmode: 'decimal', autocomplete: 'off', value: String(val(k)) }); errBox[k] = h('p', { class: 'err', role: 'alert' }); return h('div', null, h('label', { for: 'f_' + k }, label), inputs[k], help ? h('p', { class: 'help' }, help) : null, errBox[k]); };
    const preview = h('div', { 'aria-live': 'polite' }), saveMsg = h('p', { role: 'status' }), save = h('button', { type: 'button' }, 'حفظ ونشر لجميع الزبائن');
    const read = () => { const o = {}; Object.keys(inputs).forEach(k => { o[k] = inputs[k].value; }); return o; };
    const showErrors = list => { Object.values(errBox).forEach(b => { b.textContent = ''; }); (list || []).forEach(e => { if (errBox[e.field]) errBox[e.field].textContent = MSG[e.code] || MSG.invalid; }); };
    let timer = 0, seq = 0;
    async function doPreview() {
      const my = ++seq, r2 = await api('preview', read()); if (!r2.ok || my !== seq) return; /* ignore out-of-date answers */ const j = r2.j; showErrors(j.errors.concat(j.warnings || []));
      preview.replaceChildren(h('h2', null, 'أسعار التحويل المحسوبة تلقائياً'));
      if (!j.ok) { preview.append(h('p', { class: 'muted' }, 'صحّح الأخطاء أعلاه لتظهر الأسعار.')); return; }
      const t = h('table'); j.derived.forEach(x => t.append(h('tr', null, h('th', null, h('span', { class: 'ltr' }, x.from + ' → ' + x.to)), h('td', null, h('span', { class: 'ltr' }, pairLine(x))))));
      preview.append(t, h('p', { class: 'help' }, 'أي تحويل ذهاباً وإياباً يعطي الزبون أقل مما بدأ به (شراء ≤ بيع)، فلا يمكن الربح من التكرار.'));
    }
    async function publish(extra) {
      const r2 = await api('rates', Object.assign(read(), extra || {}));
      if (r2.ok) { saveMsg.className = 'banner good'; saveMsg.textContent = 'تم الحفظ والنشر لجميع الزبائن.'; return mainView(user); }
      if (r2.status === 401) return loginView('انتهت الجلسة.');
      const f = r2.j && r2.j.error && r2.j.error.fields;
      if (f) { showErrors(f); if (f.every(e => e.code === 'largeChange') && confirm('التغيير أكبر من 10% عن السعر الحالي. هل أنت متأكد أنه ليس خطأ في الكتابة؟')) return publish({ confirmLargeChange: true }); saveMsg.className = 'banner bad'; saveMsg.textContent = 'لم يتم الحفظ. صحّح الحقول المعلّمة.'; return; }
      saveMsg.className = 'banner bad'; saveMsg.textContent = errText(r2.j);
    }
    save.onclick = async () => { if (!confirm('نشر هذه الأسعار لجميع الزبائن الآن؟')) return; save.disabled = true; await publish(); save.disabled = false; };
    const hist = h('div', { class: 'hist' });
    api('history?limit=30').then(hr => { if (!hr.ok) return; const t = h('table', null, h('tr', null, ['التاريخ', 'المسؤول', 'الدينار شراء/بيع', 'التومان شراء/بيع', 'عمولة شحن/تحويل'].map(x => h('th', null, x))));
      hr.j.history.forEach(e => { const a = e.after; t.append(h('tr', null, h('td', null, fmtDate(e.at)), h('td', null, e.by), h('td', null, h('span', { class: 'ltr' }, fmtNum(a.buy.IQD) + ' / ' + fmtNum(a.sell.IQD))), h('td', null, h('span', { class: 'ltr' }, fmtNum(a.buy.IRT) + ' / ' + fmtNum(a.sell.IRT))), h('td', null, h('span', { class: 'ltr' }, a.fees.fundingPct + '% / ' + a.fees.exchangePct + '%')))); });
      hist.replaceChildren(hr.j.history.length ? t : h('p', { class: 'muted' }, 'لا يوجد سجل بعد.')); });
    const out = h('button', { class: 'ghost', type: 'button' }, 'تسجيل الخروج'); out.onclick = async () => { if (window.MI_UNIFIED_CANDIDATE) { await api('session/logout', {}); location.assign('/#/profile'); } else { await api('logout', {}); loginView(''); } };
    app.replaceChildren(...[
      h('div', { class: 'row' }, h('h1', null, window.MI_UNIFIED_CANDIDATE ? 'لوحة الإدارة المركزية — Miri Iran' : 'إدارة أسعار الصرف'), h('div', null, h('span', { class: 'muted' }, user + ' '), out)),
      window.MI_UNIFIED_CANDIDATE ? operationsCard() : null,
      store, status,
      h('section', { class: 'card' }, h('h2', null, 'الأسعار (لكل 100 دولار)'), h('p', { class: 'help' }, 'يجب أن يكون سعر الشراء أقل من أو يساوي سعر البيع.'), h('div', { class: 'grid' }, FIELDS.map(fieldEl))),
      h('section', { class: 'card' }, h('h2', null, 'العمولات والحدود'), h('div', { class: 'grid' }, FIELDS2.map(fieldEl))),
      h('section', { class: 'card' }, preview, h('div', { class: 'row' }, save), saveMsg),
      h('section', { class: 'card' }, h('h2', null, 'سجل تغييرات الأسعار'), hist),
      customersCard(), mailboxCard(),
      window.AdminWallets && window.MIWM ? AdminWallets.mount({ onLoggedOut: () => loginView('انتهت الجلسة. سجّل الدخول من جديد.') }) : null].concat(window.MI_UNIFIED_CANDIDATE ? centralCards() : []).filter(Boolean)); // filter: a null child would be printed as the text "null"
    Object.values(inputs).forEach(i => { i.oninput = () => { clearTimeout(timer); timer = setTimeout(doPreview, 450); }; }); // attached after the fields exist
    doPreview();
  }
  async function boot() { try { const hz = await fetch('/api/health', { cache: 'no-store' }); if (hz.ok) window.__miriMail = (await hz.json()).mail; } catch (_) { /* ignore */ } const me = await api('me'); if (me.ok && window.MI_UNIFIED_CANDIDATE) { ME = me.j; return ME.role === 'super_admin' ? mainView(ME.user) : staffView(); } if (me.ok) return mainView(me.j.user); if (me.status === 503) return loginView('الدخول غير مُعدّ على الخادم بعد. راجع إعدادات Render.'); loginView(''); }
  boot();
})();
