'use strict';
// Customer account UI (Stage 3A, sandbox): sign in, register, e-mail activation, password recovery, profile.
// The server is the only authority: this file never decides who is allowed to do what, and never stores passwords.
// All text is inserted with textContent (no innerHTML). Pages render immediately; network calls never block the interface.
(function () {
  const { t, el, S, fmtDate } = UI;
  const KEY = k => (t(k) === k ? null : t(k));
  const errText = e => KEY('a_e_' + (e && e.code)) || t('a_e_generic');
  const fieldText = c => KEY('a_f_' + c) || t('a_f_invalid');
  // R7.3: precise, field-level messages in the three languages (merged into the shared dictionary)
  const R73 = {
    ar: { a_e_ACCOUNTS_NOT_OPEN: 'التسجيل في هذه المرحلة التجريبية متاح فقط للبريد الإلكتروني الذي وافقت عليه الإدارة. هذا البريد غير مدرج بعد: تواصل مع الإدارة لإضافته أو استخدم بريداً معتمداً.',
      a_e_RATE_LIMITED: 'محاولات كثيرة خلال وقت قصير. انتظر قليلاً ثم حاول مرة أخرى.', a_e_INVALID_JSON: 'تعذّر إرسال النموذج بشكل صحيح. حدّث الصفحة وحاول مرة أخرى.',
      a_e_TRY_AGAIN: 'الخادم مشغول الآن. حاول مرة أخرى بعد دقيقة.', a_e_AUTH_UNAVAILABLE: 'خدمة الحسابات غير متاحة مؤقتاً. حاول لاحقاً.', a_e_server: 'حدث خطأ في الخادم ولم يكتمل الطلب. حاول بعد قليل.',
      a_e_ref: 'رمز المشكلة', a_f_email_invalid: 'اكتب بريداً إلكترونياً صحيحاً، مثل name@example.com', a_f_phone_invalid: 'رقم الهاتف من 7 إلى 15 رقماً، ويمكن أن يبدأ بـ +، مثل +9647701234567',
      a_f_fullName_invalid: 'اكتب الاسم الكامل (حرفان على الأقل).', a_f_common: 'كلمة المرور هذه شائعة جداً. اختر كلمة أصعب.', a_f_same_as_email: 'كلمة المرور يجب ألا تكون مثل البريد الإلكتروني.',
      a_f_too_short: 'كلمة المرور قصيرة: 10 أحرف على الأقل.', a_f_too_long: 'كلمة المرور طويلة: 128 حرفاً كحد أقصى.', a_f_required: 'هذا الحقل مطلوب.', a_f_mismatch: 'كلمتا المرور غير متطابقتين.',
      a_pr_len: '10 أحرف على الأقل', a_pr_max: '128 حرفاً كحد أقصى', a_pr_mail: 'ليست مثل البريد الإلكتروني', a_pr_rep: 'ليست حرفاً واحداً مكرراً', a_pr_match: 'التأكيد مطابق',
      a_show: 'إظهار كلمة المرور', a_hide: 'إخفاء كلمة المرور', a_testOnly: 'مرحلة تجريبية: إنشاء الحساب متاح فقط للبريد الإلكتروني المعتمد من الإدارة.',
      a_regDone2: 'تم استلام طلب التسجيل. افتح رابط التفعيل في بريدك ثم سجّل الدخول. إن لم تصل الرسالة خلال دقائق فافحص مجلد الرسائل غير المرغوبة، أو حاول الدخول واضغط «إعادة إرسال رابط التفعيل».' },
    fa: { a_e_ACCOUNTS_NOT_OPEN: 'ثبت‌نام در این مرحله آزمایشی فقط برای ایمیل‌های تأییدشده مدیریت باز است. این ایمیل هنوز در فهرست نیست: با مدیریت تماس بگیرید یا از ایمیل تأییدشده استفاده کنید.',
      a_e_RATE_LIMITED: 'تلاش‌های زیاد در زمان کوتاه. کمی صبر کنید و دوباره تلاش کنید.', a_e_INVALID_JSON: 'فرم درست ارسال نشد. صفحه را تازه کنید و دوباره تلاش کنید.',
      a_e_TRY_AGAIN: 'سرور اکنون شلوغ است. یک دقیقه بعد دوباره تلاش کنید.', a_e_AUTH_UNAVAILABLE: 'سرویس حساب‌ها موقتاً در دسترس نیست. بعداً تلاش کنید.', a_e_server: 'خطای سرور رخ داد و درخواست کامل نشد. کمی بعد تلاش کنید.',
      a_e_ref: 'کد مشکل', a_f_email_invalid: 'یک ایمیل درست بنویسید، مثل name@example.com', a_f_phone_invalid: 'شماره تلفن ۷ تا ۱۵ رقم است و می‌تواند با + شروع شود، مثل +989121234567',
      a_f_fullName_invalid: 'نام کامل را بنویسید (حداقل دو حرف).', a_f_common: 'این رمز عبور خیلی رایج است. رمز سخت‌تری انتخاب کنید.', a_f_same_as_email: 'رمز عبور نباید مثل ایمیل باشد.',
      a_f_too_short: 'رمز عبور کوتاه است: حداقل ۱۰ نویسه.', a_f_too_long: 'رمز عبور بلند است: حداکثر ۱۲۸ نویسه.', a_f_required: 'این بخش لازم است.', a_f_mismatch: 'دو رمز عبور یکسان نیستند.',
      a_pr_len: 'حداقل ۱۰ نویسه', a_pr_max: 'حداکثر ۱۲۸ نویسه', a_pr_mail: 'مثل ایمیل نباشد', a_pr_rep: 'یک نویسه تکراری نباشد', a_pr_match: 'تکرار رمز یکسان است',
      a_show: 'نمایش رمز عبور', a_hide: 'پنهان کردن رمز عبور', a_testOnly: 'مرحله آزمایشی: ساخت حساب فقط برای ایمیل‌های تأییدشده مدیریت ممکن است.',
      a_regDone2: 'درخواست ثبت‌نام دریافت شد. پیوند فعال‌سازی را در ایمیل خود باز کنید و وارد شوید. اگر تا چند دقیقه نرسید، پوشه هرزنامه را ببینید یا وارد شوید و «ارسال دوباره پیوند» را بزنید.' },
    en: { a_e_ACCOUNTS_NOT_OPEN: 'During this test stage, sign-up is open only to e-mail addresses approved by the administrator. This address is not on the list yet: ask the administrator to add it, or use an approved address.',
      a_e_RATE_LIMITED: 'Too many attempts in a short time. Please wait a little and try again.', a_e_INVALID_JSON: 'The form could not be sent correctly. Reload the page and try again.',
      a_e_TRY_AGAIN: 'The server is busy right now. Try again in a minute.', a_e_AUTH_UNAVAILABLE: 'The account service is temporarily unavailable. Try again later.', a_e_server: 'A server error stopped the request. Please try again shortly.',
      a_e_ref: 'Problem code', a_f_email_invalid: 'Enter a valid e-mail address, like name@example.com', a_f_phone_invalid: 'Phone number: 7 to 15 digits, may start with +, like +9647701234567',
      a_f_fullName_invalid: 'Enter your full name (at least 2 letters).', a_f_common: 'This password is too common. Choose a harder one.', a_f_same_as_email: 'The password must not be the same as your e-mail.',
      a_f_too_short: 'Password too short: at least 10 characters.', a_f_too_long: 'Password too long: 128 characters at most.', a_f_required: 'This field is required.', a_f_mismatch: 'The two passwords do not match.',
      a_pr_len: 'At least 10 characters', a_pr_max: 'At most 128 characters', a_pr_mail: 'Not the same as your e-mail', a_pr_rep: 'Not one repeated character', a_pr_match: 'Confirmation matches',
      a_show: 'Show password', a_hide: 'Hide password', a_testOnly: 'Test stage: accounts can be created only with an e-mail approved by the administrator.',
      a_regDone2: 'Sign-up received. Open the activation link in your e-mail, then sign in. If it has not arrived within a few minutes, check your spam folder, or sign in and press "Resend activation link".' } };
  // merged when a form is shown (the language files may load after this one)
  const merge73 = () => { try { for (const l of Object.keys(R73)) if (window.T && window.T[l]) Object.assign(window.T[l], R73[l]); } catch (_) { /* dictionary not loaded: keys fall back */ } };
  merge73();
  // Western digits for phone numbers typed on an Arabic or Persian keyboard
  const digits = v => String(v || '').replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x6F0));
  const CHECK = {
    email: v => (v.trim() === '' ? 'required' : /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) ? null : 'email_invalid'),
    phone: v => { const x = digits(v).trim().replace(/[\s()-]/g, ''); return x === '' || /^\+?\d{7,15}$/.test(x) ? null : 'phone_invalid'; },
    fullName: v => (v.trim().length >= 2 ? null : v.trim() === '' ? 'required' : 'fullName_invalid'),
    password: (v, mail) => (v.length < 10 ? 'too_short' : v.length > 128 ? 'too_long' : /^(.)\1+$/.test(v) ? 'common' : mail && [mail.trim().toLowerCase(), mail.trim().toLowerCase().split('@')[0]].includes(v.toLowerCase()) ? 'same_as_email' : null)
  };
  // where a server error code belongs: on a field, or under the whole form
  const CODE_FIELD = { ACCOUNTS_NOT_OPEN: 'email', EMAIL_NOT_VERIFIED: 'email' };
  function setErr(f, code, raw) {
    if (!f) return; const ctl = f.querySelector('input,select');
    f._err.textContent = code ? (raw ? code : fieldText(code)) : ''; f.classList.toggle('invalid', !!code);
    if (ctl) { if (code) { ctl.setAttribute('aria-invalid', 'true'); ctl.setAttribute('aria-describedby', f._err.id); } else ctl.removeAttribute('aria-invalid'); }
  }
  function focusFirst(map) { const bad = Object.values(map).find(f => f.classList.contains('invalid')); if (bad) { const c = bad.querySelector('input,select'); if (c) { c.focus(); try { bad.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { c.scrollIntoView(); } } return true; } return false; }
  // a safe message for any server answer: known codes get their text, unknown ones a general text with the short code (no server detail)
  function errMessage(e, status) {
    const own = e && KEY('a_e_' + e.code); if (own) return own;
    const gen = status >= 500 ? t('a_e_server') : t('a_e_generic');
    return e && e.code ? gen + ' (' + t('a_e_ref') + ': ' + String(e.code).replace(/[^A-Z0-9_]/g, '').slice(0, 40) + ')' : gen;
  }
  function pwToggle(inp) {
    const b = el('button', '👁', 'pw-eye', { type: 'button', 'aria-label': t('a_show'), 'aria-pressed': 'false', 'data-pw-toggle': '' });
    b.onclick = () => { const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', t(show ? 'a_hide' : 'a_show')); b.textContent = show ? '🙈' : '👁'; inp.focus(); };
    const w = el('div', undefined, 'pw-wrap'); w.append(inp, b); return w;
  }
  function pwRules(pw, pw2, mailInp) {
    const items = [['len', v => v.length >= 10], ['max', v => v.length <= 128], ['mail', v => { const m = (mailInp && mailInp.value || '').trim().toLowerCase(); return !m || ![m, m.split('@')[0]].includes(v.toLowerCase()); }], ['rep', v => !(v.length > 1 && /^(.)\1+$/.test(v))]];
    if (pw2) items.push(['match', v => v !== '' && v === pw2.value]);
    const ul = el('ul', undefined, 'pw-rules', { 'data-pw-rules': '', 'aria-live': 'polite' });
    const lis = items.map(([k]) => { const li = el('li', t('a_pr_' + k), 'no', { 'data-rule': k }); ul.append(li); return li; });
    const upd = () => items.forEach(([, ok], i) => { const yes = pw.value !== '' && ok(pw.value); lis[i].className = yes ? 'ok' : 'no'; lis[i].textContent = (yes ? '✓ ' : '• ') + t('a_pr_' + items[i][0]); });
    [pw, pw2, mailInp].forEach(x => x && x.addEventListener('input', upd)); upd(); return ul;
  }
  // live checks: on leaving a field, and while typing once it has shown an error
  function live(f, check) { const c = f.querySelector('input'); const run = () => setErr(f, check(c.value)); c.addEventListener('blur', () => { if (c.value !== '') run(); }); c.addEventListener('input', () => { if (f.classList.contains('invalid')) run(); }); return run; }

  function field(id, label, ctrl, hint) { const d = el('div', undefined, 'field'), l = el('label', label); l.htmlFor = id; d.append(l, ctrl); if (hint) d.append(el('small', hint, 'muted')); const e = el('small', '', 'err', { id: id + '-err', role: 'alert' }); d.append(e); d._err = e; return d; }
  const input = (id, type, auto, extra) => { const i = el('input', undefined, undefined, { id, type, autocomplete: auto, ...(extra || {}) }); return i; };
  const langSelect = id => { const s = el('select'); s.id = id; [['ar', 'العربية'], ['fa', 'فارسی'], ['en', 'English']].forEach(([v, l]) => { const o = el('option', l); o.value = v; s.append(o); }); s.value = S.lang; return s; };
  const statusBadge = s => el('span', t('a_st_' + s), 'wst acct-st-' + s);

  // Runs fn while the button is disabled; shows the "server is waking up" note if the request is slow.
  function makeCall(wakeEl) {
    return { onSlow: on => { wakeEl.textContent = on ? t('a_waking') : ''; } };
  }
  function showFieldErrors(fields, map, out) {
    Object.values(map).forEach(f => setErr(f, null));
    let any = false;
    Object.entries(fields || {}).forEach(([k, c]) => { if (map[k]) { setErr(map[k], k === 'email' && c === 'invalid' ? 'email_invalid' : k === 'phone' && c === 'invalid' ? 'phone_invalid' : k === 'fullName' && c === 'invalid' ? 'fullName_invalid' : c); any = true; } });
    if (!any && fields && fields.form) out.textContent = fieldText(fields.form);
    if (any) focusFirst(map);
    return any;
  }

  function mount(root) {
    merge73();
    const intro = el('p', t('a_sandbox'), 'note', { 'data-mail-mode': 'sandbox' });
    const box = el('section', undefined, 'acct'), body = el('div'); box.append(intro, body); root.append(box);
    // R7.1: say the truth about e-mail: when the server sends real mail, the old "no real e-mail" sandbox text is wrong
    Api.get('/api/health', { auth: false, retries: 0 }).then(h => { if (h.ok && h.data && h.data.mail === 'real' && intro.isConnected) { intro.textContent = t('a_live'); intro.setAttribute('data-mail-mode', 'real'); } });
    const onEnd = () => { if (!box.isConnected) { window.removeEventListener('mi-session-ended', onEnd); return; } showAuth('login'); };
    window.addEventListener('mi-session-ended', onEnd);

    function status(msg, cls) { return el('p', msg, cls || 'muted', { role: 'status' }); }

    function showAuth(tab, notice) {
      body.replaceChildren();
      const bar = el('div', undefined, 'wtabs', { role: 'tablist' });
      [['login', 'a_login'], ['register', 'a_register']].forEach(([id, k]) => { const b = el('button', t(k), 'wtab', { role: 'tab', 'aria-selected': String(id === tab) }); b.type = 'button'; b.onclick = () => showAuth(id); bar.append(b); });
      body.append(bar); if (notice) body.append(status(notice, 'note positive'));
      body.append(tab === 'register' ? registerForm() : tab === 'forgot' ? forgotForm() : loginForm());
    }

    function loginForm() {
      const unified = window.MI_UNIFIED_CANDIDATE === true;
      const identifierLabel = unified ? ({ar:'البريد الإلكتروني أو اسم المستخدم',fa:'ایمیل یا نام کاربری',en:'Email or username'}[S.lang] || 'Email or username') : t('a_email');
      const f = el('form', undefined, 'panel', { novalidate: '' }), email = input('ac-email', unified ? 'text' : 'email', 'username', { required: 'true', dir: 'ltr', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', translate: 'no' }), pw = input('ac-pw', 'password', 'current-password', { required: 'true', dir: 'ltr' });
      const out = el('p', '', 'err', { role: 'alert', 'data-form-error': '' }), wake = el('p', '', 'muted', { 'aria-live': 'polite' }), go = el('button', t('a_submitLogin'), 'cta'); go.type = 'submit';
      const extra = el('div'), fg = el('a', t('a_forgot'), 'muted'); fg.href = '#/profile'; fg.onclick = e => { e.preventDefault(); showAuth('forgot'); };
      // R6.3: staff and owner usernames (no "@") also need the 6-digit code from their authenticator app. Customers (e-mail) never see it.
      const otp = input('ac-otp', 'text', 'one-time-code', { inputmode: 'numeric', pattern: '[0-9]{6}', maxlength: '6' });
      const otpField = field('ac-otp', ({ ar: 'رمز التحقق (6 أرقام من تطبيق المصادقة)', fa: 'کد تأیید (۶ رقم از برنامه احراز هویت)', en: 'Verification code (6 digits from your authenticator app)' }[S.lang]) || 'Verification code', otp);
      const syncOtp = () => { otpField.hidden = !(unified && email.value.trim() && !email.value.includes('@')); };
      email.addEventListener('input', syncOtp); syncOtp();
      const map = { email: field('ac-email', identifierLabel, email), password: field('ac-pw', t('a_password'), pwToggle(pw)) };
      if (!unified) live(map.email, CHECK.email);
      f.append(el('h2', t('a_login')), map.email, map.password, otpField, out, wake, go, extra, el('p', undefined, 'muted'));
      f.lastChild.append(fg);
      f.onsubmit = async e => {
        e.preventDefault(); out.textContent = ''; extra.replaceChildren(); showFieldErrors({}, map, out);
        setErr(map.email, unified ? (email.value.trim() ? null : 'required') : CHECK.email(email.value)); setErr(map.password, pw.value ? null : 'required');
        if (focusFirst(map)) return;
        go.disabled = true;
        const r = await Api.post(unified ? '/api/auth/unified-login' : '/api/auth/login', unified ? { identifier: email.value, password: pw.value, ...(otpField.hidden ? {} : { otp: digits(otp.value).replace(/[^0-9]/g, '') }) } : { email: email.value, password: pw.value }, makeCall(wake)); go.disabled = false;
        if (r.ok) { pw.value = ''; otp.value = ''; if (unified && r.data.role === 'admin') { Api.token.clear(); location.assign('/admin'); return; } Api.token.set(r.data.token); showProfile(r.data.customer); return; }
        if (r.error.code === 'VALIDATION' && showFieldErrors(r.error.fields, map, out)) return;
        if (r.error.code === 'INVALID_CREDENTIALS') { setErr(map.password, t('a_e_INVALID_CREDENTIALS'), true); pw.select(); pw.focus(); return; }
        if (CODE_FIELD[r.error.code]) { setErr(map[CODE_FIELD[r.error.code]], errMessage(r.error, r.status), true); focusFirst(map); }
        else out.textContent = errMessage(r.error, r.status);
        if (r.error.code === 'EMAIL_NOT_VERIFIED') { const rs = el('button', t('a_resend'), 'ghost2'); rs.type = 'button'; rs.onclick = async () => { rs.disabled = true; const x = await Api.post('/api/auth/resend-verification', { email: email.value }, makeCall(wake)); extra.replaceChildren(status(x.ok ? t('a_resendDone') : errMessage(x.error, x.status), x.ok ? 'note positive' : 'err')); }; extra.append(rs); }
      };
      return f;
    }

    function registerForm() {
      const f = el('form', undefined, 'panel', { novalidate: '' }), name = input('ar-name', 'text', 'name', { required: 'true', maxlength: '100' }), email = input('ar-email', 'email', 'username', { required: 'true', dir: 'ltr', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', translate: 'no' }), phone = input('ar-phone', 'tel', 'tel', { inputmode: 'tel', dir: 'ltr', translate: 'no' });
      const pw = input('ar-pw', 'password', 'new-password', { required: 'true', dir: 'ltr', maxlength: '128' }), pw2 = input('ar-pw2', 'password', 'new-password', { required: 'true', dir: 'ltr', maxlength: '128' }), lang = langSelect('ar-lang');
      const map = { fullName: field('ar-name', t('a_fullName'), name), email: field('ar-email', t('a_email'), email), phone: field('ar-phone', t('a_phone'), phone), password: field('ar-pw', t('a_password'), pwToggle(pw), t('a_pwHint')), pw2: field('ar-pw2', t('a_password2'), pwToggle(pw2)), lang: field('ar-lang', t('a_lang'), lang) };
      map.password.insertBefore(pwRules(pw, pw2, email), map.password._err);
      live(map.fullName, CHECK.fullName); live(map.email, CHECK.email); live(map.phone, CHECK.phone); live(map.password, v => CHECK.password(v, email.value));
      live(map.pw2, v => (v === '' ? 'required' : v === pw.value ? null : 'mismatch')); pw.addEventListener('input', () => { if (pw2.value) setErr(map.pw2, pw2.value === pw.value ? null : 'mismatch'); });
      const testNote = el('p', '', 'note warn', { 'data-test-only': '', hidden: '' });
      Api.get('/api/health', { auth: false, retries: 0 }).then(h => { if (h.ok && h.data && h.data.accounts === 'test' && testNote.isConnected) { testNote.textContent = t('a_testOnly'); testNote.hidden = false; } });
      const out = el('p', '', 'err', { role: 'alert', 'data-form-error': '' }), wake = el('p', '', 'muted', { 'aria-live': 'polite' }), go = el('button', t('a_submitRegister'), 'cta'); go.type = 'submit';
      f.append(el('h2', t('a_register')), testNote, ...Object.values(map), out, wake, go);
      f.onsubmit = async e => {
        e.preventDefault(); out.textContent = ''; showFieldErrors({}, map, out);
        setErr(map.fullName, CHECK.fullName(name.value)); setErr(map.email, CHECK.email(email.value)); setErr(map.phone, CHECK.phone(phone.value));
        setErr(map.password, CHECK.password(pw.value, email.value)); setErr(map.pw2, pw2.value === '' ? 'required' : pw2.value !== pw.value ? 'mismatch' : null);
        if (focusFirst(map)) return;
        go.disabled = true;
        const r = await Api.post('/api/auth/register', { fullName: name.value, email: email.value.trim(), phone: digits(phone.value).trim(), password: pw.value, lang: lang.value }, makeCall(wake)); go.disabled = false;
        if (r.ok) { showAuth('login', t('a_regDone2')); return; }
        if (r.error.code === 'VALIDATION' && showFieldErrors(r.error.fields, map, out)) return;
        if (CODE_FIELD[r.error.code]) { setErr(map[CODE_FIELD[r.error.code]], errMessage(r.error, r.status), true); focusFirst(map); return; }
        out.textContent = errMessage(r.error, r.status);
      };
      return f;
    }

    function forgotForm() {
      const f = el('form', undefined, 'panel', { novalidate: '' }), email = input('af-email', 'email', 'username', { required: 'true', dir: 'ltr', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', translate: 'no' }), out = el('p', '', 'err', { role: 'alert', 'data-form-error': '' }), wake = el('p', '', 'muted', { 'aria-live': 'polite' }), go = el('button', t('a_submitForgot'), 'cta'); go.type = 'submit';
      const back = el('button', t('a_login'), 'ghost2'); back.type = 'button'; back.onclick = () => showAuth('login');
      const map = { email: field('af-email', t('a_email'), email) }; live(map.email, CHECK.email);
      f.append(el('h2', t('a_forgot')), map.email, out, wake, go, back);
      f.onsubmit = async e => {
        e.preventDefault(); out.textContent = ''; out.className = 'err'; setErr(map.email, CHECK.email(email.value)); if (focusFirst(map)) return;
        go.disabled = true; const r = await Api.post('/api/auth/forgot-password', { email: email.value.trim() }, makeCall(wake)); go.disabled = false;
        if (r.ok) { out.className = 'positive'; out.textContent = t('a_forgotDone'); return; }
        if (r.error.code === 'VALIDATION' && showFieldErrors(r.error.fields, map, out)) return;
        if (CODE_FIELD[r.error.code]) { setErr(map.email, errMessage(r.error, r.status), true); focusFirst(map); return; }
        out.textContent = errMessage(r.error, r.status);
      };
      return f;
    }

    function showProfile(c) {
      body.replaceChildren();
      const card = el('section', undefined, 'panel'), dl = el('dl', undefined, 'wdl'), add = (k, v) => { const dd = el('dd'); dd.append(v); dl.append(el('dt', k), dd); };
      const id = el('bdi', c.customerNo, 'wltr', { dir: 'ltr' }), em = el('bdi', c.email, 'wltr', { dir: 'ltr' });
      add(t('a_custNo'), id); add(t('a_email'), em); add('', el('span', c.emailVerified ? '✔ ' + t('a_verified') : '! ' + t('a_notVerified'), 'wst ' + (c.emailVerified ? 'wst-completed' : 'wst-pending')));
      add(t('a_status'), statusBadge(c.status)); add(t('a_member'), document.createTextNode(fmtDate(c.createdAt))); if (c.lastLoginAt) add(t('a_lastLogin'), document.createTextNode(fmtDate(c.lastLoginAt)));
      card.append(el('h2', c.fullName), dl); body.append(card);
      if (c.status === 'restricted') body.append(el('p', t('a_restrictedNote'), 'note warn'));

      const f = el('form', undefined, 'panel'), name = input('ap-name', 'text', 'name', { maxlength: '100' }), phone = input('ap-phone', 'tel', 'tel', { inputmode: 'tel' }), lang = langSelect('ap-lang'); name.value = c.fullName; phone.value = c.phone || ''; lang.value = c.preferredLang;
      const map = { fullName: field('ap-name', t('a_fullName'), name), phone: field('ap-phone', t('a_phone'), phone), lang: field('ap-lang', t('a_lang'), lang) };
      const out = el('p', '', 'positive', { role: 'status' }), wake = el('p', '', 'muted', { 'aria-live': 'polite' }), save = el('button', t('a_save'), 'cta'); save.type = 'submit';
      f.append(...Object.values(map), out, wake, save);
      f.onsubmit = async e => { e.preventDefault(); out.textContent = ''; out.className = 'err'; showFieldErrors({}, map, out); save.disabled = true; const r = await Api.post('/api/me/update', { fullName: name.value, phone: phone.value, lang: lang.value }, makeCall(wake)); save.disabled = false; if (r.ok) { out.className = 'positive'; out.textContent = t('a_saved'); return; } if (r.error.code === 'VALIDATION' && showFieldErrors(r.error.fields, map, out)) return; out.textContent = errText(r.error); };
      body.append(f);

      const pf = el('form', undefined, 'panel'), cur = input('apw-cur', 'password', 'current-password'), nw = input('apw-new', 'password', 'new-password'), nw2 = input('apw-new2', 'password', 'new-password');
      const pmap = { currentPassword: field('apw-cur', t('a_currentPw'), cur), password: field('apw-new', t('a_newPw'), nw, t('a_pwHint')), pw2: field('apw-new2', t('a_password2'), nw2) };
      const pout = el('p', '', 'err', { role: 'alert' }), pgo = el('button', t('a_changePw'), 'cta'); pgo.type = 'submit';
      pf.append(el('h2', t('a_changePw')), ...Object.values(pmap), pout, pgo);
      pf.onsubmit = async e => {
        e.preventDefault(); pout.textContent = ''; pout.className = 'err'; showFieldErrors({}, pmap, pout);
        if (nw.value !== nw2.value) { pmap.pw2._err.textContent = fieldText('mismatch'); return; }
        pgo.disabled = true; const r = await Api.post('/api/me/change-password', { currentPassword: cur.value, newPassword: nw.value }, makeCall(wake)); pgo.disabled = false;
        if (r.ok) { cur.value = nw.value = nw2.value = ''; pout.className = 'positive'; pout.textContent = t('a_pwChanged'); return; }
        if (r.error.code === 'VALIDATION' && showFieldErrors(r.error.fields, pmap, pout)) return; pout.textContent = errText(r.error);
      };
      body.append(pf);

      const row = el('div', undefined, 'navrow'), lo = el('button', t('a_logout'), 'ghost2'), la = el('button', t('a_logoutAll'), 'ghost2'); lo.type = la.type = 'button';
      lo.onclick = async () => { lo.disabled = true; await Api.post('/api/auth/logout', {}); Api.token.clear(); showAuth('login'); };
      la.onclick = async () => { la.disabled = true; const r = await Api.post('/api/auth/logout-all', {}); Api.token.clear(); showAuth('login', r.ok ? t('a_loggedOutAll') : ''); };
      if (window.MiriNotify) body.append(MiriNotify.box());   // R6.6 notifications
      row.append(lo, la); body.append(row);
    }

    function loadProfile() {
      body.replaceChildren(status(t('a_loading')));
      const wake = el('p', '', 'muted', { 'aria-live': 'polite' }); body.append(wake);
      Api.get('/api/me', makeCall(wake)).then(r => {
        if (!box.isConnected) return;
        if (r.ok) return showProfile(r.data.customer);
        if (r.error.code === 'SESSION_INVALID') { Api.token.clear(); return showAuth('login'); }
        body.replaceChildren(el('p', errText(r.error), 'err', { role: 'alert' })); const rt = el('button', t('a_login'), 'ghost2'); rt.type = 'button'; rt.onclick = loadProfile; body.append(rt);
      });
    }
    if (Api.token.get()) loadProfile(); else showAuth('login');
  }

  const tokenFrom = kind => { const m = new RegExp('^#/' + kind + '/([A-Za-z0-9_-]{20,100})').exec(location.hash); return m ? m[1] : ''; };
  const clearHash = kind => { try { history.replaceState(null, '', location.pathname + location.search + '#/' + kind); } catch (_) { /* ignore */ } }; // the one-time token must not stay in the address bar / history

  function verify(root) {
    const box = el('section', undefined, 'panel'), out = el('p', t('a_verifying'), 'muted', { role: 'status' }), wake = el('p', '', 'muted', { 'aria-live': 'polite' }); box.append(el('h2', t('a_title')), out, wake); root.append(box);
    const tk = tokenFrom('verify'); clearHash('verify');
    const go = () => { const b = el('a', t('a_goLogin'), 'cta'); b.href = '#/profile'; box.append(b); };
    if (!tk) { out.className = 'err'; out.textContent = t('a_verifyBad'); go(); return; }
    Api.post('/api/auth/verify-email', { token: tk }, makeCall(wake)).then(r => { out.className = r.ok ? 'positive' : 'err'; out.textContent = r.ok ? t('a_verifyOk') : (r.error.code === 'INVALID_OR_EXPIRED_TOKEN' ? t('a_verifyBad') : errMessage(r.error, r.status)); go(); });
  }

  function reset(root) {
    merge73();
    const tk = tokenFrom('reset'); clearHash('reset');
    const f = el('form', undefined, 'panel', { novalidate: '' }), pw = input('ar2-pw', 'password', 'new-password', { required: 'true', dir: 'ltr', maxlength: '128' }), pw2 = input('ar2-pw2', 'password', 'new-password', { required: 'true', dir: 'ltr', maxlength: '128' });
    const map = { password: field('ar2-pw', t('a_newPw'), pwToggle(pw), t('a_pwHint')), pw2: field('ar2-pw2', t('a_password2'), pwToggle(pw2)) };
    map.password.insertBefore(pwRules(pw, pw2, null), map.password._err); live(map.password, v => CHECK.password(v, '')); live(map.pw2, v => (v === pw.value ? null : 'mismatch'));
    const out = el('p', '', 'err', { role: 'alert' }), wake = el('p', '', 'muted', { 'aria-live': 'polite' }), go = el('button', t('a_submitReset'), 'cta'); go.type = 'submit';
    f.append(el('h2', t('a_resetTitle')), ...Object.values(map), out, wake, go); root.append(f);
    if (!tk) { out.textContent = t('a_resetBad'); go.disabled = true; return; }
    f.onsubmit = async e => {
      e.preventDefault(); out.textContent = ''; showFieldErrors({}, map, out);
      setErr(map.password, CHECK.password(pw.value, '')); setErr(map.pw2, pw2.value !== pw.value ? 'mismatch' : null); if (focusFirst(map)) return;
      go.disabled = true; const r = await Api.post('/api/auth/reset-password', { token: tk, password: pw.value }, makeCall(wake));
      if (r.ok) { Api.token.clear(); f.replaceChildren(el('p', t('a_resetOk'), 'positive', { role: 'status' })); const b = el('a', t('a_goLogin'), 'cta'); b.href = '#/profile'; f.append(b); return; }
      go.disabled = false;
      if (r.error.code === 'VALIDATION' && showFieldErrors(r.error.fields, map, out)) return;
      out.textContent = r.error.code === 'INVALID_OR_EXPIRED_TOKEN' ? t('a_resetBad') : errMessage(r.error, r.status);
    };
  }
  window.Account = { mount, verify, reset };
})();
