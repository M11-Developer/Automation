const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { createReadStream, createWriteStream, constants: fsConstants } = require('node:fs');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { execFile, exec } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);
const RUN_LIMIT = 40;
const FILE_LIMIT = 5000;
const DIRECTORY_LIMIT = 10000;
const REPLACE_SCAN_BYTE_LIMIT = 50 * 1024 * 1024;
const REPLACE_OUTPUT_FILE_LIMIT = 4 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.mdx', '.csv', '.json', '.js', '.jsx', '.ts', '.tsx', '.html', '.css', '.scss', '.py', '.rb', '.go', '.rs', '.java', '.c', '.cpp', '.h', '.sh', '.yml', '.yaml', '.toml', '.xml', '.sql', '.log', '.env.example']);
const SKIP_DIRECTORIES = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.next', 'dist', 'build', '.cache']);
const DESTRUCTIVE_ACTIONS = new Set(['files.organize', 'files.rename-pattern', 'files.clean-empty', 'files.find-replace', 'files.copy-tree']);
const {
  WHATSAPP_WEB_URL, buildWhatsAppDraftUrl, buildEmailDraftUrl, buildCalendarDraftUrl, getSignupUrl,
} = require('./communication-links.cjs');

function makeId(prefix = 'id') { return `${prefix}-${crypto.randomUUID()}`; }
function toBool(value) { return value === true || value === 'true'; }
function toText(value, fallback = '') { return value == null ? fallback : String(value); }
function expandPath(input) {
  const raw = toText(input).trim();
  if (!raw) throw new Error('أدخل مساراً صالحاً.');
  const home = os.homedir();
  const expanded = raw
    .replace(/^~(?=$|[\\/])/, home)
    .replace(/\$HOME(?=$|[\\/])|%USERPROFILE%/gi, home);
  return path.resolve(expanded);
}
function assertNotFilesystemRoot(target, label = 'المسار') {
  const resolved = path.resolve(target);
  const root = path.parse(resolved).root;
  if (resolved === root) throw new Error(`رفض آمن: لا يمكن تنفيذ العملية على جذر النظام (${label}).`);
  return resolved;
}
function csvCell(value) {
  const raw = String(value ?? '');
  const text = /^[\s\uFEFF]*[=+@-]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function parseExtensions(value) {
  return toText(value).split(',').map((item) => item.trim().toLowerCase()).filter(Boolean).map((item) => item.startsWith('.') ? item : `.${item}`);
}
function isTextFile(filePath, extensions) {
  const ext = path.extname(filePath).toLowerCase();
  return extensions.length ? extensions.includes(ext) : TEXT_EXTENSIONS.has(ext);
}
async function assertDirectory(target, label = 'المجلد') {
  let stat;
  try { stat = await fs.stat(target); } catch { throw new Error(`${label} غير موجود: ${target}`); }
  if (!stat.isDirectory()) throw new Error(`${label} ليس مجلداً: ${target}`);
}
async function readFileLimited(filePath, maxBytes) {
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0);
  const handle = await fs.open(filePath, flags);
  try {
    const stat = await handle.stat();
    if (stat.size > maxBytes) return { stat, bytes: null };
    const buffer = Buffer.alloc(maxBytes + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > maxBytes) return { stat, bytes: null };
    return { stat, bytes: buffer.subarray(0, offset) };
  } finally { await handle.close(); }
}
async function canonicalDirectory(input, label = 'المجلد') {
  const target = expandPath(input);
  await assertDirectory(target, label);
  return path.resolve(await fs.realpath(target));
}
async function canonicalPathWithRealParent(input) {
  let current = path.resolve(input);
  const tail = [];
  while (true) {
    try { return path.resolve(await fs.realpath(current), ...tail.reverse()); }
    catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      tail.push(path.basename(current));
      current = parent;
    }
  }
}
async function walkTree(root, recursive = true, extraSkip = new Set()) {
  const files = [];
  const directories = [];
  const queue = [root];
  let cursor = 0;
  let discoveredDirectories = 1;
  let truncated = false;
  while (cursor < queue.length && files.length < FILE_LIMIT) {
    const current = queue[cursor++];
    let directory;
    try { directory = await fs.opendir(current); }
    catch (error) {
      if (['EACCES', 'EPERM'].includes(error.code)) { truncated = true; continue; }
      throw error;
    }
    try {
      for await (const entry of directory) {
        const absolute = path.join(current, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (!recursive || SKIP_DIRECTORIES.has(entry.name) || extraSkip.has(entry.name)) continue;
          if (discoveredDirectories >= DIRECTORY_LIMIT) { truncated = true; continue; }
          discoveredDirectories += 1;
          directories.push(absolute);
          queue.push(absolute);
        } else if (entry.isFile()) {
          files.push(absolute);
          if (files.length >= FILE_LIMIT) { truncated = true; break; }
        }
      }
    } catch (error) {
      if (!['EACCES', 'EPERM'].includes(error.code)) throw error;
      truncated = true;
    }
  }
  if (cursor < queue.length) truncated = true;
  return { files, directories, truncated };
}
async function walkFiles(root, recursive = true, extraSkip = new Set()) {
  const { files, truncated } = await walkTree(root, recursive, extraSkip);
  return { files, truncated };
}
async function topLevelFiles(root, extensionFilter = []) {
  const files = [];
  let truncated = false;
  const directory = await fs.opendir(root);
  for await (const entry of directory) {
    if (!entry.isFile()) continue;
    const file = path.join(root, entry.name);
    if (extensionFilter.length && !extensionFilter.includes(path.extname(file).toLowerCase())) continue;
    if (files.length >= FILE_LIMIT) { truncated = true; break; }
    files.push(file);
  }
  return { files, truncated };
}

