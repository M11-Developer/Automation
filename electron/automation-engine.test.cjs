const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { runWorkflow } = require('./automation-engine.cjs');
const { buildWhatsAppDraftUrl, buildEmailDraftUrl, buildCalendarDraftUrl, getSignupUrl } = require('./communication-links.cjs');

function flow(actionId, config, extraSteps = []) {
  return {
    id: `test-${actionId}`,
    name: 'اختبار المحرك',
    steps: [{ id: 'step-1', actionId, config }, ...extraSteps],
  };
}
async function temporaryDirectory(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'm11-automate-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('system report runs in the local engine without requiring Electron UI globals', async () => {
  const result = await runWorkflow(flow('system.info', {}));
  assert.equal(result.status, 'success');
  assert.match(result.events[0].output, /النظام:/);
});

test('destructive operations require explicit boolean consent and dry-run does not modify files', async (t) => {
  const root = await temporaryDirectory(t);
  const source = path.join(root, 'report.txt');
  await fs.writeFile(source, 'hello');

  const config = { rootPath: root, find: 'report', replace: 'archive', prefix: '', suffix: '', extensions: 'txt', dryRun: false };
  const denied = await runWorkflow(flow('files.rename-pattern', config));
  assert.equal(denied.status, 'failed');
  assert.match(denied.summary, /تأكيد/);
  assert.equal(await fs.readFile(source, 'utf8'), 'hello');

  const preview = await runWorkflow(flow('files.rename-pattern', { ...config, dryRun: true }));
  assert.equal(preview.status, 'success');
  assert.match(preview.events[0].output, /معاينة/);
  assert.equal(await fs.readFile(source, 'utf8'), 'hello');

  const approved = await runWorkflow(flow('files.rename-pattern', config), { allowDestructive: true });
  assert.equal(approved.status, 'success');
  assert.equal(await fs.readFile(path.join(root, 'archive.txt'), 'utf8'), 'hello');
  await assert.rejects(fs.access(source));
});

test('CSV conversion handles quoted commas and escaped quotes, and never overwrites output', async (t) => {
  const root = await temporaryDirectory(t);
  const inputPath = path.join(root, 'input.csv');
  const outputPath = path.join(root, 'output.json');
  await fs.writeFile(inputPath, 'name,notes\r\nAlice,"Hello, ""world"""\r\n');
  const result = await runWorkflow(flow('data.csv-to-json', { inputPath, outputPath, delimiter: ',' }));
  assert.equal(result.status, 'success');
  assert.deepEqual(JSON.parse(await fs.readFile(outputPath, 'utf8')), [{ name: 'Alice', notes: 'Hello, "world"' }]);

  const again = await runWorkflow(flow('data.csv-to-json', { inputPath, outputPath, delimiter: ',' }));
  assert.equal(again.status, 'failed');
  assert.match(again.summary, /موجود مسبقاً/);
  assert.deepEqual(JSON.parse(await fs.readFile(outputPath, 'utf8')), [{ name: 'Alice', notes: 'Hello, "world"' }]);
});

test('copy-tree rejects a destination inside its source before writing', async (t) => {
  const root = await temporaryDirectory(t);
  await fs.writeFile(path.join(root, 'sample.txt'), 'safe');
  const result = await runWorkflow(flow('files.copy-tree', { sourcePath: root, targetPath: path.join(root, 'backup'), exclude: '', dryRun: true }));
  assert.equal(result.status, 'failed');
  assert.match(result.summary, /خارج مجلد المصدر/);
  await assert.rejects(fs.access(path.join(root, 'backup')));
});

test('nested empty-folder scan previews without deleting and cleans bottom-up only after approval', async (t) => {
  const root = await temporaryDirectory(t);
  const nested = path.join(root, 'parent', 'empty-child');
  const direct = path.join(root, 'direct-empty');
  await fs.mkdir(nested, { recursive: true });
  await fs.mkdir(direct);
  await fs.writeFile(path.join(root, 'keep.txt'), 'keep');

  const preview = await runWorkflow(flow('files.clean-empty', { rootPath: root, recursive: true, dryRun: true }));
  assert.equal(preview.status, 'success');
  assert.match(preview.events[0].output, /3/);
  await fs.access(nested);
  await fs.access(direct);

  const denied = await runWorkflow(flow('files.clean-empty', { rootPath: root, recursive: true, dryRun: false }));
  assert.equal(denied.status, 'failed');
  const cleaned = await runWorkflow(flow('files.clean-empty', { rootPath: root, recursive: true, dryRun: false }), { allowDestructive: true });
  assert.equal(cleaned.status, 'success');
  await assert.rejects(fs.access(path.join(root, 'parent')));
  await assert.rejects(fs.access(direct));
  assert.equal(await fs.readFile(path.join(root, 'keep.txt'), 'utf8'), 'keep');
  await fs.access(root);
});

