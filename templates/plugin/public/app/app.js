// Every text the merchant reads, in both languages of the dashboard.
const TEXTS = {
  en: {
    intro: 'Your page inside the Vondera dashboard. Change it in public/app.',
    plan: 'Plan', active: 'Active', trial: 'Trial', none: 'No plan', expired: 'Expired',
    settings: 'Settings', greeting: 'Greeting', greetingHelp: 'An example of a setting your app saves for this store.',
    save: 'Save', saved: 'Saved', failed: 'Something went wrong. Try again.', reload: 'This page was open for a while. Reload it to continue.',
  },
  ar: {
    intro: 'صفحة تطبيقك داخل لوحة تحكم فونديرا. عدّلها من المجلد public/app في مشروعك.',
    plan: 'الباقة', active: 'نشطة', trial: 'تجربة مجانية', none: 'بدون باقة', expired: 'منتهية',
    settings: 'الإعدادات', greeting: 'رسالة الترحيب', greetingHelp: 'مثال على إعداد يحفظه تطبيقك لهذا المتجر.',
    save: 'حفظ', saved: 'تم الحفظ', failed: 'حدث خطأ. حاول مرة أخرى.', reload: 'الصفحة مفتوحة منذ فترة. أعد تحميلها للمتابعة.',
  },
};
const { Vondera } = window;
const $ = (id) => document.getElementById(id);
const t = (key) => TEXTS[Vondera.context.locale][key];
// Signed by Vondera for this store, good for about 15 minutes. Your server checks it on every call.
const session = new URLSearchParams(location.search).get('vondera_session') ?? '';

let plan;
function showTexts() {
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  if (plan !== undefined) $('plan').textContent = t(plan) ?? t('none');
}

async function callServer(options = {}) {
  const response = await fetch('/api/page', { ...options, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` } });
  if (!response.ok) throw new Error(t(response.status === 401 ? 'reload' : 'failed'));
  return response.json();
}

$('settings').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('save').setAttribute('aria-busy', 'true');
  try {
    await callServer({ method: 'PUT', body: JSON.stringify({ greeting: $('greeting').value }) });
    Vondera.toast(t('saved'), 'success');
  } catch (error) {
    Vondera.toast(error.message, 'error');
  } finally {
    $('save').removeAttribute('aria-busy');
  }
});

addEventListener('vondera:change', showTexts);
showTexts();
Vondera.autoResize();
try {
  const page = await callServer();
  plan = page.plan ?? 'none';
  $('greeting').value = page.greeting;
  $('greeting').disabled = $('save').disabled = false;
} catch (error) {
  $('problem').textContent = error.message;
  $('problem').hidden = false;
  plan = 'none';
}
showTexts();
