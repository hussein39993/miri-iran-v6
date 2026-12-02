# تثبيت إصلاح المرحلة 3B واختباره (بالعربية البسيطة)

> الأوامر في PowerShell على ويندوز. نفّذ خطوة واحدة ثم انظر النتيجة.
> لا يوجد تغيير في قاعدة البيانات (لا migration جديد)، لذلك لا يوجد شيء جديد للتراجع عنه في القاعدة.

## الخطوة 1: فك الضغط
فكّ الملف `miri-iran-v6-wallet-stage3b-fixed.zip` في مجلد جديد، ثم ادخل إليه:
```powershell
cd C:\path\to\miri-iran-v6
```
(أو انسخ ملفات `miri-iran-v6-wallet-stage3b-fix-patch.zip` فوق مشروعك الحالي بنفس المسارات.)

## الخطوة 2: تثبيت الحزم
```powershell
npm install
```

## الخطوة 3: الاختبارات التي لا تحتاج قاعدة بيانات
```powershell
npm run test:fix
node tests/test_preservation.js
```
المتوقع: `ALL 21 ... PASSED` و `ALL 8 ... PASSED` و `ALL 149 PRESERVATION CHECKS PASSED`.

## الخطوة 4: اختبارات PostgreSQL الحقيقية (الأهم)
```powershell
$env:DATABASE_URL = "postgres://USER:PASSWORD@127.0.0.1:5432/miri_iran_test"
$env:DATABASE_SSL = "disable"
node tests/live/test_accounts_live.js
node tests/live/test_wallet_live.js
```
المتوقع: `ALL 34 LIVE TESTS PASSED` و `ALL 52 LIVE WALLET CHECKS PASSED`.
تنبيه: الاختبار القديم توقف عند الفحص 14 من 33، لذلك 19 فحصاً لم تعمل على قاعدة حقيقية من قبل. إذا فشل فحص جديد فهذا طبيعي، أرسل لي النتيجة كاملة.

## الخطوة 5: إذا فشل فحص "customer that owns a wallet"
```powershell
npm run db:diagnose-restrict
```
أرسل لي السطر الذي يبدأ بـ `RESULT:`. إذا كتب `the DELETE SUCCEEDED` فهذه مشكلة مالية حقيقية ويجب إيقاف كل شيء.

## الخطوة 6: اختبارات المتصفح بـ Google Chrome المثبّت (اختياري)
```powershell
$env:MIRI_LOCAL_CHROME = "1"
npm run test:all
```
إذا كان Chrome في مكان آخر: `$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"`. لا يتم تعديل أي ملف اختبار.

## التراجع
أعد النسخة القديمة `miri-iran-v6-wallet-stage3b-complete.zip`. لا حاجة لتغيير القاعدة. كل العمليات المالية تبقى Sandbox فقط.