test('project generator creates a runnable Python package layout and rejects path-like names', async (t) => {
  const root = await temporaryDirectory(t);
  const good = await runWorkflow(flow('files.create-project', { parentPath: root, projectName: 'Demo Project', kind: 'python' }));
  assert.equal(good.status, 'success');
  const project = path.join(root, 'Demo Project');
  assert.equal(await fs.readFile(path.join(project, 'src', 'demo_project', '__main__.py'), 'utf8'), 'print("Hello from Demo Project")\n');
  assert.match(await fs.readFile(path.join(project, 'README.md'), 'utf8'), /python -m demo_project/);
  const numeric = await runWorkflow(flow('files.create-project', { parentPath: root, projectName: '123 Python Project', kind: 'python' }));
  assert.equal(numeric.status, 'success');
  assert.match(await fs.readFile(path.join(root, '123 Python Project', 'README.md'), 'utf8'), /python -m project_123_python_project/);
  await fs.writeFile(path.join(project, 'keep.txt'), 'existing project data');
  const duplicate = await runWorkflow(flow('files.create-project', { parentPath: root, projectName: 'Demo Project', kind: 'basic' }));
  assert.equal(duplicate.status, 'failed');
  assert.equal(await fs.readFile(path.join(project, 'keep.txt'), 'utf8'), 'existing project data');

  const bad = await runWorkflow(flow('files.create-project', { parentPath: root, projectName: '../outside', kind: 'basic' }));
  assert.equal(bad.status, 'failed');
  await assert.rejects(fs.access(path.join(root, '..', 'outside')));
});

test('find-and-replace preview is read-only and real writes require consent', async (t) => {
  const root = await temporaryDirectory(t);
  const filePath = path.join(root, 'note.md');
  await fs.writeFile(filePath, 'old value; old value');
  const config = { rootPath: root, find: 'old', replace: 'new', extensions: 'md', recursive: true, dryRun: true };

  const preview = await runWorkflow(flow('files.find-replace', config));
  assert.equal(preview.status, 'success');
  assert.match(preview.events[0].output, /2|٢/);
  assert.equal(await fs.readFile(filePath, 'utf8'), 'old value; old value');

  const approved = await runWorkflow(flow('files.find-replace', { ...config, dryRun: false }), { allowDestructive: true });
  assert.equal(approved.status, 'success');
  assert.equal(await fs.readFile(filePath, 'utf8'), 'new value; new value');
});

test('workflow stops at the first failed step and reports completed step events', async (t) => {
  const root = await temporaryDirectory(t);
  const missing = path.join(root, 'missing.json');
  const result = await runWorkflow(flow('system.info', {}, [
    { id: 'step-2', actionId: 'data.json-validate', config: { inputPath: missing } },
    { id: 'step-3', actionId: 'system.info', config: {} },
  ]));
  assert.equal(result.status, 'failed');
  assert.equal(result.events.length, 2);
  assert.equal(result.events[0].status, 'success');
  assert.equal(result.events[1].status, 'failed');
});

test('HTTP actions reject credentials embedded in URLs without making a request', async () => {
  const result = await runWorkflow(flow('web.http-check', { url: 'https://user:secret@example.com', method: 'HEAD', timeoutSeconds: 1 }));
  assert.equal(result.status, 'failed');
  assert.match(result.summary, /بيانات دخول/);
});

test('malformed configs and overlong workflows fail before any step is executed', async () => {
  const malformed = await runWorkflow({ id: 'bad', name: 'bad', steps: [null] });
  assert.equal(malformed.status, 'failed');
  const oversized = await runWorkflow({ id: 'large', name: 'large', steps: Array.from({ length: 41 }, (_, index) => ({ id: String(index), actionId: 'system.info', config: {} })) });
  assert.equal(oversized.status, 'failed');
  assert.match(oversized.summary, /40/);
});