async function publishNewFile(temporary, target) {
  try { await fs.link(temporary, target); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error(`الملف موجود مسبقاً ولم يتم استبداله: ${target}`);
    if (!['EPERM', 'EOPNOTSUPP', 'ENOTSUP', 'EMLINK'].includes(error.code)) throw error;
    try { await fs.copyFile(temporary, target, fsConstants.COPYFILE_EXCL); }
    catch (copyError) {
      if (copyError.code === 'EEXIST') throw new Error(`الملف موجود مسبقاً ولم يتم استبداله: ${target}`);
      throw copyError;
    }
  }
}
async function writeNewFile(target, content) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temporary = path.join(path.dirname(target), `.m11-output-${crypto.randomUUID()}.tmp`);
  let handle;
  let created = false;
  try {
    handle = await fs.open(temporary, 'wx', 0o666);
    created = true;
    await handle.writeFile(content);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await publishNewFile(temporary, target);
  } finally {
    if (handle) await handle.close().catch(() => undefined);
    if (created) await fs.unlink(temporary).catch(() => undefined);
  }
}
async function writeNewFileFromStream(target, source, maxBytes) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temporary = path.join(path.dirname(target), `.m11-download-${crypto.randomUUID()}.tmp`);
  let total = 0;
  let created = false;
  try {
    const output = createWriteStream(temporary, { flags: 'wx', mode: 0o666 });
    await new Promise((resolve, reject) => {
      output.once('open', () => { created = true; resolve(); });
      output.once('error', reject);
    });
    const limiter = new Transform({
      transform(chunk, _encoding, callback) {
        total += chunk.length;
        if (total > maxBytes) callback(new Error(`حجم الملف أكبر من الحد المحدد (${humanBytes(maxBytes)}).`));
        else callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(source), limiter, output);
    const handle = await fs.open(temporary, 'r+');
    try { await handle.sync(); } finally { await handle.close(); }
    await publishNewFile(temporary, target);
    return total;
  } finally { if (created) await fs.unlink(temporary).catch(() => undefined); }
}

async function removeEmptyDirectoryTree(root) {
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) if (entry.isDirectory() && !entry.isSymbolicLink()) await removeEmptyDirectoryTree(path.join(root, entry.name));
  try { if ((await fs.readdir(root)).length === 0) await fs.rmdir(root); } catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST', 'EPERM'].includes(error.code)) throw error; }
}
function countOccurrences(source, search) {
  let count = 0;
  let cursor = 0;
  while ((cursor = source.indexOf(search, cursor)) !== -1) { count += 1; cursor += search.length; }
  return count;
}
async function stageFileWrite(target, content, mode) {
  const temporary = path.join(path.dirname(target), `.m11-replace-${crypto.randomUUID()}.tmp`);
  let handle;
  let created = false;
  try {
    handle = await fs.open(temporary, 'wx', mode & 0o777);
    created = true;
    await handle.writeFile(content);
    await handle.chmod(mode & 0o777);
    await handle.sync();
    await handle.close();
    handle = undefined;
    return temporary;
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    if (created) await fs.unlink(temporary).catch(() => undefined);
    throw error;
  }
}
async function commitTextReplacements(updates) {
  const staged = [];
  const keepBackups = new Set();
  try {
    for (const update of updates) {
      const nextTemporary = await stageFileWrite(update.file, update.next, update.mode);
      try {
        const backupTemporary = await stageFileWrite(update.file, update.originalBytes, update.mode);
        staged.push({ ...update, nextTemporary, backupTemporary });
      } catch (error) {
        await fs.unlink(nextTemporary).catch(() => undefined);
        throw error;
      }
    }
    for (const item of staged) {
      const current = await fs.readFile(item.file);
      if (!current.equals(item.originalBytes)) throw new Error(`تغير الملف أثناء المعاينة، أُوقف التعديل لحمايته: ${item.file}`);
    }
    const committed = [];
    try {
      for (const item of staged) {
        await fs.rename(item.nextTemporary, item.file);
        item.nextTemporary = '';
        committed.push(item);
      }
    } catch (error) {
      const rollbackErrors = [];
      for (const item of committed.reverse()) {
        try {
          await fs.rename(item.backupTemporary, item.file);
          item.backupTemporary = '';
        } catch (rollbackError) {
          keepBackups.add(item.backupTemporary);
          rollbackErrors.push(`${item.file} (نسخة الاستعادة: ${item.backupTemporary}; ${rollbackError.message})`);
        }
      }
      const rollbackMessage = rollbackErrors.length ? ` تعذر استعادة: ${rollbackErrors.join('؛ ')}` : ' أُعيدت الملفات التي سبق تحديثها إلى محتواها الأصلي.';
      throw new Error(`تعذر إتمام التعديل الذري: ${error.message}.${rollbackMessage}`);
    }
  } finally {
    for (const item of staged) {
      if (item.nextTemporary) await fs.unlink(item.nextTemporary).catch(() => undefined);
      if (item.backupTemporary && !keepBackups.has(item.backupTemporary)) await fs.unlink(item.backupTemporary).catch(() => undefined);
    }
  }
}
function formatCount(n) { return new Intl.NumberFormat('ar-EG').format(n); }
function requireValue(config, key, label) {
  const value = toText(config[key]).trim();
  if (!value) throw new Error(`الحقل «${label}» مطلوب.`);
  return value;
}
function needsConfirmation(workflow) {
  const steps = Array.isArray(workflow?.steps) ? workflow.steps : [];
  return steps.some((step) => {
    if (!step || typeof step !== 'object') return false;
    const config = step.config && typeof step.config === 'object' ? step.config : {};
    if (step.actionId === 'dev.run-command') return true;
    return DESTRUCTIVE_ACTIONS.has(step.actionId) && !toBool(config.dryRun);
  });
}

function parseCsv(source, delimiter = ',') {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(cell); cell = ''; }
    else if (char === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += char;
  }
  if (quoted) throw new Error('CSV غير صالح: علامة اقتباس غير مغلقة.');
  if (cell.length || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows.filter((item) => item.some((value) => value !== ''));
}
async function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  return hash.digest('hex');
}
async function uniquePath(directory, fileName) {
  const parsed = path.parse(fileName);
  let candidate = path.join(directory, fileName);
  let index = 1;
  while (true) {
    try { await fs.access(candidate); candidate = path.join(directory, `${parsed.name} (${index})${parsed.ext}`); index += 1; }
    catch (error) { if (error.code === 'ENOENT') return candidate; throw error; }
  }
}
function isSameOrInside(parent, candidate) {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}
async function moveWithoutOverwrite(source, destination) {
  try {
    await fs.link(source, destination);
    await fs.unlink(source);
  } catch (error) {
    if (error.code === 'EEXIST') throw error;
    if (!['EXDEV', 'EPERM', 'EOPNOTSUPP', 'ENOTSUP', 'EMLINK'].includes(error.code)) throw error;
    await fs.copyFile(source, destination, fsConstants.COPYFILE_EXCL);
    await fs.unlink(source);
  }
}
function validateHttpUrl(value) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error('الرابط غير صالح.'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('المسموح به فقط روابط HTTP أو HTTPS.');
  if (parsed.username || parsed.password) throw new Error('لا تضع بيانات دخول داخل الرابط.');
  return parsed;
}
function humanBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size.toFixed(size >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}
async function runGit(args, cwd) {
      const { stdout, stderr } = await execFileAsync('git', args, { cwd, timeout: 20000, maxBuffer: 1024 * 1024, windowsHide: true });
  return (stdout || stderr || '(لا توجد تغييرات)').trim() || '(لا توجد تغييرات)';
}

