# تثبيت واختبار المرحلة 3C - المحطة 2 (بالعربية البسيطة)

> كل شيء Sandbox وعلى قاعدة بيانات محلية فقط. لا تنشر شيئاً على GitHub أو Render، ولا تستعمل قاعدة الإنتاج.
> نفّذ أمراً واحداً في كل مرة. استعمل `npm.cmd` في PowerShell.
> **شرط القبول:** يجب أن تنجح اختبارات المحطة 1 عندك أولاً. المحطة 1 تبقى كما هي دون تعديل في ملف ZIP الخاص بها.

## 1) فك الضغط في مجلد جديد (لا تفكه فوق المحطة 1)
```powershell
cd C:\path\to\miri-iran-v6-m2
npm.cmd install
```

## 2) اختبارات بدون قاعدة بيانات
```powershell
npm.cmd run test:booking-m2
npm.cmd run test:booking
npm.cmd run test:fix
node tests/test_preservation.js
```
المتوقع: `ALL 93 ... PASSED` و`ALL 44 ... PASSED` و`ALL 151 PRESERVATION CHECKS PASSED`.

## 3) قاعدة الاختبار المحلية
```powershell
$env:DATABASE_URL = "postgres://USER:PASSWORD@127.0.0.1:5432/miri_iran_test"
$env:DATABASE_SSL = "disable"
```

## 4) الاختبارات الحيّة (بالترتيب)
```powershell
npm.cmd run test:booking-live
node tests/live/test_accounts_live.js
node tests/live/test_wallet_live.js
npm.cmd run test:booking-m2-live
```
المتوقع للأخيرة: `ALL ... LIVE BOOKING M2 CHECKS PASSED`. الاختباران الجديدان لم يُشغَّلا من طرفي، فأرسل لي أي فشل بالناتج كاملاً.

## 5) كل الاختبارات مع Chrome المثبّت (اختياري)
```powershell
$env:MIRI_LOCAL_CHROME = "1"
npm.cmd run test:all
```

## 6) تشغيل الحجوزات محلياً (اختياري، Sandbox)
```powershell
$env:BOOKINGS_ENABLED = "true"
$env:BOOKING_MODE = "mock"
$env:BOOKING_PII_KEY = (node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
npm.cmd run db:migrate
npm.cmd run db:migrate-3c
```
بدون `BOOKINGS_ENABLED=true` تعمل الواجهات `/api/bookings` كما كانت (غير مفعّلة). احفظ المفتاح `BOOKING_PII_KEY` في مكان آمن ولا تضعه في GitHub. فقدانه يعني فقدان أرقام الجوازات المخزّنة.

## 7) التراجع (يحذف بيانات الحجوزات التجريبية فقط)
```powershell
npm.cmd run db:rollback-3c -- --yes-delete-booking-data
npm.cmd run db:rollback-3c -- --yes-delete-booking-data --all
```
الأول يزيل جدول المسافرين (0006) فقط، والثاني يزيل جداول المرحلة 3C كلها. يرفض إذا وُجد حجز غير منتهٍ. أضف `--force` فقط لأموال اختبار. المحافظ والحسابات لا تُمس.

## 8) النشر
لا يوجد نشر. انتظر موافقتي قبل المحطة 3.
