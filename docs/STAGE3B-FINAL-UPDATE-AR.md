# تحديث GitHub و Render للإصدار 6.0.0-wallet3b-final (بالعربية البسيطة)

**مهم:** هذا التحديث لا يغيّر قاعدة البيانات أبداً (لا migration جديد). حسابات العملاء والأرصدة وسجل الحركات تبقى كما هي لأنها محفوظة في PostgreSQL على Render، والتحديث يبدّل ملفات الكود فقط.
نفّذ خطوة واحدة، وانظر النتيجة، ثم انتقل للتي بعدها.

## الخطوة 1: نسخة احتياطية من القاعدة (قبل أي شيء)
افتح PowerShell ونفّذ (استبدل الرابط بالرابط الخارجي External Database URL من Render):
```powershell
pg_dump "postgres://USER:PASSWORD@HOST/DBNAME" -Fc -f "$HOME\miri-backup-before-final.dump"
```
تأكد أن الملف ظهر وحجمه أكبر من صفر. إذا لم يعمل `pg_dump` فاطلب مني طريقة بديلة قبل المتابعة.

## الخطوة 2: نسخة احتياطية من الكود
```powershell
cd C:\path\to\your\miri-iran-v6
git status
git log --oneline -1
```
سجّل رقم آخر commit (هذا هو رجوعك الآمن).

## الخطوة 3: تطبيق ملفات التصحيح
فك ضغط `miri-iran-v6-wallet-stage3b-final-patch.zip` ثم انسخ محتوى مجلد `miri-iran-v6` فوق مجلد مشروعك مع الموافقة على الاستبدال.
تنبيه: لا تحذف ملف `.env` ولا أي ملف خاص بك. التصحيح لا يحتوي على أي ملف أسرار.

## الخطوة 4: اختبار محلي بدون قاعدة بيانات
```powershell
npm run test:fix
node tests/test_preservation.js
```
المتوقع: نجاح كل شيء (`ALL 21`, `ALL 10`, `ALL 19`, `ALL 149 PRESERVATION CHECKS PASSED`).

## الخطوة 5: اختبار الاختبارات الحيّة والمتصفح محلياً (موصى به)
```powershell
$env:DATABASE_URL = "postgres://USER:PASSWORD@127.0.0.1:5432/miri_iran_test"
$env:DATABASE_SSL = "disable"
node tests/live/test_accounts_live.js
node tests/live/test_wallet_live.js
$env:MIRI_LOCAL_CHROME = "1"
npm run test:all
```
قاعدة الاختبار المحلية فقط، لا تستعمل قاعدة Render هنا.

## الخطوة 6: رفع التعديلات إلى GitHub
```powershell
git add -A
git status
git commit -m "Stage 3B final: Asia/Baghdad time display, no stray null text"
git push
```
GitHub Pages ينشر الواجهة خلال دقائق. افتح الموقع ثم اضغط Ctrl+F5 لتجاوز الذاكرة المؤقتة.

## الخطوة 7: Render
1. افتح خدمة الـ Web Service في Render.
2. إذا كان Auto-Deploy مفعلاً فسيبدأ النشر وحده بعد `git push`. وإلا اضغط Manual Deploy ثم Deploy latest commit.
3. انتظر حتى تظهر الحالة Live.
4. لا تغيّر متغيرات البيئة (Environment) ولا قاعدة البيانات.

## الخطوة 8: التحقق بعد النشر
1. سجّل الدخول كعميل: يجب أن تبقى الأرصدة كما كانت (مثلاً 160,000 تومان إن كانت هذه أرصدتك).
2. افتح لوحة الإدارة، وافتح "فحص السلامة" واضغط تشغيل: المتوقع PASS بنفس الأعداد أو أكثر.
3. افتح سجل الحركات: يجب أن تظهر الأوقات بتوقيت بغداد (UTC+3)، أي ثلاث ساعات بعد UTC.
4. تصفح لوحة الإدارة (العملاء، الأسعار، المحافظ، الحجوزات) وتأكد أنه لا يظهر النص `null` في أي مكان.
5. إذا ظهر `null` في مكان ما، التقط صورة وأرسلها لي مع اسم الصفحة.

## التراجع إذا حدث أي خلل
```powershell
git revert HEAD
git push
```
ثم انتظر النشر في GitHub Pages وRender. البيانات لا تتأثر في كل الأحوال، ونسخة `pg_dump` من الخطوة 1 تبقى احتياطاً.