test('organizing by extension moves across the folder layout without overwriting collisions', async (t) => {
  const root = await temporaryDirectory(t);
  const source = path.join(root, 'Downloads');
  const target = path.join(root, 'Sorted');
  await fs.mkdir(source);
  await fs.mkdir(path.join(target, 'TXT'), { recursive: true });
  await fs.writeFile(path.join(source, 'notes.txt'), 'new notes');
  await fs.writeFile(path.join(target, 'TXT', 'notes.txt'), 'existing notes');

  const result = await runWorkflow(flow('files.organize', { sourcePath: source, targetPath: target, mode: 'move', extensions: 'txt', dryRun: false }), { allowDestructive: true });
  assert.equal(result.status, 'success');
  assert.equal(await fs.readFile(path.join(target, 'TXT', 'notes.txt'), 'utf8'), 'existing notes');
  assert.equal(await fs.readFile(path.join(target, 'TXT', 'notes (1).txt'), 'utf8'), 'new notes');
  await assert.rejects(fs.access(path.join(source, 'notes.txt')));
});

test('CSV exporter neutralizes spreadsheet formula prefixes in local filenames', async (t) => {
  const root = await temporaryDirectory(t);
  const source = path.join(root, 'source');
  const output = path.join(root, 'inventory.csv');
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, '=1+1.txt'), 'data');
  await fs.writeFile(path.join(source, '   =2+2.txt'), 'data');
  const result = await runWorkflow(flow('files.export-inventory', { rootPath: source, outputPath: output, recursive: true }));
  assert.equal(result.status, 'success');
  const csv = await fs.readFile(output, 'utf8');
  assert.match(csv, /'=1\+1\.txt/);
  assert.match(csv, /'   =2\+2\.txt/);
});

test('bulk rename rejects path separators in generated filenames', async (t) => {
  const root = await temporaryDirectory(t);
  const filePath = path.join(root, 'note.txt');
  await fs.writeFile(filePath, 'stay inside');
  const result = await runWorkflow(flow('files.rename-pattern', { rootPath: root, find: '', replace: '', prefix: '../escape-', suffix: '', extensions: 'txt', dryRun: true }));
  assert.equal(result.status, 'failed');
  assert.match(result.summary, /اسم الملف الناتج غير صالح/);
  assert.equal(await fs.readFile(filePath, 'utf8'), 'stay inside');
});


test('find-and-replace preserves POSIX file permissions and rejects oversized expansions without writing', async (t) => {
  const root = await temporaryDirectory(t);
  const filePath = path.join(root, 'note.txt');
  await fs.writeFile(filePath, 'old value');
  if (process.platform !== 'win32') await fs.chmod(filePath, 0o640);

  const updated = await runWorkflow(flow('files.find-replace', { rootPath: root, find: 'old', replace: 'new', extensions: 'txt', recursive: true, dryRun: false }), { allowDestructive: true });
  assert.equal(updated.status, 'success');
  assert.equal(await fs.readFile(filePath, 'utf8'), 'new value');
  if (process.platform !== 'win32') assert.equal((await fs.stat(filePath)).mode & 0o777, 0o640);

  await fs.writeFile(filePath, 'x'.repeat(500));
  const expansion = await runWorkflow(flow('files.find-replace', { rootPath: root, find: 'x', replace: 'y'.repeat(10000), extensions: 'txt', recursive: true, dryRun: false }), { allowDestructive: true });
  assert.equal(expansion.status, 'failed');
  assert.match(expansion.summary, /يتجاوز الحد الآمن/);
  assert.equal(await fs.readFile(filePath, 'utf8'), 'x'.repeat(500));
  assert.deepEqual((await fs.readdir(root)).filter((name) => name.startsWith('.m11-replace-')), []);
});

