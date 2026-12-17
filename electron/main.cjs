const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { runWorkflow, needsConfirmation } = require('./automation-engine.cjs');

const isDevelopment = !app.isPackaged;
const isSmokeTest = process.env.M11_ELECTRON_SMOKE_TEST === '1';
const SMOKE_TEST_TIMEOUT_MS = 12_000;
let mainWindow;
let rendererFailureReported = false;
let rendererLoadCompleted = false;

function cleanDiagnostic(value, limit = 500) {
  return String(value ?? 'не указано')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit) || 'не указано';
}

function reportRendererFailure(error, { url = '', reason = 'تعذر تحميل صفحة التطبيق' } = {}) {
  if (rendererFailureReported) return;
  rendererFailureReported = true;
  const entryPath = isDevelopment
    ? 'http://localhost:5173'
    : path.join(app.getAppPath(), 'dist', 'index.html');
  const detail = [
    `السبب: ${cleanDiagnostic(reason)}`,
    `التفاصيل: ${cleanDiagnostic(error?.message || error)}`,
    `العنوان: ${cleanDiagnostic(url || entryPath)}`,
    `النظام: ${process.platform} (${process.arch})`,
    `ملف الواجهة: ${cleanDiagnostic(entryPath)}`,
  ].join('\n');
  console.error(`[M11_RENDERER_STARTUP_FAILURE] ${detail.replace(/\n/g, ' | ')}`);
  if (isSmokeTest) {
    app.exit(1);
    return;
  }
  dialog.showErrorBox(
    'تعذّر تشغيل M11 Automate',
    `لم يتم تحميل واجهة التطبيق. أعد تنزيل النسخة الرسمية، وإذا استمرت المشكلة أرسل هذه التفاصيل للدعم.\n\n${detail}`,
  );
  app.quit();
}

