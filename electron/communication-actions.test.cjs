const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { runWorkflow } = require('./automation-engine.cjs');

function flow(actionId, config) {
  return { id: `test-${actionId}`, name: 'اختبار الإجراء', steps: [{ id: 'step-1', actionId, config }] };
}

async function temporaryDirectory(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'm11-communication-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('WhatsApp drafts normalize an international phone and never send or log the message', async () => {
  const opened = [];
  const message = 'رسالة لا يجب أن تظهر في سجل التشغيل';
  const result = await runWorkflow(flow('communication.whatsapp-draft', {
    phone: '+20 (100) 123-4567', message,
  }), { openExternal: async (url) => opened.push(url) });

  assert.equal(result.status, 'success');
  assert.equal(opened.length, 1);
  const url = new URL(opened[0]);
  assert.equal(url.origin, 'https://wa.me');
  assert.equal(url.pathname, '/201001234567');
  assert.equal(url.searchParams.get('text'), message);
  assert.match(result.events[0].output, /لم تُرسل الرسالة/);
  assert.doesNotMatch(JSON.stringify(result), /رسالة لا يجب أن تظهر/);

  const invalid = await runWorkflow(flow('communication.whatsapp-draft', {
    phone: '01001234567', message: 'رسالة',
  }), { openExternal: async (url) => opened.push(url) });
  assert.equal(invalid.status, 'failed');
  assert.match(invalid.summary, /بصيغة دولية/);
  assert.equal(opened.length, 1);
});

test('email actions open Gmail and Outlook compose drafts without transmitting them from the engine', async () => {
  const opened = [];
  for (const provider of ['gmail', 'outlook']) {
    const result = await runWorkflow(flow('communication.email-draft', {
      provider, to: 'person@example.com', subject: 'موعد المراجعة', body: 'مرحباً، هذا نص تجريبي.',
    }), { openExternal: async (url) => opened.push(url) });
    assert.equal(result.status, 'success');
    assert.match(result.events[0].output, /لم يُرسل التطبيق بريداً/);
  }

  const gmail = new URL(opened[0]);
  assert.equal(gmail.origin, 'https://mail.google.com');
  assert.equal(gmail.searchParams.get('view'), 'cm');
  assert.equal(gmail.searchParams.get('to'), 'person@example.com');
  assert.equal(gmail.searchParams.get('su'), 'موعد المراجعة');
  assert.equal(gmail.searchParams.get('body'), 'مرحباً، هذا نص تجريبي.');

  const outlook = new URL(opened[1]);
  assert.equal(outlook.origin, 'https://outlook.live.com');
  assert.equal(outlook.searchParams.get('to'), 'person@example.com');
  assert.equal(outlook.searchParams.get('subject'), 'موعد المراجعة');
  assert.equal(outlook.searchParams.get('body'), 'مرحباً، هذا نص تجريبي.');

  const invalid = await runWorkflow(flow('communication.email-draft', {
    provider: 'gmail', to: 'not an email', subject: 'تجربة', body: '',
  }), { openExternal: async (url) => opened.push(url) });
  assert.equal(invalid.status, 'failed');
  assert.equal(opened.length, 2);
});

test('account, WhatsApp and calendar helpers only open allowlisted official pages and editable drafts', async () => {
  const opened = [];
  const openExternal = async (url) => opened.push(url);
  const whatsapp = await runWorkflow(flow('communication.open-whatsapp', {}), { openExternal });
  assert.equal(whatsapp.status, 'success');
  assert.equal(new URL(opened[0]).href, 'https://web.whatsapp.com/');

  const signup = await runWorkflow(flow('accounts.open-signup', { provider: 'proton' }), { openExternal });
  assert.equal(signup.status, 'success');
  assert.equal(new URL(opened[1]).href, 'https://account.proton.me/signup');
  assert.match(signup.events[0].output, /لا ينشئ التطبيق حساباً/);

  const calendar = await runWorkflow(flow('communication.calendar-draft', {
    title: 'مراجعة المشروع', details: 'نناقش خطة الأسبوع', location: 'https://meet.example.test/room',
  }), { openExternal });
  assert.equal(calendar.status, 'success');
  const calendarUrl = new URL(opened[2]);
  assert.equal(calendarUrl.origin, 'https://calendar.google.com');
  assert.equal(calendarUrl.searchParams.get('text'), 'مراجعة المشروع');
  assert.equal(calendarUrl.searchParams.get('details'), 'نناقش خطة الأسبوع');
  assert.equal(calendarUrl.searchParams.get('location'), 'https://meet.example.test/room');
  assert.match(calendar.events[0].output, /لم يُحفظ الموعد/);

  const invalidProvider = await runWorkflow(flow('accounts.open-signup', { provider: '__proto__' }), { openExternal });
  assert.equal(invalidProvider.status, 'failed');
  assert.equal(opened.length, 3);
});

test('JSON-to-CSV writes a new formula-safe CSV and preserves existing output', async (t) => {
  const root = await temporaryDirectory(t);
  const inputPath = path.join(root, 'records.json');
  const outputPath = path.join(root, 'records.csv');
  await fs.writeFile(inputPath, JSON.stringify([
    { name: '=HYPERLINK("https://bad.test")', notes: 'a, "quoted"' },
    { notes: 'second row', count: 2 },
  ]));

  const result = await runWorkflow(flow('data.json-to-csv', { inputPath, outputPath }));
  assert.equal(result.status, 'success');
  assert.match(result.events[0].output, /2|٢/);
  const csv = await fs.readFile(outputPath, 'utf8');
  assert.ok(csv.startsWith('\uFEFFname,notes,count\r\n'));
  assert.match(csv, /"'=HYPERLINK\(""https:\/\/bad\.test""\)"/);
  assert.match(csv, /"a, ""quoted"""/);

  const collision = await runWorkflow(flow('data.json-to-csv', { inputPath, outputPath }));
  assert.equal(collision.status, 'failed');
  assert.match(collision.summary, /موجود مسبقاً/);
  assert.equal(await fs.readFile(outputPath, 'utf8'), csv);
});

test('note creation writes only new files and refuses to overwrite', async (t) => {
  const root = await temporaryDirectory(t);
  const outputPath = path.join(root, 'note.md');
  const content = '# تذكير\nنص تجريبي';
  const result = await runWorkflow(flow('files.create-note', { outputPath, content }));
  assert.equal(result.status, 'success');
  assert.equal(await fs.readFile(outputPath, 'utf8'), content);

  const second = await runWorkflow(flow('files.create-note', { outputPath, content: 'بديل' }));
  assert.equal(second.status, 'failed');
  assert.match(second.summary, /موجود مسبقاً/);
  assert.equal(await fs.readFile(outputPath, 'utf8'), content);
});
