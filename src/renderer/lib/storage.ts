import type { AppSchedule, AutomationWorkflow, RunLog } from '../../shared/types';
import { makeWorkflowFromTemplate, TEMPLATES } from '../../shared/catalog';

const KEYS = {
  workflows: 'm11-automate.workflows.v1',
  runs: 'm11-automate.runs.v1',
  schedules: 'm11-automate.schedules.v1',
  theme: 'm11-automate.theme.v1',
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function loadWorkflows(): AutomationWorkflow[] {
  const existing = read<AutomationWorkflow[] | null>(KEYS.workflows, null);
  if (Array.isArray(existing)) return existing;
  const initial = ['organize-downloads', 'duplicate-audit', 'git-status', 'json-format']
    .map((id) => TEMPLATES.find((item) => item.id === id))
    .filter((item): item is (typeof TEMPLATES)[number] => Boolean(item))
    .map((item) => makeWorkflowFromTemplate(item));
  saveWorkflows(initial);
  return initial;
}

export function saveWorkflows(value: AutomationWorkflow[]) {
  localStorage.setItem(KEYS.workflows, JSON.stringify(value));
}
export function loadRuns(): RunLog[] { return read<RunLog[]>(KEYS.runs, []); }
export function saveRuns(value: RunLog[]) { localStorage.setItem(KEYS.runs, JSON.stringify(value.slice(0, 60))); }
export function loadSchedules(): AppSchedule[] { return read<AppSchedule[]>(KEYS.schedules, []); }
export function saveSchedules(value: AppSchedule[]) { localStorage.setItem(KEYS.schedules, JSON.stringify(value)); }
export function loadTheme(): 'dark' | 'light' { return read<'dark' | 'light'>(KEYS.theme, 'light'); }
export function saveTheme(value: 'dark' | 'light') { localStorage.setItem(KEYS.theme, JSON.stringify(value)); }

export function exportWorkspace() {
  return {
    product: 'M11 Automate',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    workflows: loadWorkflows(),
    schedules: loadSchedules(),
  };
}

export function parseWorkspaceBackup(data: unknown): { workflows: AutomationWorkflow[]; schedules: AppSchedule[] } {
  if (!data || typeof data !== 'object') throw new Error('ملف النسخة الاحتياطية غير صالح.');
  const candidate = data as { schemaVersion?: number; workflows?: unknown; schedules?: unknown };
  if (candidate.schemaVersion !== 1 || !Array.isArray(candidate.workflows)) throw new Error('إصدار النسخة الاحتياطية غير مدعوم.');
  if (candidate.workflows.length > 500) throw new Error('تحتوي النسخة على أكثر من 500 أتمتة.');
  const workflows = candidate.workflows as AutomationWorkflow[];
  const valid = workflows.every((flow) => {
    if (!flow || typeof flow.id !== 'string' || flow.id.length > 200 || typeof flow.name !== 'string' || flow.name.length > 80 || typeof flow.description !== 'string' || flow.description.length > 240 || !Array.isArray(flow.steps) || flow.steps.length > 40) return false;
    if (typeof flow.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(flow.color)) return false;
    return flow.steps.every((step) => {
      if (!step || typeof step.id !== 'string' || typeof step.actionId !== 'string' || step.actionId.length > 100 || !step.config || typeof step.config !== 'object' || Array.isArray(step.config)) return false;
      const entries = Object.entries(step.config);
      return entries.length <= 50 && entries.every(([key, value]) => key.length <= 100 && ['string', 'number', 'boolean'].includes(typeof value) && (typeof value !== 'string' || value.length <= 10000));
    });
  });
  if (!valid) throw new Error('تحتوي النسخة على تدفقات أو إعدادات غير صالحة.');
  const rawSchedules = Array.isArray(candidate.schedules) ? candidate.schedules.slice(0, 100) : [];
  const workflowIds = new Set(workflows.map((flow) => flow.id));
  const schedules = rawSchedules.filter((schedule): schedule is AppSchedule => {
    if (!schedule || typeof schedule !== 'object' || typeof schedule.id !== 'string' || typeof schedule.workflowId !== 'string' || !workflowIds.has(schedule.workflowId)) return false;
    const minutes = Number(schedule.everyMinutes);
    return Number.isFinite(minutes) && minutes >= 1 && minutes <= 10080 && typeof schedule.enabled === 'boolean' && !Number.isNaN(new Date(schedule.nextRunAt).getTime());
  }).map((schedule) => ({ ...schedule, everyMinutes: Math.round(Number(schedule.everyMinutes)) }));
  return { workflows, schedules };
}
