const WHATSAPP_WEB_URL = 'https://web.whatsapp.com/';

const SIGNUP_URLS = Object.freeze({
  google: 'https://accounts.google.com/signup',
  microsoft: 'https://signup.live.com/',
  proton: 'https://account.proton.me/signup',
  tuta: 'https://app.tuta.com/signup',
});

const EMAIL_COMPOSE_URLS = Object.freeze({
  gmail: 'https://mail.google.com/mail/',
  outlook: 'https://outlook.live.com/mail/0/deeplink/compose',
});

function textValue(value, label, maxLength, { required = false } = {}) {
  const text = value == null ? '' : String(value);
  if (required && !text.trim()) throw new Error(`الحقل «${label}» مطلوب.`);
  if (text.length > maxLength) throw new Error(`الحقل «${label}» يتجاوز الحد (${maxLength} حرفاً).`);
  return text.trim();
}

function checkedUrl(url, label) {
  const value = url.toString();
  if (value.length > 8000) throw new Error(`رابط ${label} طويل جداً؛ اختصر النص قبل المتابعة.`);
  return value;
}

function buildWhatsAppDraftUrl(config = {}) {
  const rawPhone = textValue(config.phone, 'رقم الهاتف', 40, { required: true });
  const phone = rawPhone.replace(/[\s()+.-]/g, '');
  if (!/^[1-9]\d{7,14}$/.test(phone)) {
    throw new Error('أدخل رقم الهاتف بصيغة دولية مع رمز الدولة، من دون أصفار بادئة أو امتداد.');
  }
  const message = textValue(config.message, 'نص الرسالة', 2000, { required: true });
  const url = new URL(`https://wa.me/${phone}`);
  url.searchParams.set('text', message);
  return checkedUrl(url, 'WhatsApp');
}

function validateEmailAddress(value) {
  const email = textValue(value, 'عنوان البريد', 254);
  if (!email) return '';
  const pattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
  if (!pattern.test(email)) throw new Error('أدخل عنوان بريد إلكتروني واحداً صالحاً.');
  return email;
}

function buildEmailDraftUrl(config = {}) {
  const provider = textValue(config.provider, 'مزود البريد', 20, { required: true });
  if (!Object.hasOwn(EMAIL_COMPOSE_URLS, provider)) throw new Error('مزود البريد غير مدعوم؛ اختر Gmail أو Outlook.');
  const base = EMAIL_COMPOSE_URLS[provider];
  const to = validateEmailAddress(config.to);
  const subject = textValue(config.subject, 'الموضوع', 200);
  const body = textValue(config.body, 'نص الرسالة', 4000);
  if (!to && !subject && !body) throw new Error('أضف مستلماً أو موضوعاً أو نصاً للمسودة قبل فتحها.');

  const url = new URL(base);
  if (provider === 'gmail') {
    url.searchParams.set('view', 'cm');
    url.searchParams.set('fs', '1');
    if (to) url.searchParams.set('to', to);
    if (subject) url.searchParams.set('su', subject);
    if (body) url.searchParams.set('body', body);
  } else {
    if (to) url.searchParams.set('to', to);
    if (subject) url.searchParams.set('subject', subject);
    if (body) url.searchParams.set('body', body);
  }
  return checkedUrl(url, 'البريد الإلكتروني');
}

function buildCalendarDraftUrl(config = {}) {
  const title = textValue(config.title, 'عنوان الموعد', 150, { required: true });
  const details = textValue(config.details, 'التفاصيل', 3000);
  const location = textValue(config.location, 'المكان', 250);
  const url = new URL('https://calendar.google.com/calendar/u/0/r/eventedit');
  url.searchParams.set('text', title);
  if (details) url.searchParams.set('details', details);
  if (location) url.searchParams.set('location', location);
  return checkedUrl(url, 'التقويم');
}

function getSignupUrl(provider) {
  const key = textValue(provider, 'مزود البريد', 20, { required: true });
  if (!Object.hasOwn(SIGNUP_URLS, key)) {
    throw new Error('مزود التسجيل غير مدعوم؛ اختر Google أو Microsoft أو Proton أو Tuta.');
  }
  return SIGNUP_URLS[key];
}

module.exports = {
  WHATSAPP_WEB_URL,
  buildWhatsAppDraftUrl,
  buildEmailDraftUrl,
  buildCalendarDraftUrl,
  getSignupUrl,
};
