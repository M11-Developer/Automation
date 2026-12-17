import type { AutomationWorkflow, M11Bridge, RunEvent, RunLog, SystemInfo } from '../../shared/types';
import { getAction, makeId } from '../../shared/catalog';

declare global {
  interface Window { m11Automation?: M11Bridge }
}

function createBrowserBridge(): M11Bridge {
  let progressHandler: ((event: RunEvent) => void) | undefined;
  return {
    desktop: false,
    platform: 'browser-preview',
    appVersion: '1.0.1',
    onRunProgress(callback) { progressHandler = callback; return () => { if (progressHandler === callback) progressHandler = undefined; }; },
    async runWorkflow(workflow: AutomationWorkflow): Promise<RunLog> {
      const start = Date.now();
      const events: RunEvent[] = [];
      for (const step of workflow.steps) {
        const action = getAction(step.actionId);
        const event: RunEvent = {
          id: makeId('event'), stepId: step.id, stepLabel: step.label || action?.title || 'خطوة',
          status: 'preview', message: 'معاينة آمنة فقط — افتح نسخة سطح المكتب لتنفيذ الإجراء محلياً.',
          output: action ? `${action.title}: لن يتم الوصول إلى ملفات جهازك من المتصفح.` : 'الإجراء غير معروف.', at: new Date().toISOString(),
        };
        events.push(event);
        progressHandler?.(event);
        await new Promise((resolve) => window.setTimeout(resolve, 260));
      }
      const finishedAt = new Date().toISOString();
      return { id: makeId('run'), workflowId: workflow.id, workflowName: workflow.name, status: 'preview', startedAt: new Date(start).toISOString(), finishedAt, durationMs: Date.now() - start, summary: 'اكتملت المعاينة داخل المتصفح؛ لم تُنفّذ أي تغييرات على الجهاز.', events };
    },
    async openExternal(url: string) { window.open(url, '_blank', 'noopener,noreferrer'); },
    async getSystemInfo(): Promise<SystemInfo> { return { platform: navigator.platform || 'browser', release: 'Preview', arch: 'browser', homePath: 'غير متاح في المتصفح', appVersion: '1.0.1', desktop: false }; },
    async showNotification(title: string, body: string) {
      if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body });
    },
  };
}

export const bridge: M11Bridge = window.m11Automation ?? createBrowserBridge();
