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
    f: { lastName: ['اسم العائلة (Surname)', 'نام خانوادگی (Surname)', 'Surname'], firstName: ['الأسماء الشخصية (Given names)', 'نام (Given names)', 'Given names'], documentNumber: ['رقم الجواز', 'شماره گذرنامه', 'Passport number'], nationality: ['الجنسية', 'ملیت', 'Nationality'],
      documentCountry: ['بلد إصدار الجواز', 'کشور صادرکننده', 'Issuing country'], birthDate: ['تاريخ الميلاد', 'تاریخ تولد', 'Date of birth'], gender: ['الجنس', 'جنسیت', 'Gender'], documentExpiry: ['انتهاء الجواز', 'انقضای گذرنامه', 'Passport expiry'] },
    g: { MALE: ['ذكر', 'مرد', 'Male'], FEMALE: ['أنثى', 'زن', 'Female'] },
    w: { NAME_MAY_BE_TRUNCATED: ['قد يكون الاسم مقطوعاً في السطرين (الاسم الطويل يُختصر في الجواز). أكمله كما هو مطبوع في الجواز.', 'ممکن است نام در دو خط کوتاه شده باشد. آن را مانند متن چاپی گذرنامه کامل کنید.', 'The name may be cut short in the MRZ (long names are truncated). Complete it as printed on the passport.'],
      PASSPORT_EXPIRED: ['الجواز منتهي الصلاحية.', 'گذرنامه منقضی شده است.', 'The passport has expired.'], EXPIRES_BEFORE_TRAVEL: ['ينتهي الجواز قبل موعد السفر.', 'گذرنامه پیش از تاریخ سفر منقضی می‌شود.', 'The passport expires before the travel date.'],
      EXPIRES_TOO_SOON: ['صلاحية الجواز أقل من 6 أشهر بعد السفر؛ قد ترفضه شركة الطيران أو بلد الوصول.', 'اعتبار گذرنامه کمتر از ۶ ماه پس از سفر است؛ ممکن است پذیرفته نشود.', 'Less than 6 months of validity after travel; the airline or destination may refuse it.'],
      TYPE_MISMATCH: ['العمر وقت السفر لا يطابق فئة هذا المسافر (بالغ / طفل / رضيع). غيّر عدد المسافرين أو تحقق من التاريخ.', 'سن در زمان سفر با گروه این مسافر (بزرگسال / کودک / نوزاد) جور نیست.', 'The age at travel does not match this passenger type (adult / child / infant). Change the passenger counts or check the date.'],
      NAME_FILLER_SUSPECT: ['الاسم المقروء غير منطقي (حروف مكررة أو طويلة جداً). صحّحه كما هو مطبوع في الجواز.', 'نام خوانده‌شده منطقی نیست. مطابق متن چاپی اصلاح کنید.', 'The name read does not look real (repeated or very long letters). Correct it as printed.'],
      NAME_SPLIT_UNCERTAIN: ['لم يُقرأ الفاصل بين اسم العائلة والأسماء الشخصية بوضوح. اختر أين ينتهي اسم العائلة.', 'جداکننده نام خانوادگی و نام به‌خوبی خوانده نشد. انتخاب کنید.', 'The separator between surname and given names was not clear. Choose where the surname ends.'],
      NAME_CHARACTER_UNREADABLE: ['حرف في الاسم غير مقروء (?). صحّحه كما هو مطبوع.', 'یک حرف نام خوانا نیست (?). اصلاح کنید.', 'A letter of the name is unreadable (?). Correct it as printed.'],
      CHARACTER_REPAIRED_BY_CHECK_DIGIT: ['صُحّح حرف غير واضح اعتماداً على رقم التحقق. قارنه بالجواز.', 'یک نویسه نامشخص با رقم کنترلی اصلاح شد. مقایسه کنید.', 'An unclear character was corrected using the check digit. Compare it with the passport.'],
      ISSUER_UNKNOWN: ['لم يُقرأ بلد إصدار الجواز. اختره كما هو في الجواز.', 'کشور صادرکننده خوانده نشد. انتخاب کنید.', 'The issuing country could not be read. Choose it as on the passport.'],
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
      PARTIAL: ['قُرئ جزء من السطرين فقط ولم تتطابق أرقام التحقق. أعد التصوير: الجواز مسطّح، الصفحة كاملة، بدون ظل أو انعكاس.', 'فقط بخشی از دو خط خوانده شد. دوباره عکس بگیرید: گذرنامه صاف، کل صفحه، بدون سایه یا بازتاب.', 'Only part of the two lines could be read and the check digits do not agree. Retake: passport flat, whole page, no shadow or glare.'],
      TAMPERED: ['أرقام التحقق لا تتطابق. لا يمكن الاعتماد على هذه القراءة؛ أعد التصوير أو أدخل البيانات يدوياً.', 'رقم‌های کنترلی مطابق نیست. دوباره عکس بگیرید یا دستی وارد کنید.', 'The check digits do not agree. This reading cannot be trusted; retake or enter by hand.'] },
    pasteH: ['ألصق أو اكتب السطرين السفليين للجواز، أو امسحهما بقارئ MRZ متصل كلوحة مفاتيح.', 'دو خط پایین گذرنامه را بچسبانید، بنویسید یا با دستگاه MRZ بخوانید.', 'Paste or type the two bottom lines, or scan them with an MRZ reader that types like a keyboard.'], useText: ['قراءة النص', 'خواندن متن', 'Read the text'],
    s2: { locate: ['البحث عن السطرين السفليين في الصورة…', 'یافتن دو خط پایین در تصویر…', 'Finding the two bottom lines…'], done: ['اكتملت القراءة', 'خواندن تمام شد', 'Reading finished'] },
    found: ['✓ تم اكتشاف حدود الجواز والسطرين السفليين', '✓ لبه‌های گذرنامه و دو خط پایین پیدا شد', '✓ Passport edges and the two bottom lines found'], notFound: ['لم تُكتشف حدود الجواز تلقائياً؛ يمكنك القص يدوياً أو المتابعة.', 'لبه‌ها خودکار پیدا نشد؛ می‌توانید دستی برش دهید یا ادامه دهید.', 'Edges not found automatically; crop by hand or continue.'],
    ack: ['راجعتُ هذا الحقل وهو مطابق للجواز', 'این مورد را بررسی کردم و مطابق است', 'I checked this field against the passport'], left: ['حقول بانتظار المراجعة', 'مورد در انتظار بررسی', 'field(s) still to check'],
    required: ['هذا الحقل مطلوب', 'این مورد لازم است', 'This field is required'], noGiven: ['لا يوجد اسم شخصي في الجواز', 'نام کوچک در گذرنامه نیست', 'The passport has no given name'],
    splitH: ['لم نتأكد أين ينتهي اسم العائلة. اضغط على آخر كلمة من اسم العائلة كما هو مطبوع في الجواز:', 'مطمئن نیستیم نام خانوادگی کجا تمام می‌شود. روی آخرین کلمه نام خانوادگی بزنید:', 'We could not tell where the surname ends. Tap the LAST word of the surname, as printed on the passport:'],
    sameAsNat: ['بلد الإصدار هو نفسه بلد الجنسية', 'کشور صادرکننده همان کشور ملیت است', 'Issued by the same country as the nationality'],
    partial: ['عرض ما قُرئ (يجب مراجعة كل الحقول)', 'نمایش آنچه خوانده شد (بررسی همه موارد لازم است)', 'Show what was read (every field must be checked)'],
    rep: ['إرسال تقرير فني لتحسين القراءة', 'ارسال گزارش فنی برای بهبود خواندن', 'Send a technical report to improve reading'],
    repWhat: ['يُرسل فقط ما يلي (لا صورة ولا أي حرف أو رقم من الجواز):', 'فقط موارد زیر فرستاده می‌شود (بدون تصویر و بدون هیچ حرف یا عدد گذرنامه):', 'Only this is sent (no image, no letter or number of the passport):'],
    repSend: ['أرسل التقرير', 'ارسال گزارش', 'Send the report'], repOk: ['شكراً، أُرسل التقرير.', 'سپاس، گزارش فرستاده شد.', 'Thank you, the report was sent.'],
    printedOk: ['يطابق المطبوع في الصفحة', 'با متن چاپی صفحه یکی است', 'matches the printed page'], splitSuggested: ['اقتُرح هذا التقسيم من النص المطبوع؛ أكّده أو غيّره.', 'این تقسیم از متن چاپی پیشنهاد شد؛ تأیید یا تغییر دهید.', 'This split was proposed from the printed text; confirm or change it.'],
    // R7.3 auto capture: live guidance while the camera looks for the passport
    h: { aim: ['ضع صفحة البيانات داخل الإطار مع السطرين السفليين (<<<)', 'صفحه مشخصات را با دو خط پایین (<<<) داخل کادر بگذارید', 'Put the data page in the frame, with the two bottom lines (<<<)'],
      dark: ['الإضاءة ضعيفة: انتقل إلى مكان أكثر إضاءة', 'نور کم است: به جای روشن‌تر بروید', 'Too dark: move somewhere brighter'],
      bright: ['ضوء قوي أو انعكاس: أمِل الجواز قليلاً', 'نور شدید یا بازتاب: گذرنامه را کمی کج کنید', 'Too bright or glare: tilt the passport a little'],
      steady: ['ثبّت الهاتف…', 'گوشی را ثابت نگه دارید…', 'Hold the phone still…'], blurry: ['الصورة غير واضحة: ثبّت الهاتف أو أبعده قليلاً حتى تتضح', 'تصویر تار است: گوشی را ثابت نگه دارید یا کمی دور کنید', 'Not sharp: hold still or move back a little until it focuses'],
      closer: ['قرّب الهاتف من الجواز', 'گوشی را به گذرنامه نزدیک‌تر کنید', 'Move the phone closer'], farther: ['أبعد الهاتف قليلاً: يجب أن تظهر الصفحة كاملة', 'گوشی را کمی دور کنید: کل صفحه باید دیده شود', 'Move back a little: the whole page must show'],
      hold: ['ممتاز، لا تتحرك…', 'عالی، تکان نخورید…', 'Good, keep still…'], shot: ['تم الالتقاط تلقائياً. جارٍ القراءة…', 'خودکار گرفته شد. در حال خواندن…', 'Captured automatically. Reading…'],
      again: ['لم تكتمل القراءة. نحاول مرة أخرى تلقائياً: ثبّت الهاتف والجواز مسطّح.', 'خواندن کامل نشد. دوباره خودکار تلاش می‌کنیم: گوشی ثابت و گذرنامه صاف.', 'The reading was incomplete. Trying again automatically: hold still, passport flat.'],
      auto: ['الالتقاط التلقائي يعمل: لا حاجة لضغط زر', 'گرفتن خودکار فعال است: لازم نیست دکمه بزنید', 'Auto capture is on: no need to press a button'] },
    reader: ['قراءة من جهاز سكانر الجوازات', 'خواندن از دستگاه گذرنامه‌خوان', 'Read from the passport scanner device'], readerBusy: ['جارٍ القراءة من الجهاز…', 'در حال خواندن از دستگاه…', 'Reading from the device…'],
    hwNote: ['قارئات الجوازات الاحترافية (USB / TWAIN / WIA) غير موصولة حالياً.', 'دستگاه‌های گذرنامه‌خوان حرفه‌ای (USB / TWAIN / WIA) فعلاً وصل نیستند.', 'Professional passport readers (USB / TWAIN / WIA) are not connected yet.']
  };
  const lang = () => { const l = (window.UI && UI.S && UI.S.lang) || document.documentElement.lang || 'ar'; return ['ar', 'fa', 'en'].includes(l) ? l : 'ar'; };
  const LI = () => ({ ar: 0, fa: 1, en: 2 })[lang()], tx = (k, sub) => { const v = sub ? (T[sub] || {})[k] : T[k]; return v ? v[LI()] : k; };
  const mk = (tag, text, cls, attrs) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; for (const [k, v] of Object.entries(attrs || {})) if (v !== undefined && v !== null) e.setAttribute(k, v); return e; };
  const btn = (text, cls, attr) => mk('button', text, cls || 'ghost2', Object.assign({ type: 'button' }, attr || {}));
  const scripts = {};
  const loadScript = src => scripts[src] || (scripts[src] = new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { delete scripts[src]; no(Object.assign(new Error('OCR_ENGINE_LOAD_FAILED'), { code: 'OCR_ENGINE_LOAD_FAILED' })); }; document.head.append(s); }));
  const ready = () => Promise.all([loadScript('/js/mrz.js'), loadScript('/js/passport-vision.js'), window.MiriCountries ? MiriCountries.load() : null]).then(() => loadScript('/js/passport-ocr.js'));
  const lookup = code => window.MiriCountries ? MiriCountries.fromIcao(code) : null;
  const adapters = {
    camera: { available: () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext) },
    file: { available: () => true },
    keyboard: { available: () => true },
    // R7.3 port for external passport readers (docs/R7.3-PASSPORT-READER-PORT.md): a local bridge registers itself with
    // MiriPassportScanner.registerReader({ id, name, read: () => Promise<{ mrz: 'line1\nline2' } | { image: Blob|HTMLCanvasElement }> })
    hardware: { readers: [], available() { return this.readers.length > 0; }, get status() { return this.readers.length ? 'CONNECTED' : 'NOT_CONNECTED'; } }
  };
  function registerReader(r) {
    if (!r || typeof r.read !== 'function' || !/^[a-z0-9._-]{2,40}$/i.test(String(r.id || ''))) throw new Error('registerReader: needs { id, name, read() }');
    const list = adapters.hardware.readers; const i = list.findIndex(x => x.id === r.id); const item = Object.freeze({ id: String(r.id), name: String(r.name || r.id).slice(0, 60), read: r.read });
    if (i >= 0) list[i] = item; else list.push(item); return () => { const j = list.indexOf(item); if (j >= 0) list.splice(j, 1); };
  }
  // frame quality for auto capture: brightness, sharpness (mean neighbour difference) and movement against the previous frame
  function frameStats(c, prevThumb) {
    const w = c.width, h = c.height, d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    let sum = 0, n = 0, edge = 0, sat = 0;
    for (let y = 2; y < h - 2; y += 3) { let prev = -1; for (let x = 0; x < w; x += 2) { const i = (y * w + x) * 4, g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; sum += g; n++; if (g > 250) sat++; if (prev >= 0) edge += Math.abs(g - prev); prev = g; } }
    const T = document.createElement('canvas'); T.width = 32; T.height = 24; const tc = T.getContext('2d', { willReadFrequently: true }); tc.drawImage(c, 0, 0, 32, 24);
    const td = tc.getImageData(0, 0, 32, 24).data, thumb = new Uint8Array(768); for (let i = 0; i < 768; i++) thumb[i] = (td[i * 4] * 77 + td[i * 4 + 1] * 150 + td[i * 4 + 2] * 29) >> 8;
    let motion = 0; if (prevThumb) { for (let i = 0; i < 768; i++) motion += Math.abs(thumb[i] - prevThumb[i]); motion /= 768; } else motion = 99;
    return { bright: sum / n, sharp: edge / n, glare: sat / n, motion, thumb };
  }
  // the guidance for one frame: null when the frame is good enough to take
  function frameHint(c, st) {
    if (st.bright < 50) return 'dark';
    if (st.motion > 10) return 'steady';
    // a white page in strong light is very bright without hurting the reading: brightness and glare only explain a frame
    // where the two MRZ lines cannot be found; a frame where they are found at a usable size is taken
    let L = null; try { L = window.MiriVision ? MiriVision.locate(c)[0] || null : null; } catch (_) { L = null; }
    if (!L) return st.glare > 0.12 || st.bright > 235 ? 'bright' : st.sharp < 3 ? 'blurry' : 'aim';
    const q = L.quad, wpx = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), share = wpx / Math.max(c.width, c.height);
    let pq = null; try { pq = MiriVision.pageQuad(L); } catch (_) { pq = null; }
    const out = pq && pq.some(([x, y]) => x < -0.03 * c.width || y < -0.03 * c.height || x > 1.03 * c.width || y > 1.03 * c.height);
    if (share < 0.38) return 'closer';
    if (out || share > 0.97) return 'farther';
    return null;
  }

  // open({ index, type, current: {field: value}, trip: {departureDate, lastDate, international, expectedType}, onApply(fields, meta) })
  function open(opts) {
    let stream = null, page = null, rot = 0, cropBox = null, busy = false, objectUrls = [], dead = false, autoTimer = 0, autoShot = false, autoTries = 0;
    const dlg = mk('div', null, 'scan-dlg', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'scan-h', 'data-passport-scanner': String(opts.index) });
    const panel = mk('div', null, 'scan-panel card'), body = mk('div', null, 'scan-body'), status = mk('p', '', 'muted', { role: 'status', 'aria-live': 'polite', 'data-scan-status': '' });
    const h = mk('h2', tx('title') + ' · ' + tx('forPax') + ' ' + (opts.index + 1), null, { id: 'scan-h' }), x = btn('×', 'ghost2 scan-x', { 'aria-label': tx('close'), 'data-scan-close': '' });
    panel.append(x, h, mk('p', tx('privacy'), 'banner small', { 'data-scan-privacy': '' }), body, status); dlg.append(panel); document.body.append(dlg);
    const lastFocus = document.activeElement; x.onclick = () => close();
    dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } if (e.key === 'Tab') trap(e); });
    function trap(e) { const f = Array.from(panel.querySelectorAll('button,input,textarea,select,[tabindex]')).filter(n => !n.disabled && n.offsetParent !== null); if (!f.length) return; const a = f[0], z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
    function stopCamera() { clearTimeout(autoTimer); if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } }
    // an automatic shot that could not be read fully: back to the camera on its own (3 times at most), then the normal choices
    function retryAuto() { if (!autoShot || autoTries >= 2 || dead) return false; autoTries++; autoShot = false; camera(tx('again', 'h')); return true; }
    function wipe() { stopCamera(); if (page) { page.width = 0; page.height = 0; page = null; } for (const u of objectUrls) URL.revokeObjectURL(u); objectUrls = []; body.querySelectorAll('canvas').forEach(c => { c.width = 0; c.height = 0; }); body.querySelectorAll('input[type=file]').forEach(i => { i.value = ''; }); body.querySelectorAll('textarea').forEach(t => { t.value = ''; }); }
    function close() { if (dead) return; dead = true; wipe(); dlg.remove(); if (window.MiriPassportOCR) MiriPassportOCR.release(); if (lastFocus && lastFocus.focus) lastFocus.focus(); if (opts.onClose) opts.onClose(); }
    // R7.2.1 opt-in technical report: measurements only. The person sees the exact content before sending it.
    let lastOut = null, lastSource = 'upload';
    const KNOWN_CODES = new Set(['NOT_A_PASSPORT_MRZ', 'NAME_SPLIT_UNCERTAIN', 'NO_GIVEN_NAMES', 'NAME_CHARACTER_UNREADABLE', 'NAME_MAY_BE_TRUNCATED', 'DIGITS_IN_NAME_REPAIRED', 'COMPOSITE_CHECK_FAILED', 'DOCUMENT_NUMBER_REPAIRED', 'DOCUMENT_NUMBER_AMBIGUOUS', 'PASSPORT_EXPIRED', 'SEX_NOT_SPECIFIED', 'NATIONALITY_UNKNOWN', 'ISSUER_UNKNOWN', 'NATIONALITY_SPECIAL_CODE', 'ISSUER_SPECIAL_CODE', 'COUNTRY_CODE_REPAIRED', 'LINE_ALIGNMENT_REPAIRED', 'LINE1_ALIGNMENT_REPAIRED', 'CHARACTER_REPAIRED_BY_CHECK_DIGIT', 'NAME_FILLER_SUSPECT']);
    function reportBox(outcome) {
      if (!lastOut || !window.Api || !Api.token || !Api.token.get()) return null;
      const o = lastOut, r = o.result || {}, d = r.diag || {}, q = o.quality || {}, ua = navigator.userAgent;
      const payload = { outcome, source: lastSource, method: o.method || 'none', located: o.located || r.located ? 'yes' : 'no',
        device: /iPhone/.test(ua) ? 'iphone' : /iPad/.test(ua) ? 'ipad' : /Android/.test(ua) ? 'android' : /Mac/.test(ua) ? 'mac' : /Windows/.test(ua) ? 'windows' : /Linux/.test(ua) ? 'linux' : 'other',
        browser: /SamsungBrowser/.test(ua) ? 'samsung' : /Edg\//.test(ua) ? 'edge' : /Firefox|FxiOS/.test(ua) ? 'firefox' : /Chrome|CriOS/.test(ua) ? 'chrome' : /Safari/.test(ua) ? 'safari' : 'other' };
      const num = (k, v) => { if (typeof v === 'number' && Number.isFinite(v)) payload[k] = v; };
      if (o.size) { num('imageW', o.size[0]); num('imageH', o.size[1]); } num('sharpness', q.sharpness); num('contrast', q.contrast); num('brightness', q.brightness); num('glare', q.glare);
      num('angle', d.angle); num('glyphs1', d.glyphs1); num('glyphs2', d.glyphs2); num('unreadable1', d.unreadable1); num('unreadable2', d.unreadable2);
      if (r.lineConfidence) { num('lineConf1', r.lineConfidence[0]); num('lineConf2', r.lineConfidence[1]); } num('checksPassed', r.checksPassed); num('attempts', o.attempts); num('ms', o.ms); num('variant', r.variant);
      if (r.checks) payload.checks = r.checks; if (r.warnings) payload.warnings = r.warnings.filter(w => KNOWN_CODES.has(w)).slice(0, 20);
      const det = mk('details', null, 'scan-report', { 'data-scan-report': '' }), sum = mk('summary', tx('rep')), pre = mk('pre', JSON.stringify(payload, null, 1), 'mono small', { dir: 'ltr' }), send = btn(tx('repSend'), 'ghost2 small', { 'data-scan-report-send': '' }), msg = mk('small', '', 'muted', { role: 'status' });
      send.onclick = async () => { send.disabled = true; const x = await Api.post('/api/bookings/scan-report', payload); msg.textContent = x.ok ? tx('repOk') : (x.error && x.error.message) || '?'; if (!x.ok) send.disabled = false; };
      det.append(sum, mk('p', tx('repWhat'), 'muted small'), pre, send, msg); return det;
    }
    const say = (t, err) => { status.textContent = t || ''; status.className = err ? 'err' : 'muted'; };
    function progressBar() { const el = mk('div', null, 'scan-progress', { 'data-scan-progress': '' }), pr = mk('progress', null, null, { max: '100', value: '0', 'aria-label': tx('read') }), pc = mk('span', '0%', 'muted small');
      el.append(pr, pc); return { el, set: v => { const x = Math.max(0, Math.min(100, Math.round(v * 100))); if (x >= Number(pr.value)) { pr.value = x; pc.textContent = x + '%'; } } }; }
    // ---------- start: choose a way in ----------
    function start(msg) {
      wipe(); say(msg ? tx(msg, 'fail') : '', !!msg); const g = mk('div', null, 'scan-choices'), file = mk('input', null, null, { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf', hidden: '', 'data-scan-file': '' });
      const phone = mk('input', null, null, { type: 'file', accept: 'image/*', capture: 'environment', hidden: '', 'data-scan-capture': '' });
      const bCam = btn(tx('camera'), 'cta', { 'data-scan-camera': '' }), bUp = btn(tx('upload'), 'ghost2', { 'data-scan-upload': '' }), bPh = btn(tx('phoneCam'), 'ghost2'), bTx = btn(tx('mrzText'), 'ghost2', { 'data-scan-text': '' }), bMan = btn(tx('manual'), 'ghost2', { 'data-scan-manual': '' });
      if (!adapters.camera.available()) bCam.hidden = true; if (!/Android|iPhone|iPad|Mobi/i.test(navigator.userAgent)) bPh.hidden = true;
      bCam.onclick = () => camera(); bUp.onclick = () => file.click(); bPh.onclick = () => phone.click(); bTx.onclick = textEntry; bMan.onclick = () => close();
      file.onchange = phone.onchange = e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) fromFile(f); };
      const readers = adapters.hardware.readers.map(r => { const b = btn(tx('reader') + ' · ' + r.name, 'ghost2', { 'data-scan-reader': r.id }); b.onclick = () => fromReader(r); return b; });
      g.append(bCam, ...readers, bPh, bUp, bTx, bMan, file, phone); body.replaceChildren(mk('p', tx('tip'), 'muted'), g);
      if (!readers.length) body.append(mk('p', tx('hwNote'), 'muted small', { 'data-scan-hardware': adapters.hardware.status }));
      (bCam.hidden ? bUp : bCam).focus();
    }
    // ---------- camera ----------
    async function camera(note) {
      say(''); clearTimeout(autoTimer);
      if (!adapters.camera.available()) return start('CAMERA_UNAVAILABLE');
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } }); }
      catch (e) { return start(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'CAMERA_DENIED' : 'CAMERA_UNAVAILABLE'); }
      if (dead) return stopCamera();
      const v = mk('video', null, 'scan-video', { playsinline: '', muted: '', autoplay: '', 'data-scan-video': '' }); v.muted = true; v.srcObject = stream;
      const guide = mk('div', null, 'scan-guide', { 'aria-hidden': 'true', 'data-scan-guide': '' });
      const frame = mk('div', null, 'scan-frame'); frame.append(v, guide, mk('div', '<<<<<<<<<<<<<<<<<<<<<<', 'scan-guide-mrz', { 'aria-hidden': 'true' }));
      const hint = mk('p', note || tx('aim', 'h'), 'scan-hint', { role: 'status', 'aria-live': 'polite', 'data-scan-hint': note ? 'again' : 'aim' });
      const cap = btn(tx('capture'), 'ghost2', { 'data-scan-shoot': '' }), cancel = btn(tx('cancel'));
      const eng = ready().catch(e => e);   // the reader loads while the person frames the passport
      let taken = false, prevThumb = null, good = 0, lastHint = '';
      const probe = document.createElement('canvas');
      const setHint = k => { if (k === lastHint) return; lastHint = k; hint.textContent = tx(k, 'h'); hint.setAttribute('data-scan-hint', k); guide.classList.toggle('ok', k === 'hold'); };
      async function shoot(auto) {
        if (taken || dead || !v.videoWidth) return; taken = true; clearTimeout(autoTimer);
        lastSource = auto ? 'camera_auto' : 'camera'; autoShot = !!auto;
        const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); stopCamera(); v.srcObject = null; probe.width = 0;
        cap.disabled = true; say(auto ? tx('shot', 'h') : tx('decode', 's')); const e = await eng; if (e && e.code) { c.width = 0; return start(e.code); }
        preview(c);
        if (auto) { const go = body.querySelector('[data-scan-read]'); if (go) go.click(); }   // straight to reading: the review still comes before anything is applied
      }
      async function tick() {
        if (taken || dead || !stream) return;
        if (!v.videoWidth || document.hidden || busy) { autoTimer = setTimeout(tick, 300); return; }
        if (!window.MiriVision) { await eng; if (taken || dead) return; }
        const k = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight)); probe.width = Math.round(v.videoWidth * k); probe.height = Math.round(v.videoHeight * k);
        probe.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0, probe.width, probe.height);
        const st = frameStats(probe, prevThumb); prevThumb = st.thumb;
        const hk = frameHint(probe, st); good = hk ? 0 : good + 1;
        setHint(hk || 'hold');
        if (good >= 2) return shoot(true);   // two good frames in a row: sharp, steady, lit, MRZ found at a usable size
        autoTimer = setTimeout(tick, 250);
      }
      cancel.onclick = () => { clearTimeout(autoTimer); start(); }; cap.onclick = () => shoot(false);
      body.replaceChildren(mk('p', tx('auto', 'h'), 'muted small', { 'data-scan-auto': '' }), frame, hint, mk('div', null, 'row')); body.lastChild.append(cap, cancel);
      try { await v.play(); } catch (_) { /* autoplay blocked: the stream still shows */ }
      autoTimer = setTimeout(tick, 400);
    }
    // ---------- external passport reader (registered by a local bridge) ----------
    async function fromReader(r) {
      say(tx('readerBusy')); let out;
      try { out = await r.read(); } catch (_) { return start('CAMERA_UNAVAILABLE'); }
      if (dead) return;
      if (out && typeof out.mrz === 'string') { try { await ready(); } catch (e) { return start(e.code); } const x = MiriPassportOCR.readText(out.mrz, { lookup }); lastOut = { ...x, method: 'none' }; lastSource = 'text';
        if (!x.found) return start('MRZ_TEXT_INVALID'); if (x.result.checksPassed < 4) return start('TAMPERED'); return review(x.result, null); }
      if (out && out.image) { lastSource = 'upload'; try { await ready(); const c = out.image instanceof HTMLCanvasElement ? out.image : await MiriPassportOCR.toCanvas(out.image, 4032); return preview(c); } catch (e) { return start(e.code || 'CORRUPTED_IMAGE'); } }
      start('NO_MRZ');
    }
    // ---------- files ----------
    async function fromFile(f) { lastSource = /pdf/i.test(f.type) ? 'pdf' : 'upload';
      say(tx('decode', 's'));   // full resolution (4032): the MRZ needs every pixel
      try { await ready(); const c = await MiriPassportOCR.toCanvas(f, 4032); preview(c); } catch (e) { start(e.code || 'CORRUPTED_IMAGE'); }
    }
    // ---------- preview: rotate / crop / read ----------
    function preview(c) {
      if (page && page !== c) { page.width = 0; } page = c; rot = 0; cropBox = null; say('');
      const view = mk('canvas', null, 'scan-preview', { 'data-scan-preview': '', 'aria-label': tx('crop') }), ctx = view.getContext('2d');
      const draw = () => { const r = MiriPassportOCR.rotated(page, rot), k = Math.min(1, 900 / Math.max(r.width, r.height)); view.width = Math.round(r.width * k); view.height = Math.round(r.height * k); ctx.drawImage(r, 0, 0, view.width, view.height); view._k = k; view._src = r;
        if (!cropBox && window.MiriVision) {   // automatic: passport edges (green) and the MRZ (red) found in this orientation
          if (view._loc === undefined || view._rot !== rot) { view._rot = rot; try { const L = MiriVision.locate(r); view._loc = L[0] || null; } catch (_) { view._loc = null; } found.textContent = view._loc ? tx('found') : tx('notFound'); found.className = view._loc ? 'ok small' : 'muted small'; }
          if (view._loc) { const path = (q, col) => { ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.beginPath(); q.forEach(([x, y], i) => i ? ctx.lineTo(x * k, y * k) : ctx.moveTo(x * k, y * k)); ctx.closePath(); ctx.stroke(); };
            path(MiriVision.pageQuad(view._loc), '#2bb673'); path(view._loc.quad, '#e74c3c'); }
        }
        if (cropBox) { ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, 0, view.width, view.height); ctx.drawImage(r, cropBox.x / k, cropBox.y / k, cropBox.w / k, cropBox.h / k, cropBox.x, cropBox.y, cropBox.w, cropBox.h); ctx.strokeStyle = '#2bb673'; ctx.lineWidth = 2; ctx.strokeRect(cropBox.x, cropBox.y, cropBox.w, cropBox.h); } };
      let drag = null;
      view.onpointerdown = e => { const b = view.getBoundingClientRect(), sx = view.width / b.width; drag = { x: (e.clientX - b.left) * sx, y: (e.clientY - b.top) * sx, sx, b }; view.setPointerCapture(e.pointerId); };
      view.onpointermove = e => { if (!drag) return; const x2 = (e.clientX - drag.b.left) * drag.sx, y2 = (e.clientY - drag.b.top) * drag.sx; cropBox = { x: Math.max(0, Math.min(drag.x, x2)), y: Math.max(0, Math.min(drag.y, y2)), w: Math.abs(x2 - drag.x), h: Math.abs(y2 - drag.y) }; draw(); };
      view.onpointerup = () => { drag = null; if (cropBox && (cropBox.w < 40 || cropBox.h < 30)) { cropBox = null; draw(); } };
      const l = btn(tx('rotL'), 'ghost2', { 'data-scan-rotl': '' }), r = btn(tx('rotR'), 'ghost2', { 'data-scan-rotr': '' }), u = btn(tx('uncrop')), go = btn(tx('read'), 'cta', { 'data-scan-read': '' }), again = btn(tx('retake'), 'ghost2', { 'data-scan-retake': '' });
      l.onclick = () => { rot = (rot + 270) % 360; cropBox = null; draw(); }; r.onclick = () => { rot = (rot + 90) % 360; cropBox = null; draw(); }; u.onclick = () => { cropBox = null; draw(); };
      again.onclick = () => start(); go.onclick = () => run(view);
      const found = mk('p', '', 'muted small', { 'data-scan-located': '' }), row = mk('div', null, 'row'); row.append(go, l, r, u, again); body.replaceChildren(found, view, mk('p', tx('crop'), 'muted small'), row); draw(); go.focus();
    }
    async function run(view) {
      if (busy) return; busy = true; let src = view._src;
      if (cropBox) { const k = view._k; src = MiriPassportOCR.crop(view._src, cropBox.x / k, cropBox.y / k, cropBox.w / k, cropBox.h / k); }
      body.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        await ready(); const bar = progressBar(); body.append(bar.el);
        const out = await MiriPassportOCR.read(src, { lookup, onStage: (st, p) => { const t = tx(st, 's') !== st ? tx(st, 's') : tx(st, 's2'); if (t !== st) say(t); if (typeof p === 'number') bar.set(p); } });
        if (src !== view._src) src.width = 0; bar.set(1); lastOut = out;
        const qq = out.quality || {};
        if (!out.found) { if (retryAuto()) return; start(qq.flat ? 'NO_MRZ' : qq.sharpness < 15 ? 'BLURRY' : qq.shiny ? 'GLARE' : qq.dark ? 'DARK' : 'NO_MRZ'); const rb = reportBox('not_found'); if (rb) body.append(rb); return; }
        if (out.result.checksPassed < 4 && retryAuto()) return;
        if (out.result.checksPassed < 4) {   // only part of the MRZ could be read: never presented as a reading; the person may still see it, with every field to check
          const reason = qq.shiny ? 'GLARE' : qq.blurry ? 'BLURRY' : qq.dark ? 'DARK' : 'PARTIAL'; start(reason);
          const more = btn(tx('partial'), 'ghost2', { 'data-scan-partial': '' }); more.onclick = () => review(out.result, out.visual, true); body.querySelector('.scan-choices').prepend(more);
          const rb = reportBox('partial'); if (rb) body.append(rb); return;
        }
        review(out.result, out.visual);
      } catch (e) { start(e.code || 'OCR_ENGINE_LOAD_FAILED'); } finally { busy = false; }
    }
    // ---------- MRZ typed by a keyboard-wedge reader or pasted ----------
    function textEntry() {
      say(''); const ta = mk('textarea', null, 'mono', { rows: '3', dir: 'ltr', spellcheck: 'false', autocapitalize: 'characters', autocomplete: 'off', 'data-scan-mrz': '', 'aria-label': tx('mrzText') });
      const go = btn(tx('useText'), 'cta', { 'data-scan-mrz-read': '' }), back = btn(tx('cancel'));
      back.onclick = () => start(); go.onclick = async () => { try { await ready(); } catch (e) { return start(e.code); } const r = MiriPassportOCR.readText(ta.value, { lookup }); ta.value = ''; lastOut = { ...r, method: 'none' }; lastSource = 'text';
        if (!r.found) { say(tx('MRZ_TEXT_INVALID', 'fail'), true); return; } if (r.result.checksPassed < 4) { say(tx('TAMPERED', 'fail'), true); return; } review(r.result, null); };
      const row = mk('div', null, 'row'); row.append(go, back); body.replaceChildren(mk('p', tx('pasteH'), 'muted'), ta, row); ta.focus();
    }
    // ---------- review: nothing is applied before the person checks every uncertain field and confirms ----------
    function review(res, visual, partial) {
      wipe();   // the image is not needed any more: only the extracted fields remain, on screen
      const f = res.fields, cur = opts.current || {}, flagged = new Set(res.review || []), notes = [];
      for (const w of res.warnings) if (T.w[w]) notes.push(w);
      // printed page vs MRZ: names have no check digit, so a name that is not found printed must be checked; the number and dates
      // are protected by their check digits and are flagged only when those failed
      if (visual) { for (const k of ['lastName', 'firstName']) if (visual[k] === 'not_found') { flagged.add(k); notes.push('VISUAL_MISMATCH'); }
        if (visual.documentNumber === 'not_found' && (!res.checks || !res.checks.documentNumber || (res.warnings || []).some(w => /REPAIRED/.test(w)))) { flagged.add('documentNumber'); notes.push('VISUAL_MISMATCH'); } }
      for (const c of (window.MiriMRZ.tripChecks(f, opts.trip) || [])) { notes.push(c.code); flagged.add(c.field); }
      if (!f.nationality) flagged.add('nationality'); if (!f.documentCountry) flagged.add('documentCountry');
      if (/[^A-Z ]/.test((f.firstName || '') + (f.lastName || ''))) { flagged.add('firstName'); flagged.add('lastName'); }
      const KEYS = ['lastName', 'firstName', 'documentNumber', 'nationality', 'documentCountry', 'birthDate', 'gender', 'documentExpiry'];
      if (partial) for (const k of KEYS) flagged.add(k);
      const vals = { lastName: f.lastName || '', firstName: f.firstName || '', documentNumber: f.documentNumber || '', nationality: f.nationality || '', documentCountry: f.documentCountry || '', birthDate: f.birthDate || '', gender: f.gender || '', documentExpiry: f.documentExpiry || '' };
      const box = mk('div', null, 'scan-review', { 'data-scan-review': '' }), ctl = {}, ack = {};
      box.append(mk('h3', tx('reviewH')), mk('p', res.ok ? '✓ ' + tx('checkOk') : tx('checkBad'), res.ok ? 'ok' : 'err', { 'data-scan-checks': String(res.checksPassed) }), mk('p', tx('notProof'), 'muted small'));
      for (const n of Array.from(new Set(notes))) box.append(mk('p', '⚠ ' + tx(n, 'w'), 'warn', { 'data-scan-warning': n }));
      const grid = mk('div', null, 'fields scan-fields'), remaining = mk('p', '', 'warn', { 'data-scan-left': '', role: 'status' });
      const input = (k, v) => { const i = mk('input', null, null, { type: /Date|Expiry/.test(k) ? 'date' : 'text', dir: 'ltr', lang: 'en', translate: 'no', class: 'notranslate', autocomplete: 'off', autocorrect: 'off', autocapitalize: /Date|Expiry/.test(k) ? 'off' : 'characters', spellcheck: 'false', inputmode: k === 'documentNumber' ? 'text' : undefined }); i.value = v; return i; };
      for (const k of KEYS) {
        const d = mk('div', null, 'field' + (flagged.has(k) ? ' review' : ''), { 'data-scan-field': k }), id = 'sc-' + opts.index + '-' + k, lab = mk('label', tx(k, 'f')); lab.htmlFor = id;
        let el, get;
        if (k === 'gender') { el = mk('select'); for (const g of ['', 'MALE', 'FEMALE']) { const o = mk('option', g ? tx(g, 'g') : '—'); o.value = g; if (g === vals[k]) o.selected = true; el.append(o); } get = () => el.value; d.append(lab, el); }
        else if (k === 'nationality' || k === 'documentCountry') { const pk = MiriCountries.picker({ name: 'scan-' + k, value: vals[k], how: 'mrz', onChange: () => touch(k) }); el = pk.input; get = pk.value; ctl['_' + k] = pk; d.append(lab, pk.el); }
        else { el = input(k, vals[k]); get = /Date|Expiry/.test(k) ? () => el.value : () => el.value.trim().toUpperCase().replace(/\s+/g, ' '); d.append(lab, el); }
        el.id = id; ctl[k] = { get, el, d };
        if (visual && visual[k] === 'match') d.append(mk('small', '✓ ' + tx('printedOk'), 'ok', { 'data-printed-match': k }));
        if (flagged.has(k)) {   // an uncertain field must be confirmed (tick) or corrected (editing counts as checked)
          const cb = mk('input', null, null, { type: 'checkbox', 'data-scan-ack': k }), cl = mk('label', null, 'row small ack'); cl.append(cb, mk('span', ' ' + tx('ack'))); d.append(mk('small', '⚠ ' + tx('needReview'), 'warn'), cl);
          ack[k] = cb; cb.onchange = update; el.addEventListener('input', () => touch(k)); el.addEventListener('change', () => touch(k));
        } else { el.addEventListener('input', update); el.addEventListener('change', update); }
        if (cur[k] && vals[k] && String(cur[k]).toUpperCase() !== String(vals[k]).toUpperCase()) {   // a value the person already typed is never replaced silently
          const rr = mk('div', null, 'row scan-conflict', { 'data-scan-conflict': k }), nm = 'cf-' + opts.index + '-' + k, a1 = mk('input', null, null, { type: 'radio', name: nm, value: 'mine' }), b1 = mk('input', null, null, { type: 'radio', name: nm, value: 'scan' }); b1.checked = true;
          const la = mk('label'), lb = mk('label'); la.append(a1, ' ' + tx('keepMine') + ': ' + cur[k]); lb.append(b1, ' ' + tx('useScan')); rr.append(la, lb); d.append(rr);
          const g0 = ctl[k].get; ctl[k].get = () => a1.checked ? cur[k] : g0();
        }
        grid.append(d);
      }
      function touch(k) { if (ack[k]) ack[k].checked = true; update(); }
      // the separator was not read: tap the last word of the surname (nothing is guessed)
      if (f.nameTokens && f.nameTokens.length) {
        const sp = mk('div', null, 'note name-split', { 'data-name-split': '' }); sp.append(mk('p', tx('splitH')));
        const row = mk('div', null, 'row'); f.nameTokens.forEach((t, i) => { const bt = btn(t, 'ghost2 small', { 'data-name-token': String(i), dir: 'ltr' });
          bt.onclick = () => { ctl.lastName.el.value = f.nameTokens.slice(0, i + 1).join(' '); ctl.firstName.el.value = f.nameTokens.slice(i + 1).join(' '); row.querySelectorAll('button').forEach((x, j) => x.classList.toggle('on', j <= i)); touch('lastName'); touch('firstName'); }; row.append(bt); });
        sp.append(row); grid.prepend(sp);
        if (visual && Number.isInteger(visual.suggestedSplit)) {   // the printed page shows the surname alone: proposed, still to be confirmed
          const i = visual.suggestedSplit; ctl.lastName.el.value = f.nameTokens.slice(0, i + 1).join(' '); ctl.firstName.el.value = f.nameTokens.slice(i + 1).join(' ');
          row.querySelectorAll('button').forEach((x, j) => x.classList.toggle('on', j <= i)); sp.append(mk('p', tx('splitSuggested'), 'muted small', { 'data-split-suggested': String(i) })); }
      }
      // the issuing country could not be read but the nationality was: one tap, the person decides (never copied silently)
      if (!vals.documentCountry && vals.nationality) { const same = btn(tx('sameAsNat'), 'ghost2 small', { 'data-same-issuer': '' }); same.onclick = () => { ctl._documentCountry.set(ctl.nationality.get(), 'user'); touch('documentCountry'); }; ctl.documentCountry.d.append(same); }
      const REQUIRED = ['lastName', 'documentNumber', 'nationality', 'documentCountry', 'birthDate', 'gender', 'documentExpiry'];
      const noGiven = mk('input', null, null, { type: 'checkbox', 'data-no-given': '' }), ngl = mk('label', null, 'row small'); ngl.append(noGiven, mk('span', ' ' + tx('noGiven'))); ctl.firstName.d.append(ngl); noGiven.onchange = update;
      const acc = mk('input', null, null, { type: 'checkbox', 'data-scan-confirm': '' }), accL = mk('label', null, 'row'); accL.append(acc, mk('span', ' ' + tx('confirm'))); acc.onchange = update;
      const ap = btn(tx('apply'), 'cta', { 'data-scan-apply': '' }), again = btn(tx('retake'), 'ghost2'), man = btn(tx('manual'));
      function pending() { const p = Object.keys(ack).filter(k => !ack[k].checked); for (const k of REQUIRED) if (!ctl[k].get() && !p.includes(k)) p.push(k); if (!ctl.firstName.get() && !noGiven.checked && !p.includes('firstName')) p.push('firstName'); return p; }
      function update() { const p = pending(); for (const k of KEYS) ctl[k].d.classList.toggle('missing', p.includes(k)); remaining.textContent = p.length ? '⚠ ' + p.length + ' ' + tx('left') : ''; ap.setAttribute('aria-disabled', String(p.length > 0 || !acc.checked)); }   // stays pressable: a press explains what is missing
      again.onclick = () => start(); man.onclick = () => close();
      ap.onclick = () => { const p = pending(); if (p.length) { say(p.length + ' ' + tx('left'), true); ctl[p[0]].el.focus(); return; } if (!acc.checked) { say(tx('mustConfirm'), true); acc.focus(); return; }
        const out = {}; for (const k of KEYS) { const v = ctl[k].get(); if (v) out[k] = v; }
        const meta = { source: 'mrz', checksPassed: res.checksPassed, reviewed: Array.from(flagged), warnings: notes }; close(); opts.onApply(out, meta); };
      const row = mk('div', null, 'row'); row.append(ap, again, man); box.append(grid, remaining, accL, row); const rb = reportBox('read'); if (rb) box.append(rb); body.replaceChildren(box); say(''); update();
      (box.querySelector('.review input') || acc).focus();
    }
    start();
    return { close };
  }
  window.MiriPassportScanner = Object.freeze({ open, adapters, registerReader, _frameStats: frameStats, _frameHint: frameHint });
})();