async function executeAction(actionId, config, allowDestructive, openExternal) {
  switch (actionId) {
    case 'files.organize': {
      const source = assertNotFilesystemRoot(await canonicalDirectory(requireValue(config, 'sourcePath', 'مجلد المصدر'), 'مجلد المصدر'));
      const target = config.targetPath ? assertNotFilesystemRoot(await canonicalPathWithRealParent(expandPath(config.targetPath)), 'وجهة التنظيم') : source;
      const allowed = parseExtensions(config.extensions);
      const { files, truncated } = await topLevelFiles(source, allowed);
      const dry = toBool(config.dryRun);
      const mode = config.mode === 'move' ? 'move' : 'copy';
      if (mode === 'move' && !dry && !allowDestructive) throw new Error('نقل الملفات يحتاج إلى تأكيد صريح.');
      if (dry) return `معاينة: ${formatCount(files.length)} ملفاً سيتم ${mode === 'move' ? 'نقله' : 'نسخه'} إلى مجلدات الامتداد داخل ${target}. لم يتغير شيء.${truncated ? ' تم بلوغ حد 5000 ملف.' : ''}`;
      let completed = 0;
      for (const file of files) {
        const ext = path.extname(file).toLowerCase();
        const folder = ext ? ext.slice(1).toUpperCase() : 'بدون امتداد';
        const destinationDir = path.join(target, folder);
        await fs.mkdir(destinationDir, { recursive: true });
        const destination = await uniquePath(destinationDir, path.basename(file));
        if (mode === 'move') await moveWithoutOverwrite(file, destination);
        else await fs.copyFile(file, destination, fsConstants.COPYFILE_EXCL);
        completed += 1;
      }
      return `اكتمل ${mode === 'move' ? 'نقل' : 'نسخ'} ${formatCount(completed)} ملفاً. لم يتم استبدال أي ملف موجود.${truncated ? ' تم بلوغ حد 5000 ملف.' : ''}`;
    }
    case 'files.rename-pattern': {
      const root = assertNotFilesystemRoot(await canonicalDirectory(requireValue(config, 'rootPath', 'المجلد')));
      const allowed = parseExtensions(config.extensions);
      const { files, truncated } = await topLevelFiles(root, allowed);
      const changes = files.map((file) => {
        const parsed = path.parse(file);
        const find = toText(config.find);
        const newBase = find ? parsed.name.split(find).join(toText(config.replace)) : parsed.name;
        const next = `${toText(config.prefix)}${newBase}${toText(config.suffix)}${parsed.ext}`;
        if (!next || next === '.' || next === '..' || next.includes('/') || next.includes('\\') || next.includes('\0') || path.basename(next) !== next) throw new Error('اسم الملف الناتج غير صالح؛ لا يُسمح بفواصل مسارات أو انتقال خارج المجلد.');
        return { from: file, to: path.join(root, next) };
      }).filter((item) => item.from !== item.to);
      if (toBool(config.dryRun)) return `معاينة: ${formatCount(changes.length)} اسم ملف سيتغير. مثال: ${changes.slice(0, 4).map((item) => `${path.basename(item.from)} ← ${path.basename(item.to)}`).join(' · ') || 'لا تغييرات'}.${truncated ? ' تم بلوغ حد 5000 ملف.' : ''}`;
      if (!allowDestructive) throw new Error('إعادة التسمية تحتاج إلى تأكيد صريح.');
      const keyOf = (value) => ['win32', 'darwin'].includes(process.platform) ? path.basename(value).toLocaleLowerCase() : path.basename(value);
      const sourceKeys = new Set(changes.map((item) => keyOf(item.from)));
      const targetKeys = new Set();
      for (const item of changes) {
        const key = keyOf(item.to);
        if (targetKeys.has(key)) throw new Error(`تؤدي الإعدادات إلى أسماء متطابقة: ${path.basename(item.to)}`);
        targetKeys.add(key);
        try {
          await fs.access(item.to);
          if (!sourceKeys.has(key)) throw new Error(`اسم الوجهة موجود مسبقاً: ${path.basename(item.to)}`);
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      const staged = [];
      try {
        for (const item of changes) {
          const temporary = path.join(root, `.m11-rename-${crypto.randomUUID()}.tmp`);
          await fs.rename(item.from, temporary);
          staged.push({ ...item, temporary });
        }
      } catch (error) {
        for (const item of staged.reverse()) await fs.rename(item.temporary, item.from).catch(() => undefined);
        throw error;
      }
      const created = [];
      try {
        for (const item of staged) {
          await fs.copyFile(item.temporary, item.to, fsConstants.COPYFILE_EXCL);
          created.push(item);
        }
      } catch (error) {
        for (const item of created.reverse()) await fs.unlink(item.to).catch(() => undefined);
        for (const item of staged.reverse()) await fs.rename(item.temporary, item.from).catch(() => undefined);
        throw error;
      }
      for (const item of staged) await fs.unlink(item.temporary);
      return `تمت إعادة تسمية ${formatCount(staged.length)} ملفاً.${truncated ? ' تم بلوغ حد 5000 ملف.' : ''}`;
    }
    case 'files.find-duplicates': {
      const root = await canonicalDirectory(requireValue(config, 'rootPath', 'المجلد'));
      const { files, truncated } = await walkFiles(root, toBool(config.recursive));
      const bySize = new Map();
      for (const file of files) {
        const stat = await fs.stat(file);
        if (!bySize.has(stat.size)) bySize.set(stat.size, []);
        bySize.get(stat.size).push(file);
      }
      const groups = [];
      for (const [size, sameSize] of bySize) {
        if (sameSize.length < 2) continue;
        const byHash = new Map();
        for (const file of sameSize) {
          const hash = await hashFile(file);
          if (!byHash.has(hash)) byHash.set(hash, []);
          byHash.get(hash).push(file);
        }
        for (const [hash, matches] of byHash) if (matches.length > 1) groups.push({ size, hash, matches });
      }
      const preview = groups.slice(0, 8).map((group) => `• ${humanBytes(group.size)} · ${group.matches.length} نسخة\n  ${group.matches.slice(0, 3).join('\n  ')}`).join('\n');
      return `${groups.length ? `عُثر على ${formatCount(groups.length)} مجموعة مكررة:\n${preview}` : `لم يتم العثور على نسخ مكررة ضمن ${formatCount(files.length)} ملف.`}${truncated ? '\nتعذر فحص بعض المجلدات أو تم بلوغ حد الفحص (5000 ملف/10000 مجلد).' : ''}\nلم يتم حذف أي ملف.`;
    }
    case 'files.search-text': {
      const root = await canonicalDirectory(requireValue(config, 'rootPath', 'مجلد البحث'));
      const query = requireValue(config, 'query', 'النص المطلوب');
      const extensions = parseExtensions(config.extensions);
      const { files, truncated } = await walkFiles(root, toBool(config.recursive));
      const matches = [];
      for (const file of files) {
        if (!isTextFile(file, extensions)) continue;
        try {
          const { bytes } = await readFileLimited(file, 2 * 1024 * 1024);
          if (!bytes) continue;
          const content = bytes.toString('utf8');
          const loweredQuery = query.toLocaleLowerCase();
          let lineStart = 0;
          let lineNumber = 1;
          while (lineStart <= content.length && matches.length < 150) {
            const newline = content.indexOf('\n', lineStart);
            const rawLine = newline === -1 ? content.slice(lineStart) : content.slice(lineStart, newline);
            const line = rawLine.replace(/\r$/, '');
            if (line.toLocaleLowerCase().includes(loweredQuery)) matches.push(`${file}:${lineNumber}: ${line.trim().slice(0, 180)}`);
            if (newline === -1) break;
            lineStart = newline + 1;
            lineNumber += 1;
          }
        } catch (error) { if (!['EACCES', 'EPERM', 'EISDIR'].includes(error.code)) throw error; }
        if (matches.length >= 150) break;
      }
      const displayedMatches = matches.slice(0, 35);
      const matchSummary = matches.length >= 150
        ? `بلغ البحث حد النتائج (${formatCount(matches.length)} نتيجة). المعروض أول ${formatCount(displayedMatches.length)}:`
        : `عُثر على ${formatCount(matches.length)} نتيجة. المعروض أول ${formatCount(displayedMatches.length)}:`;
      return `${matches.length ? `${matchSummary}\n${displayedMatches.join('\n')}` : `لا توجد نتائج للنص «${query}».`}${truncated ? '\nتعذر فحص بعض المجلدات أو تم بلوغ حد الفحص (5000 ملف/10000 مجلد).' : ''}`;
    }
    case 'files.copy-tree': {
      const source = assertNotFilesystemRoot(await canonicalDirectory(requireValue(config, 'sourcePath', 'مجلد المصدر'), 'مجلد المصدر'));
      const target = assertNotFilesystemRoot(await canonicalPathWithRealParent(expandPath(requireValue(config, 'targetPath', 'مجلد الوجهة'))), 'وجهة النسخ');
      if (isSameOrInside(source, target)) throw new Error('يجب أن تكون وجهة النسخ خارج مجلد المصدر.');
      const excluded = new Set(toText(config.exclude).split(',').map((item) => item.trim()).filter(Boolean));
      const { files, directories, truncated } = await walkTree(source, true, excluded);
      if (toBool(config.dryRun)) return `معاينة: ${formatCount(files.length)} ملفاً و${formatCount(directories.length)} مجلداً سيُنسخ إلى ${target}. لن تُستبدل الملفات الموجودة.${truncated ? ' تم بلوغ حد الفحص.' : ''}`;
      if (!allowDestructive) throw new Error('النسخ الفعلي يحتاج إلى تأكيد صريح.');
      await fs.mkdir(target, { recursive: true });
      for (const directory of directories) await fs.mkdir(path.join(target, path.relative(source, directory)), { recursive: true });
      let copied = 0; let skipped = 0;
      for (const file of files) {
        const destination = path.join(target, path.relative(source, file));
        await fs.mkdir(path.dirname(destination), { recursive: true });
        try { await fs.copyFile(file, destination, fsConstants.COPYFILE_EXCL); copied += 1; }
        catch (error) { if (error.code === 'EEXIST') skipped += 1; else throw error; }
      }
      return `اكتمل النسخ: ${formatCount(copied)} ملفاً، وتُرك ${formatCount(skipped)} ملف موجود دون استبدال.${truncated ? ' تم بلوغ حد الفحص (5000 ملف/10000 مجلد).' : ''}`;
    }
    case 'files.find-large': {
      const root = await canonicalDirectory(requireValue(config, 'rootPath', 'المجلد'));
      const minBytes = Math.max(1, Number(config.minMb) || 100) * 1024 * 1024;
      const { files, truncated } = await walkFiles(root, toBool(config.recursive));
      const large = [];
      for (const file of files) {
        const stat = await fs.stat(file);
        if (stat.size >= minBytes) large.push({ file, size: stat.size, modified: stat.mtime.toLocaleDateString('ar-EG') });
      }
      large.sort((a, b) => b.size - a.size);
      return `${large.length ? `أكبر الملفات المطابقة:\n${large.slice(0, 25).map((item) => `• ${humanBytes(item.size)} · ${item.file} · ${item.modified}`).join('\n')}` : 'لم يتم العثور على ملفات بالحجم المحدد.'}${truncated ? '\nتعذر فحص بعض المجلدات أو تم بلوغ حد الفحص (5000 ملف/10000 مجلد).' : ''}`;
    }
    case 'files.export-inventory': {
      const root = await canonicalDirectory(requireValue(config, 'rootPath', 'المجلد المراد جرده'));
      const output = expandPath(requireValue(config, 'outputPath', 'ملف CSV الناتج'));
      const { files, truncated } = await walkFiles(root, toBool(config.recursive));
      const rows = [['name', 'relative_path', 'size_bytes', 'modified_at', 'extension']];
      for (const file of files) {
        const stat = await fs.stat(file);
        rows.push([path.basename(file), path.relative(root, file), stat.size, stat.mtime.toISOString(), path.extname(file)]);
      }
      await writeNewFile(output, `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`);
      return `تم إنشاء جرد CSV يضم ${formatCount(files.length)} ملفاً: ${output}${truncated ? ' (تعذر فحص بعض المجلدات أو تم بلوغ حد الفحص).' : ''}`;
    }
    case 'files.clean-empty': {
      const root = assertNotFilesystemRoot(await canonicalDirectory(requireValue(config, 'rootPath', 'المجلد')));
      if (root === path.resolve(await fs.realpath(os.homedir()))) throw new Error('للحماية، لا يمكن تنظيف مجلد المستخدم الرئيسي بالكامل. اختر مجلداً فرعياً.');
      const candidates = [];
      const recursive = toBool(config.recursive);
      let visitedDirectories = 0;
      let truncated = false;
      if (recursive) {
        const visit = async (directory, isRoot = false) => {
          if (visitedDirectories >= DIRECTORY_LIMIT) { truncated = true; return false; }
          visitedDirectories += 1;
          const childDirs = [];
          let empty = true;
          try {
            const handle = await fs.opendir(directory);
            for await (const entry of handle) {
              if (entry.isDirectory() && !entry.isSymbolicLink() && !SKIP_DIRECTORIES.has(entry.name)) {
                if (visitedDirectories + childDirs.length >= DIRECTORY_LIMIT) { truncated = true; empty = false; break; }
                childDirs.push(entry.name);
              } else empty = false;
            }
          } catch { truncated = true; return false; }
          for (const child of childDirs) {
            const childEmpty = await visit(path.join(directory, child));
            if (!childEmpty) empty = false;
          }
          if (!isRoot && empty) candidates.push(directory);
          return empty;
        };
        await visit(root, true);
      } else {
        const childDirs = [];
        try {
          const handle = await fs.opendir(root);
          for await (const entry of handle) {
            if (!entry.isDirectory() || entry.isSymbolicLink() || SKIP_DIRECTORIES.has(entry.name)) continue;
            if (childDirs.length >= DIRECTORY_LIMIT) { truncated = true; break; }
            childDirs.push(entry.name);
          }
        } catch { truncated = true; }
        for (const child of childDirs) {
          const childPath = path.join(root, child);
          let handle;
          try {
            handle = await fs.opendir(childPath);
            if (await handle.read() === null) candidates.push(childPath);
          } catch { truncated = true; }
          finally { if (handle) await handle.close().catch(() => undefined); }
        }
      }
      if (toBool(config.dryRun)) return `معاينة: ${candidates.length} مجلد فارغ مرشح للحذف. لم يتم حذف شيء.${truncated ? ` تعذر فحص بعض المجلدات أو تم بلوغ حد ${DIRECTORY_LIMIT} مجلد.` : ''}\n${candidates.slice(0, 20).join('\n')}`;
      if (!allowDestructive) throw new Error('حذف المجلدات يحتاج إلى تأكيد صريح.');
      let deleted = 0;
      for (const directory of [...new Set(candidates)].sort((a, b) => b.length - a.length)) {
        try { await fs.rmdir(directory); deleted += 1; } catch (error) { if (!['ENOTEMPTY', 'ENOENT'].includes(error.code)) throw error; }
      }
      return `تم حذف ${formatCount(deleted)} مجلداً كان فارغاً فقط.${truncated ? ` تعذر فحص بعض المجلدات أو تم بلوغ حد ${DIRECTORY_LIMIT} مجلد.` : ''}`;
    }
    case 'files.find-replace': {
      const root = assertNotFilesystemRoot(await canonicalDirectory(requireValue(config, 'rootPath', 'مجلد البحث')));
      const find = requireValue(config, 'find', 'النص المطلوب استبداله');
      const replacement = toText(config.replace);
      await assertDirectory(root);
      const extensions = parseExtensions(config.extensions);
      const { files, truncated } = await walkFiles(root, toBool(config.recursive));
      if (truncated) throw new Error(`تعذر إكمال الفحص أو تجاوز حد ${FILE_LIMIT} ملف و${DIRECTORY_LIMIT} مجلد؛ لم يتم تعديل أي ملف. ضيّق نطاق البحث وأعد المحاولة.`);
      const updates = [];
      let scannedBytes = 0;
      let outputBytes = 0;
      let ignoredLarge = 0;
      for (const file of files) {
        if (!isTextFile(file, extensions)) continue;
        const { stat, bytes: originalBytes } = await readFileLimited(file, 2 * 1024 * 1024);
        if (!originalBytes) { ignoredLarge += 1; continue; }
        if (scannedBytes + originalBytes.byteLength > REPLACE_SCAN_BYTE_LIMIT) throw new Error(`تجاوزت ملفات النص حد الفحص ${humanBytes(REPLACE_SCAN_BYTE_LIMIT)}؛ لم يتم تعديل أي ملف. ضيّق نطاق الامتدادات أو المجلد.`);
        scannedBytes += originalBytes.byteLength;
        const original = originalBytes.toString('utf8');
        if (original.includes('\0') || !Buffer.from(original, 'utf8').equals(originalBytes)) continue;
        const count = countOccurrences(original, find);
        if (!count) continue;
        const estimatedCharacters = original.length + count * (replacement.length - find.length);
        if (estimatedCharacters > REPLACE_OUTPUT_FILE_LIMIT) throw new Error(`النص الناتج في «${path.basename(file)}» يتجاوز الحد الآمن ${humanBytes(REPLACE_OUTPUT_FILE_LIMIT)}؛ لم يتم تعديل أي ملف.`);
        const next = original.split(find).join(replacement);
        const nextBytes = Buffer.byteLength(next, 'utf8');
        if (nextBytes > REPLACE_OUTPUT_FILE_LIMIT || outputBytes + nextBytes > REPLACE_SCAN_BYTE_LIMIT) throw new Error(`تجاوزت النتائج حد المخرجات ${humanBytes(REPLACE_SCAN_BYTE_LIMIT)}؛ لم يتم تعديل أي ملف.`);
        outputBytes += nextBytes;
        updates.push({ file, originalBytes, next, mode: stat.mode, count });
      }
      const replacements = updates.reduce((sum, item) => sum + item.count, 0);
      if (toBool(config.dryRun)) return `معاينة: ${formatCount(replacements)} استبدالاً في ${formatCount(updates.length)} ملف. لم تتغير الملفات.${ignoredLarge ? ` تم تجاهل ${formatCount(ignoredLarge)} ملف أكبر من 2 MB.` : ''}\n${updates.slice(0, 15).map((item) => item.file).join('\n')}`;
      if (!allowDestructive) throw new Error('تعديل الملفات يحتاج إلى تأكيد صريح.');
      await commitTextReplacements(updates);
      return `تم استبدال ${formatCount(replacements)} موضعاً في ${formatCount(updates.length)} ملفاً بأمان.${ignoredLarge ? ` تم تجاهل ${formatCount(ignoredLarge)} ملف أكبر من 2 MB.` : ''}`;
    }
    case 'files.create-project': {
      const parent = expandPath(requireValue(config, 'parentPath', 'المجلد الأب'));
      const name = requireValue(config, 'projectName', 'اسم المشروع');
      if (!/^[\p{L}\p{N}][\p{L}\p{N}._ -]{0,79}$/u.test(name) || name.includes('..')) throw new Error('اسم المشروع غير صالح. استخدم أحرفاً وأرقاماً وشرطة أو نقطة أو مسافة فقط.');
      const root = path.join(parent, name);
      await fs.mkdir(parent, { recursive: true });
      try { await fs.access(root); throw new Error(`المجلد موجود مسبقاً ولم يتم استبداله: ${root}`); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const kind = ['node', 'python', 'web'].includes(config.kind) ? config.kind : 'basic';
      const slug = name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'my-project';
      const pythonModuleBase = slug.replace(/-/g, '_');
      const pythonModule = /^\d/.test(pythonModuleBase) ? `project_${pythonModuleBase}` : pythonModuleBase;
      const files = {
        basic: {
          'README.md': `# ${name}\n\nCreated with M11 Automate.\n`,
          '.gitignore': '.DS_Store\nThumbs.db\n',
        },
        node: {
          'package.json': JSON.stringify({ name: slug, version: '1.0.0', private: true, description: '', scripts: { start: 'node src/index.js', test: 'node --test' } }, null, 2) + '\n',
          'src/index.js': `console.log('Hello from ${name}');\n`,
          'README.md': `# ${name}\n\n## Getting started\n\nRun npm start.\n`,
          '.gitignore': 'node_modules/\n.env\ndist/\n',
        },
        python: {
          'pyproject.toml': `[build-system]\nrequires = ["setuptools>=68"]\nbuild-backend = "setuptools.build_meta"\n\n[project]\nname = "${slug}"\nversion = "0.1.0"\ndescription = ""\nrequires-python = ">=3.10"\n\n[tool.setuptools.packages.find]\nwhere = ["src"]\n`,
          [`src/${pythonModule}/__init__.py`]: '',
          [`src/${pythonModule}/__main__.py`]: `print("Hello from ${name}")\n`,
          'README.md': `# ${name}\n\n## Run\n\npython -m pip install -e .\npython -m ${pythonModule}\n`,
          '.gitignore': '__pycache__/\n.venv/\n*.py[cod]\n',
        },
        web: {
          'package.json': JSON.stringify({ name: slug, version: '1.0.0', private: true, scripts: { start: 'vite' }, devDependencies: { vite: '^8.4.4' } }, null, 2) + '\n',
          'index.html': `<!doctype html>\n<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name}</title></head><body><main id="app">Hello, ${name}.</main><script type="module" src="/src/main.js"></script></body></html>\n`,
          'src/main.js': `document.querySelector('#app').textContent = '${name} is ready';\n`,
          'README.md': `# ${name}\n`,
          '.gitignore': 'node_modules/\ndist/\n',
        },
      }[kind];
      let createdRoot = false;
      const createdFiles = [];
      try {
        await fs.mkdir(root, { recursive: false });
        createdRoot = true;
        for (const [relative, content] of Object.entries(files)) {
          const output = path.join(root, relative);
          await writeNewFile(output, content);
          createdFiles.push(output);
        }
      } catch (error) {
        for (const output of createdFiles.reverse()) await fs.unlink(output).catch(() => undefined);
        if (createdRoot) await removeEmptyDirectoryTree(root);
        throw error;
      }
      return `تم إنشاء قالب ${kind} في ${root} (${Object.keys(files).length} ملفات).`;
    }
    case 'files.create-note': {
      const output = expandPath(requireValue(config, 'outputPath', 'مسار الملاحظة'));
      const content = toText(config.content);
      if (Buffer.byteLength(content, 'utf8') > 100 * 1024) throw new Error('حجم الملاحظة يتجاوز الحد (100 KB).');
      await writeNewFile(output, content);
      return `تم إنشاء الملاحظة في ملف جديد: ${output}. لم يتم استبدال أي ملف موجود.`;
    }
    case 'data.json-format': {
      const input = expandPath(requireValue(config, 'inputPath', 'ملف JSON المصدر'));
      const output = expandPath(requireValue(config, 'outputPath', 'ملف JSON الناتج'));
      if (input === output) throw new Error('اختر مسار إخراج مختلفاً حتى لا يُستبدل الملف الأصلي.');
      const inputStat = await fs.stat(input);
      if (inputStat.size > 20 * 1024 * 1024) throw new Error('حجم JSON يتجاوز الحد (20 MB).');
      const source = await fs.readFile(input, 'utf8');
      if (Buffer.byteLength(source, 'utf8') > 20 * 1024 * 1024) throw new Error('حجم JSON يتجاوز الحد (20 MB).');
      const parsed = JSON.parse(source);
      await writeNewFile(output, `${JSON.stringify(parsed, null, toBool(config.minify) ? 0 : 2)}\n`);
      return `JSON صالح. أُنشئت النسخة الجديدة: ${output}`;
    }
    case 'data.csv-to-json': {
      const input = expandPath(requireValue(config, 'inputPath', 'ملف CSV المصدر'));
      const output = expandPath(requireValue(config, 'outputPath', 'ملف JSON الناتج'));
      if (input === output) throw new Error('اختر مسار إخراج مختلفاً عن الملف الأصلي.');
      const inputStat = await fs.stat(input);
      if (inputStat.size > 20 * 1024 * 1024) throw new Error('حجم CSV يتجاوز الحد (20 MB).');
      const source = await fs.readFile(input, 'utf8');
      if (Buffer.byteLength(source, 'utf8') > 20 * 1024 * 1024) throw new Error('حجم CSV يتجاوز الحد (20 MB).');
      const delimiter = toText(config.delimiter, ',').slice(0, 1) || ',';
      const rows = parseCsv(source.replace(/^\uFEFF/, ''), delimiter);
      if (rows.length < 1) throw new Error('ملف CSV فارغ.');
      const seenHeaders = new Map();
      const headers = rows[0].map((header, i) => {
        const base = header.trim() || `column_${i + 1}`;
        const count = (seenHeaders.get(base) || 0) + 1;
        seenHeaders.set(base, count);
        return count === 1 ? base : `${base}_${count}`;
      });
      const records = rows.slice(1).map((row) => Object.fromEntries(headers.map((header, i) => [header, row[i] ?? ''])));
      await writeNewFile(output, `${JSON.stringify(records, null, 2)}\n`);
      return `تم تحويل ${formatCount(records.length)} صفاً إلى JSON: ${output}`;
    }
    case 'data.json-to-csv': {
      const input = expandPath(requireValue(config, 'inputPath', 'ملف JSON المصدر'));
      const output = expandPath(requireValue(config, 'outputPath', 'ملف CSV الناتج'));
      if (input === output) throw new Error('اختر مسار إخراج مختلفاً عن الملف الأصلي.');
      const stat = await fs.stat(input);
      if (stat.size > 20 * 1024 * 1024) throw new Error('حجم JSON يتجاوز الحد (20 MB).');
      const source = await fs.readFile(input, 'utf8');
      if (Buffer.byteLength(source, 'utf8') > 20 * 1024 * 1024) throw new Error('حجم JSON يتجاوز الحد (20 MB).');
      const records = JSON.parse(source);
      if (!Array.isArray(records) || records.some((record) => !record || typeof record !== 'object' || Array.isArray(record))) {
        throw new Error('يجب أن يحتوي JSON على مصفوفة من الكائنات.');
      }
      if (!records.length) throw new Error('لا توجد سجلات لتحويلها.');
      const headers = [...new Set(records.flatMap((record) => Object.keys(record)))];
      if (!headers.length) throw new Error('لا توجد أعمدة قابلة للتصدير في السجلات.');
      const rows = [headers, ...records.map((record) => headers.map((header) => {
        const value = record[header];
        return value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
      }))];
      const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
      if (Buffer.byteLength(csv, 'utf8') > 50 * 1024 * 1024) throw new Error('حجم ملف CSV الناتج يتجاوز الحد (50 MB).');
      await writeNewFile(output, csv);
      return `تم تحويل ${formatCount(records.length)} سجلاً إلى ملف CSV جديد: ${output}.`;
    }
    case 'data.json-validate': {
      const input = expandPath(requireValue(config, 'inputPath', 'ملف JSON'));
      const stat = await fs.stat(input);
      if (stat.size > 20 * 1024 * 1024) throw new Error('حجم JSON يتجاوز الحد (20 MB).');
      const parsed = JSON.parse(await fs.readFile(input, 'utf8'));
      const count = Array.isArray(parsed) ? parsed.length : parsed && typeof parsed === 'object' ? Object.keys(parsed).length : 1;
      return `JSON صالح نحوياً. النوع: ${Array.isArray(parsed) ? 'مصفوفة' : typeof parsed}. عدد العناصر/المفاتيح: ${formatCount(count)}.`;
    }
    case 'dev.git-status': {
      const cwd = expandPath(requireValue(config, 'repoPath', 'مسار المستودع'));
      await assertDirectory(cwd, 'المستودع');
      return await runGit(['status', '--short', '--branch'], cwd);
    }
    case 'dev.git-diff': {
      const cwd = expandPath(requireValue(config, 'repoPath', 'مسار المستودع'));
      await assertDirectory(cwd, 'المستودع');
      const args = toBool(config.staged) ? ['diff', '--cached', '--stat'] : ['diff', '--stat'];
      return await runGit(args, cwd);
    }
    case 'dev.run-command': {
      const command = requireValue(config, 'command', 'الأمر');
      if (command.length > 1500) throw new Error('الأمر طويل جداً.');
      if (!allowDestructive) throw new Error('تشغيل الأوامر يحتاج إلى موافقة صريحة.');
      const cwd = expandPath(requireValue(config, 'cwd', 'مجلد العمل'));
      await assertDirectory(cwd, 'مجلد العمل');
      const timeout = Math.max(1000, Math.min(600000, (Number(config.timeoutSeconds) || 120) * 1000));
      try {
        const { stdout, stderr } = await execAsync(command, { cwd, timeout, maxBuffer: 1024 * 1024, windowsHide: true, shell: true });
        return `${(stdout || '').trim()}${stderr ? `\n[stderr]\n${stderr.trim()}` : ''}`.slice(0, 7000) || 'اكتمل الأمر دون مخرجات.';
      } catch (error) {
        const details = `${error.message}\n${error.stdout || ''}\n${error.stderr || ''}`.trim();
        throw new Error(details.slice(0, 7000) || 'فشل الأمر أو تجاوز المهلة.');
      }
    }
    case 'web.http-check': {
      const url = validateHttpUrl(requireValue(config, 'url', 'الرابط'));
      const method = config.method === 'HEAD' ? 'HEAD' : 'GET';
      const timeout = Math.max(1000, Math.min(120000, (Number(config.timeoutSeconds) || 15) * 1000));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      const started = Date.now();
      try {
        const response = await fetch(url, { method, signal: controller.signal, redirect: 'follow' });
        const result = `${response.ok ? 'الخدمة متاحة' : 'استجابة غير ناجحة'} · HTTP ${response.status} ${response.statusText} · ${Date.now() - started} ms · ${response.url}`;
        await response.body?.cancel().catch(() => undefined);
        return result;
      } finally { clearTimeout(timer); }
    }
    case 'web.download': {
      const url = validateHttpUrl(requireValue(config, 'url', 'الرابط'));
      const output = expandPath(requireValue(config, 'outputPath', 'مسار الحفظ'));
      const maxBytes = Math.max(1, Math.min(200, Number(config.maxMb) || 25)) * 1024 * 1024;
      const response = await fetch(url, { signal: AbortSignal.timeout(60000), redirect: 'follow' });
      if (!response.ok) throw new Error(`فشل التنزيل: HTTP ${response.status}.`);
      const length = Number(response.headers.get('content-length'));
      if (length && length > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`حجم الملف أكبر من الحد المحدد (${humanBytes(maxBytes)}).`);
      }
      if (!response.body) throw new Error('لم يرسل الخادم محتوى قابلاً للتنزيل.');
      const downloadedBytes = await writeNewFileFromStream(output, response.body, maxBytes);
      return `تم تنزيل ${humanBytes(downloadedBytes)} إلى ${output}.`;
    }
    case 'communication.open-whatsapp': {
      await openExternal(WHATSAPP_WEB_URL);
      return 'تم فتح WhatsApp Web. سجّل الدخول وأكمل الخطوات يدوياً؛ لم تُرسل أي رسالة.';
    }
    case 'communication.whatsapp-draft': {
      const url = buildWhatsAppDraftUrl(config);
      await openExternal(url);
      return 'فُتحت محادثة WhatsApp برسالة جاهزة للمراجعة. لم تُرسل الرسالة؛ راجعها وأرسلها بنفسك.';
    }
    case 'communication.email-draft': {
      const url = buildEmailDraftUrl(config);
      await openExternal(url);
      return `فُتحت مسودة في ${config.provider === 'outlook' ? 'Outlook' : 'Gmail'}. لم يُرسل التطبيق بريداً؛ راجع المسودة وأرسلها بنفسك.`;
    }
    case 'communication.calendar-draft': {
      const url = buildCalendarDraftUrl(config);
      await openExternal(url);
      return 'فُتحت مسودة موعد في Google Calendar. لم يُحفظ الموعد؛ راجعه وحدد وقته واحفظه بنفسك.';
    }
    case 'accounts.open-signup': {
      const url = getSignupUrl(config.provider);
      await openExternal(url);
      return 'فُتحت صفحة التسجيل الرسمية. أكمل التسجيل بنفسك؛ لا ينشئ التطبيق حساباً أو يتجاوز CAPTCHA أو التحقق، ولا يجمع كلمات المرور أو رموز التحقق.';
    }
    case 'system.info':
      return `النظام: ${os.type()} ${os.release()}\nالمعمارية: ${os.arch()}\nالمعالج: ${os.cpus()[0]?.model || 'غير معروف'}\nالذاكرة: ${humanBytes(os.totalmem())}\nمجلد المستخدم: ${os.homedir()}\nالوقت المحلي: ${new Date().toLocaleString()}`;
    case 'system.open-url': {
      const url = validateHttpUrl(requireValue(config, 'url', 'الرابط'));
      await openExternal(url.toString());
      return `تم فتح ${url.toString()} في المتصفح الافتراضي.`;
    }
    case 'utility.notify': {
      const title = requireValue(config, 'title', 'عنوان الإشعار');
      const body = toText(config.message);
      const { Notification } = require('electron');
      if (!Notification.isSupported()) return 'إشعارات سطح المكتب غير مدعومة على هذا النظام.';
      new Notification({ title, body, silent: false }).show();
      return 'تم إرسال الإشعار المحلي.';
    }
    case 'utility.delay': {
      const seconds = Math.max(1, Math.min(300, Number(config.seconds) || 1));
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      return `انتهى الانتظار (${seconds} ثوانٍ).`;
    }
    default: throw new Error(`الإجراء غير مدعوم: ${actionId}`);
  }
}

async function runWorkflow(workflow, options = {}, onProgress = () => {}) {
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const events = [];
  const steps = Array.isArray(workflow?.steps) ? workflow.steps : [];
  const result = (status, summary) => ({ id: makeId('run'), workflowId: String(workflow?.id || ''), workflowName: String(workflow?.name || 'أتمتة'), status, startedAt, finishedAt: new Date().toISOString(), durationMs: Date.now() - startedMs, summary, events });
  if (!workflow || typeof workflow !== 'object' || typeof workflow.id !== 'string' || !workflow.id || workflow.id.length > 200 || typeof workflow.name !== 'string' || !workflow.name.trim() || workflow.name.length > 120 || steps.length === 0) return result('failed', 'لا يحتوي التدفق على بيانات أو خطوات قابلة للتنفيذ.');
  if (steps.length > RUN_LIMIT) return result('failed', `الحد الأقصى للتدفق ${RUN_LIMIT} خطوة.`);
  let configCharacters = 0;
  for (const step of steps) {
    if (!step || typeof step !== 'object' || typeof step.actionId !== 'string' || !step.actionId) return result('failed', 'تحتوي الأتمتة على خطوة غير صالحة.');
    if (step.config != null && (typeof step.config !== 'object' || Array.isArray(step.config))) return result('failed', `إعدادات الخطوة «${step.actionId}» غير صالحة.`);
    const entries = Object.entries(step.config || {});
    if (entries.length > 50) return result('failed', 'تحتوي إحدى الخطوات على إعدادات أكثر من المسموح.');
    for (const [key, value] of entries) {
      if (key.length > 100 || !['string', 'number', 'boolean'].includes(typeof value)) return result('failed', 'تحتوي إعدادات الخطوة على قيمة غير مدعومة.');
      if (typeof value === 'string') {
        configCharacters += value.length;
        if (value.length > 10000 || configCharacters > 50000) return result('failed', 'تجاوزت إعدادات الأتمتة حد الحجم المسموح.');
      }
    }
  }
  const allowDestructive = options?.allowDestructive === true;
  const openExternal = typeof options?.openExternal === 'function'
    ? options.openExternal
    : (url) => require('electron').shell.openExternal(url);
  if (needsConfirmation(workflow) && !allowDestructive) return result('failed', 'هذا التدفق يتضمن أمراً أو تغييراً للملفات ويحتاج إلى تأكيد صريح قبل التشغيل.');

  for (const step of steps) {
    const event = {
      id: makeId('event'), stepId: String(step.id || '').slice(0, 200), stepLabel: String(step.label || step.actionId || 'خطوة').slice(0, 120),
      status: 'success', message: 'جارٍ التنفيذ…', at: new Date().toISOString(),
    };
    try {
      const output = await executeAction(step.actionId, step.config || {}, allowDestructive, openExternal);
      event.status = 'success';
      event.message = 'اكتملت الخطوة.';
      event.output = String(output || 'اكتملت دون تفاصيل إضافية.').slice(0, 9000);
      event.at = new Date().toISOString();
      events.push(event);
      try { onProgress(event); } catch { /* Progress reporting must not convert a successful action into a failure. */ }
    } catch (error) {
      event.status = 'failed';
      event.message = error && error.message ? String(error.message).slice(0, 9000) : 'تعذر تنفيذ الخطوة.';
      event.at = new Date().toISOString();
      events.push(event);
      try { onProgress(event); } catch { /* Preserve the underlying action error. */ }
      return result('failed', `توقف التدفق عند «${event.stepLabel}»: ${event.message}`);
    }
  }
  return result('success', `اكتملت ${formatCount(events.length)} خطوة بنجاح.`);
}

module.exports = { runWorkflow, needsConfirmation };
