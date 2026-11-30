# ميري ايران V6 — المرحلة 3B الجزء 1: تعليمات التثبيت (المحفظة، قاعدة البيانات، الأمان المالي)

> **مهم:** كل شيء في هذه النسخة **تجريبي (sandbox)**. لا توجد مدفوعات حقيقية ولا أموال حقيقية. بوابة «تومان كاش» **غير مفعّلة**.
> لا تغيّر القيم `WALLET_ENV` و `DB_SCHEMA` و `MAIL_MODE` — يجب أن تبقى كلها `sandbox`.

## ما الذي تغيّر؟
- محفظة لكل عميل تُنشأ **تلقائياً** عند التسجيل (وللعملاء الحاليين عند تشغيل الترحيل).
- العملة الوحيدة: **التومان الإيراني (IRT)**، مبالغ صحيحة فقط (بدون كسور). الريال غير مقبول.
- ثلاثة أرصدة: **متاح** (available)، **محجوز** (reserved)، **معلّق** (pending).
- دفتر حسابات (ledger) لا يمكن تعديله أو حذفه، وكل عملية تُسجَّل في سجل التدقيق.
- عمليات تجريبية: إيداع، خصم، حجز، تحرير، تأكيد الحجز (capture)، استرداد.
- حماية: لا رصيد سالب، لا عمليات مكررة (مفتاح Idempotency-Key)، قفل على المحفظة، صلاحيات للعميل وللمسؤول.
- **لا يوجد أي تغيير في الواجهة الأمامية** (الجزء 2 سيبنيها).
- خدمات الطيران والفنادق والتاكسي والجوال **لم تُمسّ**.

## قبل البدء (نسخة احتياطية)
1. في Render: افتح قاعدة PostgreSQL ← **Backups**، أو أنشئ نسخة يدوية.
2. احتفظ بنسخة من مشروع GitHub الحالي (يمكنك استخدام Release أو فرع جديد).

## الخطوة 1: رفع الملفات إلى GitHub
1. فك ضغط `miri-iran-v6-wallet-stage3b-part1.zip`.
2. هذه **نسخة كاملة ومدمجة** من المشروع (وليست تصحيحاً جزئياً). استبدل ملفات المستودع بها (أو ارفعها في فرع جديد ثم ادمجه).
3. **لا ترفع** ملف `.env` ولا أي كلمات سر أو مفاتيح. الملف `.env.example` يحتوي أمثلة فقط.
4. ملفات جديدة: `server/ledger/`، `server/db/migrations/0003_*.sql` و `0004_*.sql`، `server/db/rollbacks/`، `tools/rollback-wallet-3b.js`، `tools/wallet-verify.js`، `tests/test_wallet_*.js`، وثائق `WALLET-API-CONTRACT.md` و `STAGE3B-HANDOFF.md` و `docs/STAGE3B-*.md`.
5. ملفات معدّلة: `server/app.js`، `server/customers/service.js`، `server/customers/handler.js`، `package.json`، `.env.example`، `CHANGELOG.md`.

## الخطوة 2: متغيرات البيئة في Render (Environment)
**أبقِ كل القيم الحالية كما هي** (DATABASE_URL، SESSION_PEPPER، مفاتيح مزوّد الطيران، Redis، إلخ). تأكد فقط من:

| المتغير | القيمة |
|---|---|
| `WALLET_ENV` | `sandbox` |
| `DB_SCHEMA` | `sandbox` |
| `MAIL_MODE` | `sandbox` |

متغيرات اختيارية جديدة (القيم الافتراضية آمنة، لا حاجة لإضافتها):
`WALLET_PAYMENT_PROVIDER=sandbox` ، `WALLET_LEDGER_ENABLED=true` (false = إيقاف طارئ للمحفظة) ، `WALLET_ADMIN_MONEY_OPS=true` (false = لوحة المسؤول للقراءة فقط) ، `WALLET_ADMIN_MAX_AMOUNT_TOMAN=50000000` ، `WALLET_SANDBOX_SELF_DEPOSIT=true` ، `WALLET_SELF_DEPOSIT_MAX_TOMAN=1000000` ، `WALLET_SELF_DEPOSIT_DAILY_TOMAN=5000000`.
**لا تضف أي مفتاح أو بيانات اعتماد لتومان كاش.** وضع `WALLET_PAYMENT_PROVIDER` على أي قيمة غير `sandbox` يوقف المحفظة عمداً.

