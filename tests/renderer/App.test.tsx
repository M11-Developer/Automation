import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import App from '../../src/renderer/App';
import { getAction } from '../../src/shared/catalog';

describe('M11 Automate renderer', () => {
  it('makes browser-preview limits visible instead of implying local execution', () => {
    render(<App />);

    expect(screen.getByRole('heading', { level: 2, name: /كل مهمة متكررة/ })).toBeTruthy();
    expect(screen.getByText('معاينة المتصفح')).toBeTruthy();
    expect(screen.getByText('المتصفح يعرض معاينة فقط؛ لا يصل إلى ملفات الجهاز.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'معاينة كشف الملفات المكررة' })).toBeTruthy();
  });

  it('records a browser run as a preview and explains that no files were changed', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'معاينة كشف الملفات المكررة' }));

    const result = await screen.findByRole('dialog', { name: 'كشف الملفات المكررة' });
    expect(within(result).getByText('معاينة آمنة')).toBeTruthy();
    expect(within(result).getByText('هذه معاينة في المتصفح فقط؛ لم يتم تعديل أي ملف.')).toBeTruthy();
    expect(within(result).getByText('اكتملت المعاينة داخل المتصفح؛ لم تُنفّذ أي تغييرات على الجهاز.')).toBeTruthy();
  });

  it('requires confirmation before deleting a workflow and preserves it when cancelled', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /أتمتتي/ }));
    await user.click(screen.getAllByRole('button', { name: 'المزيد' })[0]);
    await user.click(screen.getByRole('button', { name: 'حذف' }));

    const confirmation = screen.getByRole('alertdialog', { name: 'حذف الأتمتة؟' });
    expect(within(confirmation).getByText(/لا يمكن التراجع/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'ترتيب مجلد التنزيلات' })).toBeTruthy();

    await user.click(within(confirmation).getByRole('button', { name: 'إلغاء' }));
    expect(screen.getByRole('heading', { name: 'ترتيب مجلد التنزيلات' })).toBeTruthy();
  });

  it('supports workflow visual customization and warns before discarding edits', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'أتمتة جديدة' }));
    const editor = screen.getByRole('dialog', { name: 'إنشاء أتمتة جديدة' });
    const closeButton = within(editor).getByRole('button', { name: 'إغلاق' });
    const saveButton = within(editor).getByRole('button', { name: 'حفظ الأتمتة' });
    const webIcon = within(editor).getByRole('button', { name: 'ويب' });
    const blueSwatch = within(editor).getByRole('button', { name: 'اختيار اللون #507592' });

    expect(document.activeElement).toBe(editor);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(document.activeElement).toBe(saveButton);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(closeButton);

    await user.click(webIcon);
    await user.click(blueSwatch);
    expect(webIcon.getAttribute('aria-pressed')).toBe('true');
    expect(blueSwatch.getAttribute('aria-pressed')).toBe('true');

    const name = within(editor).getByRole('textbox', { name: 'اسم الأتمتة' });
    await user.clear(name);
    await user.type(name, 'فحص الخدمات');
    await user.keyboard('{Escape}');

    const confirmation = await screen.findByRole('alertdialog', { name: 'تجاهل التغييرات؟' });
    expect(within(confirmation).getByText(/ستُفقد هذه التغييرات/)).toBeTruthy();
    await user.click(within(confirmation).getByRole('button', { name: 'إلغاء' }));
    expect(screen.getByRole('dialog', { name: 'إنشاء أتمتة جديدة' })).toBeTruthy();
  });

  it('opens the automation search from the Ctrl+K shortcut and focuses it', async () => {
    render(<App />);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });

    expect(await screen.findByRole('heading', { level: 2, name: 'الأتمتة الخاصة بك' })).toBeTruthy();
    const searchBoxes = screen.getAllByRole('textbox', { name: 'ابحث في الأتمتة' });
    await waitFor(() => expect(document.activeElement).toBe(searchBoxes[0]));
  });

  it('asks before scheduling and states that browser scheduling only records previews', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'الجدولة' }));
    const automation = screen.getByRole('combobox', { name: 'الأتمتة' });
    const firstEligible = automation.querySelectorAll('option')[1] as HTMLOptionElement;
    await user.selectOptions(automation, firstEligible.value);
    await user.click(screen.getByRole('button', { name: 'إضافة جدولة' }));

    const confirmation = screen.getByRole('alertdialog', { name: 'تأكيد إنشاء الجدولة' });
    expect(within(confirmation).getByText(/سيُسجّل موعد .* معاينةً/)).toBeTruthy();
    expect(within(confirmation).getByText(/لن يصل إلى ملفات الجهاز/)).toBeTruthy();
    await user.click(within(confirmation).getByRole('button', { name: 'إلغاء' }));
    expect(screen.getByText('لا توجد مواعيد بعد')).toBeTruthy();
  });

  it('describes messaging as drafts and account setup as manual', () => {
    const whatsapp = getAction('communication.whatsapp-draft');
    const email = getAction('communication.email-draft');
    const signup = getAction('accounts.open-signup');

    expect(whatsapp?.summary).toMatch(/الإرسال يدوي فقط/);
    expect(whatsapp?.fields.find((field) => field.key === 'message')?.help).toMatch(/لن يضغط التطبيق زر الإرسال/);
    expect(email?.summary).toMatch(/بنفسك/);
    expect(signup?.summary).toMatch(/لا ينشئ التطبيق حسابات أو يتجاوز التحقق/);
  });

  it('keeps WhatsApp message drafts out of recurring schedules', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'مكتبة القوالب' }));
    const templateHeading = screen.getByRole('heading', { name: 'مسودة رسالة WhatsApp' });
    const templateCard = templateHeading.closest('article');
    if (!templateCard) throw new Error('WhatsApp draft template card was not found.');
    await user.click(within(templateCard).getByRole('button', { name: 'استخدام القالب' }));
    const editor = screen.getByRole('dialog', { name: 'إنشاء أتمتة جديدة' });
    await user.type(within(editor).getByRole('textbox', { name: /رقم الهاتف الدولي/ }), '+201001234567');
    await user.type(within(editor).getByRole('textbox', { name: /نص الرسالة/ }), 'رسالة للمراجعة فقط');
    await user.click(within(editor).getByRole('button', { name: 'حفظ الأتمتة' }));

    await user.click(screen.getByRole('button', { name: 'الجدولة' }));
    const automation = screen.getByRole('combobox', { name: 'الأتمتة' }) as HTMLSelectElement;
    const options = Array.from(automation.options).map((option) => option.textContent || '');
    expect(options.some((label) => label.includes('مسودة رسالة WhatsApp'))).toBe(false);
  });

  it('provides an in-app Arabic walkthrough with playable video, captions, chapters, and downloads', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole('button', { name: 'شاهد فيديو الشرح' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'فيديو الشرح' }));
    expect(screen.getByRole('heading', { name: 'تعرّف على M11 Automate' })).toBeTruthy();

    const video = screen.getByLabelText('مشغل فيديو الشرح العربي') as HTMLVideoElement;
    expect(video.controls).toBe(true);
    expect(video.querySelector('source')?.getAttribute('src')).toBe('./media/m11-automate-walkthrough-ar.mp4');
    expect(screen.getByRole('link', { name: 'تنزيل الفيديو' }).getAttribute('download')).toBe('M11-Automate-Walkthrough-AR.mp4');
    expect(screen.getByRole('button', { name: 'صفحة الإصدار والتنزيلات' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /تنزيل الترجمة/ }).getAttribute('href')).toBe('./media/m11-automate-walkthrough-ar.vtt');
    expect(screen.getByRole('button', { name: /التشغيل والسجل والجدولة/ })).toBeTruthy();
  });
});
