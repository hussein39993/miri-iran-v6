# تثبيت وتشغيل ميري إيران V6 — المرحلة 3B الجزء 2 (واجهة المحفظة والإدارة)

> **مهم:** كل الأموال في هذه النسخة **أموال اختبار (Sandbox)** فقط. لا توجد مدفوعات حقيقية. لا ترفع شيئاً إلى الإنتاج قبل قراءة ملف `STAGE3B-PART2-KNOWN-ISSUES.md` (يوجد عائق نشر: اختبار PostgreSQL الحقيقي لم يُنفَّذ بعد).

الشرح بالعربية البسيطة. كل الأوامر تُنفَّذ في **Windows PowerShell**، **خطوة واحدة في كل مرة**.

## ماذا يوجد داخل الـ ZIP؟
- الكود الكامل (الجزء 1 + الجزء 2 مدموجين).
- واجهة المحفظة للعميل: `js/wallet-me.js` و `js/wallet-me-core.js` و `js/i18n8.js` و `wallet.css`.
- شاشات الإدارة: `server/wallet/ui/admin-wallets.js`.
- التوثيق: مجلد `docs/` (تقرير الاختبارات، السجلات الخام، المشاكل المعروفة، قائمة القبول، طريقة النشر).

## الخطوة 1 — فك الضغط
انقر بزر الفأرة الأيمن على `miri-iran-v6-wallet-stage3b-complete.zip` ← **Extract All**. سيظهر مجلد `miri-iran-v6`.

## الخطوة 2 — افتح PowerShell داخل المجلد
(بدّل المسار إلى مكان المجلد عندك)
```powershell
cd C:\Users\YOUR_NAME\Downloads\miri-iran-v6
```

## الخطوة 3 — تأكد أن Node.js موجود
```powershell
node --version
```
يجب أن يظهر رقم 18 أو أعلى. إذا ظهر خطأ، ثبّت Node.js (نسخة LTS) من الموقع الرسمي ثم أعد فتح PowerShell.

## الخطوة 4 — ثبّت حزم المشروع
```powershell
npm install
```

## الخطوة 5 — اختبارات لا تحتاج متصفحاً (سريعة)
```powershell
npm run test:wallet
```
```powershell
node tests/test_wallet_ui_core.js
```
```powershell
node tests/test_wallet_i18n.js
```
```powershell
node tests/test_preservation.js
```
كل أمر يجب أن ينتهي بجملة `PASSED`.

## الخطوة 6 — اختبارات المتصفح (اختياري لكن مهم)
ثبّت أداة الاختبار مرة واحدة:
```powershell
npm install --no-save playwright
```
```powershell
npx playwright install chromium
```
ثم شغّل كل الاختبارات وسجّل النتائج في `docs/test-logs`:
```powershell
npm run test:all
```
عند النجاح تظهر في آخر النتيجة: `ALL SUITES PASSED`. إذا فشل شيء فلا ترفع شيئاً وأرسل لي ملف السجل من `docs/test-logs`.

## الخطوة 7 — تشغيل الموقع محلياً (اختياري)
واجهة الموقع (GitHub Pages) تعمل بملفات ثابتة. الخادم المحلي يحتاج متغيرات البيئة (قاعدة PostgreSQL). إن لم تكن جاهزة فاكتفِ بالاختبارات أعلاه، فهي تشغّل الخادم الحقيقي مع قاعدة بيانات وهمية داخل الذاكرة.

## ماذا بعد؟
- طريقة الرفع إلى GitHub وRender: `docs/STAGE3B-PART2-DEPLOY-AR.md`
- قائمة القبول النهائية: `docs/STAGE3B-PART2-ACCEPTANCE-CHECKLIST.md`
- قائمة الملفات المضافة والمعدّلة: `docs/STAGE3B-PART2-FILES.md`
