'use strict';
// R7.1: one clear message when a real service is not open to this visitor, instead of the old demo screens that looked usable.
//   TEST_ACCOUNTS_ONLY      the service runs in test mode for the owner's approved test accounts only
//   SESSION_INVALID (401)   sign in first
//   anything else           not available yet (owner-only release, provider not connected)
(() => {
  const M = {
    test: ['هذه الخدمة في مرحلة الاختبار، ومتاحة حالياً للحسابات التجريبية المعتمدة فقط. لا تتم أي حجوزات أو مدفوعات حقيقية.', 'این سرویس در مرحلهٔ آزمایش است و فعلاً فقط برای حساب‌های آزمایشی تأییدشده فعال است. هیچ رزرو یا پرداخت واقعی انجام نمی‌شود.', 'This service is in testing and is open only to approved test accounts. No real bookings or payments are made.'],
    login: ['سجّل الدخول بحسابك لاستخدام هذه الخدمة.', 'برای استفاده از این سرویس وارد حساب خود شوید.', 'Sign in to your account to use this service.'],
    off: ['هذه الخدمة غير متاحة حالياً، وسيتم تفعيلها بعد ربط مزوّد الخدمة المعتمد.', 'این سرویس فعلاً در دسترس نیست و پس از اتصال ارائه‌دهندهٔ رسمی فعال می‌شود.', 'This service is not available yet. It will open once the licensed provider is connected.'],
    none: ['لا توجد عروض متاحة في هذه الخدمة حالياً. يرجى المحاولة لاحقاً.', 'در حال حاضر پیشنهادی در این سرویس موجود نیست. لطفاً بعداً تلاش کنید.', 'Nothing is available in this service right now. Please try again later.'],
    signIn: ['تسجيل الدخول', 'ورود', 'Sign in']
  };
  const LI = () => ({ ar: 0, fa: 1, en: 2 })[(window.UI && UI.S && UI.S.lang) || document.documentElement.lang] ?? 0;
  function notice(root, r) {
    const head = root.querySelector('.svc-head'); if (!head || !root.contains(head) || root.querySelector('[data-service-notice]')) return;
    const code = r && r.error && r.error.code, kind = r === 'none' ? 'none' : code === 'TEST_ACCOUNTS_ONLY' ? 'test' : (r && r.status === 401) ? 'login' : 'off';
    const box = document.createElement('section'); box.className = 'card'; box.setAttribute('data-service-notice', kind); box.setAttribute('role', 'status');
    const p = document.createElement('p'); p.className = 'note'; p.textContent = M[kind][LI()]; box.append(p);
    if (kind === 'login') { const a = document.createElement('a'); a.className = 'cta linkbtn'; a.href = '#/profile'; a.textContent = M.signIn[LI()]; box.append(a); }
    for (const d of Array.from(root.children)) if (d !== head) d.hidden = true;   // hide the old demo flow: it is not a real service
    head.after(box);
  }
  window.MiriTestPhase = Object.freeze({ notice });
})();
