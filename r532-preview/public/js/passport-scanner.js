'use strict';
// R7.2 passport scan window, one per passenger (window.MiriPassportScanner.open). Ways in ("adapters"):
//   camera   - phone rear camera or desktop webcam (getUserMedia, asked only when the person presses the button)
//   file     - photo, office-scanner image or one-page PDF from the device (also the phone camera app through <input capture>)
//   keyboard - a desktop MRZ reader that types the two lines as a keyboard ("keyboard wedge"), or the person pastes/types them
//   hardware - placeholder for USB passport readers / TWAIN / WIA / vendor SDKs through a future local bridge: NOT connected, never claimed
// Everything runs on the device: no image is uploaded, stored, logged or sent to any AI service. Nothing is applied to the booking form
// until the person reviews the fields and confirms they match the passport. Closing the window wipes the image from memory.
(() => {
  const T = {
    title: ['مسح الجواز', 'اسکن گذرنامه', 'Scan passport'], forPax: ['للمسافر', 'برای مسافر', 'for passenger'],
    privacy: ['تتم القراءة على جهازك فقط. لا تُرفع صورة الجواز إلى الخادم ولا تُحفظ، وتُمسح من الذاكرة عند الإغلاق.', 'خواندن فقط روی دستگاه شما انجام می‌شود. تصویر گذرنامه به سرور فرستاده یا ذخیره نمی‌شود و هنگام بستن پاک می‌شود.', 'Reading happens on your device only. The passport image is not uploaded or stored, and it is wiped when you close.'],
    camera: ['فتح الكاميرا', 'باز کردن دوربین', 'Open camera'], upload: ['رفع صورة أو PDF', 'بارگذاری تصویر یا PDF', 'Upload image or PDF'], phoneCam: ['التقاط بكاميرا الهاتف', 'عکس با دوربین گوشی', 'Take a photo with the phone'],
    mrzText: ['قارئ MRZ / إدخال السطرين', 'دستگاه MRZ / وارد کردن دو خط', 'MRZ reader / type the two lines'], manual: ['إدخال يدوي', 'ورود دستی', 'Enter manually'], close: ['إغلاق', 'بستن', 'Close'],
    tip: ['ضع صفحة البيانات كاملة داخل الإطار، مع ظهور السطرين السفليين (<<<) بوضوح، في إضاءة جيدة وبدون انعكاس.', 'صفحه مشخصات را کامل داخل کادر بگذارید تا دو خط پایین (<<<) واضح باشد؛ نور کافی و بدون بازتاب.', 'Fit the whole data page in the frame with the two bottom lines (<<<) clearly visible, in good light, without glare.'],
    capture: ['التقاط', 'گرفتن عکس', 'Capture'], cancel: ['إلغاء', 'لغو', 'Cancel'], retake: ['إعادة الالتقاط', 'گرفتن دوباره', 'Retake'], read: ['قراءة البيانات', 'خواندن اطلاعات', 'Read the data'],
    rotL: ['تدوير ↺', 'چرخش ↺', 'Rotate ↺'], rotR: ['تدوير ↻', 'چرخش ↻', 'Rotate ↻'], crop: ['اسحب على الصورة لقصّها (اختياري)', 'برای برش روی تصویر بکشید (اختیاری)', 'Drag on the image to crop (optional)'], uncrop: ['إلغاء القص', 'حذف برش', 'Undo crop'],
    s: { decode: ['تجهيز الصورة…', 'آماده‌سازی تصویر…', 'Preparing the image…'], engine: ['تحميل أداة القراءة (مرة واحدة)…', 'بارگذاری ابزار خواندن (یک بار)…', 'Loading the reader (once)…'], mrz: ['قراءة السطرين السفليين…', 'خواندن دو خط پایین…', 'Reading the bottom lines…'], visual: ['مقارنة مع النص المطبوع…', 'مقایسه با متن چاپی…', 'Checking against the printed text…'] },
    reviewH: ['راجع البيانات قبل استخدامها', 'اطلاعات را پیش از استفاده بررسی کنید', 'Review the data before using it'], checkOk: ['أرقام التحقق في الجواز سليمة', 'رقم‌های کنترلی گذرنامه درست است', 'The passport check digits agree'],
    checkBad: ['بعض أرقام التحقق لم تتطابق: الصورة غير واضحة أو البيانات تحتاج تصحيحاً يدوياً.', 'برخی رقم‌های کنترلی مطابق نیست: تصویر واضح نیست یا اطلاعات باید دستی اصلاح شود.', 'Some check digits do not agree: the image is unclear or the data needs correcting by hand.'],
    notProof: ['تطابق أرقام التحقق يعني أن القراءة متسقة، ولا يثبت أن الجواز أصلي.', 'درستی رقم‌های کنترلی یعنی خواندن سازگار است و اصالت گذرنامه را ثابت نمی‌کند.', 'Matching check digits mean the reading is consistent; they do not prove the passport is genuine.'],
    needReview: ['تحقق من هذا الحقل', 'این مورد را بررسی کنید', 'Check this field'], current: ['المدخل حالياً', 'مقدار فعلی', 'Currently entered'], keepMine: ['أبقِ قيمتي', 'مقدار خودم بماند', 'Keep mine'], useScan: ['استخدم قيمة الجواز', 'مقدار گذرنامه', 'Use the passport value'],
    confirm: ['تأكدت أن هذه البيانات مطابقة للجواز.', 'تأیید می‌کنم این اطلاعات با گذرنامه مطابق است.', 'I confirm this data matches the passport.'], apply: ['استخدم البيانات لهذا المسافر', 'استفاده برای این مسافر', 'Use for this passenger'],
    mustConfirm: ['ضع علامة التأكيد أولاً.', 'ابتدا تأیید را علامت بزنید.', 'Tick the confirmation first.'],
    f: { lastName: ['اسم العائلة', 'نام خانوادگی', 'Last name'], firstName: ['الاسم الأول', 'نام', 'First name'], documentNumber: ['رقم الجواز', 'شماره گذرنامه', 'Passport number'], nationality: ['الجنسية', 'ملیت', 'Nationality'],
      documentCountry: ['بلد إصدار الجواز', 'کشور صادرکننده', 'Issuing country'], birthDate: ['تاريخ الميلاد', 'تاریخ تولد', 'Date of birth'], gender: ['الجنس', 'جنسیت', 'Gender'], documentExpiry: ['انتهاء الجواز', 'انقضای گذرنامه', 'Passport expiry'] },
    g: { MALE: ['ذكر', 'مرد', 'Male'], FEMALE: ['أنثى', 'زن', 'Female'] },
    w: { NAME_MAY_BE_TRUNCATED: ['قد يكون الاسم مقطوعاً في السطرين (الاسم الطويل يُختصر في الجواز). أكمله كما هو مطبوع في الجواز.', 'ممکن است نام در دو خط کوتاه شده باشد. آن را مانند متن چاپی گذرنامه کامل کنید.', 'The name may be cut short in the MRZ (long names are truncated). Complete it as printed on the passport.'],
      PASSPORT_EXPIRED: ['الجواز منتهي الصلاحية.', 'گذرنامه منقضی شده است.', 'The passport has expired.'], EXPIRES_BEFORE_TRAVEL: ['ينتهي الجواز قبل موعد السفر.', 'گذرنامه پیش از تاریخ سفر منقضی می‌شود.', 'The passport expires before the travel date.'],
      EXPIRES_TOO_SOON: ['صلاحية الجواز أقل من 6 أشهر بعد السفر؛ قد ترفضه شركة الطيران أو بلد الوصول.', 'اعتبار گذرنامه کمتر از ۶ ماه پس از سفر است؛ ممکن است پذیرفته نشود.', 'Less than 6 months of validity after travel; the airline or destination may refuse it.'],
      TYPE_MISMATCH: ['العمر وقت السفر لا يطابق فئة هذا المسافر (بالغ / طفل / رضيع). غيّر عدد المسافرين أو تحقق من التاريخ.', 'سن در زمان سفر با گروه این مسافر (بزرگسال / کودک / نوزاد) جور نیست.', 'The age at travel does not match this passenger type (adult / child / infant). Change the passenger counts or check the date.'],
      NATIONALITY_SPECIAL_CODE: ['رمز الجنسية في الجواز ليس بلداً (عديم الجنسية أو لاجئ أو منظمة). اختر الجنسية المناسبة يدوياً.', 'کد ملیت کشور نیست (بی‌تابعیت، پناهنده یا سازمان). ملیت را دستی انتخاب کنید.', 'The nationality code is not a country (stateless, refugee or an organisation). Choose it by hand.'],
      DOCUMENT_NUMBER_REPAIRED: ['صُحّح حرف أو رقم ملتبس في رقم الجواز (O/0، I/1…). قارنه بالجواز.', 'یک حرف یا رقم مبهم در شماره گذرنامه اصلاح شد (O/0، I/1…). با گذرنامه مقایسه کنید.', 'An ambiguous character in the passport number was corrected (O/0, I/1…). Compare it with the passport.'],
      VISUAL_MISMATCH: ['لم يُعثر على نفس القيمة في النص المطبوع بالصفحة. قارنها بالجواز.', 'همین مقدار در متن چاپی صفحه پیدا نشد. با گذرنامه مقایسه کنید.', 'The same value was not found in the printed text of the page. Compare it with the passport.'] },
    fail: { NO_MRZ: ['لم نجد السطرين السفليين للجواز (<<<). صوّر صفحة البيانات كاملة وبشكل مستقيم.', 'دو خط پایین گذرنامه (<<<) پیدا نشد. از کل صفحه مشخصات، صاف عکس بگیرید.', 'The two bottom lines (<<<) were not found. Photograph the whole data page, straight on.'],
      BLURRY: ['الصورة مهتزة أو غير واضحة. ثبّت الهاتف وقرّبه قليلاً.', 'تصویر لرزان یا تار است. گوشی را ثابت نگه دارید.', 'The image is blurred. Hold the phone steady and a little closer.'],
      GLARE: ['يوجد انعكاس ضوء على الصفحة. أمِل الجواز قليلاً أو أطفئ الفلاش.', 'بازتاب نور روی صفحه هست. گذرنامه را کمی کج کنید یا فلاش را خاموش کنید.', 'There is glare on the page. Tilt the passport a little or turn the flash off.'],
      DARK: ['الإضاءة ضعيفة. انتقل إلى مكان أكثر إضاءة.', 'نور کم است. به جای روشن‌تر بروید.', 'The light is too low. Move somewhere brighter.'],
      UNSUPPORTED_FILE: ['نوع الملف غير مدعوم. استخدم JPG أو PNG أو PDF من صفحة واحدة.', 'نوع فایل پشتیبانی نمی‌شود. JPG، PNG یا PDF یک‌صفحه‌ای.', 'Unsupported file. Use JPG, PNG or a one-page PDF.'],
      HEIC_NOT_SUPPORTED_HERE: ['هذا المتصفح لا يفتح صور HEIC. صوّر بصيغة JPG أو استخدم زر الكاميرا.', 'این مرورگر HEIC را باز نمی‌کند. با JPG عکس بگیرید یا از دکمه دوربین استفاده کنید.', 'This browser cannot open HEIC images. Use JPG or the camera button.'],
      CORRUPTED_IMAGE: ['الملف تالف أو ليس صورة صحيحة.', 'فایل خراب است یا تصویر معتبر نیست.', 'The file is damaged or not a valid image.'], CORRUPTED_PDF: ['ملف PDF تالف.', 'فایل PDF خراب است.', 'The PDF file is damaged.'],
      PDF_MORE_THAN_ONE_PAGE: ['ملف PDF يجب أن يحتوي صفحة واحدة فقط (صفحة البيانات).', 'PDF باید فقط یک صفحه (صفحه مشخصات) داشته باشد.', 'The PDF must contain one page only (the data page).'],
      FILE_TOO_LARGE: ['الملف أكبر من 15 ميغابايت.', 'فایل بزرگ‌تر از ۱۵ مگابایت است.', 'The file is larger than 15 MB.'], EMPTY_FILE: ['الملف فارغ.', 'فایل خالی است.', 'The file is empty.'],
      IMAGE_TOO_SMALL: ['الصورة صغيرة جداً؛ لا يمكن قراءة السطرين. استخدم صورة أوضح.', 'تصویر خیلی کوچک است. تصویر واضح‌تری بگذارید.', 'The image is too small to read. Use a clearer image.'], IMAGE_TOO_LARGE: ['أبعاد الصورة كبيرة جداً.', 'ابعاد تصویر خیلی بزرگ است.', 'The image dimensions are too large.'],
      OCR_ENGINE_LOAD_FAILED: ['تعذّر تحميل أداة القراءة. تحقق من الاتصال ثم أعد المحاولة، أو أدخل البيانات يدوياً.', 'ابزار خواندن بارگذاری نشد. اتصال را بررسی کنید یا دستی وارد کنید.', 'The reader could not load. Check the connection and retry, or enter the data by hand.'],
      CAMERA_DENIED: ['لم يُسمح باستخدام الكاميرا. يمكنك رفع صورة بدلاً من ذلك، أو السماح بالكاميرا من إعدادات المتصفح.', 'اجازه دوربین داده نشد. می‌توانید تصویر بارگذاری کنید یا از تنظیمات مرورگر اجازه دهید.', 'Camera access was not allowed. Upload an image instead, or allow the camera in the browser settings.'],
      CAMERA_UNAVAILABLE: ['لا توجد كاميرا متاحة في هذا المتصفح أو الجهاز. ارفع صورة بدلاً من ذلك.', 'دوربینی در این مرورگر یا دستگاه در دسترس نیست. تصویر بارگذاری کنید.', 'No camera is available in this browser or device. Upload an image instead.'],
      MRZ_TEXT_INVALID: ['النص ليس سطري جواز (سطران، 44 حرفاً لكل سطر).', 'متن، دو خط گذرنامه نیست (دو خط ۴۴ نویسه‌ای).', 'This is not passport MRZ text (two lines of 44 characters).'],
      TAMPERED: ['أرقام التحقق لا تتطابق. لا يمكن الاعتماد على هذه القراءة؛ أعد التصوير أو أدخل البيانات يدوياً.', 'رقم‌های کنترلی مطابق نیست. دوباره عکس بگیرید یا دستی وارد کنید.', 'The check digits do not agree. This reading cannot be trusted; retake or enter by hand.'] },
    pasteH: ['ألصق أو اكتب السطرين السفليين للجواز، أو امسحهما بقارئ MRZ متصل كلوحة مفاتيح.', 'دو خط پایین گذرنامه را بچسبانید، بنویسید یا با دستگاه MRZ بخوانید.', 'Paste or type the two bottom lines, or scan them with an MRZ reader that types like a keyboard.'], useText: ['قراءة النص', 'خواندن متن', 'Read the text'],
    hwNote: ['قارئات الجوازات الاحترافية (USB / TWAIN / WIA) غير موصولة حالياً.', 'دستگاه‌های گذرنامه‌خوان حرفه‌ای (USB / TWAIN / WIA) فعلاً وصل نیستند.', 'Professional passport readers (USB / TWAIN / WIA) are not connected yet.']
  };
  const lang = () => { const l = (window.UI && UI.S && UI.S.lang) || document.documentElement.lang || 'ar'; return ['ar', 'fa', 'en'].includes(l) ? l : 'ar'; };
  const LI = () => ({ ar: 0, fa: 1, en: 2 })[lang()], tx = (k, sub) => { const v = sub ? (T[sub] || {})[k] : T[k]; return v ? v[LI()] : k; };
  const mk = (tag, text, cls, attrs) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  const btn = (text, cls, attr) => mk('button', text, cls || 'ghost2', Object.assign({ type: 'button' }, attr || {}));
  const scripts = {};
  const loadScript = src => scripts[src] || (scripts[src] = new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { delete scripts[src]; no(Object.assign(new Error('OCR_ENGINE_LOAD_FAILED'), { code: 'OCR_ENGINE_LOAD_FAILED' })); }; document.head.append(s); }));
  const ready = () => Promise.all([loadScript('/js/mrz.js'), window.MiriCountries ? MiriCountries.load() : null]).then(() => loadScript('/js/passport-ocr.js'));
  const lookup = code => window.MiriCountries ? MiriCountries.fromIcao(code) : null;
  const adapters = {
    camera: { available: () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext) },
    file: { available: () => true },
    keyboard: { available: () => true },
    hardware: { available: () => false, status: 'NOT_CONNECTED' }   // future local bridge (see docs/R7.2-PASSPORT-READERS.md)
  };

  // open({ index, type, current: {field: value}, trip: {departureDate, lastDate, international, expectedType}, onApply(fields, meta) })
  function open(opts) {
    let stream = null, page = null, rot = 0, cropBox = null, busy = false, objectUrls = [], dead = false;
    const dlg = mk('div', null, 'scan-dlg', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'scan-h', 'data-passport-scanner': String(opts.index) });
    const panel = mk('div', null, 'scan-panel card'), body = mk('div', null, 'scan-body'), status = mk('p', '', 'muted', { role: 'status', 'aria-live': 'polite', 'data-scan-status': '' });
    const h = mk('h2', tx('title') + ' · ' + tx('forPax') + ' ' + (opts.index + 1), null, { id: 'scan-h' }), x = btn('×', 'ghost2 scan-x', { 'aria-label': tx('close'), 'data-scan-close': '' });
    panel.append(x, h, mk('p', tx('privacy'), 'banner small', { 'data-scan-privacy': '' }), body, status); dlg.append(panel); document.body.append(dlg);
    const lastFocus = document.activeElement; x.onclick = () => close();
    dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } if (e.key === 'Tab') trap(e); });
    function trap(e) { const f = Array.from(panel.querySelectorAll('button,input,textarea,select,[tabindex]')).filter(n => !n.disabled && n.offsetParent !== null); if (!f.length) return; const a = f[0], z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
    function stopCamera() { if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } }
    function wipe() { stopCamera(); if (page) { page.width = 0; page.height = 0; page = null; } for (const u of objectUrls) URL.revokeObjectURL(u); objectUrls = []; body.querySelectorAll('canvas').forEach(c => { c.width = 0; c.height = 0; }); body.querySelectorAll('input[type=file]').forEach(i => { i.value = ''; }); body.querySelectorAll('textarea').forEach(t => { t.value = ''; }); }
    function close() { if (dead) return; dead = true; wipe(); dlg.remove(); if (window.MiriPassportOCR) MiriPassportOCR.release(); if (lastFocus && lastFocus.focus) lastFocus.focus(); if (opts.onClose) opts.onClose(); }
    const say = (t, err) => { status.textContent = t || ''; status.className = err ? 'err' : 'muted'; };
    // ---------- start: choose a way in ----------
    function start(msg) {
      wipe(); say(msg ? tx(msg, 'fail') : '', !!msg); const g = mk('div', null, 'scan-choices'), file = mk('input', null, null, { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf', hidden: '', 'data-scan-file': '' });
      const phone = mk('input', null, null, { type: 'file', accept: 'image/*', capture: 'environment', hidden: '', 'data-scan-capture': '' });
      const bCam = btn(tx('camera'), 'cta', { 'data-scan-camera': '' }), bUp = btn(tx('upload'), 'ghost2', { 'data-scan-upload': '' }), bPh = btn(tx('phoneCam'), 'ghost2'), bTx = btn(tx('mrzText'), 'ghost2', { 'data-scan-text': '' }), bMan = btn(tx('manual'), 'ghost2', { 'data-scan-manual': '' });
      if (!adapters.camera.available()) bCam.hidden = true; if (!/Android|iPhone|iPad|Mobi/i.test(navigator.userAgent)) bPh.hidden = true;
      bCam.onclick = camera; bUp.onclick = () => file.click(); bPh.onclick = () => phone.click(); bTx.onclick = textEntry; bMan.onclick = () => close();
      file.onchange = phone.onchange = e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) fromFile(f); };
      g.append(bCam, bPh, bUp, bTx, bMan, file, phone); body.replaceChildren(mk('p', tx('tip'), 'muted'), g, mk('p', tx('hwNote'), 'muted small', { 'data-scan-hardware': adapters.hardware.status }));
      (bCam.hidden ? bUp : bCam).focus();
    }
    // ---------- camera ----------
    async function camera() {
      say('');
      if (!adapters.camera.available()) return start('CAMERA_UNAVAILABLE');
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } }); }
      catch (e) { return start(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'CAMERA_DENIED' : 'CAMERA_UNAVAILABLE'); }
      if (dead) return stopCamera();
      const v = mk('video', null, 'scan-video', { playsinline: '', muted: '', autoplay: '', 'data-scan-video': '' }); v.muted = true; v.srcObject = stream;
      const frame = mk('div', null, 'scan-frame'); frame.append(v, mk('div', null, 'scan-guide', { 'aria-hidden': 'true' }), mk('div', '<<<<<<<<<<<<<<<<<<<<<<', 'scan-guide-mrz', { 'aria-hidden': 'true' }));
      const cap = btn(tx('capture'), 'cta', { 'data-scan-shoot': '' }), cancel = btn(tx('cancel'));
      const eng = ready().catch(e => e);   // the reader loads while the person frames the passport
      cancel.onclick = () => start(); cap.onclick = async () => { if (!v.videoWidth) return; const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); stopCamera(); v.srcObject = null;
        cap.disabled = true; say(tx('decode', 's')); const e = await eng; if (e && e.code) { c.width = 0; return start(e.code); } preview(c); };
      body.replaceChildren(mk('p', tx('tip'), 'muted'), frame, mk('div', null, 'row')); body.lastChild.append(cap, cancel); try { await v.play(); } catch (_) { /* autoplay blocked: the stream still shows */ } cap.focus();
    }
    // ---------- files ----------
    async function fromFile(f) {
      say(tx('decode', 's'));
      try { await ready(); const c = await MiriPassportOCR.toCanvas(f); preview(c); } catch (e) { start(e.code || 'CORRUPTED_IMAGE'); }
    }
    // ---------- preview: rotate / crop / read ----------
    function preview(c) {
      if (page && page !== c) { page.width = 0; } page = c; rot = 0; cropBox = null; say('');
      const view = mk('canvas', null, 'scan-preview', { 'data-scan-preview': '', 'aria-label': tx('crop') }), ctx = view.getContext('2d');
      const draw = () => { const r = MiriPassportOCR.rotated(page, rot), k = Math.min(1, 900 / Math.max(r.width, r.height)); view.width = Math.round(r.width * k); view.height = Math.round(r.height * k); ctx.drawImage(r, 0, 0, view.width, view.height); view._k = k; view._src = r;
        if (cropBox) { ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, 0, view.width, view.height); ctx.drawImage(r, cropBox.x / k, cropBox.y / k, cropBox.w / k, cropBox.h / k, cropBox.x, cropBox.y, cropBox.w, cropBox.h); ctx.strokeStyle = '#2bb673'; ctx.lineWidth = 2; ctx.strokeRect(cropBox.x, cropBox.y, cropBox.w, cropBox.h); } };
      let drag = null;
      view.onpointerdown = e => { const b = view.getBoundingClientRect(), sx = view.width / b.width; drag = { x: (e.clientX - b.left) * sx, y: (e.clientY - b.top) * sx, sx, b }; view.setPointerCapture(e.pointerId); };
      view.onpointermove = e => { if (!drag) return; const x2 = (e.clientX - drag.b.left) * drag.sx, y2 = (e.clientY - drag.b.top) * drag.sx; cropBox = { x: Math.max(0, Math.min(drag.x, x2)), y: Math.max(0, Math.min(drag.y, y2)), w: Math.abs(x2 - drag.x), h: Math.abs(y2 - drag.y) }; draw(); };
      view.onpointerup = () => { drag = null; if (cropBox && (cropBox.w < 40 || cropBox.h < 30)) { cropBox = null; draw(); } };
      const l = btn(tx('rotL'), 'ghost2', { 'data-scan-rotl': '' }), r = btn(tx('rotR'), 'ghost2', { 'data-scan-rotr': '' }), u = btn(tx('uncrop')), go = btn(tx('read'), 'cta', { 'data-scan-read': '' }), again = btn(tx('retake'), 'ghost2', { 'data-scan-retake': '' });
      l.onclick = () => { rot = (rot + 270) % 360; cropBox = null; draw(); }; r.onclick = () => { rot = (rot + 90) % 360; cropBox = null; draw(); }; u.onclick = () => { cropBox = null; draw(); };
      again.onclick = () => start(); go.onclick = () => run(view);
      const row = mk('div', null, 'row'); row.append(go, l, r, u, again); body.replaceChildren(mk('p', tx('crop'), 'muted small'), view, row); draw(); go.focus();
    }
    async function run(view) {
      if (busy) return; busy = true; let src = view._src;
      if (cropBox) { const k = view._k; src = MiriPassportOCR.crop(view._src, cropBox.x / k, cropBox.y / k, cropBox.w / k, cropBox.h / k); }
      body.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        await ready(); const out = await MiriPassportOCR.read(src, { lookup, onStage: s => say(tx(s, 's')) });
        if (src !== view._src) src.width = 0;
        const qq = out.quality || {};
        if (!out.found) return start(qq.flat ? 'NO_MRZ' : qq.sharpness < 15 ? 'BLURRY' : qq.shiny ? 'GLARE' : qq.dark ? 'DARK' : 'NO_MRZ');
        if (out.result.checksPassed < 4) return start(out.quality.shiny ? 'GLARE' : out.quality.blurry ? 'BLURRY' : 'TAMPERED');
        review(out.result, out.visual);
      } catch (e) { start(e.code || 'OCR_ENGINE_LOAD_FAILED'); } finally { busy = false; }
    }
    // ---------- MRZ typed by a keyboard-wedge reader or pasted ----------
    function textEntry() {
      say(''); const ta = mk('textarea', null, 'mono', { rows: '3', dir: 'ltr', spellcheck: 'false', autocapitalize: 'characters', autocomplete: 'off', 'data-scan-mrz': '', 'aria-label': tx('mrzText') });
      const go = btn(tx('useText'), 'cta', { 'data-scan-mrz-read': '' }), back = btn(tx('cancel'));
      back.onclick = () => start(); go.onclick = async () => { try { await ready(); } catch (e) { return start(e.code); } const r = MiriPassportOCR.readText(ta.value, { lookup }); ta.value = '';
        if (!r.found) { say(tx('MRZ_TEXT_INVALID', 'fail'), true); return; } if (r.result.checksPassed < 4) { say(tx('TAMPERED', 'fail'), true); return; } review(r.result, null); };
      const row = mk('div', null, 'row'); row.append(go, back); body.replaceChildren(mk('p', tx('pasteH'), 'muted'), ta, row); ta.focus();
    }
    // ---------- review: nothing is applied before the person confirms ----------
    function review(res, visual) {
      wipe();   // the image is not needed any more: only the extracted fields remain, on screen
      const f = res.fields, cur = opts.current || {}, flagged = new Set(res.review || []), notes = [];
      for (const w of res.warnings) if (T.w[w]) notes.push(w);
      if (visual) { if (visual.documentNumber === 'not_found') flagged.add('documentNumber'); if (visual.lastName === 'not_found') flagged.add('lastName'); if (visual.documentNumber === 'not_found' || visual.lastName === 'not_found') notes.push('VISUAL_MISMATCH'); }
      for (const c of (window.MiriMRZ.tripChecks(f, opts.trip) || [])) { notes.push(c.code); flagged.add(c.field); }
      if (!f.nationality) flagged.add('nationality'); if (!f.documentCountry) flagged.add('documentCountry');
      if (/[^A-Z ]/.test(f.firstName + f.lastName) || !f.firstName) { flagged.add('firstName'); }
      const vals = { lastName: f.lastName, firstName: f.firstName, documentNumber: f.documentNumber, nationality: f.nationality || '', documentCountry: f.documentCountry || '', birthDate: f.birthDate || '', gender: f.gender || '', documentExpiry: f.documentExpiry || '' };
      const box = mk('div', null, 'scan-review', { 'data-scan-review': '' }), ctl = {};
      box.append(mk('h3', tx('reviewH')), mk('p', res.ok ? '✓ ' + tx('checkOk') : tx('checkBad'), res.ok ? 'ok' : 'err', { 'data-scan-checks': String(res.checksPassed) }), mk('p', tx('notProof'), 'muted small'));
      for (const n of Array.from(new Set(notes))) box.append(mk('p', '⚠ ' + tx(n, 'w'), 'warn', { 'data-scan-warning': n }));
      const grid = mk('div', null, 'fields');
      for (const k of Object.keys(vals)) {
        const d = mk('div', null, 'field' + (flagged.has(k) ? ' review' : ''), { 'data-scan-field': k }), id = 'sc-' + opts.index + '-' + k, lab = mk('label', tx(k, 'f')); lab.htmlFor = id;
        let input;
        if (k === 'gender') { input = mk('select'); for (const g of ['', 'MALE', 'FEMALE']) { const o = mk('option', g ? tx(g, 'g') : '—'); o.value = g; if (g === vals[k]) o.selected = true; input.append(o); } }
        else if (k === 'nationality' || k === 'documentCountry') { const p = MiriCountries.picker({ name: 'scan-' + k, value: vals[k], how: 'mrz' }); input = p.input; ctl[k] = { get: p.value }; d.append(lab, p.el); }
        else { input = mk('input', null, null, { type: /Date|Expiry/.test(k) ? 'date' : 'text', dir: 'ltr', autocomplete: 'off' }); input.value = vals[k]; if (k !== 'birthDate' && k !== 'documentExpiry') input.setAttribute('autocapitalize', 'characters'); }
        input.id = id; if (!ctl[k]) { ctl[k] = { get: () => input.value.trim().toUpperCase() }; d.append(lab, input); if (k === 'birthDate' || k === 'documentExpiry') ctl[k] = { get: () => input.value }; if (k === 'gender') ctl[k] = { get: () => input.value }; }
        if (flagged.has(k)) d.append(mk('small', tx('needReview'), 'warn'));
        // a value the person already typed is never overwritten silently: they choose
        if (cur[k] && vals[k] && String(cur[k]).toUpperCase() !== String(vals[k]).toUpperCase()) {
          const rr = mk('div', null, 'row scan-conflict', { 'data-scan-conflict': k }), nm = 'cf-' + opts.index + '-' + k, a = mk('input', null, null, { type: 'radio', name: nm, value: 'mine' }), b = mk('input', null, null, { type: 'radio', name: nm, value: 'scan' }); b.checked = true;
          const la = mk('label'), lb = mk('label'); la.append(a, ' ' + tx('keepMine') + ': ' + cur[k]); lb.append(b, ' ' + tx('useScan')); rr.append(mk('small', tx('current') + ': ' + cur[k], 'muted'), la, lb); d.append(rr);
          const g0 = ctl[k].get; ctl[k].get = () => a.checked ? cur[k] : g0();
        }
        grid.append(d);
      }
      const acc = mk('input', null, null, { type: 'checkbox', 'data-scan-confirm': '' }), accL = mk('label', null, 'row'); accL.append(acc, mk('span', ' ' + tx('confirm')));
      const ap = btn(tx('apply'), 'cta', { 'data-scan-apply': '' }), again = btn(tx('retake'), 'ghost2'), man = btn(tx('manual'));
      again.onclick = () => start(); man.onclick = () => close();
      ap.onclick = () => { if (!acc.checked) { say(tx('mustConfirm'), true); acc.focus(); return; } const out = {}; for (const k of Object.keys(ctl)) { const v = ctl[k].get(); if (v) out[k] = v; }
        const meta = { source: 'mrz', checksPassed: res.checksPassed, reviewed: Array.from(flagged), warnings: notes }; close(); opts.onApply(out, meta); };
      const row = mk('div', null, 'row'); row.append(ap, again, man); box.append(grid, accL, row); body.replaceChildren(box); say(''); (box.querySelector('.review input') || acc).focus();
    }
    start();
    return { close };
  }
  window.MiriPassportScanner = Object.freeze({ open, adapters });
})();
