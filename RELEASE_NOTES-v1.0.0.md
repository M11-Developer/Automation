# M11 Automate v1.0.0 — الإصدار الأول المستقر

الإصدار الأول المستقر من M11 Automate، مع إصلاح مسارات واجهة Electron داخل الحزم، وإظهار تشخيص واضح إذا تعذر تحميل الواجهة بدل ترك نافذة سوداء بلا تفسير. أُضيف اختبار تشغيل فعلي لحزمة Linux Debian داخل بيئة رسومية افتراضية على Ubuntu 24.04؛ اجتاز التطبيق فحص تحميل الواجهة قبل النشر. مساحة العمل والبيانات تبقى محلية على جهازك.

> **All Credits go to: M-Eleven — Mohamed El-Sayed Abdelfatah.** راجع ملفي `LICENSE` و`NOTICE.md` قبل الاستخدام أو إعادة التوزيع.

## شاهد الجولة العربية

[![شاهد فيديو الشرح العربي](https://github.com/M11-Developer/M11-Automated/raw/refs/tags/v1.0.0/public/media/m11-automate-poster.png)](https://github.com/M11-Developer/M11-Automated/blob/v1.0.0/public/media/m11-automate-walkthrough-ar.mp4)

- [مشاهدة الفيديو داخل GitHub](https://github.com/M11-Developer/M11-Automated/blob/v1.0.0/public/media/m11-automate-walkthrough-ar.mp4)
- [تنزيل MP4 بدقة 1080p مع تعليق وترجمة عربية مدمجة](https://github.com/M11-Developer/M11-Automated/releases/download/v1.0.0/M11-Automate-Walkthrough-AR.mp4)
- [تنزيل ملف الترجمة VTT](https://github.com/M11-Developer/M11-Automated/releases/download/v1.0.0/M11-Automate-Captions-AR.vtt) · [تنزيل النص الكامل](https://github.com/M11-Developer/M11-Automated/releases/download/v1.0.0/M11-Automate-Transcript-AR.txt)

## تنزيل التطبيق

- **Windows x64 — مُثبّت:** `M11-Automate-1.0.0-x64-setup.exe`
- **Windows x64 — نسخة محمولة:** `M11-Automate-1.0.0-x64-portable.exe`
- **Linux x86_64 — Debian/Ubuntu:** `M11-Automate-1.0.0-amd64.deb`

لم يُضمّن AppImage في هذا الإصدار؛ يتوفر ملف Debian/Ubuntu للحزمة على Linux.

تظهر الملفات الفعلية وأحجامها ضمن أصول التنزيل، مع `SHA256SUMS.txt` للتحقق من سلامتها. حزم Windows غير موقّعة رقمياً؛ قد يعرض Windows SmartScreen تحذيراً قبل التشغيل. لا توجد حزمة macOS في هذا الإصدار.

## ما يتضمنه

- إصلاح مسارات ملفات renderer لتعمل من داخل حزمة Electron على Windows وLinux.
- نافذة تشخيص مفيدة عند فشل تحميل الواجهة أو توقف عملية renderer.
- فحص CI يشغّل حزمة Linux المعبأة ويتأكد من تركيب واجهة React فعلياً قبل النشر.
- 29 إجراءً أساسياً و29 قالباً قابلاً للتعديل.
- مُحرّر تدفقات، وجدولة محلية أثناء بقاء التطبيق مفتوحاً، وسجل تشغيل شفاف.
- معاينة قبل التغييرات الحساسة، وموافقة صريحة قبل أوامر النظام والكتابة الفعلية.
- أدوات التواصل تفتح مسودات فقط؛ لا ترسل الرسائل ولا تحفظها نيابةً عنك. ومساعد التسجيل يفتح الصفحات الرسمية لإكمالها يدوياً ولا يتجاوز التحقق.
- في المتصفح تعمل معاينة آمنة فقط؛ تنفيذ إجراءات الجهاز يتطلب تطبيق سطح المكتب.

استخدم نسخة المعاينة أولاً، وافحص كل مسار وإعداد قبل الموافقة على التنفيذ.
