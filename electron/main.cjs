const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { runWorkflow, needsConfirmation } = require('./automation-engine.cjs');

const isDevelopment = !app.isPackaged;
let mainWindow;

function validExternalUrl(input) {
  try {
    const url = new URL(String(input));
    if (['http:', 'https:'].includes(url.protocol)) return url.toString();
    if (url.protocol === 'mailto:' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url.pathname)) return url.toString();
    return null;
  } catch { return null; }
}

function createWindow() {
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

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const productionEntry = pathToFileURL(path.join(app.getAppPath(), 'dist', 'index.html')).toString();
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDevelopment
      ? url.startsWith('http://localhost:5173/') || url === 'http://localhost:5173' || url.startsWith('http://127.0.0.1:5173/') || url === 'http://127.0.0.1:5173'
      : url === productionEntry;
    if (!allowed) event.preventDefault();
  });

  if (isDevelopment) mainWindow.loadURL('http://localhost:5173');
  else mainWindow.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));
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
