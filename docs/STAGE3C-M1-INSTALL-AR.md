# تثبيت واختبار المرحلة 3C - المحطة 1 (بالعربية البسيطة)

> كل شيء Sandbox وعلى قاعدة بيانات محلية فقط. لا تستعمل قاعدة Render، ولا تنشر شيئاً على GitHub أو Render.
> نفّذ أمراً واحداً في كل مرة. استعملنا `npm.cmd` لأنه يعمل في PowerShell حتى لو منعت سياسة التنفيذ `npm.ps1`.

## 1) فك الضغط والتثبيت
```powershell
cd C:\path\to\miri-iran-v6
npm.cmd install
```

## 2) اختبارات لا تحتاج قاعدة بيانات
```powershell
npm.cmd run test:booking
npm.cmd run test:fix
node tests/test_preservation.js
```
المتوقع: `ALL 44 BOOKING DOMAIN TESTS PASSED` و`ALL 21 ... PASSED` و`ALL 14` و`ALL 19 ... PASSED` وكل فحوصات الحفظ ناجحة.

## 3) قاعدة بيانات الاختبار المحلية
```powershell
$env:DATABASE_URL = "postgres://USER:PASSWORD@127.0.0.1:5432/miri_iran_test"
$env:DATABASE_SSL = "disable"
```

## 4) الاختبارات الحيّة القديمة (يجب أن تبقى 86 من 86)
```powershell
node tests/live/test_accounts_live.js
node tests/live/test_wallet_live.js
```
المتوقع: `ALL 34 LIVE TESTS PASSED` و`ALL 52 LIVE WALLET CHECKS PASSED`.

## 5) الاختبار الحي الجديد للحجوزات (لم يُشغَّل من طرفي)
```powershell
npm.cmd run test:booking-live
```
المتوقع: `ALL ... LIVE BOOKING CHECKS PASSED`. إذا فشل فحص، أرسل لي الناتج كاملاً. لا تقلق، هذا الملف كُتب بدون قاعدة بيانات لتجربته، فقد يحتاج تصحيحاً.

## 6) تشغيل كل الاختبارات مع Chrome المثبّت (اختياري)
```powershell
$env:MIRI_LOCAL_CHROME = "1"
npm.cmd run test:all
```
المشغّل الآن يمرر ملف التحضير كوسيط عادي، ولا يستعمل `NODE_OPTIONS`.

## 7) تطبيق جداول الحجوزات على قاعدتك المحلية (اختياري)
```powershell
npm.cmd run db:migrate
npm.cmd run db:migrate-3c
npm.cmd run db:migrate-3c -- --status
```
## 8) التراجع (يحذف بيانات الحجوزات التجريبية فقط، ولا يمس المحافظ ولا الحسابات)
```powershell
npm.cmd run db:rollback-3c -- --yes-delete-booking-data
```
يرفض التنفيذ إذا وُجد حجز غير منتهٍ أو مبلغ محجوز. أضف `--force` فقط لأموال اختبار.
## 9) النشر
لا يوجد نشر في هذه المحطة. لا ترفع شيئاً إلى GitHub أو Render، وانتظر موافقتي على المحطة التالية.