test('copy-tree resolves symlinked destinations before enforcing source containment', async (t) => {
  if (process.platform === 'win32') return t.skip('Symlink creation may require elevated privileges on Windows.');
  const root = await temporaryDirectory(t);
  const source = path.join(root, 'source');
  const alias = path.join(root, 'destination-alias');
  await fs.mkdir(path.join(source, 'nested'), { recursive: true });
  await fs.writeFile(path.join(source, 'file.txt'), 'safe');
  await fs.symlink(path.join(source, 'nested'), alias, 'dir');

  const result = await runWorkflow(flow('files.copy-tree', { sourcePath: source, targetPath: alias, exclude: '', dryRun: true }));
  assert.equal(result.status, 'failed');
  assert.match(result.summary, /وجهة النسخ خارج مجلد المصدر/);
  assert.deepEqual(await fs.readdir(path.join(source, 'nested')), []);
});

test('empty-folder cleanup rejects a symlink alias of the filesystem root', async (t) => {
  if (process.platform === 'win32') return t.skip('Symlink creation may require elevated privileges on Windows.');
  const root = await temporaryDirectory(t);
  const alias = path.join(root, 'system-root-alias');
  await fs.symlink(path.parse(root).root, alias, 'dir');

  const result = await runWorkflow(flow('files.clean-empty', { rootPath: alias, recursive: false, dryRun: false }), { allowDestructive: true });
  assert.equal(result.status, 'failed');
  assert.match(result.summary, /جذر النظام/);
  assert.equal((await fs.lstat(alias)).isSymbolicLink(), true);
});

test('text search caps stored matches even when a file contains many matching lines', async (t) => {
  const root = await temporaryDirectory(t);
  await fs.writeFile(path.join(root, 'many.txt'), `${'needle\n'.repeat(1000)}`);
  const result = await runWorkflow(flow('files.search-text', { rootPath: root, query: 'needle', extensions: 'txt', recursive: true }));
  assert.equal(result.status, 'success');
  assert.match(result.events[0].output, /بلغ البحث حد النتائج \((?:150|١٥٠) نتيجة\)/);
  assert.doesNotMatch(result.events[0].output, /أول 1000 نتيجة/);
});

test('copy-tree preserves empty directories while keeping existing files untouched', async (t) => {
  const root = await temporaryDirectory(t);
  const source = path.join(root, 'source');
  const target = path.join(root, 'backup');
  await fs.mkdir(path.join(source, 'empty', 'nested'), { recursive: true });
  await fs.writeFile(path.join(source, 'keep.txt'), 'new content');
  await fs.mkdir(target);
  await fs.writeFile(path.join(target, 'keep.txt'), 'original backup');

  const result = await runWorkflow(flow('files.copy-tree', { sourcePath: source, targetPath: target, exclude: '', dryRun: false }), { allowDestructive: true });
  assert.equal(result.status, 'success');
  assert.match(result.events[0].output, /تُرك ١ ملف موجود دون استبدال|تُرك 1 ملف موجود دون استبدال/);
  assert.equal(await fs.readFile(path.join(target, 'keep.txt'), 'utf8'), 'original backup');
  assert.deepEqual(await fs.readdir(path.join(target, 'empty', 'nested')), []);
});


test('HTTP downloads stream to an exclusive file and remove temporary data on size-limit failure', async (t) => {
  const root = await temporaryDirectory(t);
  const server = http.createServer((request, response) => {
    if (request.url === '/large') {
      response.write('x'.repeat(600 * 1024));
      response.end('y'.repeat(600 * 1024));
      return;
    }
    response.end('streamed file');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(resolve);
  }));
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const outputPath = path.join(root, 'download.bin');
  const config = { url: `${base}/small`, outputPath, maxMb: 1 };

  const downloaded = await runWorkflow(flow('web.download', config));
  assert.equal(downloaded.status, 'success');
  assert.equal(await fs.readFile(outputPath, 'utf8'), 'streamed file');
  const collision = await runWorkflow(flow('web.download', config));
  assert.equal(collision.status, 'failed');
  assert.match(collision.summary, /موجود مسبقاً/);
  assert.equal(await fs.readFile(outputPath, 'utf8'), 'streamed file');

  const oversized = await runWorkflow(flow('web.download', { ...config, url: `${base}/large`, outputPath: path.join(root, 'too-large.bin') }));
  assert.equal(oversized.status, 'failed');
  assert.match(oversized.summary, /أكبر من الحد/);
  await assert.rejects(fs.access(path.join(root, 'too-large.bin')));
  assert.deepEqual((await fs.readdir(root)).filter((name) => name.startsWith('.m11-download-')), []);
});
