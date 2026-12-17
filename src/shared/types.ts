export type FieldType = 'text' | 'textarea' | 'number' | 'toggle' | 'select' | 'path' | 'url' | 'json';
export type ActionRisk = 'safe' | 'write' | 'destructive' | 'system';

export interface ActionField {
  key: string;
  label: string;
  type: FieldType;
  placeholder?: string;
  help?: string;
  required?: boolean;
  min?: number;
  max?: number;
  options?: Array<{ label: string; value: string }>;
}

export interface ActionDefinition {
  id: string;
  title: string;
  summary: string;
  category: string;
  icon: string;
  risk: ActionRisk;
  fields: ActionField[];
}

export interface WorkflowStep {
  id: string;
  actionId: string;
  label?: string;
  config: Record<string, string | number | boolean>;
}

export interface AutomationWorkflow {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  color: string;
  steps: WorkflowStep[];
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TemplateDefinition {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  color: string;
  tags: string[];
  steps: Array<Pick<WorkflowStep, 'actionId' | 'label' | 'config'>>;
}

export type RunStatus = 'success' | 'failed' | 'preview' | 'cancelled';
export type EventStatus = 'success' | 'failed' | 'preview';

export interface RunEvent {
  id: string;
  stepId: string;
  stepLabel: string;
  status: EventStatus;
  message: string;
  output?: string;
  at: string;
}

export interface RunLog {
  id: string;
  workflowId: string;
  workflowName: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  summary: string;
  events: RunEvent[];
}

export interface SystemInfo {
  platform: string;
  release: string;
  arch: string;
  homePath: string;
  appVersion: string;
  desktop: boolean;
}

export interface M11Bridge {
  desktop: boolean;
  platform: string;
  appVersion: string;
  runWorkflow(workflow: AutomationWorkflow): Promise<RunLog>;
  onRunProgress(callback: (event: RunEvent) => void): () => void;
  openExternal(url: string): Promise<void>;
  getSystemInfo(): Promise<SystemInfo>;
  showNotification(title: string, body: string): Promise<void>;
}

export interface AppSchedule {
  id: string;
  workflowId: string;
  everyMinutes: number;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt?: string;
}
