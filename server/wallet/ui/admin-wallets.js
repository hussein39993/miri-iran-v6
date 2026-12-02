'use strict';
// Admin wallet management (Stage 3B Part 2, SANDBOX). Same-origin only; served by the backend as /admin/wallets.js (see server/wallet/handler.js UI_FILES).
// Needs /admin/wallet-core.js (a copy served from js/wallet-me-core.js: ONE source of truth for amount parsing and the idempotency rules).
//  * Every financial operation needs a mandatory reason (3-200 characters), a confirmation dialog, and a fresh Idempotency key per opened form.
//  * The same key and body are re-sent on network errors / 5xx / busy answers; a request with an unknown result locks the form until it is retried or deliberately replaced.
//  * All text is inserted with textContent (CSP: script-src 'self', style-src 'self'; no inline code or styles). Server messages are never shown, only translated texts chosen by error.code.
//  * Never calculates authoritative balances: numbers shown come from the server.
// Languages: Arabic (default), Persian, English. Dictionary generated so that every key has exactly [ar, fa, en].
(function () {
  const D = {"aw_title": ["إدارة المحافظ (تجريبي)","مدیریت کیف پول‌ها (آزمایشی)","Wallet management (sandbox)"],"aw_sandbox": ["وضع تجريبي: كل العمليات هنا تحرّك أموال اختبار فقط. كل عملية مالية تحتاج سبباً إلزامياً وتأكيداً، وتُسجَّل في سجل التدقيق.","حالت آزمایشی: همهٔ عملیات اینجا فقط پول آزمایشی جابه‌جا می‌کنند. هر عملیات مالی دلیل اجباری و تأیید می‌خواهد و در گزارش ممیزی ثبت می‌شود.","Sandbox: every operation here moves test money only. Each financial operation needs a mandatory reason and a confirmation, and is written to the audit log."],"aw_language": ["اللغة","زبان","Language"],"aw_walletNotReady": ["حالة المحفظة على الخادم: {status}","وضعیت کیف پول در سرور: {status}","Wallet state on the server: {status}"],"aw_loading": ["جارٍ التحميل…","در حال بارگذاری…","Loading…"],"aw_searchPh": ["بحث: رقم العميل MI-… أو جزء من البريد أو الاسم","جست‌وجو: شمارهٔ مشتری MI-… یا بخشی از ایمیل یا نام","Search: customer number MI-…, part of the e-mail or name"],"aw_search": ["بحث","جست‌وجو","Search"],"aw_noWallets": ["لا توجد محافظ مطابقة.","کیف پولی پیدا نشد.","No matching wallets."],"aw_open": ["فتح المحفظة","باز کردن کیف پول","Open wallet"],"aw_backToSearch": ["رجوع إلى البحث","بازگشت به جست‌وجو","Back to search"],"aw_ws_active": ["نشطة","فعال","Active"],"aw_ws_frozen": ["مجمّدة","مسدود موقت","Frozen"],"aw_ws_closed": ["مغلقة","بسته","Closed"],"aw_ws_unknown": ["غير معروفة","نامشخص","Unknown"],"aw_available": ["المتاح","قابل استفاده","Available"],"aw_reserved": ["المحجوز","رزرو شده","Reserved"],"aw_pending": ["قيد الانتظار","در انتظار","Pending"],"aw_total": ["الإجمالي","مجموع","Total"],"aw_customerStatus": ["حالة الحساب","وضعیت حساب","Account status"],"aw_walletStatus": ["حالة المحفظة","وضعیت کیف پول","Wallet status"],"aw_tools": ["أدوات عامة","ابزارهای عمومی","General tools"],"aw_integrityAll": ["فحص سلامة كل المحافظ","بررسی سلامت همهٔ کیف پول‌ها","Check integrity of all wallets"],"aw_integrityOne": ["فحص سلامة هذه المحفظة","بررسی سلامت این کیف پول","Check this wallet"],"aw_integrity": ["فحص السلامة","بررسی سلامت","Integrity check"],"aw_integrityOk": ["السلامة سليمة: الأرصدة تطابق سجل المعاملات.","سالم است: موجودی‌ها با دفتر تراکنش‌ها مطابقت دارند.","Integrity OK: balances match the ledger."],"aw_integrityBad": ["تم العثور على {n} مشكلة.","{n} مشکل پیدا شد.","{n} problem(s) found."],"aw_integrityCounts": ["المحافظ المفحوصة: {w} · قيود السجل: {e}","کیف پول‌های بررسی‌شده: {w} · ردیف‌های دفتر: {e}","Wallets checked: {w} · ledger entries: {e}"],"aw_integrityEntries": ["قيود السجل: {e}","ردیف‌های دفتر: {e}","Ledger entries: {e}"],"aw_releaseExpired": ["تحرير الحجوزات المنتهية","آزادسازی رزروهای منقضی","Release expired reservations"],"aw_expiredDone": ["وُجد: {found} · حُرّر: {released} · تُخطّي: {skipped}","یافت‌شده: {found} · آزاد شده: {released} · ردشده: {skipped}","Found: {found} · released: {released} · skipped: {skipped}"],"aw_op": ["العملية","عملیات","Operation"],"aw_confirm": ["تأكيد","تأیید","Confirm"],"aw_cancel": ["إلغاء","انصراف","Cancel"],"aw_confirmTitle": ["تأكيد عملية مالية","تأیید عملیات مالی","Confirm financial operation"],"aw_confirmDo": ["نفّذ العملية","انجام عملیات","Run the operation"],"aw_cap": ["الحد الأقصى","سقف","cap"],"aw_capInfo": ["الحد الأقصى لكل عملية للمسؤول يحدده الخادم (WALLET_ADMIN_MAX_AMOUNT_TOMAN، الافتراضي 50,000,000 تومان). الحالي المعروف: {cap}. الخادم يرفض الأكبر.","سقف هر عملیات مدیر را سرور تعیین می‌کند (WALLET_ADMIN_MAX_AMOUNT_TOMAN، پیش‌فرض ۵۰٬۰۰۰٬۰۰۰ تومان). مقدار شناخته‌شده: {cap}. سرور مبلغ بیشتر را رد می‌کند.","The per-operation admin cap is set by the server (WALLET_ADMIN_MAX_AMOUNT_TOMAN, default 50,000,000 toman). Known value: {cap}. The server refuses larger amounts."],"aw_operations": ["العمليات المالية","عملیات مالی","Financial operations"],"aw_op_deposit": ["إيداع","واریز","Deposit"],"aw_opHelp_deposit": ["يضيف مبلغاً تجريبياً إلى المتاح.","مبلغ آزمایشی به موجودی قابل استفاده اضافه می‌کند.","Adds test money to the available balance."],"aw_op_debit": ["خصم","برداشت","Debit"],"aw_opHelp_debit": ["يخصم من المتاح. المرجع إلزامي.","از موجودی قابل استفاده کم می‌کند. مرجع اجباری است.","Takes from the available balance. A reference is required."],"aw_op_reserve": ["حجز","رزرو","Reserve"],"aw_opHelp_reserve": ["ينقل المبلغ من المتاح إلى المحجوز. المرجع إلزامي.","مبلغ را از قابل استفاده به رزرو منتقل می‌کند. مرجع اجباری است.","Moves the amount from available to reserved. A reference is required."],"aw_op_release": ["تحرير حجز","آزادسازی رزرو","Release reservation"],"aw_opHelp_release": ["يعيد المحجوز إلى المتاح. اترك المبلغ فارغاً لتحرير الكل.","رزرو را به قابل استفاده برمی‌گرداند. برای آزادسازی همه مبلغ را خالی بگذارید.","Returns reserved money to available. Leave the amount empty to release all."],"aw_op_capture": ["سحب من الحجز","تسویهٔ رزرو","Capture reservation"],"aw_opHelp_capture": ["يستهلك المحجوز (الدفع تم). اترك المبلغ فارغاً لسحب الكل.","رزرو را مصرف می‌کند (پرداخت شد). برای تسویهٔ همه مبلغ را خالی بگذارید.","Uses up reserved money (the purchase is paid). Leave the amount empty for all."],"aw_op_refund": ["استرداد","بازپرداخت","Refund"],"aw_opHelp_refund": ["يعيد مبلغ عملية خصم أو سحب إلى المتاح. اترك المبلغ فارغاً لاسترداد الباقي كله.","مبلغ یک برداشت یا تسویه را به قابل استفاده برمی‌گرداند. برای بازپرداخت همهٔ باقی‌مانده خالی بگذارید.","Returns a debit or capture to available. Leave the amount empty to refund everything still refundable."],"aw_op_pendingDeposit": ["إيداع معلّق","واریز در انتظار","Pending deposit"],"aw_opHelp_pendingDeposit": ["يضيف مبلغاً إلى «قيد الانتظار» فقط.","مبلغ را فقط به «در انتظار» اضافه می‌کند.","Adds the amount to pending only."],"aw_op_pendingConfirm": ["تأكيد إيداع معلّق","تأیید واریز در انتظار","Confirm pending"],"aw_opHelp_pendingConfirm": ["ينقل الإيداع المعلّق إلى المتاح (مرة واحدة).","واریز در انتظار را به قابل استفاده منتقل می‌کند (یک بار).","Moves a pending deposit to available (once)."],"aw_op_pendingCancel": ["إلغاء إيداع معلّق","لغو واریز در انتظار","Cancel pending"],"aw_opHelp_pendingCancel": ["يلغي الإيداع المعلّق (مرة واحدة).","واریز در انتظار را لغو می‌کند (یک بار).","Cancels a pending deposit (once)."],"aw_op_intent": ["إنشاء دفعة (محاكاة)","ساخت پرداخت (شبیه‌سازی)","Create payment intent"],"aw_opHelp_intent": ["يحاكي دفعة بوابة غير مكتملة (إيداع معلّق + دفعة).","پرداخت نیمه‌تمام درگاه را شبیه‌سازی می‌کند (واریز در انتظار + پرداخت).","Simulates an unfinished gateway payment (pending deposit + intent)."],"aw_op_resolve": ["معالجة دفعة","رسیدگی به پرداخت","Resolve payment intent"],"aw_opHelp_resolve": ["نجحت = تأكيد الإيداع المعلّق؛ فشلت/أُلغيت = إلغاؤه.","موفق = تأیید واریز در انتظار؛ ناموفق/لغو = لغو آن.","Succeeded = confirm the pending deposit; failed/cancelled = cancel it."],"aw_op_status": ["حالة المحفظة","وضعیت کیف پول","Wallet status"],"aw_opHelp_status": ["تجميد أو إلغاء تجميد أو إغلاق. الإغلاق يتطلب أرصدة صفر.","مسدودسازی، رفع مسدودی یا بستن. بستن نیازمند موجودی صفر است.","Freeze, unfreeze or close. Closing needs all balances at zero."],"aw_reservations": ["الحجوزات النشطة","رزروهای فعال","Active reservations"],"aw_ledger": ["سجل المعاملات (عرض المسؤول)","دفتر تراکنش‌ها (نمای مدیر)","Ledger (admin view)"],"aw_noRes": ["لا توجد حجوزات نشطة.","رزرو فعالی نیست.","No active reservations."],"aw_noExpiry": ["بلا انتهاء","بدون انقضا","No expiry"],"aw_noTx": ["لا توجد معاملات.","تراکنشی نیست.","No transactions."],"aw_id": ["المعرّف","شناسه","ID"],"aw_amount": ["المبلغ","مبلغ","Amount"],"aw_remaining": ["المتبقي","باقی‌مانده","Remaining"],"aw_ref": ["المرجع","مرجع","Reference"],"aw_expires": ["الانتهاء","انقضا","Expires"],"aw_actions": ["إجراءات","اقدامات","Actions"],"aw_loadMore": ["تحميل المزيد","بارگذاری بیشتر","Load more"],"aw_seq": ["#","#","#"],"aw_date": ["التاريخ","تاریخ","Date"],"aw_kind": ["النوع","نوع","Type"],"aw_effect": ["الأثر","اثر","Effect"],"aw_balAfter": ["المتاح بعد","قابل استفاده پس از","Available after"],"aw_actor": ["المنفّذ","عامل","Actor"],"aw_idemKey": ["مفتاح منع التكرار","کلید جلوگیری از تکرار","Idempotency key"],"aw_provider": ["المزوّد","درگاه","Provider"],"aw_reason": ["السبب","دلیل","Reason"],"aw_k_deposit": ["إيداع","واریز","Deposit"],"aw_k_deposit_pending": ["إيداع معلّق","واریز در انتظار","Pending deposit"],"aw_k_pending_confirm": ["تأكيد إيداع معلّق","تأیید واریز در انتظار","Pending confirmed"],"aw_k_pending_cancel": ["إلغاء إيداع معلّق","لغو واریز در انتظار","Pending cancelled"],"aw_k_debit": ["خصم","برداشت","Debit"],"aw_k_reserve": ["حجز","رزرو","Reserve"],"aw_k_release": ["تحرير حجز","آزادسازی رزرو","Release"],"aw_k_capture": ["سحب من الحجز","تسویهٔ رزرو","Capture"],"aw_k_refund": ["استرداد","بازپرداخت","Refund"],"aw_k_unknown": ["غير معروف","نامشخص","Unknown"],"aw_b_availableToman": ["متاح","قابل استفاده","available"],"aw_b_reservedToman": ["محجوز","رزرو","reserved"],"aw_b_pendingToman": ["معلّق","در انتظار","pending"],"aw_wallet": ["المحفظة","کیف پول","Wallet"],"aw_amountToman": ["المبلغ (تومان)","مبلغ (تومان)","Amount (toman)"],"aw_toman": ["تومان","تومان","toman"],"aw_optional": ["اختياري","اختیاری","optional"],"aw_amountHelp": ["عدد صحيح بالتومان فقط (بلا كسور).","فقط عدد صحیح تومان (بدون اعشار).","Whole toman only (no decimals)."],"aw_amountOptHelp": ["اتركه فارغاً لاستخدام كل المتبقي.","برای استفاده از همهٔ باقی‌مانده خالی بگذارید.","Leave empty to use everything that remains."],"aw_refType": ["نوع المرجع","نوع مرجع","Reference type"],"aw_refId": ["رقم المرجع","شناسهٔ مرجع","Reference ID"],"aw_seconds": ["ثانية","ثانیه","seconds"],"aw_expiresHelp": ["من 60 إلى 2,592,000 ثانية. الافتراضي 900.","از ۶۰ تا ۲٬۵۹۲٬۰۰۰ ثانیه. پیش‌فرض ۹۰۰.","60 to 2,592,000 seconds. Default 900."],"aw_reservationId": ["معرّف الحجز","شناسهٔ رزرو","Reservation ID"],"aw_transactionId": ["معرّف المعاملة","شناسهٔ تراکنش","Transaction ID"],"aw_intentId": ["معرّف الدفعة","شناسهٔ پرداخت","Payment intent ID"],"aw_intentIdHelp": ["يظهر عند إنشاء الدفعة، ويظهر للعميل في إيصاله.","هنگام ساخت پرداخت نمایش داده می‌شود و در رسید مشتری هم هست.","Shown when the intent is created, and in the customer receipt."],"aw_outcome": ["النتيجة","نتیجه","Outcome"],"aw_oc_succeeded": ["نجحت","موفق","Succeeded"],"aw_oc_failed": ["فشلت","ناموفق","Failed"],"aw_oc_cancelled": ["أُلغيت","لغو شد","Cancelled"],"aw_pv_sandbox": ["تجريبي (Sandbox)","آزمایشی (Sandbox)","Sandbox"],"aw_pv_tomancash": ["تومان كاش (غير متاح)","تومان کش (در دسترس نیست)","Toman Cash (not available)"],"aw_providerHelp": ["تومان كاش غير مفعّل: الخادم يرفضه (PROVIDER_DISABLED).","تومان کش فعال نیست: سرور آن را رد می‌کند (PROVIDER_DISABLED).","Toman Cash is not active: the server refuses it (PROVIDER_DISABLED)."],"aw_providerRef": ["مرجع المزوّد","مرجع درگاه","Provider reference"],"aw_newStatus": ["الحالة الجديدة","وضعیت جدید","New status"],"aw_statusHelp": ["التجميد يمنع الخصم والحجز وأفعال العميل. الإغلاق نهائي تقريباً.","مسدودسازی برداشت، رزرو و کارهای مشتری را متوقف می‌کند. بستن تقریباً قطعی است.","Freezing blocks debit, reserve and customer actions. Closing is practically final."],"aw_reasonLabel": ["السبب (إلزامي)","دلیل (اجباری)","Reason (required)"],"aw_reasonPh": ["3 إلى 200 حرفاً","۳ تا ۲۰۰ نویسه","3 to 200 characters"],"aw_reasonHelp": ["يُحفظ في سجل المعاملات وسجل التدقيق.","در دفتر تراکنش و گزارش ممیزی ذخیره می‌شود.","Stored in the ledger and in the audit log."],"aw_submit": ["متابعة","ادامه","Continue"],"aw_close": ["إغلاق النموذج","بستن فرم","Close form"],"aw_sending": ["جارٍ التنفيذ…","در حال انجام…","Working…"],"aw_retrying": ["انقطع الاتصال. إعادة المحاولة {n} بنفس المفتاح (لن يتكرر المبلغ).","ارتباط قطع شد. تلاش مجدد {n} با همان کلید (مبلغ تکرار نمی‌شود).","Connection dropped. Retry {n} with the same key (the amount is never repeated)."],"aw_unresolved": ["لم نتأكد إن كانت العملية تمت. إعادة المحاولة بنفس الطلب آمنة (نفس المفتاح) ولن تكرر المبلغ.","مطمئن نیستیم عملیات انجام شده یا نه. تلاش مجدد با همان درخواست (همان کلید) امن است و مبلغ را تکرار نمی‌کند.","We could not confirm whether the operation went through. Retrying the same request (same key) is safe and will not repeat the amount."],"aw_resumed": ["يوجد طلب سابق نتيجته غير معروفة لهذه العملية. أعد المحاولة بنفس الطلب.","درخواست قبلی با نتیجهٔ نامشخص برای این عملیات هست. با همان درخواست دوباره تلاش کنید.","An earlier request of this operation has an unknown result. Retry the same request."],"aw_retrySame": ["إعادة المحاولة بنفس الطلب","تلاش مجدد با همان درخواست","Retry the same request"],"aw_startNew": ["بدء طلب جديد","شروع درخواست جدید","Start a new request"],"aw_warning": ["تحذير","هشدار","Warning"],"aw_startNewWarn": ["قد تكون العملية السابقة قد نُفذت. تحقق من السجل أولاً.","ممکن است عملیات قبلی انجام شده باشد. اول دفتر را ببینید.","The earlier operation may have gone through. Check the ledger first."],"aw_keyReused": ["استُخدم مفتاح هذا الطلب لطلب مختلف. تحقق من السجل ثم أعد الإرسال.","کلید این درخواست برای درخواست دیگری استفاده شده بود. دفتر را ببینید و دوباره بفرستید.","The key was used for a different request. Check the ledger, then send again."],"aw_done": ["تمت العملية بنجاح.","عملیات با موفقیت انجام شد.","The operation succeeded."],"aw_replay": ["نتيجة طلب سابق معاد: لم يتكرر التنفيذ.","نتیجهٔ درخواست قبلی است: اجرا تکرار نشد.","Result of an earlier identical request: nothing was executed again."],"aw_intentStatus": ["حالة الدفعة","وضعیت پرداخت","Intent status"],"aw_f_empty": ["هذا الحقل مطلوب.","این فیلد الزامی است.","This field is required."],"aw_f_not_a_number": ["استخدم أرقاماً فقط.","فقط رقم.","Digits only."],"aw_f_not_an_integer": ["عدد صحيح فقط، بلا كسور أو نقاط.","فقط عدد صحیح، بدون اعشار و نقطه.","Whole number only, no decimals or dots."],"aw_f_not_positive": ["يجب أن يكون أكبر من صفر.","باید بیشتر از صفر باشد.","Must be greater than zero."],"aw_f_too_large": ["القيمة كبيرة جداً.","مقدار خیلی بزرگ است.","The value is too large."],"aw_f_invalid": ["قيمة غير صحيحة.","مقدار نامعتبر.","Invalid value."],"aw_f_required": ["هذا الحقل مطلوب.","این فیلد الزامی است.","This field is required."],"aw_f_too_short": ["قصير جداً (3 أحرف على الأقل).","خیلی کوتاه (حداقل ۳ نویسه).","Too short (at least 3 characters)."],"aw_f_too_long": ["طويل جداً.","خیلی بلند.","Too long."],"aw_f_unknown_field": ["حقل غير معروف.","فیلد ناشناخته.","Unknown field."],"aw_e_generic": ["حدث خطأ. حاول مرة أخرى.","خطایی رخ داد. دوباره تلاش کنید.","Something went wrong. Please try again."],"aw_e_VALIDATION": ["بعض القيم غير صحيحة. راجع الحقول.","برخی مقادیر نامعتبر است. فیلدها را بررسی کنید.","Some values are not valid. Please check the fields."],"aw_e_INVALID_JSON": ["تعذّر فهم الطلب. أعد تحميل الصفحة وحاول مجدداً.","درخواست فهمیده نشد. صفحه را دوباره بارگذاری کنید.","The request could not be understood. Reload the page and try again."],"aw_e_INVALID_AMOUNT": ["المبلغ غير صحيح. اكتب عدداً صحيحاً بالتومان أكبر من صفر.","مبلغ نامعتبر است. یک عدد صحیح تومان بزرگ‌تر از صفر بنویسید.","The amount is not valid. Enter a whole number of toman greater than zero."],"aw_e_CURRENCY_MISMATCH": ["العملة غير مطابقة. المحفظة بالتومان الإيراني (IRT) فقط.","واحد پول مطابقت ندارد. کیف پول فقط به تومان ایران (IRT) است.","The currency does not match. The wallet works in Iranian toman (IRT) only."],"aw_e_IDEMPOTENCY_KEY_REQUIRED": ["تعذّر إنشاء مفتاح الأمان للعملية. أعد تحميل الصفحة.","ساخت کلید امنیتی عملیات ممکن نشد. صفحه را دوباره بارگذاری کنید.","The safety key for the operation could not be created. Reload the page."],"aw_e_INVALID_IDEMPOTENCY_KEY": ["مفتاح الأمان للعملية غير صالح. أعد تحميل الصفحة.","کلید امنیتی عملیات نامعتبر است. صفحه را دوباره بارگذاری کنید.","The safety key for the operation is not valid. Reload the page."],"aw_e_UNKNOWN_PROVIDER": ["مزوّد الدفع غير معروف.","درگاه پرداخت ناشناخته است.","The payment provider is unknown."],"aw_e_SESSION_INVALID": ["انتهت جلستك. سجّل الدخول من جديد.","نشست شما پایان یافت. دوباره وارد شوید.","Your session ended. Please sign in again."],"aw_e_NOT_LOGGED_IN": ["أنت غير مسجّل الدخول.","وارد حساب نشده‌اید.","You are not signed in."],"aw_e_FORBIDDEN": ["هذه العملية غير مسموحة.","این عملیات مجاز نیست.","This operation is not allowed."],"aw_e_CSRF_BLOCKED": ["حُجب الطلب لأسباب أمنية. أعد تحميل الصفحة.","درخواست به دلایل امنیتی مسدود شد. صفحه را دوباره بارگذاری کنید.","The request was blocked for security reasons. Reload the page."],"aw_e_FINANCE_NOT_AUTHORIZED": ["هذا المسؤول غير مخوّل بالعمليات المالية.","این مدیر مجوز عملیات مالی ندارد.","This administrator is not authorised for financial operations."],"aw_e_ADMIN_MONEY_OPS_DISABLED": ["العمليات المالية للمسؤول متوقفة على الخادم (وضع القراءة فقط).","عملیات مالی مدیر در سرور متوقف است (فقط خواندنی).","Administrator financial operations are switched off on the server (read-only mode)."],"aw_e_ACCOUNT_RESTRICTED": ["حسابك مقيّد حالياً. لا يمكنك إضافة رصيد. تواصل مع الدعم.","حساب شما فعلاً محدود است. امکان افزودن موجودی ندارید. با پشتیبانی تماس بگیرید.","Your account is restricted. You cannot add funds. Please contact support."],"aw_e_WALLET_FROZEN": ["المحفظة مجمّدة حالياً. تواصل مع الدعم.","کیف پول فعلاً مسدود است. با پشتیبانی تماس بگیرید.","The wallet is frozen at the moment. Please contact support."],"aw_e_WALLET_CLOSED": ["المحفظة مغلقة.","کیف پول بسته است.","The wallet is closed."],"aw_e_SELF_DEPOSIT_DISABLED": ["الإيداع التجريبي الذاتي متوقف على الخادم.","افزودن موجودی آزمایشی توسط مشتری در سرور خاموش است.","Self-service test deposits are switched off on the server."],"aw_e_NOT_FOUND": ["العنصر المطلوب غير موجود.","مورد درخواستی پیدا نشد.","The requested item was not found."],"aw_e_CUSTOMER_NOT_FOUND": ["العميل غير موجود.","مشتری پیدا نشد.","The customer was not found."],"aw_e_WALLET_NOT_FOUND": ["المحفظة غير موجودة.","کیف پول پیدا نشد.","The wallet was not found."],"aw_e_TRANSACTION_NOT_FOUND": ["المعاملة غير موجودة.","تراکنش پیدا نشد.","The transaction was not found."],"aw_e_RESERVATION_NOT_FOUND": ["الحجز غير موجود.","رزرو پیدا نشد.","The reservation was not found."],"aw_e_INTENT_NOT_FOUND": ["الدفعة غير موجودة.","پرداخت پیدا نشد.","The payment was not found."],"aw_e_METHOD_NOT_ALLOWED": ["طريقة الطلب غير مسموحة.","روش درخواست مجاز نیست.","This request method is not allowed."],"aw_e_INSUFFICIENT_FUNDS": ["الرصيد المتاح غير كافٍ.","موجودی قابل استفاده کافی نیست.","The available balance is not enough."],"aw_e_BALANCE_LIMIT_EXCEEDED": ["سيتجاوز الرصيد الحد الأقصى المسموح.","موجودی از سقف مجاز بیشتر می‌شود.","The balance would exceed the allowed maximum."],"aw_e_RESERVATION_NOT_ACTIVE": ["هذا الحجز لم يعد نشطاً.","این رزرو دیگر فعال نیست.","This reservation is no longer active."],"aw_e_RESERVATION_INSUFFICIENT": ["المبلغ أكبر من المتبقي في الحجز.","مبلغ از باقی‌ماندهٔ رزرو بیشتر است.","The amount is more than what remains in the reservation."],"aw_e_REFUND_EXCEEDS_ORIGINAL": ["مبلغ الاسترداد أكبر من المتاح للاسترداد.","مبلغ بازپرداخت از مقدار قابل بازپرداخت بیشتر است.","The refund is more than the refundable amount."],"aw_e_REFUND_NOT_ALLOWED": ["لا يمكن استرداد هذا النوع من العمليات.","این نوع عملیات قابل بازپرداخت نیست.","This type of operation cannot be refunded."],"aw_e_PENDING_ALREADY_RESOLVED": ["تمت معالجة هذا الإيداع المعلّق مسبقاً.","این واریز در انتظار قبلاً رسیدگی شده است.","This pending deposit was already resolved."],"aw_e_NOT_A_PENDING_DEPOSIT": ["هذه المعاملة ليست إيداعاً معلّقاً.","این تراکنش واریز در انتظار نیست.","This transaction is not a pending deposit."],"aw_e_INTENT_ALREADY_RESOLVED": ["تمت معالجة هذه الدفعة مسبقاً.","این پرداخت قبلاً رسیدگی شده است.","This payment was already resolved."],"aw_e_DUPLICATE_REFERENCE": ["هذا المرجع مستخدم من قبل.","این مرجع قبلاً استفاده شده است.","This reference was already used."],"aw_e_DUPLICATE_RESERVATION": ["يوجد حجز بنفس المرجع من قبل.","قبلاً رزروی با همین مرجع ثبت شده است.","A reservation with this reference already exists."],"aw_e_WALLET_NOT_EMPTY": ["لا يمكن إغلاق محفظة فيها رصيد.","کیف پولی که موجودی دارد بسته نمی‌شود.","A wallet that still holds money cannot be closed."],"aw_e_CONCURRENT_UPDATE": ["تعارض لحظي مع عملية أخرى. لم يتغير شيء. أعد المحاولة.","همزمانی با عملیات دیگر رخ داد. چیزی تغییر نکرد. دوباره تلاش کنید.","A momentary clash with another operation. Nothing changed. Try again."],"aw_e_IDEMPOTENCY_IN_PROGRESS": ["الطلب نفسه ما زال قيد المعالجة. انتظر لحظة.","همین درخواست هنوز در حال پردازش است. کمی صبر کنید.","The same request is still being processed. Wait a moment."],"aw_e_LEDGER_INVARIANT": ["رفض النظام العملية لحماية الحسابات. لم يتغير شيء. أبلغ الدعم.","سیستم برای حفاظت از حساب‌ها عملیات را رد کرد. چیزی تغییر نکرد. به پشتیبانی اطلاع دهید.","The system refused the operation to protect the accounts. Nothing changed. Please tell support."],"aw_e_LEDGER_CONSTRAINT": ["رفض النظام العملية لحماية الحسابات. لم يتغير شيء. أبلغ الدعم.","سیستم برای حفاظت از حساب‌ها عملیات را رد کرد. چیزی تغییر نکرد. به پشتیبانی اطلاع دهید.","The system refused the operation to protect the accounts. Nothing changed. Please tell support."],"aw_e_IDEMPOTENCY_KEY_REUSED": ["استُخدم مفتاح الأمان لطلب مختلف. تحقق من السجل قبل المحاولة من جديد.","کلید امنیتی برای درخواست دیگری استفاده شده بود. پیش از تلاش دوباره تاریخچه را ببینید.","The safety key was used for a different request. Check your history before trying again."],"aw_e_LIMIT_EXCEEDED": ["المبلغ يتجاوز الحد المسموح للعملية الواحدة.","مبلغ از سقف مجاز هر عملیات بیشتر است.","The amount is above the limit for one operation."],"aw_e_DAILY_LIMIT_EXCEEDED": ["تجاوزت الحد اليومي للإيداع التجريبي.","از سقف روزانهٔ واریز آزمایشی گذشته‌اید.","You have passed the daily limit for test deposits."],"aw_e_RATE_LIMITED": ["طلبات كثيرة. انتظر قليلاً ثم حاول.","درخواست‌های زیاد. کمی صبر کنید و دوباره تلاش کنید.","Too many requests. Wait a little and try again."],"aw_e_WALLET_DISABLED": ["المحفظة متوقفة مؤقتاً على الخادم.","کیف پول فعلاً در سرور غیرفعال است.","The wallet is switched off on the server for now."],"aw_e_WALLET_NOT_CONFIGURED": ["المحفظة غير مُعدّة على الخادم بعد.","کیف پول هنوز در سرور تنظیم نشده است.","The wallet is not configured on the server yet."],"aw_e_WALLET_STARTING": ["الخادم يستعد. حاول بعد لحظات.","سرور در حال آماده شدن است. چند لحظه بعد تلاش کنید.","The server is getting ready. Try again in a moment."],"aw_e_ACCOUNTS_NOT_CONFIGURED": ["حسابات العملاء غير مفعّلة على الخادم بعد.","حساب‌های مشتریان هنوز در سرور فعال نشده است.","Customer accounts are not enabled on the server yet."],"aw_e_WALLET_UNAVAILABLE": ["المحفظة غير متاحة مؤقتاً. حاول لاحقاً.","کیف پول موقتاً در دسترس نیست. بعداً تلاش کنید.","The wallet is temporarily unavailable. Try again later."],"aw_e_WALLET_BUSY": ["المحفظة مشغولة. لم يتغير شيء. أعد المحاولة.","کیف پول مشغول است. چیزی تغییر نکرد. دوباره تلاش کنید.","The wallet is busy. Nothing changed. Try again."],"aw_e_PROVIDER_DISABLED": ["بوابة الدفع الحقيقية غير مفعّلة.","درگاه پرداخت واقعی فعال نیست.","The real payment gateway is not active."],"aw_e_NETWORK": ["تعذّر الاتصال بالخادم. تحقق من الإنترنت.","ارتباط با سرور برقرار نشد. اینترنت را بررسی کنید.","Could not reach the server. Check your internet connection."],"aw_e_TIMEOUT": ["انتهت مهلة الطلب.","مهلت درخواست تمام شد.","The request timed out."],"aw_e_PAYLOAD_TOO_LARGE": ["الطلب كبير جداً.","درخواست بیش از حد بزرگ است.","The request is too large."],"aw_e_INTERNAL_ERROR": ["خطأ غير متوقع في الخادم. حاول لاحقاً.","خطای غیرمنتظره در سرور. بعداً تلاش کنید.","Unexpected server error. Try again later."],"aw_e_CORS_ORIGIN_NOT_ALLOWED": ["عنوان هذا الموقع غير مسموح له بالاتصال بالخادم.","نشانی این وب‌سایت اجازهٔ اتصال به سرور را ندارد.","This website address is not allowed to call the server."]};
  // ======================= logic =======================
  const M = window.MIWM;
  const LI = { ar: 0, fa: 1, en: 2 }, DIR = { ar: 'rtl', fa: 'rtl', en: 'ltr' };
  let lang = 'ar';
  try { const s = localStorage.getItem('mi_admin_lang'); if (LI[s] !== undefined) lang = s; } catch (_) { /* private mode */ }
  const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] !== undefined ? (v[k] === null ? '' : String(v[k])) : m));
  const t = (k, v) => { const e = D[k]; return fill(e ? (e[LI[lang]] || e[2]) : k, v); };
  const hasKey = k => !!D[k];
  const fmt = n => M.formatToman(n, 'en-US');
  const h = (tag, props, ...kids) => { const e = document.createElement(tag); if (props) for (const k in props) { const v = props[k]; if (v === undefined || v === null || v === false) continue; if (k === 'class') e.className = v; else if (k.startsWith('on')) e[k] = v; else e.setAttribute(k, v === true ? '' : String(v)); } kids.flat(Infinity).forEach(c => { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); }); return e; };
  const ltr = txt => h('span', { class: 'ltr' }, txt);
  const when = iso => { try { return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baghdad', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)); } catch (_) { return ''; } };
  const errText = e => { const code = e && e.code, k = 'aw_e_' + code; let m = hasKey(k) ? t(k) : t('aw_e_generic'); if (e && e.fields && M.money(e.fields.maxToman) && (code === 'LIMIT_EXCEEDED')) m += ' (' + t('aw_cap') + ': ' + fmt(e.fields.maxToman) + ')'; if (e && e.fields && M.money(e.fields.refundableToman)) m += ' (' + fmt(e.fields.refundableToman) + ')'; if (e && e.fields && code === 'INSUFFICIENT_FUNDS' && M.money(e.fields.availableToman)) m += ' (' + fmt(e.fields.availableToman) + ')'; return m; };
  const fieldText = c => (hasKey('aw_f_' + c) ? t('aw_f_' + c) : t('aw_f_invalid'));

  async function call(path, body) {
    try {
      const r = await fetch('/api/admin/' + path, { method: body !== undefined ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1' }, body: body !== undefined ? JSON.stringify(body) : undefined });
      let j = null; try { j = await r.json(); } catch (_) { /* empty */ }
      if (r.ok) return { ok: true, status: r.status, data: j };
      const e = j && j.error ? j.error : {};
      return { ok: false, status: r.status, data: j, error: { code: e.code || 'HTTP_' + r.status, message: e.message || '', fields: e.fields || null } };
    } catch (_) { return { ok: false, status: 0, data: null, error: { code: 'NETWORK', message: '', fields: null } }; }
  }

  // ---------- confirmation dialog ----------
  function confirmBox(o) {
    return new Promise(resolve => {
      const prev = document.activeElement, back = h('div', { class: 'aw-back' });
      const ok = h('button', { type: 'button', class: o.danger ? 'aw-danger' : '', id: 'aw-confirm-ok' }, o.confirmLabel || t('aw_confirm')), no = h('button', { type: 'button', class: 'ghost', id: 'aw-confirm-no' }, t('aw_cancel'));
      const box = h('div', { class: 'aw-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'aw-dlg-t', dir: DIR[lang], lang }, h('h2', { id: 'aw-dlg-t' }, o.title || t('aw_confirmTitle')), h('dl', { class: 'aw-dl' }, (o.lines || []).map(([k, v]) => [h('dt', null, k), h('dd', null, v)])), h('div', { class: 'aw-row' }, ok, no));
      back.append(box);
      const close = v => { document.removeEventListener('keydown', onKey, true); back.remove(); try { if (prev && prev.focus) prev.focus(); } catch (_) { /* ignore */ } resolve(v); };
      const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(false); return; } if (e.key !== 'Tab') return; const f = [ok, no]; const i = f.indexOf(document.activeElement); e.preventDefault(); f[i < 0 ? 0 : (i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus(); };
      ok.onclick = () => close(true); no.onclick = () => close(false); back.onclick = e => { if (e.target === back) close(false); };
      document.addEventListener('keydown', onKey, true); document.body.append(back); (o.danger ? no : ok).focus();
    });
  }

  // ---------- operation catalogue ----------
  // field kinds: amount (required) | amountOpt | refReq | refOpt | expires | reservationId | transactionId | intentId | outcome | provider | providerRef | status
  const OPS = {
    deposit: { path: 'wallet/deposit', fields: ['amount', 'refOpt'], needsWallet: true },
    debit: { path: 'wallet/debit', fields: ['amount', 'refReq'], needsWallet: true, danger: true },
    reserve: { path: 'wallet/reserve', fields: ['amount', 'refReq', 'expires'], needsWallet: true },
    release: { path: 'wallet/release', fields: ['reservationId', 'amountOpt'] },
    capture: { path: 'wallet/capture', fields: ['reservationId', 'amountOpt'], danger: true },
    refund: { path: 'wallet/refund', fields: ['transactionId', 'amountOpt'], danger: true },
    pendingDeposit: { path: 'wallet/pending-deposit', fields: ['amount', 'refOpt'], needsWallet: true },
    pendingConfirm: { path: 'wallet/pending-confirm', fields: ['transactionId'] },
    pendingCancel: { path: 'wallet/pending-cancel', fields: ['transactionId'], danger: true },
    intent: { path: 'wallet/deposit-intents', fields: ['amount', 'provider'], needsWallet: true },
    resolve: { path: 'wallet/deposit-intents/resolve', fields: ['intentId', 'outcome', 'providerRef'] },
    status: { path: 'wallet/status', fields: ['status'], needsWallet: true, noKey: true, danger: true }
  };
  const OP_ORDER = ['deposit', 'debit', 'reserve', 'release', 'capture', 'refund', 'pendingDeposit', 'pendingConfirm', 'pendingCancel', 'intent', 'resolve', 'status'];
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, REFT = /^[a-z][a-z0-9_]{1,29}$/, REFI = /^[A-Za-z0-9_.:-]{1,100}$/;

  function mount(opts) {
    opts = opts || {};
    const root = h('section', { class: 'card aw', id: 'aw-root' }), pend = M.createPendingStore((() => { try { return window.sessionStorage; } catch (_) { return null; } })());
    const S = { view: 'search', customerNo: '', q: '', health: null, cap: null, detail: null, led: { items: [], next: null, loading: false, seq: 0 } };
    let formSeq = 0;
    const loggedOut = () => { if (opts.onLoggedOut) opts.onLoggedOut(); };
    const guard = r => { if (r && r.status === 401) { loggedOut(); return true; } return false; };

    function frame(...kids) {
      root.setAttribute('dir', DIR[lang]); root.setAttribute('lang', lang);
      const sel = h('select', { id: 'aw-lang', 'aria-label': t('aw_language') }, [['ar', 'العربية'], ['fa', 'فارسی'], ['en', 'English']].map(([v, l]) => h('option', { value: v, selected: v === lang }, l)));
      sel.onchange = () => { lang = sel.value; try { localStorage.setItem('mi_admin_lang', lang); } catch (_) { /* ignore */ } render(); };
      const head = h('div', { class: 'row' }, h('h2', null, t('aw_title')), sel);
      root.replaceChildren(head, h('p', { class: 'banner warn', role: 'note' }, t('aw_sandbox')), healthBanner(), ...kids);
    }
    function healthBanner() {
      const hd = S.health, out = []; if (!hd) return h('div', { id: 'aw-health' });
      if (hd.status && hd.status !== 'ready') out.push(h('p', { class: 'banner bad', role: 'alert' }, t('aw_walletNotReady', { status: String(hd.status) })));
      if (hd.adminMoneyOps === false) out.push(h('p', { class: 'banner bad', id: 'aw-readonly', role: 'alert' }, t('aw_e_ADMIN_MONEY_OPS_DISABLED')));
      return h('div', { id: 'aw-health' }, out);
    }
    async function loadHealth() { try { const r = await fetch('/api/health/wallet', { cache: 'no-store' }); if (r.ok) { S.health = await r.json(); const old = root.querySelector('#aw-health'); if (old) old.replaceWith(healthBanner()); } } catch (_) { /* ignore */ } }

    // ---------- search ----------
    function searchView() {
      S.view = 'search';
      const q = h('input', { id: 'aw-q', type: 'text', autocomplete: 'off', placeholder: t('aw_searchPh'), value: S.q }), list = h('div', { id: 'aw-results' }), msg = h('p', { role: 'status' });
      const go = h('button', { type: 'button', id: 'aw-search' }, t('aw_search'));
      async function run() {
        S.q = q.value.trim(); go.disabled = true; list.replaceChildren(h('p', { class: 'muted' }, t('aw_loading')));
        const r = await call('wallets?limit=25&q=' + encodeURIComponent(S.q)); go.disabled = false; if (guard(r)) return;
        if (!r.ok) { list.replaceChildren(h('p', { class: 'err', role: 'alert' }, errText(r.error))); return; }
        const ws = Array.isArray(r.data && r.data.wallets) ? r.data.wallets : [];
        list.replaceChildren(...(ws.length ? ws.map(card) : [h('p', { class: 'muted' }, t('aw_noWallets'))]));
      }
      function card(w) {
        const open = h('button', { type: 'button', class: 'ghost', 'data-open': w.customerNo }, t('aw_open'));
        open.onclick = () => openWallet(w.customerNo);
        return h('div', { class: 'card aw-wcard', 'data-customer': w.customerNo }, h('div', { class: 'row' }, h('strong', null, ltr(w.customerNo)), h('span', { class: 'aw-chip aw-st-' + w.status }, t('aw_ws_' + (M.WALLET_STATUSES.includes(w.status) ? w.status : 'unknown')))),
          h('div', { class: 'muted' }, t('aw_available') + ': ', ltr(fmt(w.availableToman)), ' · ' + t('aw_reserved') + ': ', ltr(fmt(w.reservedToman)), ' · ' + t('aw_pending') + ': ', ltr(fmt(w.pendingToman)), ' · ' + t('aw_customerStatus') + ': ' + (w.customerStatus || '')), open);
      }
      go.onclick = run; q.onkeydown = e => { if (e.key === 'Enter') run(); };
      frame(h('div', { class: 'row aw-search' }, q, go), msg, list, toolsBox(null)); run();
    }

    // ---------- tools that do not need one wallet: all-wallet integrity, expiry job ----------
    function toolsBox(customerNo) {
      const out = h('div', { id: 'aw-tools-out', 'aria-live': 'polite' }), box = h('div', { class: 'aw-tools' });
      const b1 = h('button', { type: 'button', class: 'ghost', id: 'aw-integrity-all' }, t('aw_integrityAll')), b2 = h('button', { type: 'button', class: 'ghost', id: 'aw-release-expired' }, t('aw_releaseExpired'));
      b1.onclick = async () => {
        b1.disabled = true; out.replaceChildren(h('p', { class: 'muted' }, t('aw_loading')));
        let after = '', wallets = 0, entries = 0, problems = [], pages = 0, failed = null;
        for (; pages < 100; pages++) {
          const r = await call('wallet/integrity?limit=100' + (after ? '&after=' + encodeURIComponent(after) : '')); if (guard(r)) { b1.disabled = false; return; }
          if (!r.ok) { failed = r.error; break; } const d = r.data || {};
          wallets += d.walletsChecked || 0; entries += d.ledgerEntriesChecked || 0; problems = problems.concat(Array.isArray(d.problems) ? d.problems : []); if (!d.nextAfter) break; after = d.nextAfter;
        }
        b1.disabled = false;
        if (failed) { out.replaceChildren(h('p', { class: 'err', role: 'alert' }, errText(failed))); return; }
        out.replaceChildren(h('div', { class: 'banner ' + (problems.length ? 'bad' : 'good'), id: 'aw-integrity-result', role: 'status' }, problems.length ? t('aw_integrityBad', { n: problems.length }) : t('aw_integrityOk'), ' ', t('aw_integrityCounts', { w: wallets, e: entries })),
          problems.length ? h('ul', null, problems.map(p => h('li', null, ltr(p.customerNo || p.walletId), ': ', (p.issues || []).join(', ')))) : null);
      };
      b2.onclick = async () => {
        const yes = await confirmBox({ title: t('aw_releaseExpired'), lines: [[t('aw_op'), t('aw_releaseExpired')]], confirmLabel: t('aw_confirm') }); if (!yes) return;
        b2.disabled = true; const r = await call('wallet/reservations/release-expired', {}); b2.disabled = false; if (guard(r)) return;
        out.replaceChildren(r.ok ? h('p', { class: 'banner good', id: 'aw-expired-result', role: 'status' }, t('aw_expiredDone', { found: (r.data || {}).found || 0, released: (r.data || {}).released || 0, skipped: (r.data || {}).skipped || 0 })) : h('p', { class: 'banner bad', role: 'alert' }, errText(r.error)));
      };
      box.append(h('h3', null, t('aw_tools')), h('div', { class: 'aw-btnrow' }, b1, b2), out); return box;
    }

    // ---------- one wallet ----------
    async function openWallet(no) {
      S.customerNo = no; S.view = 'wallet';
      frame(h('p', { class: 'muted' }, t('aw_loading')));
      const r = await call('wallet?customerNo=' + encodeURIComponent(no)); if (guard(r)) return;
      if (!r.ok) { frame(h('p', { class: 'err', role: 'alert' }, errText(r.error)), backBtn()); return; }
      S.detail = r.data; S.led = { items: [], next: null, loading: false, seq: 0 }; walletView();
      loadLedger(false);
    }
    const backBtn = () => { const b = h('button', { type: 'button', class: 'ghost', id: 'aw-back-search' }, t('aw_backToSearch')); b.onclick = () => searchView(); return b; };
    async function reloadWallet() { const r = await call('wallet?customerNo=' + encodeURIComponent(S.customerNo)); if (guard(r)) return; if (r.ok) { S.detail = r.data; paintDetail(); } }

    let detailHost = null, opHost = null, ledHost = null, resHost = null, integrityHost = null, balHost = null;
    function walletView() {
      detailHost = h('div', { id: 'aw-detail' }); opHost = h('div', { id: 'aw-op-host' }); ledHost = h('div', { id: 'aw-ledger' }); resHost = h('div', { id: 'aw-reservations' }); integrityHost = h('div', { id: 'aw-integrity' }); balHost = h('div');
      const bar = h('div', { class: 'aw-ops', role: 'toolbar', 'aria-label': t('aw_operations') });
      OP_ORDER.forEach(op => { const b = h('button', { type: 'button', class: 'ghost aw-opbtn', 'data-op': op }, t('aw_op_' + op)); b.onclick = () => showOp(op); bar.append(b); });
      frame(h('div', { class: 'row' }, h('h3', null, ltr(S.customerNo)), backBtn()), balHost, h('p', { class: 'help', id: 'aw-capinfo' }, t('aw_capInfo', { cap: S.cap ? fmt(S.cap) : fmt(50000000) })), bar, opHost, h('h3', null, t('aw_reservations')), resHost, h('h3', null, t('aw_ledger')), ledHost, h('h3', null, t('aw_integrity')), integrityHost, toolsBox(S.customerNo));
      paintDetail(); paintIntegrityBtn();
    }
    function paintDetail() {
      const d = S.detail; if (!d || !balHost) return; const w = d.wallet || {};
      const c = (id, k, v) => h('div', { class: 'aw-bal', 'data-bal': id }, h('small', { class: 'muted' }, t(k)), h('strong', null, ltr(fmt(v))));
      balHost.replaceChildren(h('div', { class: 'aw-bals' }, c('available', 'aw_available', w.availableToman), c('reserved', 'aw_reserved', w.reservedToman), c('pending', 'aw_pending', w.pendingToman), c('total', 'aw_total', w.totalToman)),
        h('p', { class: 'muted' }, t('aw_walletStatus') + ': ', h('span', { class: 'aw-chip aw-st-' + w.status, id: 'aw-wstatus', 'data-status': w.status }, t('aw_ws_' + (M.WALLET_STATUSES.includes(w.status) ? w.status : 'unknown'))), ' · ' + t('aw_customerStatus') + ': ' + (d.customerStatus || '') + (w.statusReason ? ' · ' + w.statusReason : '')));
      const rs = Array.isArray(d.reservations) ? d.reservations : [];
      const rows = rs.map(x => { const rel = h('button', { type: 'button', class: 'ghost', 'data-res-release': x.id }, t('aw_op_release')), cap = h('button', { type: 'button', class: 'ghost', 'data-res-capture': x.id }, t('aw_op_capture'));
        rel.onclick = () => showOp('release', { reservationId: x.id, hint: x.remainingToman }); cap.onclick = () => showOp('capture', { reservationId: x.id, hint: x.remainingToman });
        return h('tr', { 'data-res': x.id }, h('td', null, ltr(x.id)), h('td', null, ltr(fmt(x.amountToman))), h('td', null, ltr(fmt(x.remainingToman))), h('td', null, x.reference ? ltr(x.reference.type + ':' + x.reference.id) : ''), h('td', null, x.expiresAt ? when(x.expiresAt) : t('aw_noExpiry')), h('td', null, rel, cap)); });
      resHost.replaceChildren(rs.length ? h('div', { class: 'aw-scroll' }, h('table', null, h('tr', null, ['aw_id', 'aw_amount', 'aw_remaining', 'aw_ref', 'aw_expires', 'aw_actions'].map(k => h('th', null, t(k)))), rows)) : h('p', { class: 'muted' }, t('aw_noRes')));
    }
    function paintIntegrityBtn() {
      const b = h('button', { type: 'button', class: 'ghost', id: 'aw-integrity-one' }, t('aw_integrityOne')), out = h('div', { id: 'aw-integrity-out', 'aria-live': 'polite' });
      b.onclick = async () => { b.disabled = true; const r = await call('wallet/integrity?customerNo=' + encodeURIComponent(S.customerNo)); b.disabled = false; if (guard(r)) return;
        if (!r.ok) { out.replaceChildren(h('p', { class: 'err', role: 'alert' }, errText(r.error))); return; } const d = r.data || {};
        out.replaceChildren(h('p', { class: 'banner ' + (d.ok ? 'good' : 'bad'), id: 'aw-integrity-one-result', role: 'status' }, d.ok ? t('aw_integrityOk') : t('aw_integrityBad', { n: (d.issues || []).length }), ' ', t('aw_integrityEntries', { e: d.ledgerEntries })), d.ok ? null : h('ul', null, (d.issues || []).map(i => h('li', null, String(i))))); };
      integrityHost.replaceChildren(b, out);
    }

    // ---------- ledger ----------
    async function loadLedger(more) {
      const L = S.led; if (L.loading) return; L.loading = true; const my = ++L.seq; paintLedger();
      const r = await call('wallet/transactions?customerNo=' + encodeURIComponent(S.customerNo) + '&limit=25' + (more && M.validBefore(L.next) ? '&before=' + L.next : ''));
      if (my !== L.seq || S.view !== 'wallet') return; L.loading = false; if (guard(r)) return;
      if (!r.ok) { L.error = r.error; paintLedger(); return; } L.error = null;
      const d = r.data || {}; L.items = more ? M.mergePage(L.items, d.transactions || []) : M.mergePage([], d.transactions || []); L.next = M.validBefore(d.nextBefore) ? d.nextBefore : null; paintLedger();
    }
    function paintLedger() {
      if (!ledHost) return; const L = S.led;
      if (L.error) { ledHost.replaceChildren(h('p', { class: 'err', role: 'alert' }, errText(L.error))); return; }
      if (L.loading && !L.items.length) { ledHost.replaceChildren(h('p', { class: 'muted' }, t('aw_loading'))); return; }
      if (!L.items.length) { ledHost.replaceChildren(h('p', { class: 'muted' }, t('aw_noTx'))); return; }
      const rows = L.items.map(tx => {
        const hl = M.headline(tx), acts = [];
        if (tx.kind === 'debit' || tx.kind === 'capture') { const b = h('button', { type: 'button', class: 'ghost', 'data-tx-refund': tx.id }, t('aw_op_refund')); b.onclick = () => showOp('refund', { transactionId: tx.id, hint: tx.amountToman }); acts.push(b); }
        if (tx.kind === 'deposit_pending') { const c1 = h('button', { type: 'button', class: 'ghost', 'data-tx-confirm': tx.id }, t('aw_op_pendingConfirm')), c2 = h('button', { type: 'button', class: 'ghost', 'data-tx-cancel': tx.id }, t('aw_op_pendingCancel')); c1.onclick = () => showOp('pendingConfirm', { transactionId: tx.id }); c2.onclick = () => showOp('pendingCancel', { transactionId: tx.id }); acts.push(c1, c2); }
        return h('tr', { 'data-tx': tx.id, 'data-kind': tx.kind }, h('td', null, ltr(String(tx.seq))), h('td', null, when(tx.createdAt)), h('td', null, t(M.KINDS.includes(tx.kind) ? 'aw_k_' + tx.kind : 'aw_k_unknown')),
          h('td', { class: hl.value > 0 ? 'aw-in' : hl.value < 0 ? 'aw-out' : '' }, ltr((hl.value > 0 ? '+' : hl.value < 0 ? '\u2212' : '') + fmt(Math.abs(hl.value))), ' ', h('small', { class: 'muted' }, t('aw_b_' + hl.bucket))),
          h('td', null, ltr(fmt(tx.balanceAfter && tx.balanceAfter.availableToman))), h('td', null, tx.reference ? ltr(tx.reference.type + ':' + tx.reference.id) : ''),
          h('td', null, tx.actorType || ''), h('td', null, h('span', { class: 'ltr aw-key', title: tx.idempotencyKey || '' }, String(tx.idempotencyKey || '').slice(0, 14))), h('td', null, tx.provider ? ltr(tx.provider + (tx.providerRef ? ':' + tx.providerRef : '')) : ''),
          h('td', null, tx.description || ''), h('td', null, h('span', { class: 'ltr aw-id' }, tx.id), h('div', null, acts)));
      });
      const more = L.next !== null ? h('button', { type: 'button', class: 'ghost', id: 'aw-led-more', disabled: L.loading }, t(L.loading ? 'aw_loading' : 'aw_loadMore')) : null; if (more) more.onclick = () => loadLedger(true);
      ledHost.replaceChildren(h('div', { class: 'aw-scroll' }, h('table', { id: 'aw-ledger-table' }, h('tr', null, ['aw_seq', 'aw_date', 'aw_kind', 'aw_effect', 'aw_balAfter', 'aw_ref', 'aw_actor', 'aw_idemKey', 'aw_provider', 'aw_reason', 'aw_id'].map(k => h('th', null, t(k)))), rows)), more);
    }

    // ---------- one operation form (mandatory reason, confirmation, safe idempotency) ----------
    function showOp(op, pre) {
      pre = pre || {}; const def = OPS[op]; opHost.replaceChildren(); const id = 'f' + (++formSeq);
      const intent = M.createIntent(pend, 'admin:' + S.customerNo, op + ':' + (pre.transactionId || pre.reservationId || ''));
      const inputs = {}, errs = {}, form = h('form', { class: 'card aw-form', id: 'aw-form', 'data-op': op, novalidate: true });
      const row = (name, label, ctrl, help) => { errs[name] = h('p', { class: 'err', id: id + '-' + name + '-err', role: 'alert' }); return h('div', { class: 'aw-field' }, h('label', { for: id + '-' + name }, label), ctrl, help ? h('p', { class: 'help' }, help) : null, errs[name]); };
      const inp = (name, extra) => { inputs[name] = h('input', Object.assign({ id: id + '-' + name, type: 'text', autocomplete: 'off', name }, extra || {})); return inputs[name]; };
      const sel = (name, pairs) => { inputs[name] = h('select', { id: id + '-' + name, name }, pairs.map(([v, l, dis]) => h('option', { value: v, disabled: dis }, l))); return inputs[name]; };
      const parts = [h('h3', null, t('aw_op_' + op)), h('p', { class: 'muted' }, t('aw_opHelp_' + op))];
      if (def.needsWallet) parts.push(h('p', null, t('aw_wallet') + ': ', ltr(S.customerNo)));
      def.fields.forEach(f => {
        if (f === 'amount' || f === 'amountOpt') { parts.push(row('amountToman', t('aw_amountToman') + (f === 'amountOpt' ? ' (' + t('aw_optional') + ')' : ''), inp('amountToman', { inputmode: 'numeric', dir: 'ltr', placeholder: pre.hint ? String(pre.hint) : '' }), f === 'amountOpt' ? t('aw_amountOptHelp') : t('aw_amountHelp'))); }
        else if (f === 'refReq' || f === 'refOpt') { parts.push(row('refType', t('aw_refType') + (f === 'refOpt' ? ' (' + t('aw_optional') + ')' : ''), inp('refType', { dir: 'ltr', placeholder: 'booking', maxlength: '30' })), row('refId', t('aw_refId') + (f === 'refOpt' ? ' (' + t('aw_optional') + ')' : ''), inp('refId', { dir: 'ltr', placeholder: 'BK-1001', maxlength: '100' }))); }
        else if (f === 'expires') parts.push(row('expiresInSec', t('aw_expires') + ' (' + t('aw_seconds') + ', ' + t('aw_optional') + ')', inp('expiresInSec', { inputmode: 'numeric', dir: 'ltr', placeholder: '900' }), t('aw_expiresHelp')));
        else if (f === 'reservationId') parts.push(row('reservationId', t('aw_reservationId'), inp('reservationId', { dir: 'ltr' })));
        else if (f === 'transactionId') parts.push(row('transactionId', t('aw_transactionId'), inp('transactionId', { dir: 'ltr' })));
        else if (f === 'intentId') parts.push(row('intentId', t('aw_intentId'), inp('intentId', { dir: 'ltr' }), t('aw_intentIdHelp')));
        else if (f === 'outcome') parts.push(row('outcome', t('aw_outcome'), sel('outcome', [['succeeded', t('aw_oc_succeeded')], ['failed', t('aw_oc_failed')], ['cancelled', t('aw_oc_cancelled')]])));
        else if (f === 'provider') parts.push(row('provider', t('aw_provider'), sel('provider', [['sandbox', t('aw_pv_sandbox')], ['tomancash', t('aw_pv_tomancash'), false]]), t('aw_providerHelp')));
        else if (f === 'providerRef') parts.push(row('providerRef', t('aw_providerRef') + ' (' + t('aw_optional') + ')', inp('providerRef', { dir: 'ltr', maxlength: '100' })));
        else if (f === 'status') parts.push(row('status', t('aw_newStatus'), sel('status', [['active', t('aw_ws_active')], ['frozen', t('aw_ws_frozen')], ['closed', t('aw_ws_closed')]]), t('aw_statusHelp')));
      });
      parts.push(row('reason', t('aw_reasonLabel'), inp('reason', { maxlength: '200', placeholder: t('aw_reasonPh') }), t('aw_reasonHelp')));
      const submit = h('button', { type: 'submit', id: 'aw-submit', class: def.danger ? 'aw-danger' : '' }, t('aw_submit')), status = h('div', { id: 'aw-form-status', 'aria-live': 'polite', role: 'status' }), recover = h('div', { id: 'aw-recover' });
      const close = h('button', { type: 'button', class: 'ghost', id: 'aw-form-close' }, t('aw_close')); close.onclick = () => opHost.replaceChildren();
      form.append(...parts, h('div', { class: 'aw-row' }, submit, close), status, recover); opHost.append(form);
      if (pre.reservationId && inputs.reservationId) inputs.reservationId.value = pre.reservationId;
      if (pre.transactionId && inputs.transactionId) inputs.transactionId.value = pre.transactionId;
      const first = Object.values(inputs)[0]; if (first && first.focus) { try { first.focus({ preventScroll: false }); } catch (_) { /* ignore */ } }
      let inFlight = false; const say = (m, cls) => status.replaceChildren(m ? h('p', { class: cls || 'muted' }, m) : '');
      const setBusy = b => { inFlight = b; submit.disabled = b || intent.unresolved || (S.health && S.health.adminMoneyOps === false); Object.values(inputs).forEach(i => { i.disabled = b || intent.unresolved; }); form.setAttribute('aria-busy', String(b)); };
      const clearErr = () => Object.values(errs).forEach(e => { e.textContent = ''; }); const setErr = (n, c) => { if (errs[n]) { errs[n].textContent = fieldText(c); if (inputs[n]) inputs[n].setAttribute('aria-invalid', 'true'); } };

      // Collects and validates the form. Returns { body, lines } or null. (The server validates again and is the authority.)
      function collect() {
        clearErr(); Object.values(inputs).forEach(i => i.removeAttribute('aria-invalid')); const body = {}, lines = [[t('aw_op'), t('aw_op_' + op)]]; let bad = false;
        if (def.needsWallet) { body.customerNo = S.customerNo; lines.push([t('aw_wallet'), S.customerNo]); }
        def.fields.forEach(f => {
          if (f === 'amount' || f === 'amountOpt') { const raw = inputs.amountToman.value; if (f === 'amountOpt' && !raw.trim()) return; const r = M.parseAmount(raw); if (!r.ok) { setErr('amountToman', r.code); bad = true; } else { body.amountToman = r.value; lines.push([t('aw_amountToman'), fmt(r.value) + ' ' + t('aw_toman')]); } }
          else if (f === 'refReq' || f === 'refOpt') { const ty = inputs.refType.value.trim(), ri = inputs.refId.value.trim(); if (!ty && !ri && f === 'refOpt') return; let okRef = true; if (!REFT.test(ty)) { setErr('refType', ty ? 'invalid' : 'required'); bad = true; okRef = false; } if (!REFI.test(ri)) { setErr('refId', ri ? 'invalid' : 'required'); bad = true; okRef = false; } if (okRef) { body.reference = { type: ty, id: ri }; lines.push([t('aw_ref'), ty + ':' + ri]); } }
          else if (f === 'expires') { const raw = inputs.expiresInSec.value.trim(); if (!raw) return; const r = M.parseAmount(raw); if (!r.ok || r.value < 60 || r.value > 2592000) { setErr('expiresInSec', 'invalid'); bad = true; } else { body.expiresInSec = r.value; lines.push([t('aw_expires'), r.value + ' ' + t('aw_seconds')]); } }
          else if (f === 'reservationId' || f === 'transactionId' || f === 'intentId') { const v = inputs[f].value.trim(); if (!UUID.test(v)) { setErr(f, v ? 'invalid' : 'required'); bad = true; } else { body[f] = v; lines.push([t('aw_' + f), v]); } }
          else if (f === 'outcome' || f === 'status') { body[f] = inputs[f].value; lines.push([t(f === 'status' ? 'aw_newStatus' : 'aw_outcome'), inputs[f].selectedOptions[0].textContent]); }
          else if (f === 'provider') { body.provider = inputs.provider.value; lines.push([t('aw_provider'), inputs.provider.selectedOptions[0].textContent]); }
          else if (f === 'providerRef') { const v = inputs.providerRef.value.trim(); if (v) { body.providerRef = v; lines.push([t('aw_providerRef'), v]); } }
        });
        const reason = inputs.reason.value.trim(); if (reason.length < 3) { setErr('reason', reason ? 'too_short' : 'required'); bad = true; } else if (reason.length > 200) { setErr('reason', 'too_long'); bad = true; } else { body.reason = reason; lines.push([t('aw_reasonLabel'), reason]); }
        if (bad) { const f = form.querySelector('[aria-invalid=true]'); if (f) f.focus(); return null; }
        return { body, lines };
      }
      async function send(payload, skipConfirm) {
        if (inFlight) return;
        if (!skipConfirm) { const yes = await confirmBox({ title: t('aw_confirmTitle'), lines: payload.lines, danger: !!def.danger || (op === 'status' && payload.body.status === 'closed'), confirmLabel: t('aw_confirmDo') }); if (!yes || inFlight) return; }
        setBusy(true); say(t('aw_sending'));
        let res;
        if (def.noKey) { const r = await call(def.path, payload.body); res = { outcome: r.ok ? 'success' : (r.status === 401 ? 'session' : 'final'), result: r }; }
        else {
          const key = intent.keyFor(def.path, payload.body); intent.markUnresolved(def.path, payload.body);
          res = await M.sendIdempotent((p, b) => call(p.replace(/^\//, ''), b), def.path, payload.body, key, { delaysMs: Array.isArray(window.MI_AW_RETRY_DELAYS) ? window.MI_AW_RETRY_DELAYS : undefined, onAttempt: n => { if (n > 1) say(t('aw_retrying', { n: n - 1 }), 'banner warn'); } });
        }
        setBusy(false);
        if (res.outcome === 'success') { if (!def.noKey) intent.done(); say(''); showResult(res.result.data || {}); await reloadWallet(); loadLedger(false); paintLock(); return; }
        if (res.outcome === 'unresolved') { intent.markUnresolved(def.path, payload.body); say(''); paintLock(payload); return; }
        if (!def.noKey) intent.settle();
        setBusy(false); // nothing pending any more: the form is editable again
        if (res.outcome === 'session') { loggedOut(); return; }
        const e = res.result.error || {};
        if (res.outcome === 'new_key') { intent.renewKey(); say(t('aw_keyReused'), 'banner bad'); return; }
        if (e.code === 'LIMIT_EXCEEDED' && e.fields && M.money(e.fields.maxToman)) { S.cap = e.fields.maxToman; const ci = document.getElementById('aw-capinfo'); if (ci) ci.textContent = t('aw_capInfo', { cap: fmt(S.cap) }); }
        if (e.fields && typeof e.fields === 'object') Object.keys(e.fields).forEach(k => { const m = k === 'amountToman' ? 'amountToman' : k; if (errs[m] && typeof e.fields[k] === 'string') setErr(m, e.fields[k]); });
        say(errText(e), 'banner bad'); status.firstChild && status.firstChild.setAttribute('role', 'alert');
      }
      function paintLock(payload) {
        recover.replaceChildren(); setBusy(false); if (!intent.unresolved) return;
        const cur = intent.current, box = h('div', { class: 'banner warn', id: 'aw-unresolved', role: 'alert' }, h('p', null, t('aw_unresolved')));
        const retry = h('button', { type: 'button', id: 'aw-retry-same' }, t('aw_retrySame')), fresh = h('button', { type: 'button', class: 'ghost', id: 'aw-start-new' }, t('aw_startNew'));
        retry.onclick = () => { if (!inFlight && cur) send({ body: Object.assign({}, cur.body), lines: [[t('aw_op'), t('aw_op_' + op)], [t('aw_retrySame'), '']] }, true); };
        fresh.onclick = async () => { const yes = await confirmBox({ title: t('aw_startNew'), lines: [[t('aw_warning'), t('aw_startNewWarn')]], danger: true }); if (!yes) return; intent.abandon(); recover.replaceChildren(); setBusy(false); say(''); };
        box.append(h('div', { class: 'aw-row' }, retry, fresh)); recover.append(box);
      }
      function showResult(d) {
        const tx = d.transaction, parts = [h('p', { class: 'banner good', id: 'aw-op-ok', role: 'status' }, t('aw_done'))];
        if (d.idempotentReplay === true) parts.push(h('p', { class: 'banner warn' }, t('aw_replay')));
        const dl = h('dl', { class: 'aw-dl' });
        if (tx) dl.append(h('dt', null, t('aw_id')), h('dd', null, ltr(String(tx.id))), h('dt', null, t('aw_kind')), h('dd', null, t(M.KINDS.includes(tx.kind) ? 'aw_k_' + tx.kind : 'aw_k_unknown')));
        if (d.intent) dl.append(h('dt', null, t('aw_intentId')), h('dd', { id: 'aw-new-intent-id' }, ltr(String(d.intent.id))), h('dt', null, t('aw_intentStatus')), h('dd', null, String(d.intent.status)));
        if (d.reservation) dl.append(h('dt', null, t('aw_reservationId')), h('dd', null, ltr(String(d.reservation.id))));
        if (d.wallet && M.money(d.wallet.availableToman)) dl.append(h('dt', null, t('aw_available')), h('dd', null, ltr(fmt(d.wallet.availableToman))));
        parts.push(dl); say(''); status.replaceChildren(...parts);
      }
      form.onsubmit = e => { e.preventDefault(); if (inFlight || intent.unresolved) return; const p = collect(); if (p) send(p); };
      paintLock(); setBusy(false);
      if (intent.unresolved) say(t('aw_resumed'), 'banner warn');
      form.scrollIntoView && form.scrollIntoView({ block: 'nearest' });
    }

    function render() { if (S.view === 'wallet' && S.customerNo) { frame(h('p', { class: 'muted' }, t('aw_loading'))); openWallet(S.customerNo); } else searchView(); }
    searchView(); loadHealth();
    return root;
  }
  window.AdminWallets = { mount, I18N: D, OPS, version: 'stage3b-part2' };
})();