## الخطوة 3: النشر وتطبيق الترحيل (migration)
**الطريقة العادية:** اضغط Deploy في Render (النشر يدوي، لا يوجد نشر تلقائي). عند التشغيل يطبّق الخادم الترحيلين 0003 و 0004 تلقائياً.

**الطريقة الأكثر أماناً (موصى بها للمرة الأولى):**
1. في Render اضبط `DB_AUTO_MIGRATE=false` ثم انشر.
2. من جهازك، بعد ضبط `DATABASE_URL` (الرابط **الخارجي** للقاعدة) و `DATABASE_SSL=require` و `DB_SCHEMA=sandbox`:
   ```
   npm install
   npm run db:status       # المتوقع: 2 مطبّق، 2 معلّق، changed: []
   npm run db:migrate      # يطبّق 0003 و 0004
   npm run db:status       # المتوقع: 4 مطبّق، 0 معلّق، changed: []
   npm run wallet:verify   # المتوقع: "ok": true
   ```
3. أعد `DB_AUTO_MIGRATE` إلى `true` (أو احذفه) وأعد النشر.

ملاحظة: الترحيل يضيف جداول فقط ولا يحذف ولا يغيّر أي بيانات عملاء. كل ترحيل يعمل داخل معاملة واحدة، وإن فشل يُلغى بالكامل.

## الخطوة 4: التحقق بعد النشر
افتح هذه الروابط في المتصفح:
- `https://miri-iran-v6.onrender.com/api/health` ← يجب أن يظهر `"build": "2026-11-28-wallet-3b-part1"` و `"liveFlights": true`.
- `https://miri-iran-v6.onrender.com/api/health/db` ← `"schema": "sandbox"` و `"mail": "sandbox"` و `"migrations": { "applied": 4, "pending": 0 }`.
- `https://miri-iran-v6.onrender.com/api/health/wallet` ← `"status": "ready"` و `"environment": "sandbox"` و `"currency": "IRT"` و `"realPayments": false`.
- جرّب بحث رحلة وتسجيل الدخول كما كان سابقاً (يجب ألا يتغير شيء).

## التراجع (Rollback)
- **التراجع البسيط (لا يفقد أي بيانات):** أعد نشر النسخة السابقة (المرحلة 3A). تبقى الجداول الجديدة دون استخدام ولا تضر.
- **حذف جداول المحفظة (يحذف بيانات المحفظة التجريبية فقط):** انشر نسخة 3A أولاً، ثم:
  ```
  npm run db:rollback-wallet -- --to 2 --yes-delete-wallet-data
  ```
  الأداة تعمل على schema التجريبي فقط، وترفض إن وُجدت أرصدة (أضف `--force` لحذفها). لا تلمس العملاء ولا الجلسات ولا سجل التدقيق.
- التفاصيل الكاملة: `docs/STAGE3B-MIGRATIONS.md`.

## تشغيل الاختبارات (على جهازك، اختياري)
```
npm install
npm run test:available                       # كل الاختبارات التي لا تحتاج قاعدة بيانات
DATABASE_URL=... npm run test:wallet-live    # اختبار حقيقي على PostgreSQL (استخدم قاعدة تجريبية منفصلة)
```
الاختبار الحي ينشئ schema مؤقتاً باسم `sandbox_test_xxxx` ويحذفه في النهاية، ولا يلمس schema `sandbox`.

## تحذيرات
- لم يُنفَّذ اختبار PostgreSQL الحقيقي في بيئة التطوير (لم تتوفر قاعدة بيانات). **شغّل `test:wallet-live` على قاعدة تجريبية قبل الاعتماد على النتائج.**
- ملفات `tests/test.js` وغيرها المذكورة في `npm test` غير موجودة في المستودع الذي استلمته (مشكلة سابقة)، لذلك `npm test` لا يعمل؛ استخدم `npm run test:available`.
- الأداة `tools/make-admin-hash.js` (لإنشاء كلمة سر المسؤول) غير موجودة في المستودع أيضاً؛ لم تتغير بسبب هذه المرحلة.