async function smokeTestRenderer() {
  const deadline = Date.now() + SMOKE_TEST_TIMEOUT_MS;
  try {
    while (Date.now() < deadline && mainWindow && !mainWindow.isDestroyed()) {
      const state = await mainWindow.webContents.executeJavaScript(`(() => {
        const root = document.getElementById('root');
        return {
          title: document.title,
          rootChildren: root?.childElementCount ?? 0,
          bodyTextLength: document.body?.innerText?.trim().length ?? 0,
        };
      })()`);
      if (state.rootChildren > 0 && state.bodyTextLength > 0) {
        console.log(`[M11_ELECTRON_SMOKE_OK] platform=${process.platform} title=${cleanDiagnostic(state.title, 120)} rootChildren=${state.rootChildren}`);
        app.exit(0);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Renderer did not mount a visible UI within ${SMOKE_TEST_TIMEOUT_MS} ms.`);
  } catch (error) {
    reportRendererFailure(error, { reason: 'فشل فحص تشغيل التطبيق المعبأ', url: mainWindow?.webContents?.getURL() || '' });
  }
}

function validExternalUrl(input) {
  try {
    const url = new URL(String(input));
    if (['http:', 'https:'].includes(url.protocol)) return url.toString();
    if (url.protocol === 'mailto:' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url.pathname)) return url.toString();
    return null;
  } catch { return null; }
}

function createWindow() {
  rendererFailureReported = false;
  rendererLoadCompleted = false;
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 980,
    minHeight: 680,
    show: false,
    backgroundColor: '#080d14',
    title: 'M11 Automate',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (!isSmokeTest && !rendererFailureReported) mainWindow.show();
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const productionEntryPath = path.join(app.getAppPath(), 'dist', 'index.html');
  const productionEntry = pathToFileURL(productionEntryPath).toString();
  const entryUrl = isDevelopment ? 'http://localhost:5173' : productionEntry;
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDevelopment
      ? url.startsWith('http://localhost:5173/') || url === 'http://localhost:5173' || url.startsWith('http://127.0.0.1:5173/') || url === 'http://127.0.0.1:5173'
      : url === productionEntry;
    if (!allowed) event.preventDefault();
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || rendererLoadCompleted) return;
    reportRendererFailure(`${errorDescription} (${errorCode})`, { reason: 'فشل تحميل الواجهة', url });
  });
  mainWindow.webContents.on('did-finish-load', () => {
    rendererLoadCompleted = true;
    if (isSmokeTest) void smokeTestRenderer();
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    reportRendererFailure(`${details.reason} (exit ${details.exitCode})`, {
      reason: 'توقفت عملية عرض الواجهة',
      url: mainWindow?.webContents?.getURL() || '',
    });
  });

  const loadPromise = isDevelopment
    ? mainWindow.loadURL(entryUrl)
    : mainWindow.loadFile(productionEntryPath);
  loadPromise.catch((error) => {
    if (!rendererLoadCompleted) reportRendererFailure(error, { reason: 'تعذر فتح ملف الواجهة', url: entryUrl });
  });
}

const SENSITIVE_ACTIONS = new Set(['files.organize', 'files.rename-pattern', 'files.clean-empty', 'files.find-replace', 'files.copy-tree']);
function safeDialogText(value, limit) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}
function sensitiveSteps(workflow) {
  return (Array.isArray(workflow?.steps) ? workflow.steps : []).filter((step) => step && typeof step === 'object' && (
    step.actionId === 'dev.run-command' || SENSITIVE_ACTIONS.has(step.actionId)
  ));
}
function sensitiveStepSummary(steps) {
  return steps.slice(0, 6).map((step) => {
    if (step.actionId === 'dev.run-command') {
      const command = safeDialogText(step.config?.command || '(أمر فارغ)', 240);
      const cwd = safeDialogText(step.config?.cwd || '(مجلد غير محدد)', 120);
      return `• الأمر: ${command}\n  مجلد العمل: ${cwd}`;
    }
    const label = safeDialogText(step.label || step.actionId || 'خطوة', 100);
    const paths = [step.config?.sourcePath, step.config?.targetPath || step.config?.rootPath].filter(Boolean).map((value) => safeDialogText(value, 120)).join(' → ').slice(0, 240);
    return `• ${label}${paths ? `\n  المسار: ${paths}` : ''}`;
  }).join('\n');
}

function cancelledRun(workflow) {
  const now = new Date().toISOString();
  return {
    id: `run-${crypto.randomUUID()}`,
    workflowId: String(workflow?.id || ''),
    workflowName: String(workflow?.name || 'أتمتة'),
    status: 'cancelled',
    startedAt: now,
    finishedAt: now,
    durationMs: 0,
    summary: 'تم إلغاء التشغيل قبل التنفيذ. لم يتم تنفيذ أي خطوة أو تغيير ملف.',
    events: [],
  };
}

ipcMain.handle('m11:run-workflow', async (event, workflow) => {
  const sender = event.sender;
  let allowDestructive = false;
  const protectedSteps = sensitiveSteps(workflow);
  if (needsConfirmation(workflow)) {
    const parent = BrowserWindow.fromWebContents(sender);
    const approval = await dialog.showMessageBox(parent, {
      type: 'warning',
      title: 'تأكيد تشغيل أتمتة حساسة',
      message: `«${safeDialogText(workflow?.name || 'أتمتة', 100)}» تحتوي على أمر نظام أو تغييرات فعلية للملفات.`,
      detail: `ستعمل الأوامر بصلاحيات حسابك المحلي. راجع الهدف قبل الموافقة.\n\n${sensitiveStepSummary(protectedSteps)}${protectedSteps.length > 6 ? '\n• توجد خطوات حساسة أخرى.' : ''}`,
      buttons: ['إلغاء', 'الموافقة والتشغيل'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (approval.response !== 1) return cancelledRun(workflow);
    allowDestructive = true;
  }
  return runWorkflow(workflow, { allowDestructive }, (progress) => {
    if (!sender.isDestroyed()) sender.send('m11:run-progress', progress);
  });
});

ipcMain.handle('m11:open-external', async (_event, input) => {
  const url = validExternalUrl(input);
  if (!url) throw new Error('يسمح بفتح روابط HTTP وHTTPS أو البريد الإلكتروني فقط.');
  await shell.openExternal(url);
});

ipcMain.handle('m11:system-info', async () => ({
  platform: process.platform,
  release: require('node:os').release(),
  arch: process.arch,
  homePath: require('node:os').homedir(),
  appVersion: app.getVersion(),
  desktop: true,
}));

ipcMain.handle('m11:notify', async (_event, title, body) => {
  const { Notification } = require('electron');
  if (!Notification.isSupported()) return false;
  new Notification({ title: String(title).slice(0, 120), body: String(body).slice(0, 500) }).show();
  return true;
});

app.whenReady().then(() => {
  app.setAppUserModelId('dev.m11.automate');
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});
