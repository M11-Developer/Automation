import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type CSSProperties, type ReactNode } from 'react';
import {
  Activity, ArrowDown, ArrowLeft, ArrowUp, ArrowUpLeft, ArrowUpRight, BadgeCheck, BellRing, Blocks,
  Braces, CalendarClock, CalendarPlus, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronUp,
  CircleAlert, CircleCheck, CircleHelp, CirclePlay, CircleStop, Clock3, CloudOff, Code2, Copy, CopyCheck, Eye,
  Database, Download, ExternalLink, FileJson2, FilePenLine, FileSearch, FileText, Filter, FolderKanban,
  FolderMinus, FolderOpen, FolderPlus, FolderSync, GitBranch, GitCompareArrows, Globe2, HardDrive, History,
  LayoutDashboard, LibraryBig, ListTree, LoaderCircle, LockKeyhole, Mail, Menu, MessageCircle, Moon, MoreHorizontal, MonitorCog, UserPlus,
  PencilLine, Play, PlugZap, Plus, Replace, Search, Settings2, ShieldAlert, ShieldCheck,
  Sparkles, SquareTerminal, Star, Sun, Timer, Trash2, Upload, Workflow as WorkflowIcon,
  X, type LucideIcon,
} from 'lucide-react';
import type { ActionDefinition, ActionField, AppSchedule, AutomationWorkflow, RunEvent, RunLog, SystemInfo, TemplateDefinition, WorkflowStep } from '../shared/types';
import { ACTIONS, CATEGORIES, getAction, makeId, makeWorkflowFromTemplate, TEMPLATES } from '../shared/catalog';
import { bridge } from './lib/bridge';
import LICENSE_TEXT from '../../LICENSE?raw';
import { exportWorkspace, loadRuns, loadSchedules, loadTheme, loadWorkflows, parseWorkspaceBackup, saveRuns, saveSchedules, saveTheme, saveWorkflows } from './lib/storage';

const ICONS: Record<string, LucideIcon> = {
  Activity, BadgeCheck, BellRing, Braces, CalendarClock, CalendarPlus, CheckCircle2, Clock3, Code2, CopyCheck, Database, Download,
  ExternalLink, FileJson2, FilePenLine, FileSearch, FileText, FolderKanban, FolderMinus, FolderPlus, FolderSync,
  GitBranch, GitCompareArrows, Globe2, HardDrive, LayoutDashboard, LibraryBig, ListTree, Mail, MessageCircle, MonitorCog, Replace,
  Sparkles, SquareTerminal, Timer, UserPlus, Workflow: WorkflowIcon,
};

type Page = 'home' | 'workflows' | 'library' | 'schedules' | 'activity' | 'integrations' | 'tutorial' | 'settings';
type Theme = 'dark' | 'light';
type Toast = { message: string; kind?: 'success' | 'error' | 'info' };
type EditorState = { workflow: AutomationWorkflow; isNew: boolean } | null;
type ConfirmRequest = { title: string; message: string; confirmLabel?: string; destructive?: boolean; onConfirm: () => void };

function AppIcon({ name, size = 18, strokeWidth = 1.8, className }: { name?: string; size?: number; strokeWidth?: number; className?: string }) {
  const Icon = (name && ICONS[name]) || Sparkles;
  return <Icon size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />;
}

function needsConfirmation(flow: AutomationWorkflow) {
  const steps = Array.isArray(flow?.steps) ? flow.steps : [];
  return steps.some((step) => step && (step.actionId === 'dev.run-command' || (
    ['files.organize', 'files.rename-pattern', 'files.clean-empty', 'files.find-replace', 'files.copy-tree'].includes(step.actionId) && step.config?.dryRun !== true && step.config?.dryRun !== 'true'
  )));
}
const EXTERNAL_ACTIONS = new Set([
  'system.open-url', 'communication.open-whatsapp', 'communication.whatsapp-draft',
  'communication.email-draft', 'communication.calendar-draft', 'accounts.open-signup',
]);
const ONE_SHOT_ACTIONS = new Set([
  'files.create-project', 'files.create-note', 'files.export-inventory',
  'data.json-format', 'data.csv-to-json', 'data.json-to-csv', 'web.download', ...EXTERNAL_ACTIONS,
]);
const FLOW_ICONS = [
  { name: 'Workflow', label: 'مسار عمل' }, { name: 'FolderKanban', label: 'ملفات' },
  { name: 'Code2', label: 'تطوير' }, { name: 'Database', label: 'بيانات' },
  { name: 'Globe2', label: 'ويب' }, { name: 'Sparkles', label: 'عام' },
];
const FLOW_COLORS = ['#17765a', '#507592', '#746391', '#a36b25', '#ae4d4e', '#3c7d73', '#55d6be', '#68a8ff', '#8d7cff', '#f4b860', '#f57777'];
function canSchedule(flow: AutomationWorkflow) { return !needsConfirmation(flow) && flow.steps.every((step) => step && !ONE_SHOT_ACTIONS.has(step.actionId)); }
function dateLabel(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
function timeAgo(value: string) {
  if (!value || Number.isNaN(new Date(value).getTime())) return '—';
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 1) return 'الآن';
  if (minutes < 60) return `منذ ${minutes} د`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `منذ ${hours} س`;
  return `منذ ${Math.floor(hours / 24)} يوم`;
}
function createBlankWorkflow(): AutomationWorkflow {
  const now = new Date().toISOString();
  return { id: makeId('flow'), name: 'أتمتة جديدة', description: '', category: 'الملفات', icon: 'Sparkles', color: '#55d6be', steps: [], favorite: false, createdAt: now, updatedAt: now };
}
function flowRisk(flow: AutomationWorkflow) {
  if (flow.steps.some((step) => step.actionId === 'dev.run-command')) return 'أمر محلي';
  if (needsConfirmation(flow)) return 'تغيير ملفات';
  if (flow.steps.some((step) => ['files.organize', 'files.rename-pattern', 'files.clean-empty', 'files.find-replace', 'files.copy-tree'].includes(step.actionId) && (step.config?.dryRun === true || step.config?.dryRun === 'true'))) return 'معاينة فقط';
  if (flow.steps.some((step) => EXTERNAL_ACTIONS.has(step.actionId) || step.actionId.startsWith('web.'))) return 'اتصال خارجي';
  if (flow.steps.some((step) => getAction(step.actionId)?.risk === 'write')) return 'إنشاء ملفات';
  return 'قراءة فقط';
}
function flowRiskClass(flow: AutomationWorkflow) {
  if (needsConfirmation(flow)) return 'risk-high';
  if (flow.steps.some((step) => EXTERNAL_ACTIONS.has(step.actionId) || step.actionId.startsWith('web.'))) return 'risk-web';
  if (flow.steps.some((step) => getAction(step.actionId)?.risk === 'write')) return 'risk-write';
  return 'risk-low';
}

export default function App() {
  const [page, setPage] = useState<Page>('home');
  const [theme, setTheme] = useState<Theme>(loadTheme());
  const [workflows, setWorkflows] = useState<AutomationWorkflow[]>(loadWorkflows);
  const [runs, setRuns] = useState<RunLog[]>(loadRuns);
  const [schedules, setSchedules] = useState<AppSchedule[]>(loadSchedules);
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<EditorState>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [runDetail, setRunDetail] = useState<RunLog | null>(null);
  const [liveRun, setLiveRun] = useState<{ name: string; events: RunEvent[]; total: number } | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [scheduleFlowId, setScheduleFlowId] = useState('');
  const [scheduleMinutes, setScheduleMinutes] = useState('60');
  const [category, setCategory] = useState('الكل');
  const [templateQuery, setTemplateQuery] = useState('');
  const [importError, setImportError] = useState('');
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmRequest | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const workflowsRef = useRef(workflows);
  const schedulesRef = useRef(schedules);
  const runningRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const runFunctionRef = useRef<(flow: AutomationWorkflow, opts?: { automatic?: boolean; showResult?: boolean }) => Promise<void>>(async () => {});

  useEffect(() => { saveWorkflows(workflows); workflowsRef.current = workflows; }, [workflows]);
  useEffect(() => { saveRuns(runs); }, [runs]);
  useEffect(() => { saveSchedules(schedules); schedulesRef.current = schedules; }, [schedules]);
  useEffect(() => { saveTheme(theme); document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { bridge.getSystemInfo().then(setSystemInfo).catch(() => undefined); }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !editor && !confirmation && !licenseOpen && !runDetail && !liveRun) {
        event.preventDefault();
        setPage('workflows');
        setMobileNavOpen(false);
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
      } else if (event.key === 'Escape') {
        if (confirmation) setConfirmation(null);
        else if (licenseOpen) setLicenseOpen(false);
        else if (runDetail) setRunDetail(null);
        else if (mobileNavOpen) setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmation, editor, licenseOpen, liveRun, mobileNavOpen, runDetail]);
  useEffect(() => {
    const timer = window.setTimeout(() => setToast(null), toast ? 4300 : 0);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const showToast = useCallback((message: string, kind: Toast['kind'] = 'info') => setToast({ message, kind }), []);

  const runWorkflowNow = useCallback(async (flow: AutomationWorkflow, opts: { automatic?: boolean; showResult?: boolean } = {}) => {
    const automatic = opts.automatic ?? false;
    const showResult = opts.showResult ?? true;
    if (runningRef.current) {
      if (!automatic) showToast('هناك تشغيل جارٍ بالفعل. انتظر حتى يكتمل.', 'info');
      return;
    }
    const requires = needsConfirmation(flow);
    if (automatic && requires) {
      showToast(`تم تجاوز الجدولة الآلية لـ «${flow.name}» لأنها تحتاج إلى تأكيد عند كل تشغيل.`, 'error');
      setSchedules((current) => current.map((schedule) => schedule.workflowId === flow.id ? { ...schedule, enabled: false } : schedule));
      return;
    }
    runningRef.current = true;
    setRunningId(flow.id);
    setLiveRun({ name: flow.name, events: [], total: flow.steps.length });
    const unsubscribe = bridge.onRunProgress((event) => setLiveRun((live) => live ? { ...live, events: [...live.events, event] } : live));
    try {
      const result = await bridge.runWorkflow(flow);
      setRuns((current) => [result, ...current].slice(0, 60));
      if (showResult) setRunDetail(result);
      if (result.status === 'success') showToast(`اكتملت «${flow.name}» بنجاح.`, 'success');
      else if (result.status === 'preview') showToast('اكتملت المعاينة — لم تُغيّر ملفات الجهاز.', 'info');
      else if (result.status === 'cancelled') showToast('تم إلغاء التشغيل؛ لم يتم تنفيذ أي خطوة.', 'info');
      else showToast('توقف التشغيل. افتح تفاصيل النتيجة لمعرفة السبب.', 'error');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر تشغيل الأتمتة.', 'error');
    } finally {
      unsubscribe();
      setLiveRun(null);
      setRunningId(null);
      runningRef.current = false;
    }
  }, [showToast]);
  runFunctionRef.current = runWorkflowNow;

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (runningRef.current) return;
      const now = Date.now();
      const due = schedulesRef.current.find((item) => item.enabled && new Date(item.nextRunAt).getTime() <= now);
      if (!due) return;
      const flow = workflowsRef.current.find((item) => item.id === due.workflowId);
      if (!flow) {
        setSchedules((current) => current.map((item) => item.id === due.id ? { ...item, enabled: false } : item));
        return;
      }
      if (!canSchedule(flow)) {
        setSchedules((current) => current.map((item) => item.id === due.id ? { ...item, enabled: false } : item));
        showToast(`أوقفنا جدولة «${flow.name}» لأنها تتطلب موافقة يدوية.`, 'error');
        return;
      }
      const nowIso = new Date(now).toISOString();
      setSchedules((current) => current.map((item) => item.id === due.id ? { ...item, lastRunAt: nowIso, nextRunAt: new Date(now + item.everyMinutes * 60000).toISOString() } : item));
      runFunctionRef.current(flow, { automatic: true, showResult: false });
    }, 10000);
    return () => window.clearInterval(timer);
  }, [showToast]);

  const currentTitle: Record<Page, string> = {
    home: 'نظرة عامة', workflows: 'الأتمتة الخاصة بك', library: 'مكتبة الأتمتة', schedules: 'الجدولة', activity: 'سجل التشغيل', integrations: 'الاتصالات', tutorial: 'دليل الاستخدام', settings: 'الإعدادات',
  };

  const saveWorkflow = (draft: AutomationWorkflow) => {
    if (!draft.name.trim()) { showToast('اكتب اسماً للأتمتة أولاً.', 'error'); return; }
    if (!draft.steps.length) { showToast('أضف خطوة واحدة على الأقل قبل الحفظ.', 'error'); return; }
    const now = new Date().toISOString();
    setWorkflows((current) => {
      const exists = current.some((flow) => flow.id === draft.id);
      return exists ? current.map((flow) => flow.id === draft.id ? { ...draft, updatedAt: now } : flow) : [{ ...draft, createdAt: now, updatedAt: now }, ...current];
    });
    setEditor(null);
    showToast('تم حفظ الأتمتة على هذا الجهاز.', 'success');
  };

  const createFromTemplate = (item: TemplateDefinition) => {
    setEditor({ workflow: makeWorkflowFromTemplate(item), isNew: true });
  };

  const toggleFavorite = (id: string) => setWorkflows((current) => current.map((flow) => flow.id === id ? { ...flow, favorite: !flow.favorite, updatedAt: new Date().toISOString() } : flow));
  const duplicateWorkflow = (flow: AutomationWorkflow) => {
    const duplicate: AutomationWorkflow = { ...flow, id: makeId('flow'), name: `${flow.name} — نسخة`, favorite: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), steps: flow.steps.map((step) => ({ ...step, id: makeId('step'), config: { ...step.config } })) };
    setWorkflows((current) => [duplicate, ...current]);
    showToast('تم إنشاء نسخة مستقلة من الأتمتة.', 'success');
  };
  const deleteWorkflow = (flow: AutomationWorkflow) => setConfirmation({
    title: 'حذف الأتمتة؟',
    message: `سيُحذف «${flow.name}» وكل مواعيدها. لا يمكن التراجع عن هذا الإجراء.`,
    confirmLabel: 'حذف الأتمتة',
    destructive: true,
    onConfirm: () => {
      setWorkflows((current) => current.filter((item) => item.id !== flow.id));
      setSchedules((current) => current.filter((item) => item.workflowId !== flow.id));
      showToast('تم حذف الأتمتة.', 'success');
    },
  });

  const addSchedule = () => {
    const flow = workflows.find((item) => item.id === scheduleFlowId);
    const minutes = Math.max(1, Math.min(10080, Number(scheduleMinutes) || 60));
    if (!flow) { showToast('اختر أتمتة أولاً.', 'error'); return; }
    if (!canSchedule(flow)) { showToast('هذه الأتمتة تحتوي على تغييرات أو أوامر وتتطلب موافقة يدوية؛ لا يمكن تشغيلها تلقائياً.', 'error'); return; }
    setConfirmation({
      title: 'تأكيد إنشاء الجدولة',
      message: bridge.desktop ? `ستعمل «${flow.name}» تلقائياً كل ${minutes.toLocaleString('ar-EG')} دقيقة، ما دام التطبيق مفتوحاً. لا يمكن جدولة الأوامر أو العمليات التي تحتاج موافقة.` : `في معاينة المتصفح، سيُسجّل موعد «${flow.name}» معاينةً كل ${minutes.toLocaleString('ar-EG')} دقيقة فقط؛ لن يصل إلى ملفات الجهاز أو ينفذ عمليات محلية.`,
      confirmLabel: 'تأكيد الجدولة',
      onConfirm: () => {
        const now = Date.now();
        const schedule: AppSchedule = { id: makeId('schedule'), workflowId: flow.id, everyMinutes: minutes, enabled: true, nextRunAt: new Date(now + minutes * 60000).toISOString() };
        setSchedules((current) => [schedule, ...current]);
        showToast(`تمت جدولة «${flow.name}» كل ${minutes.toLocaleString('ar-EG')} دقيقة.`, 'success');
      },
    });
  };
  const toggleSchedule = (id: string) => {
    const schedule = schedules.find((item) => item.id === id);
    if (!schedule) return;
    if (schedule.enabled) {
      setSchedules((current) => current.map((item) => item.id === id ? { ...item, enabled: false } : item));
      showToast('تم إيقاف الجدولة مؤقتاً.', 'info');
      return;
    }
    const flow = workflows.find((item) => item.id === schedule.workflowId);
    if (!flow || !canSchedule(flow)) { showToast('لم نتمكن من تفعيل هذه الجدولة؛ راجع الأتمتة أولاً.', 'error'); return; }
    setConfirmation({
      title: 'إعادة تفعيل الجدولة؟',
      message: bridge.desktop ? `ستُشغّل «${flow.name}» تلقائياً كل ${schedule.everyMinutes.toLocaleString('ar-EG')} دقيقة أثناء فتح التطبيق.` : `ستُسجّل «${flow.name}» كمعاينة كل ${schedule.everyMinutes.toLocaleString('ar-EG')} دقيقة في المتصفح؛ لن تُنفّذ أي عملية محلية.`,
      confirmLabel: 'تفعيل الجدولة',
      onConfirm: () => setSchedules((current) => current.map((item) => item.id === id ? { ...item, enabled: true, nextRunAt: new Date(Date.now() + item.everyMinutes * 60000).toISOString() } : item)),
    });
  };
  const deleteSchedule = (id: string) => {
    const schedule = schedules.find((item) => item.id === id);
    if (!schedule) return;
    const flow = workflows.find((item) => item.id === schedule.workflowId);
    setConfirmation({
      title: 'حذف هذه الجدولة؟',
      message: `سيُحذف موعد «${flow?.name || 'أتمتة غير متاحة'}» ولن يُشغّل تلقائياً بعد الآن.`,
      confirmLabel: 'حذف الجدولة',
      destructive: true,
      onConfirm: () => { setSchedules((current) => current.filter((item) => item.id !== id)); showToast('تم حذف الجدولة.', 'success'); },
    });
  };

  const exportBackup = () => {
    const blob = new Blob([JSON.stringify(exportWorkspace(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `m11-automate-backup-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('تم تنزيل نسخة احتياطية من التدفقات والجدولة.', 'success');
  };
  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('حجم النسخة الاحتياطية يتجاوز الحد (5 MB).');
      const data = JSON.parse(await file.text());
      const restored = parseWorkspaceBackup(data);
      setImportError('');
      setConfirmation({
        title: 'استبدال مساحة العمل بالنسخة؟',
        message: `تحتوي النسخة على ${restored.workflows.length.toLocaleString('ar-EG')} أتمتة و${restored.schedules.length.toLocaleString('ar-EG')} مواعيد. سيحل محتواها محل الأتمتة والمواعيد الحالية؛ سجل التشغيل لن يتغير.`,
        confirmLabel: 'استيراد النسخة',
        destructive: true,
        onConfirm: () => {
          setWorkflows(restored.workflows);
          setSchedules(restored.schedules);
          showToast('تم استيراد مساحة العمل بنجاح.', 'success');
        },
      });
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'تعذر قراءة ملف النسخة الاحتياطية.');
      showToast('فشل الاستيراد؛ لم يتم تغيير مساحة العمل.', 'error');
    } finally {
      event.target.value = '';
    }
  };
  const clearWorkspace = () => setConfirmation({
    title: 'مسح بيانات مساحة العمل؟',
    message: 'سيتم حذف الأتمتة وسجل التشغيل والمواعيد المحلية. صدّر نسخة احتياطية قبل المتابعة إن أردت الاحتفاظ بها.',
    confirmLabel: 'مسح البيانات',
    destructive: true,
    onConfirm: () => {
      localStorage.removeItem('m11-automate.workflows.v1');
      localStorage.removeItem('m11-automate.runs.v1');
      localStorage.removeItem('m11-automate.schedules.v1');
      window.location.reload();
    },
  });

  const setRoute = (next: Page) => { setPage(next); setMobileNavOpen(false); setSearch(''); };

  return (
    <div className={`app-shell theme-${theme}`}>
      <Sidebar page={page} setPage={setRoute} workflowsCount={workflows.length} desktop={bridge.desktop} mobileOpen={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />
      <main className="app-main">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="فتح القائمة" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(true)}><Menu size={20} /></button>
          <div className="topbar-title"><span className="topbar-kicker">مساحة عمل محلية</span><h1>{currentTitle[page]}</h1></div>
          <div className="topbar-tools">
            <form className="global-search" role="search" onSubmit={(event) => { event.preventDefault(); setPage('workflows'); }}>
              <Search size={17} />
              <input ref={searchInputRef} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ابحث في الأتمتة" aria-label="ابحث في الأتمتة" />
              <kbd>{bridge.platform === 'darwin' ? '⌘ K' : 'Ctrl K'}</kbd>
            </form>
            <span className={`local-status ${bridge.desktop ? 'is-desktop' : 'is-preview'}`}><i />{bridge.desktop ? 'يعمل محلياً' : 'معاينة ويب'}</span>
            <button className="icon-button theme-toggle" aria-label={theme === 'dark' ? 'تفعيل الوضع الفاتح' : 'تفعيل الوضع الداكن'} title={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button className="topbar-create" onClick={() => setEditor({ workflow: createBlankWorkflow(), isNew: true })}><Plus size={17} /> <span>أتمتة جديدة</span></button>
          </div>
        </header>

        <div className="page-content">
          {page === 'home' && <Dashboard desktop={bridge.desktop} workflows={workflows} runs={runs} schedules={schedules} runningId={runningId} onNavigate={setRoute} onCreate={() => setEditor({ workflow: createBlankWorkflow(), isNew: true })} onRun={(flow) => runWorkflowNow(flow)} onUseTemplate={createFromTemplate} onOpenRun={setRunDetail} />}
          {page === 'workflows' && <WorkflowsPage desktop={bridge.desktop} workflows={workflows} runs={runs} query={search} onQuery={setSearch} onCreate={() => setEditor({ workflow: createBlankWorkflow(), isNew: true })} onRun={(flow) => runWorkflowNow(flow)} onEdit={(flow) => setEditor({ workflow: flow, isNew: false })} onDuplicate={duplicateWorkflow} onDelete={deleteWorkflow} onFavorite={toggleFavorite} runningId={runningId} />}
          {page === 'library' && <LibraryPage query={templateQuery} setQuery={setTemplateQuery} category={category} setCategory={setCategory} onUse={createFromTemplate} />}
          {page === 'schedules' && <SchedulesPage desktop={bridge.desktop} workflows={workflows} schedules={schedules} flowId={scheduleFlowId} setFlowId={setScheduleFlowId} minutes={scheduleMinutes} setMinutes={setScheduleMinutes} onAdd={addSchedule} onToggle={toggleSchedule} onDelete={deleteSchedule} onRun={(flow) => runWorkflowNow(flow)} />}
          {page === 'activity' && <ActivityPage runs={runs} onClear={() => setConfirmation({ title: 'مسح سجل التشغيل؟', message: 'سيُحذف سجل العمليات المحفوظ على هذا الجهاز فقط.', confirmLabel: 'مسح السجل', destructive: true, onConfirm: () => { setRuns([]); showToast('تم مسح سجل التشغيل.', 'success'); } })} onOpen={setRunDetail} />}
          {page === 'integrations' && <IntegrationsPage desktop={bridge.desktop} platform={systemInfo?.platform || bridge.platform} />}
          {page === 'tutorial' && <WalkthroughPage />}
          {page === 'settings' && <SettingsPage theme={theme} setTheme={setTheme} desktop={bridge.desktop} systemInfo={systemInfo} onExport={exportBackup} onImport={() => importInput.current?.click()} importError={importError} onClear={clearWorkspace} onReadLicense={() => setLicenseOpen(true)} />}
        </div>
      </main>

      {editor && <WorkflowEditor workflow={editor.workflow} isNew={editor.isNew} onClose={() => setEditor(null)} onSave={saveWorkflow} onToast={showToast} onRequestConfirm={setConfirmation} />}
      {liveRun && <RunProgressModal data={liveRun} desktop={bridge.desktop} />}
      {runDetail && <RunDetailModal run={runDetail} onClose={() => setRunDetail(null)} />}
      {licenseOpen && <LicenseModal onClose={() => setLicenseOpen(false)} />}
      {confirmation && <ConfirmModal request={confirmation} onCancel={() => setConfirmation(null)} onConfirm={() => { const callback = confirmation.onConfirm; setConfirmation(null); callback(); }} />}
      {toast && <div className={`toast toast-${toast.kind || 'info'}`} role="status"><span className="toast-icon">{toast.kind === 'success' ? <CheckCircle2 size={18} /> : toast.kind === 'error' ? <CircleAlert size={18} /> : <Sparkles size={18} />}</span>{toast.message}<button aria-label="إغلاق" onClick={() => setToast(null)}><X size={15} /></button></div>}
      <input ref={importInput} className="visually-hidden" type="file" accept="application/json,.json" onChange={handleImport} />
    </div>
  );
}

function Sidebar({ page, setPage, workflowsCount, desktop, mobileOpen, onClose }: { page: Page; setPage: (page: Page) => void; workflowsCount: number; desktop: boolean; mobileOpen: boolean; onClose: () => void }) {
  const navGroups: Array<{ label: string; items: Array<{ id: Page; title: string; icon: LucideIcon; badge?: number }> }> = [
    { label: 'مساحة العمل', items: [{ id: 'home', title: 'نظرة عامة', icon: LayoutDashboard }, { id: 'workflows', title: 'أتمتتي', icon: WorkflowIcon, badge: workflowsCount }, { id: 'library', title: 'مكتبة القوالب', icon: LibraryBig }] },
    { label: 'التشغيل', items: [{ id: 'schedules', title: 'الجدولة', icon: CalendarClock }, { id: 'activity', title: 'سجل التشغيل', icon: Activity }, { id: 'integrations', title: 'الاتصالات', icon: PlugZap }] },
    { label: 'التعلّم', items: [{ id: 'tutorial', title: 'فيديو الشرح', icon: CirclePlay }] },
  ];
  return <>
    {mobileOpen && <button className="sidebar-scrim" aria-label="إغلاق القائمة" onClick={onClose} />}
    <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
      <div className="brand-row">
        <div className="brand-mark"><span>M</span><i>11</i></div>
        <div className="brand-text"><strong>M11<span> Automate</span></strong><small>استوديو الأتمتة</small></div>
        <button className="icon-button sidebar-close" onClick={onClose} aria-label="إغلاق القائمة"><X size={18} /></button>
      </div>
      <div className="workspace-select"><div className="workspace-avatar">M</div><div><strong>مساحة M-Eleven</strong><small><i />{desktop ? 'تخزين محلي · سطح المكتب' : 'تخزين المتصفح · معاينة فقط'}</small></div></div>
      <nav className="sidebar-nav">
        {navGroups.map((group) => <div className="nav-group" key={group.label}>
          <span className="nav-label">{group.label}</span>
          {group.items.map((item) => <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => setPage(item.id)}><item.icon size={18} strokeWidth={1.8} /><span>{item.title}</span>{item.badge !== undefined && <em>{item.badge}</em>}{page === item.id && <i className="nav-active-mark" />}</button>)}
        </div>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="tip-card"><div className="tip-icon"><ShieldCheck size={17} /></div><strong>خصوصيتك بيدك</strong><p>لا حساب سحابياً ولا رفع تلقائياً. افحص تفاصيل كل تشغيل قبل أن يبدأ.</p><button onClick={() => setPage('integrations')}>كيف يعمل الوصول؟ <ArrowLeft size={14} /></button></div>
        <button className={`nav-item settings-nav ${page === 'settings' ? 'active' : ''}`} onClick={() => setPage('settings')}><Settings2 size={18} /><span>الإعدادات</span><ChevronLeft size={14} className="settings-chevron" /></button>
        <div className="sidebar-credit"><span className="credit-dot" /> صُنع بعناية بواسطة <b>M-Eleven</b></div>
      </div>
    </aside>
  </>;
}

function PageHeading({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description: string; action?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow && <span>{eyebrow}</span>}</div><h2>{title}</h2><p>{description}</p></div>{action && <div className="page-heading-action">{action}</div>}</div>;
}

function Dashboard({ desktop, workflows, runs, schedules, runningId, onNavigate, onCreate, onRun, onUseTemplate, onOpenRun }: { desktop: boolean; workflows: AutomationWorkflow[]; runs: RunLog[]; schedules: AppSchedule[]; runningId: string | null; onNavigate: (page: Page) => void; onCreate: () => void; onRun: (flow: AutomationWorkflow) => void; onUseTemplate: (item: TemplateDefinition) => void; onOpenRun: (run: RunLog) => void }) {
  const completedRuns = runs.filter((run) => run.status === 'success' || run.status === 'failed');
  const successfulRuns = runs.filter((run) => run.status === 'success').length;
  const successRate = completedRuns.length ? Math.round((successfulRuns / completedRuns.length) * 100) : null;
  const favorites = workflows.filter((flow) => flow.favorite).slice(0, 3);
  const recommended = favorites.length ? favorites : workflows.slice(0, 3);
  const dayRuns = Array.from({ length: 7 }, (_, index) => {
    const day = new Date();
    day.setDate(day.getDate() - (6 - index));
    const count = runs.filter((run) => {
      const started = new Date(run.startedAt);
      return !Number.isNaN(started.getTime()) && started.toDateString() === day.toDateString();
    }).length;
    return { label: new Intl.DateTimeFormat('ar-EG', { weekday: 'short' }).format(day), count };
  });
  const maxRuns = Math.max(1, ...dayRuns.map((item) => item.count));
  const availableTemplates = TEMPLATES.slice(0, 3);
  const activeSchedules = schedules.filter((item) => item.enabled).length;
  const platformStatus = desktop ? 'تطبيق سطح المكتب' : 'معاينة المتصفح';

  return <div className="dashboard-page">
    <section className="dashboard-intro">
      <div className="dashboard-intro-main">
        <div className="intro-eyebrow"><span className={`status-indicator ${desktop ? 'is-ready' : 'is-limited'}`} /> مساحة عمل محلية</div>
        <h2>كل مهمة متكررة،<br /><span>لها مسار أوضح.</span></h2>
        <p>أنشئ تدفقاتك، راجع خطواتها، وشغّلها على جهازك مع بقاء القرار والبيانات بيدك.</p>
        <div className="intro-actions">
          <button className="button-primary" onClick={onCreate}><Plus size={17} /> إنشاء أتمتة</button>
          <button className="button-outline" onClick={() => onNavigate('library')}>استعراض القوالب <ArrowLeft size={15} /></button>
          <button className="button-ghost video-cta" onClick={() => onNavigate('tutorial')}><CirclePlay size={16} /> شاهد فيديو الشرح</button>
        </div>
      </div>
      <aside className="dashboard-context">
        <div className="context-icon"><ShieldCheck size={19} /></div>
        <div className="context-copy"><small>حالة مساحة العمل</small><strong>{platformStatus}</strong><p>{desktop ? 'الوصول إلى الجهاز عبر إجراءات محددة وبموافقتك.' : 'المتصفح يعرض معاينة فقط؛ لا يصل إلى ملفات الجهاز.'}</p></div>
        <div className="context-foot"><span><HardDrive size={14} /> تخزين محلي</span><span><LockKeyhole size={14} /> لا رفع تلقائي</span></div>
      </aside>
    </section>

    <section className="metric-grid" aria-label="ملخص مساحة العمل">
      <MetricCard icon={<WorkflowIcon size={18} />} label="الأتمتة" value={workflows.length.toLocaleString('ar-EG')} detail="مسارات محفوظة على هذا الجهاز" accent="mint" />
      <MetricCard icon={<Activity size={18} />} label="التشغيلات" value={runs.length.toLocaleString('ar-EG')} detail="آخر 60 نتيجة في السجل المحلي" accent="blue" />
      <MetricCard icon={<CircleCheck size={18} />} label="معدل النجاح" value={successRate === null ? '—' : `${successRate.toLocaleString('ar-EG')}٪`} detail={successRate === null ? 'يظهر بعد أول تنفيذ فعلي' : 'من التنفيذات المكتملة'} accent="violet" />
      <MetricCard icon={<CalendarClock size={18} />} label="مواعيد نشطة" value={activeSchedules.toLocaleString('ar-EG')} detail="تعمل ما دام التطبيق مفتوحاً" accent="amber" />
    </section>

    <div className="dashboard-columns">
      <div className="dashboard-main-column">
        <section className="panel chart-panel">
          <div className="panel-heading"><div><span className="section-eyebrow">نظرة على الأسبوع</span><h3>نشاط التشغيل</h3></div><button className="text-button" onClick={() => onNavigate('activity')}>فتح السجل <ArrowLeft size={14} /></button></div>
          <div className="chart-meta"><div><strong>{dayRuns.reduce((total, day) => total + day.count, 0).toLocaleString('ar-EG')}</strong><span>تشغيل خلال آخر 7 أيام</span></div><span className="chart-legend"><i /> عدد التشغيلات لكل يوم</span></div>
          <div className="activity-chart" role="img" aria-label="عدد مرات التشغيل خلال الأيام السبعة الماضية">
            <div className="chart-lines" aria-hidden="true"><i /><i /><i /><i /></div>
            {dayRuns.map((day, index) => <div className="chart-column" key={`${day.label}-${index}`}><div className="chart-bar-wrap"><div className={`chart-bar ${day.count ? 'has-data' : ''}`} style={{ height: `${day.count ? Math.max(14, (day.count / maxRuns) * 100) : 3}%` }} title={`${day.count.toLocaleString('ar-EG')} تشغيل`} /></div><small>{day.label}</small></div>)}
          </div>
          <div className="chart-bottom-note"><span><i /> البيانات محفوظة محلياً</span><span>آخر 7 أيام</span></div>
        </section>

        <section className="panel recent-panel">
          <div className="panel-heading"><div><span className="section-eyebrow">سجلّك</span><h3>أحدث عمليات التشغيل</h3></div><button className="text-button" onClick={() => onNavigate('activity')}>كل العمليات <ArrowLeft size={14} /></button></div>
          {runs.length ? <div className="recent-list">{runs.slice(0, 5).map((run) => <button className="recent-row" key={run.id} onClick={() => onOpenRun(run)}><RunStatusIcon status={run.status} /><span className="recent-flow"><strong>{run.workflowName}</strong><small>{run.summary}</small></span><time>{timeAgo(run.startedAt)}</time><ChevronLeft size={15} /></button>)}</div> : <EmptyState icon={<History size={20} />} title="سجلّك بانتظار أول تشغيل" text="عند تشغيل أتمتة، ستظهر هنا النتيجة والوقت وتفاصيل كل خطوة." action={<button className="text-button" onClick={() => onNavigate('workflows')}>عرض الأتمتة <ArrowLeft size={14} /></button>} compact />}
        </section>
      </div>

      <aside className="dashboard-side-column">
        <section className="panel favorite-panel">
          <div className="panel-heading"><div><span className="section-eyebrow">وصول سريع</span><h3>{favorites.length ? 'الأتمتة المفضلة' : 'أتمتتك'}</h3></div><button className="icon-button tiny" onClick={() => onNavigate('workflows')} title="إدارة الأتمتة" aria-label="إدارة الأتمتة"><ArrowUpLeft size={16} /></button></div>
          {recommended.length ? <div className="favorite-list">{recommended.map((flow) => <div className="favorite-row" key={flow.id}><div className="flow-icon small" style={{ '--accent': flow.color } as CSSProperties}><AppIcon name={flow.icon} size={17} /></div><button className="favorite-name" onClick={() => onNavigate('workflows')}><strong>{flow.name}</strong><small>{flow.steps.length.toLocaleString('ar-EG')} خطوات · {flow.category}</small></button><button className={`icon-button run-mini ${runningId === flow.id ? 'is-running' : ''}`} disabled={Boolean(runningId)} onClick={() => onRun(flow)} aria-label={`${desktop ? 'تشغيل' : 'معاينة'} ${flow.name}`}>{runningId === flow.id ? <LoaderCircle size={14} className="spin" /> : desktop ? <Play size={14} fill="currentColor" /> : <Eye size={14} />}</button></div>)}</div> : <EmptyState icon={<WorkflowIcon size={18} />} title="ابدأ بأتمتتك الأولى" text="أنشئ مساراً جديداً أو اختر قالباً لتعديله." compact />}
          <button className="panel-footer-button" onClick={() => onNavigate('workflows')}>إدارة جميع الأتمتة <ArrowLeft size={14} /></button>
        </section>

        <section className="panel templates-panel">
          <div className="panel-heading"><div><span className="section-eyebrow">بداية عملية</span><h3>قوالب مختارة</h3></div><button className="text-button" onClick={() => onNavigate('library')}>المكتبة <ArrowLeft size={14} /></button></div>
          <div className="mini-template-list">{availableTemplates.map((item) => <button className="mini-template" key={item.id} onClick={() => onUseTemplate(item)}><span className="template-mark" style={{ '--accent': item.color } as CSSProperties}><AppIcon name={item.icon} size={16} /></span><span><strong>{item.name}</strong><small>{item.category}</small></span><ChevronLeft size={15} /></button>)}</div>
        </section>

        <button className="schedule-shortcut" onClick={() => onNavigate('schedules')}><span className="schedule-shortcut-icon"><CalendarClock size={17} /></span><span><strong>التشغيل المجدول</strong><small>{activeSchedules ? `${activeSchedules.toLocaleString('ar-EG')} مواعيد نشطة` : 'إدارة المواعيد الآلية'}</small></span><ArrowLeft size={15} /></button>
      </aside>
    </div>
  </div>;
}
function MetricCard({ icon, label, value, detail, accent }: { icon: ReactNode; label: string; value: string; detail: string; accent: string }) {
  return <article className={`metric-card metric-${accent}`}><div className="metric-top"><span className="metric-icon" aria-hidden="true">{icon}</span><span className="metric-label">{label}</span></div><strong className="metric-value">{value}</strong><small>{detail}</small></article>;
}

function RunStatusIcon({ status }: { status: RunLog['status'] }) {
  if (status === 'success') return <span className="run-status-icon status-success"><CheckCircle2 size={17} /></span>;
  if (status === 'failed') return <span className="run-status-icon status-failed"><CircleAlert size={17} /></span>;
  if (status === 'cancelled') return <span className="run-status-icon status-cancelled"><CircleStop size={17} /></span>;
  return <span className="run-status-icon status-preview"><ShieldCheck size={17} /></span>;
}

function EmptyState({ icon, title, text, action, compact = false }: { icon: ReactNode; title: string; text: string; action?: ReactNode; compact?: boolean }) {
  return <div className={`empty-state ${compact ? 'empty-compact' : ''}`}><div className="empty-icon">{icon}</div><strong>{title}</strong><p>{text}</p>{action && <div className="empty-action">{action}</div>}</div>;
}

function WorkflowsPage({ desktop, workflows, runs, query, onQuery, onCreate, onRun, onEdit, onDuplicate, onDelete, onFavorite, runningId }: { desktop: boolean; workflows: AutomationWorkflow[]; runs: RunLog[]; query: string; onQuery: (q: string) => void; onCreate: () => void; onRun: (flow: AutomationWorkflow) => void; onEdit: (flow: AutomationWorkflow) => void; onDuplicate: (flow: AutomationWorkflow) => void; onDelete: (flow: AutomationWorkflow) => void; onFavorite: (id: string) => void; runningId: string | null }) {
  const [filter, setFilter] = useState<'all' | 'favorite'>('all');
  const filtered = workflows.filter((flow) => (filter === 'all' || flow.favorite) && `${flow.name} ${flow.description} ${flow.category}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="content-page">
    <PageHeading eyebrow="مساحة العمل" title="الأتمتة الخاصة بك" description="أنشئ مسارات عملك، عدّل خطواتها، أو شغّلها بنقرة واحدة." action={<button className="button-primary" onClick={onCreate}><Plus size={17} /> إنشاء أتمتة</button>} />
    <div className="toolbar panel"><div className="toolbar-tabs"><button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>الكل <span>{workflows.length.toLocaleString('ar-EG')}</span></button><button type="button" aria-pressed={filter === 'favorite'} className={filter === 'favorite' ? 'selected' : ''} onClick={() => setFilter('favorite')}><Star size={14} /> المفضلة</button></div><label className="toolbar-search"><Search size={16} /><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="ابحث بالاسم أو الوصف" aria-label="ابحث في الأتمتة" /><Filter size={15} /></label></div>
    {filtered.length ? <div className="workflow-grid">{filtered.map((flow) => <WorkflowCard key={flow.id} desktop={desktop} flow={flow} runs={runs.filter((run) => run.workflowId === flow.id)} onRun={() => onRun(flow)} onEdit={() => onEdit(flow)} onDuplicate={() => onDuplicate(flow)} onDelete={() => onDelete(flow)} onFavorite={() => onFavorite(flow.id)} running={runningId === flow.id} />)}</div> : <EmptyState icon={<WorkflowIcon size={22} />} title={query ? 'لا توجد نتائج مطابقة' : filter === 'favorite' ? 'لا توجد أتمتة مفضلة' : 'ابدأ ببناء أول أتمتة'} text={query ? 'جرّب كلمة مختلفة أو امسح البحث.' : 'استخدم قالباً جاهزاً أو ابنِ تدفقاً يناسب عملك.'} action={<button className="button-primary" onClick={onCreate}><Plus size={16} /> إنشاء أتمتة</button>} />}
    <div className="local-storage-hint"><ShieldCheck size={15} /> تُحفظ التدفقات على هذا الجهاز فقط. استخدم صفحة الإعدادات لتصدير نسخة احتياطية.</div>
  </div>;
}

function WorkflowCard({ desktop, flow, runs, onRun, onEdit, onDuplicate, onDelete, onFavorite, running }: { desktop: boolean; flow: AutomationWorkflow; runs: RunLog[]; onRun: () => void; onEdit: () => void; onDuplicate: () => void; onDelete: () => void; onFavorite: () => void; running: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const latest = runs[0];
  return <article className="workflow-card panel">
    <div className="workflow-card-top"><div className="flow-icon" style={{ '--accent': flow.color } as CSSProperties}><AppIcon name={flow.icon} size={20} /></div><div className="workflow-menu-wrap"><button className={`icon-button tiny ${menuOpen ? 'active' : ''}`} aria-label="المزيد" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}><MoreHorizontal size={19} /></button>{menuOpen && <><button className="menu-dismiss" aria-label="إغلاق القائمة" onClick={() => setMenuOpen(false)} /><div className="context-menu"><button onClick={() => { onEdit(); setMenuOpen(false); }}><PencilLine size={15} /> تعديل</button><button onClick={() => { onDuplicate(); setMenuOpen(false); }}><Copy size={15} /> إنشاء نسخة</button><button className="danger-action" onClick={() => { onDelete(); setMenuOpen(false); }}><Trash2 size={15} /> حذف</button></div></>}</div></div>
    <div className="workflow-title-row"><h3>{flow.name}</h3><button type="button" aria-pressed={flow.favorite} className={`favorite-button ${flow.favorite ? 'is-favorite' : ''}`} onClick={onFavorite} aria-label={flow.favorite ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}><Star size={16} fill={flow.favorite ? 'currentColor' : 'none'} /></button></div>
    <p className="workflow-description">{flow.description || 'مسار عمل مخصص على جهازك.'}</p>
    <div className="workflow-tags"><span className="category-chip">{flow.category}</span><span>{flow.steps.length} خطوات</span><span className="risk-dot"><i className={flowRiskClass(flow)} />{flowRisk(flow)}</span></div>
    <div className="workflow-card-bottom"><div className="last-run"><span className="last-run-icon">{latest ? <RunStatusIcon status={latest.status} /> : <Clock3 size={14} />}</span><span>{latest ? timeAgo(latest.startedAt) : 'لم تشغّل بعد'}</span></div><div className="workflow-actions"><button className="button-outline small-button" onClick={onEdit}>تعديل</button><button className="run-button" aria-label={`${desktop ? 'تشغيل' : 'معاينة'} ${flow.name}`} onClick={onRun} disabled={running}>{running ? <LoaderCircle size={16} className="spin" /> : desktop ? <Play size={15} fill="currentColor" /> : <Eye size={15} />}<span>{running ? (desktop ? 'يعمل...' : 'جارٍ المعاينة...') : desktop ? 'تشغيل' : 'معاينة'}</span></button></div></div>
  </article>;
}

function LibraryPage({ query, setQuery, category, setCategory, onUse }: { query: string; setQuery: (q: string) => void; category: string; setCategory: (category: string) => void; onUse: (item: TemplateDefinition) => void }) {
  const filtered = TEMPLATES.filter((item) => (category === 'الكل' || item.category === category) && `${item.name} ${item.description} ${item.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="content-page">
    <PageHeading eyebrow="ابدأ من نقطة قوية" title="مكتبة الأتمتة" description="قوالب عملية للملفات والمطورين والبيانات والويب. كل قالب قابل للتعديل قبل التشغيل." />
    <div className="library-intro"><div className="library-intro-icon"><Blocks size={23} /></div><div><strong>قوالب واضحة، بدون مفاجآت</strong><p>العمليات الحساسة تبدأ بوضع المعاينة. افحص كل خطوة ثم عدّل الإعدادات بما يناسبك.</p></div><span className="template-count">{TEMPLATES.length} قالباً</span></div>
    <div className="library-toolbar"><div className="category-tabs">{CATEGORIES.map((item) => <button className={category === item ? 'selected' : ''} aria-pressed={category === item} key={item} onClick={() => setCategory(item)}>{item}</button>)}</div><label className="toolbar-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث في القوالب..." /></label></div>
    {filtered.length ? <div className="template-grid">{filtered.map((item) => <TemplateCard key={item.id} item={item} onUse={() => onUse(item)} />)}</div> : <EmptyState icon={<Search size={22} />} title="لم نجد قالباً بهذا الوصف" text="غيّر كلمات البحث أو جرّب تصنيفاً آخر." />}
    <div className="library-footer-note"><ShieldCheck size={16} /><span>القوالب لا تعمل تلقائياً. كل تشغيل يدوي وتبقى بياناتك محلية.</span></div>
  </div>;
}

function TemplateCard({ item, onUse }: { item: TemplateDefinition; onUse: () => void }) {
  const actionNames = item.steps.map((step) => getAction(step.actionId)?.title).filter(Boolean);
  return <article className="template-card panel">
    <div className="template-card-head"><span className="template-icon" style={{ '--accent': item.color } as CSSProperties}><AppIcon name={item.icon} size={20} /></span><span className="template-category">{item.category}</span><span className="template-step-count">{item.steps.length.toLocaleString('ar-EG')} خطوات</span></div>
    <h3>{item.name}</h3><p>{item.description}</p>
    <div className="template-tags">{item.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>
    <div className="template-action-preview"><span className="mini-step-dot" /><span>{actionNames.join(' ← ')}</span></div>
    <button className="button-outline use-template" onClick={onUse}><Plus size={15} /> استخدام القالب <ArrowLeft size={14} /></button>
  </article>;
}

function SchedulesPage({ desktop, workflows, schedules, flowId, setFlowId, minutes, setMinutes, onAdd, onToggle, onDelete, onRun }: { desktop: boolean; workflows: AutomationWorkflow[]; schedules: AppSchedule[]; flowId: string; setFlowId: (id: string) => void; minutes: string; setMinutes: (minutes: string) => void; onAdd: () => void; onToggle: (id: string) => void; onDelete: (id: string) => void; onRun: (flow: AutomationWorkflow) => void }) {
  const eligible = workflows.filter(canSchedule);
  return <div className="content-page">
    <PageHeading eyebrow="التشغيل المتكرر" title="جدولة الأتمتة" description="حدّد تكرار المهام الآمنة. يعمل المجدول أثناء بقاء تطبيق M11 Automate مفتوحاً." />
    <div className="scheduler-notice"><div className="notice-icon"><Clock3 size={18} /></div><div><strong>ملاحظة مهمة حول الجدولة</strong><p>{desktop ? 'لا يعمل التطبيق كخدمة خلفية عند إغلاقه. تحفظ المواعيد محلياً وتستأنف عند فتح التطبيق؛ وقد تُتجاوز المهام التي تحتاج موافقة يدوية.' : 'لا يعمل التطبيق كخدمة خلفية عند إغلاقه. في معاينة المتصفح ستُسجّل المواعيد معاينات فقط، دون الوصول إلى ملفات الجهاز.'}</p></div><span className="notice-chip">محلي فقط</span></div>
    <section className="schedule-create panel"><div className="schedule-create-copy"><div className="schedule-add-icon"><CalendarPlus size={19} /></div><div><h3>جدولة أتمتة جديدة</h3><p>اختر تدفقاً آمناً وحدد الفاصل الزمني بالدقائق.</p></div></div><div className="schedule-create-fields"><label className="field-label">الأتمتة<select value={flowId} onChange={(event) => setFlowId(event.target.value)}><option value="">اختر أتمتة...</option>{eligible.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}</option>)}</select></label><label className="field-label interval-field">كل كم دقيقة؟<div className="interval-input"><input type="number" min={1} max={10080} value={minutes} onChange={(event) => setMinutes(event.target.value)} /><span>دقيقة</span></div></label><button className="button-primary" onClick={onAdd}><Plus size={16} /> إضافة جدولة</button></div><small className="schedule-safe-hint"><ShieldCheck size={14} /> تُستبعد أوامر النظام والكتابات ذات الاسم الثابت لمنع تشغيل غير مقصود أو استبدال ملفات.</small></section>
    <div className="section-title-row"><div><span className="section-eyebrow">مواعيدك</span><h3>التشغيلات المجدولة <span className="count-pill">{schedules.length}</span></h3></div><span className="scheduler-state"><i /> المجدول يعمل أثناء فتح التطبيق</span></div>
    {schedules.length ? <div className="schedule-list">{schedules.map((schedule) => {
      const flow = workflows.find((item) => item.id === schedule.workflowId);
      return <article className={`schedule-card panel ${!schedule.enabled ? 'schedule-disabled' : ''}`} key={schedule.id}><div className="schedule-card-icon" style={{ '--accent': flow?.color || '#55d6be' } as CSSProperties}><AppIcon name={flow?.icon} size={19} /></div><div className="schedule-card-name"><strong>{flow?.name || 'أتمتة محذوفة'}</strong><span>كل {schedule.everyMinutes} دقيقة · {flow?.category || 'غير متاح'}</span></div><div className="schedule-times"><div><small>التشغيل التالي</small><strong>{schedule.enabled ? dateLabel(schedule.nextRunAt) : 'موقوف مؤقتاً'}</strong></div><div><small>آخر تشغيل</small><strong>{schedule.lastRunAt ? dateLabel(schedule.lastRunAt) : 'لم يبدأ بعد'}</strong></div></div><span className={`schedule-badge ${schedule.enabled ? 'enabled' : ''}`}><i />{schedule.enabled ? 'نشط' : 'متوقف'}</span><div className="schedule-controls"><button className="icon-button" title={schedule.enabled ? 'إيقاف مؤقت' : 'تفعيل'} onClick={() => onToggle(schedule.id)}>{schedule.enabled ? <CircleStop size={17} /> : <Play size={16} />}</button>{flow && <button className="icon-button" title={desktop ? 'تشغيل الآن' : 'معاينة الآن'} aria-label={`${desktop ? 'تشغيل' : 'معاينة'} ${flow.name}`} onClick={() => onRun(flow)}><CirclePlay size={17} /></button>}<button className="icon-button danger-icon" title="حذف الجدولة" onClick={() => onDelete(schedule.id)}><Trash2 size={16} /></button></div></article>;
    })}</div> : <EmptyState icon={<CalendarClock size={23} />} title="لا توجد مواعيد بعد" text="أضف أول جدولة لتشغيل تدفق آمن بشكل متكرر أثناء فتح التطبيق." />}
  </div>;
}

function ActivityPage({ runs, onClear, onOpen }: { runs: RunLog[]; onClear: () => void; onOpen: (run: RunLog) => void }) {
  const [filter, setFilter] = useState<'all' | RunLog['status']>('all');
  const visible = runs.filter((run) => filter === 'all' || run.status === filter);
  const completed = runs.filter((run) => run.status === 'success').length;
  return <div className="content-page">
    <PageHeading eyebrow="الشفافية أولاً" title="سجل التشغيل" description="راجع كل عملية، مخرجاتها، ووقت تنفيذها. السجل يبقى على جهازك." action={runs.length > 0 ? <button className="button-outline danger-outline" onClick={onClear}><Trash2 size={15} /> مسح السجل</button> : undefined} />
    <div className="activity-summary-grid"><div className="summary-card panel"><span className="summary-icon summary-mint"><Activity size={17} /></span><div><small>إجمالي التشغيلات</small><strong>{runs.length.toLocaleString('ar-EG')}</strong></div></div><div className="summary-card panel"><span className="summary-icon summary-green"><CheckCircle2 size={17} /></span><div><small>اكتمل بنجاح</small><strong>{completed.toLocaleString('ar-EG')}</strong></div></div><div className="summary-card panel"><span className="summary-icon summary-red"><CircleAlert size={17} /></span><div><small>تحتاج مراجعة</small><strong>{runs.filter((run) => run.status === 'failed').length.toLocaleString('ar-EG')}</strong></div></div></div>
    <div className="activity-toolbar panel"><div className="activity-filter-tabs">{[{ id: 'all', label: 'الكل' }, { id: 'success', label: 'ناجح' }, { id: 'failed', label: 'متوقف' }, { id: 'cancelled', label: 'ملغي' }, { id: 'preview', label: 'معاينة' }].map((item) => <button key={item.id} className={filter === item.id ? 'selected' : ''} aria-pressed={filter === item.id} onClick={() => setFilter(item.id as typeof filter)}>{item.label}</button>)}</div><span><History size={14} /> آخر 60 عملية محفوظة محلياً</span></div>
    {visible.length ? <div className="activity-table panel"><div className="activity-table-head"><span>الحالة</span><span>الأتمتة</span><span>النتيجة</span><span>المدة</span><span>التاريخ</span><span /></div>{visible.map((run) => <button className="activity-table-row" key={run.id} onClick={() => onOpen(run)}><RunStatusIcon status={run.status} /><span className="activity-flow-name"><strong>{run.workflowName}</strong><small>{run.events.length} خطوة</small></span><span className={`activity-status-text status-text-${run.status}`}>{run.status === 'success' ? 'اكتملت' : run.status === 'failed' ? 'توقفت' : run.status === 'cancelled' ? 'ملغاة' : 'معاينة'}</span><span className="duration-cell">{run.durationMs < 1000 ? `${run.durationMs} مللي` : `${(run.durationMs / 1000).toFixed(1)} ث`}</span><time>{dateLabel(run.startedAt)}</time><ChevronLeft size={16} /></button>)}</div> : <EmptyState icon={<History size={23} />} title={filter === 'all' ? 'سجل التشغيل فارغ' : 'لا توجد نتائج بهذا الفلتر'} text={filter === 'all' ? 'ابدأ تشغيل تدفق، وستجد هنا ملخصاً كاملاً لكل خطوة.' : 'جرّب عرض كل عمليات التشغيل.'} />}
  </div>;
}

function IntegrationsPage({ desktop, platform }: { desktop: boolean; platform: string }) {
  const items = [
    { icon: FolderOpen, name: 'نظام الملفات المحلي', desc: 'قراءة ونسخ وتنظيم الملفات في المسارات التي تختارها.', status: desktop ? 'متصل' : 'يتطلب تطبيق سطح المكتب', color: 'mint', tags: ['ملفات', 'محلي'] },
    { icon: SquareTerminal, name: 'أدوات المطور', desc: 'أوامر Git، تشغيل اختبارات المشروع، وأوامر النظام بموافقتك.', status: desktop ? 'متصل' : 'يتطلب تطبيق سطح المكتب', color: 'violet', tags: ['Git', 'Shell'] },
    { icon: Globe2, name: 'HTTP وواجهات الويب', desc: 'فحص الروابط وتنزيل الملفات عبر HTTP/HTTPS.', status: 'جاهز عند الاستخدام', color: 'blue', tags: ['HTTP', 'HTTPS'] },
    { icon: MessageCircle, name: 'WhatsApp Web', desc: 'فتح المحادثات أو مسودات الرسائل؛ الإرسال يتطلب مراجعتك وضغطك يدوياً.', status: 'فتح يدوي', color: 'mint', tags: ['مسودات', 'لا إرسال تلقائي'] },
    { icon: Mail, name: 'Gmail وOutlook', desc: 'إنشاء مسودات بريد في المتصفح؛ لن تُرسل أو تُحفظ قبل موافقتك.', status: 'مسودات فقط', color: 'blue', tags: ['بريد', 'مراجعة يدوية'] },
    { icon: UserPlus, name: 'مساعد التسجيل', desc: 'يفتح صفحات التسجيل الرسمية لإكمالها بنفسك؛ لا إنشاء آلياً ولا تجاوز للتحقق.', status: 'إكمال يدوي', color: 'amber', tags: ['حسابات', 'لا يجمع كلمات المرور'] },
    { icon: BellRing, name: 'إشعارات النظام', desc: 'تذكيرات محلية عبر إشعارات سطح المكتب المدعومة.', status: desktop ? 'متصل' : 'محدود في المتصفح', color: 'amber', tags: ['إشعارات'] },
    { icon: Database, name: 'معالجة البيانات', desc: 'تحويل CSV وJSON في الاتجاهين، تنسيق البيانات والتحقق منها.', status: 'مضمّن', color: 'blue', tags: ['CSV', 'JSON'] },
    { icon: CloudOff, name: 'التخزين السحابي', desc: 'لا يوجد اتصال سحابي تلقائي؛ لا تُرفع ملفاتك أو سجلاتك.', status: 'غير مستخدم عمداً', color: 'slate', tags: ['خصوصية'] },
  ];
  return <div className="content-page">
    <PageHeading eyebrow="الاتصال بأدواتك" title="الاتصالات والقدرات" description="أدوات محلية مدمجة. لا يوجد OAuth أو رفع بيانات مخفي إلى خدمة خارجية." />
    <div className="integration-system-banner panel"><div className="system-banner-icon"><MonitorCog size={20} /></div><div><span>الجهاز الحالي</span><strong>{desktop ? `${platform.toUpperCase()} · سطح المكتب` : 'معاينة المتصفح'}</strong><small>{desktop ? 'الوصول إلى الجهاز متاح عبر إجراءات محددة وبموافقتك.' : 'شغّل نسخة سطح المكتب لتنفيذ عمليات الملفات والأوامر.'}</small></div><span className={`system-chip ${desktop ? 'connected' : ''}`}><i />{desktop ? 'محلي' : 'معاينة'}</span></div>
    <div className="integration-grid">{items.map((item) => <article className="integration-card panel" key={item.name}><div className={`integration-icon color-${item.color}`}><item.icon size={19} /></div><div className="integration-status"><i className={item.status.includes('يتطلب') || item.status.includes('محدود') ? 'status-warn' : ''} />{item.status}</div><h3>{item.name}</h3><p>{item.desc}</p><div className="integration-tags">{item.tags.map((tag) => <span key={tag}>{tag}</span>)}</div></article>)}</div>
    <div id="integration-safety" className="integration-safety panel"><div className="safety-shield"><ShieldCheck size={20} /></div><div><strong>كيف نحميك؟</strong><p>التطبيق لا يوفّر تكاملاً سحابياً افتراضياً. كل عملية ملف محددة صراحة، والأوامر الطرفية تتطلب تأكيداً. يتم تعطيل التنقل الداخلي غير المصرح به، ولا تُتاح واجهات Node.js مباشرة للواجهة.</p></div></div>
  </div>;
}

function WalkthroughPage() {
  const player = useRef<HTMLVideoElement>(null);
  const chapters = [
    { at: 0, time: '00:00', title: 'نظرة عامة والخصوصية', detail: 'مساحة العمل المحلية وما تعرضه معاينة المتصفح.' },
    { at: 34, time: '00:34', title: 'القوالب ومحرر التدفقات', detail: 'اختيار قالب، تعديل الخطوات، وحفظ المسار.' },
    { at: 67, time: '01:07', title: 'إجراءات الملفات والبيانات', detail: 'تنظيم الملفات، البحث، النسخ الاحتياطي، وCSV وJSON.' },
    { at: 110, time: '01:50', title: 'التشغيل والسجل والجدولة', detail: 'المعاينة، سجل النتائج، وحدود التشغيل الآلي.' },
    { at: 145, time: '02:25', title: 'التواصل والتسجيل اليدوي', detail: 'مسودات الرسائل وصفحات التسجيل الرسمية.' },
    { at: 187, time: '03:07', title: 'الخلاصة وبداية آمنة', detail: 'راجع الإعدادات ووافق فقط على ما تريد تنفيذه.' },
  ];
  const seekTo = (at: number) => {
    const video = player.current;
    if (!video) return;
    video.currentTime = Math.min(at, Number.isFinite(video.duration) ? video.duration : at);
    void video.play().catch(() => undefined);
  };

  return <div className="content-page walkthrough-page">
    <PageHeading eyebrow="دليل مرئي باللغة العربية" title="تعرّف على M11 Automate" description="جولة عملية بصوت عربي وترجمة مرافقة، من أول قالب وحتى التشغيل الآمن." action={<div className="walkthrough-heading-actions"><a className="button-primary" href="./media/m11-automate-walkthrough-ar.mp4" download="M11-Automate-Walkthrough-AR.mp4"><Download size={16} /> تنزيل الفيديو</a><button className="button-outline" onClick={() => void bridge.openExternal('https://github.com/M11-Developer/M11-Automated/releases/latest')}><ExternalLink size={15} /> صفحة الإصدار والتنزيلات</button></div>} />
    <section className="walkthrough-player-card panel" aria-label="فيديو شرح التطبيق">
      <div className="walkthrough-video-frame">
        <video ref={player} controls playsInline preload="metadata" poster="./media/m11-automate-poster.png" aria-label="مشغل فيديو الشرح العربي">
          <source src="./media/m11-automate-walkthrough-ar.mp4" type="video/mp4" />
          عذراً، لا يدعم هذا المتصفح تشغيل الفيديو. يمكنك تنزيل ملف MP4 لمشاهدته.
        </video>
      </div>
      <div className="walkthrough-player-meta">
        <div className="walkthrough-video-title"><span className="video-live-dot" /><div><strong>جولة شاملة في مساحة العمل</strong><small>صوت عربي · ترجمة مدمجة داخل الفيديو · جودة عالية الوضوح</small></div></div>
        <div className="walkthrough-downloads">
          <a className="button-outline" href="./media/m11-automate-walkthrough-ar.vtt" download="M11-Automate-Captions-AR.vtt"><FileText size={15} /> تنزيل الترجمة</a>
          <a className="button-ghost" href="./media/m11-automate-walkthrough-ar.txt" download="M11-Automate-Transcript-AR.txt"><Download size={15} /> تنزيل النص الكامل</a>
        </div>
      </div>
    </section>
    <div className="walkthrough-details-grid">
      <section className="walkthrough-chapters panel">
        <div className="walkthrough-section-title"><span className="walkthrough-section-icon"><CirclePlay size={17} /></span><div><h3>فصول الفيديو</h3><p>انتقل مباشرةً إلى الجزء الذي تحتاجه.</p></div></div>
        <ol className="walkthrough-chapter-list">{chapters.map((chapter, index) => <li key={chapter.at}><button className="walkthrough-chapter" onClick={() => seekTo(chapter.at)}><span className="chapter-index">{String(index + 1).padStart(2, '0')}</span><span className="chapter-copy"><strong>{chapter.title}</strong><small>{chapter.detail}</small></span><time>{chapter.time}</time></button></li>)}</ol>
      </section>
      <aside className="walkthrough-highlights panel">
        <div className="walkthrough-section-title"><span className="walkthrough-section-icon"><ShieldCheck size={17} /></span><div><h3>ما الذي ستتعلمه؟</h3><p>جولة واقعية داخل الواجهة.</p></div></div>
        <ul className="walkthrough-highlight-list">
          <li><Check size={15} /><span>إنشاء التدفقات وتعديل القوالب والخطوات.</span></li>
          <li><Check size={15} /><span>أدوات الملفات والبيانات ومراجعة سجل التشغيل.</span></li>
          <li><Check size={15} /><span>الجدولة وحدود المعاينة في المتصفح.</span></li>
          <li><Check size={15} /><span>مسودات التواصل والتسجيل اليدوي الآمن.</span></li>
        </ul>
        <div className="walkthrough-safety-note"><LockKeyhole size={15} /><span>لا يُرسل الفيديو رسائل ولا ينشئ حسابات؛ كل خطوة حساسة تتطلب قرارك.</span></div>
      </aside>
    </div>
  </div>;
}

function SettingsPage({ theme, setTheme, desktop, systemInfo, onExport, onImport, importError, onClear, onReadLicense }: { theme: Theme; setTheme: (theme: Theme) => void; desktop: boolean; systemInfo: SystemInfo | null; onExport: () => void; onImport: () => void; importError: string; onClear: () => void; onReadLicense: () => void }) {
  const credits = [
    { label: 'الموقع الشخصي', value: 'm11.runs-on.dev', url: 'https://m11.runs-on.dev' },
    { label: 'يوتيوب', value: '@M11-Dev', url: 'https://www.youtube.com/@M11-Dev' },
    { label: 'GitHub', value: 'M11-Developer', url: 'https://github.com/M11-Developer' },
    { label: 'البريد', value: 'ma7292537@gmail.com', url: 'mailto:ma7292537@gmail.com' },
    { label: 'تيك توك', value: '@m11_dev', url: 'https://www.tiktok.com/@m11_dev' },
    { label: 'واتساب', value: 'تواصل مباشر', url: 'https://wa.me/m11dev' },
  ];
  return <div className="content-page">
    <PageHeading eyebrow="تفضيلات مساحة العمل" title="الإعدادات" description="إدارة المظهر والنسخ الاحتياطية والخصوصية ونسب الفضل." />
    <div className="settings-layout">
      <div className="settings-main">
        <section className="settings-section panel"><div className="settings-section-heading"><div className="settings-section-icon"><Sun size={18} /></div><div><h3>المظهر</h3><p>اختر سمة واجهة M11 Automate.</p></div></div><div className="theme-options"><button type="button" aria-pressed={theme === 'dark'} className={theme === 'dark' ? 'chosen' : ''} onClick={() => setTheme('dark')}><span className="theme-preview theme-preview-dark"><i /><i /><i /></span><span><strong>داكن</strong><small>راحة للعين ليلاً</small></span>{theme === 'dark' && <CheckCircle2 size={17} />}</button><button type="button" aria-pressed={theme === 'light'} className={theme === 'light' ? 'chosen' : ''} onClick={() => setTheme('light')}><span className="theme-preview theme-preview-light"><i /><i /><i /></span><span><strong>فاتح</strong><small>واجهة مشرقة وواضحة</small></span>{theme === 'light' && <CheckCircle2 size={17} />}</button></div></section>

        <section className="settings-section panel"><div className="settings-section-heading"><div className="settings-section-icon"><Database size={18} /></div><div><h3>نسخ مساحة العمل احتياطياً</h3><p>صدّر تدفقاتك وجدولتك كملف JSON لاستعادتها لاحقاً.</p></div></div><div className="backup-actions"><div className="backup-info"><ShieldCheck size={17} /><span>لا تتضمن النسخة سجل التشغيل أو ملفاتك الشخصية.</span></div><div><button className="button-outline" onClick={onImport}><Upload size={15} /> استيراد نسخة</button><button className="button-primary" onClick={onExport}><Download size={15} /> تصدير نسخة</button></div></div>{importError && <div className="inline-error"><CircleAlert size={15} />{importError}</div>}</section>

        <section className="settings-section panel"><div className="settings-section-heading"><div className="settings-section-icon"><MonitorCog size={18} /></div><div><h3>معلومات التطبيق</h3><p>تفاصيل هذه النسخة والجهاز الحالي.</p></div></div><div className="system-info-grid"><InfoField label="المنتج" value="M11 Automate" /><InfoField label="الإصدار" value={systemInfo?.appVersion || bridge.appVersion} /><InfoField label="المنصة" value={systemInfo?.platform || (desktop ? 'Desktop' : 'Browser')} /><InfoField label="المعمارية" value={systemInfo?.arch || '—'} /><InfoField label="مسار المستخدم" value={systemInfo?.homePath || 'غير متاح'} wide /></div></section>

        <section className="settings-section panel data-danger-zone"><div className="settings-section-heading"><div className="settings-section-icon danger-setting-icon"><Trash2 size={18} /></div><div><h3>منطقة حساسة</h3><p>احذف مساحة العمل المحلية وسجلات التشغيل والجدولة.</p></div></div><div className="danger-row"><div><strong>إعادة ضبط التطبيق</strong><small>لن يمكن استعادة البيانات إلا إذا كان لديك ملف نسخة احتياطية.</small></div><button className="button-outline danger-outline" onClick={onClear}>مسح كل البيانات</button></div></section>
      </div>

      <aside className="settings-side">
        <section className="creator-card panel"><div className="creator-cover"><div className="creator-orb" /><div className="creator-logo">M<span>11</span></div><span className="creator-badge">المنشئ</span></div><div className="creator-details"><span className="section-eyebrow">كل الفضل يعود إلى</span><h3>M-Eleven</h3><p>Mohamed El-Sayed Abdelfatah</p><div className="creator-link-list">{credits.map((link) => <button key={link.label} onClick={() => bridge.openExternal(link.url)}><span>{link.label}</span><strong>{link.value}</strong><ArrowUpRight size={14} /></button>)}</div><div className="donate-panel"><div><span>الدعم عبر فودافون كاش</span><strong>01027653109</strong></div><span className="donate-heart">♥</span></div><p className="creator-credit-note">يرجى إبقاء اسم المنشئ ونسب الفضل محفوظين في أي نسخة مشتقة.</p></div></section>
        <div className="license-mini panel"><div className="license-mini-top"><ShieldAlert size={18} /><span>ترخيص غير تجاري</span></div><strong>حقوق الاستخدام محفوظة لـ M-Eleven</strong><p>يسمح بالاستخدام الشخصي غير التجاري فقط. يلزم الحفاظ على الإسناد وعدم إزالة بيانات المنشئ. راجع ملف LICENSE قبل إعادة التوزيع.</p><button className="license-open" onClick={onReadLicense}>قراءة الترخيص الكامل <ArrowUpRight size={14} /></button></div>
      </aside>
    </div>
  </div>;
}

function InfoField({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) { return <div className={`info-field ${wide ? 'wide' : ''}`}><small>{label}</small><strong title={value}>{value}</strong></div>; }

function WorkflowEditor({ workflow, isNew, onClose, onSave, onToast, onRequestConfirm }: { workflow: AutomationWorkflow; isNew: boolean; onClose: () => void; onSave: (flow: AutomationWorkflow) => void; onToast: (message: string, kind?: Toast['kind']) => void; onRequestConfirm: (request: ConfirmRequest) => void }) {
  const [draft, setDraft] = useState<AutomationWorkflow>(() => ({ ...workflow, steps: workflow.steps.map((step) => ({ ...step, config: { ...step.config } })) }));
  const [addAction, setAddAction] = useState('');
  const [dirty, setDirty] = useState(false);
  const editorRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    editorRef.current?.focus();
    return () => { if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);
  const update = (patch: Partial<AutomationWorkflow>) => { setDraft((current) => ({ ...current, ...patch })); setDirty(true); };
  const updateStep = (id: string, patch: Partial<WorkflowStep>) => { setDraft((current) => ({ ...current, steps: current.steps.map((step) => step.id === id ? { ...step, ...patch } : step) })); setDirty(true); };
  const updateConfig = (id: string, key: string, value: string | number | boolean) => { setDraft((current) => ({ ...current, steps: current.steps.map((step) => step.id === id ? { ...step, config: { ...step.config, [key]: value } } : step) })); setDirty(true); };
  const addStep = () => {
    if (!addAction) return;
    const action = getAction(addAction);
    if (!action) return;
    const config: WorkflowStep['config'] = {};
    for (const field of action.fields) {
      if (field.type === 'toggle') config[field.key] = field.key === 'dryRun';
      else if (field.type === 'number') config[field.key] = Number(field.placeholder || 0);
      else if (field.type === 'select') config[field.key] = field.options?.[0]?.value || '';
      else config[field.key] = '';
    }
    setDraft((current) => ({ ...current, steps: [...current.steps, { id: makeId('step'), actionId: action.id, label: action.title, config }] }));
    setAddAction(''); setDirty(true);
  };
  const moveStep = (index: number, direction: -1 | 1) => {
    setDraft((current) => {
      const target = index + direction; if (target < 0 || target >= current.steps.length) return current;
      const steps = [...current.steps]; [steps[index], steps[target]] = [steps[target], steps[index]]; return { ...current, steps };
    });
    setDirty(true);
  };
  const save = () => {
    if (!draft.name.trim()) { onToast('اكتب اسماً للأتمتة.', 'error'); return; }
    if (!draft.steps.length) { onToast('أضف خطوة واحدة على الأقل.', 'error'); return; }
    onSave(draft);
  };
  const close = () => {
    if (!dirty) { onClose(); return; }
    onRequestConfirm({ title: 'تجاهل التغييرات؟', message: 'لديك تعديلات لم تُحفظ. إذا خرجت الآن، ستُفقد هذه التغييرات.', confirmLabel: 'تجاهل التغييرات', destructive: true, onConfirm: onClose });
  };
  const flowDangerous = needsConfirmation(draft);

  return <div className="editor-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section ref={editorRef} className="workflow-editor" role="dialog" aria-modal="true" aria-labelledby="editor-title" tabIndex={-1} onKeyDown={(event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
      if (event.key !== 'Tab') return;
      const items = Array.from(editorRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])') || []);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === editorRef.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }}>
      <header className="editor-header"><div><span className="editor-kicker"><Sparkles size={14} /> منشئ الأتمتة</span><h2 id="editor-title">{isNew ? 'إنشاء أتمتة جديدة' : 'تعديل الأتمتة'}</h2></div><div className="editor-header-actions"><span className="editor-local"><i /> حفظ محلي</span><button className="icon-button" onClick={close} aria-label="إغلاق"><X size={20} /></button></div></header>
      <div className="editor-body">
        <div className="editor-form-panel">
          <div className="editor-section-heading"><span className="editor-section-num">01</span><div><h3>عرّف مسار العمل</h3><p>سمّه واكتب وصفاً واضحاً لما يفعله.</p></div></div>
          <div className="editor-meta-grid"><label className="field-label">اسم الأتمتة<input value={draft.name} maxLength={80} onChange={(event) => update({ name: event.target.value })} placeholder="مثال: ترتيب ملفات الأسبوع" /></label><label className="field-label">التصنيف<select value={draft.category} onChange={(event) => update({ category: event.target.value })}>{CATEGORIES.filter((item) => item !== 'الكل').map((item) => <option key={item}>{item}</option>)}</select></label><label className="field-label full-field">الوصف<textarea rows={2} maxLength={240} value={draft.description} onChange={(event) => update({ description: event.target.value })} placeholder="اشرح ما الذي تفعله الأتمتة ومتى تستخدمها..." /></label></div>
          <div className="editor-design-row"><div className="field-label"><span>رمز الأتمتة</span><div className="flow-icon-options" role="group" aria-label="اختيار رمز الأتمتة">{FLOW_ICONS.map((option) => <button type="button" key={option.name} className="flow-icon-choice" aria-label={option.label} title={option.label} aria-pressed={draft.icon === option.name} onClick={() => update({ icon: option.name })}><AppIcon name={option.name} size={16} /></button>)}</div></div><div className="field-label"><span>لون التمييز</span><div className="flow-color-options" role="group" aria-label="اختيار لون الأتمتة">{FLOW_COLORS.map((color) => <button type="button" key={color} className="flow-color-choice" style={{ '--swatch': color } as CSSProperties} aria-label={`اختيار اللون ${color}`} title={color} aria-pressed={draft.color.toLowerCase() === color.toLowerCase()} onClick={() => update({ color })} />)}</div></div></div>
        </div>
        <div className="editor-steps-head"><div className="editor-section-heading"><span className="editor-section-num">02</span><div><h3>خطوات الأتمتة</h3><p>تنفّذ الخطوات بالترتيب من الأعلى إلى الأسفل.</p></div></div><span className="steps-count">{draft.steps.length} خطوة</span></div>
        {draft.steps.length ? <div className="editor-step-list">{draft.steps.map((step, index) => {
          const action = getAction(step.actionId);
          if (!action) return <div key={step.id} className="unknown-step">الإجراء «{step.actionId}» غير معروف <button onClick={() => onRequestConfirm({ title: 'إزالة الخطوة غير المعروفة؟', message: 'لن يستطيع هذا الإصدار تشغيل الإجراء غير المعروف. يمكنك حذفه من مسار العمل.', confirmLabel: 'إزالة الخطوة', destructive: true, onConfirm: () => update({ steps: draft.steps.filter((item) => item.id !== step.id) }) })}>إزالة</button></div>;
          return <StepEditorCard key={step.id} step={step} action={action} index={index} total={draft.steps.length} onLabel={(label) => updateStep(step.id, { label })} onConfig={(key, value) => updateConfig(step.id, key, value)} onMove={(direction) => moveStep(index, direction)} onDelete={() => onRequestConfirm({ title: 'إزالة هذه الخطوة؟', message: `ستُحذف «${action.title}» من الأتمتة. احفظ التغييرات لتطبيقها.`, confirmLabel: 'إزالة الخطوة', destructive: true, onConfirm: () => update({ steps: draft.steps.filter((item) => item.id !== step.id) }) })} />;
        })}</div> : <div className="editor-empty-steps"><div><WorkflowIcon size={22} /></div><strong>مسار العمل يبدأ بخطوة</strong><p>اختر إجراءً من القائمة أدناه. يمكنك إضافة عدة خطوات وترتيبها.</p></div>}
        <div className="add-step-row"><div className="add-step-icon"><Plus size={18} /></div><label className="field-label"><span>إضافة خطوة جديدة</span><select value={addAction} onChange={(event) => setAddAction(event.target.value)}><option value="">اختر إجراءً...</option>{[...new Set(ACTIONS.map((action) => action.category))].map((group) => <optgroup key={group} label={group}>{ACTIONS.filter((action) => action.category === group).map((action) => <option key={action.id} value={action.id}>{action.title}</option>)}</optgroup>)}</select></label><button className="button-primary" onClick={addStep} disabled={!addAction}><Plus size={15} /> إضافة</button></div>
        {flowDangerous && <div className="editor-warning"><ShieldAlert size={17} /><span><strong>يحتاج هذا التدفق إلى تأكيد تشغيل.</strong> يحتوي على أمر نظام أو خطوة تغيّر الملفات؛ ستظهر مطالبة تأكيد قبل كل تشغيل في نسخة سطح المكتب.</span></div>}
      </div>
      <footer className="editor-footer"><div className="editor-footer-left"><span><ShieldCheck size={15} /> لا يُنفّذ شيء حتى تضغط تشغيل</span>{dirty && <small>تغييرات غير محفوظة</small>}</div><div><button className="button-outline" onClick={close}>إلغاء</button><button className="button-primary" onClick={save}><Check size={16} /> حفظ الأتمتة</button></div></footer>
    </section>
  </div>;
}

function StepEditorCard({ step, action, index, total, onLabel, onConfig, onMove, onDelete }: { step: WorkflowStep; action: ActionDefinition; index: number; total: number; onLabel: (label: string) => void; onConfig: (key: string, value: string | number | boolean) => void; onMove: (direction: -1 | 1) => void; onDelete: () => void }) {
  const [collapsed, setCollapsed] = useState(false);
  const riskLabel = action.risk === 'safe' ? 'قراءة فقط' : action.risk === 'write' ? 'إنشاء ملفات' : action.risk === 'system' ? 'يتطلب موافقة' : 'قد يغيّر ملفات';
  return <article className={`step-card panel step-risk-${action.risk}`}>
    <div className="step-card-heading"><div className="step-index">{String(index + 1).padStart(2, '0')}</div><div className="step-action-icon"><AppIcon name={action.icon} size={18} /></div><div className="step-title-block"><strong>{action.title}</strong><span>{action.summary}</span></div><span className={`action-risk-tag risk-${action.risk}`}><i />{riskLabel}</span><div className="step-controls"><button className="icon-button tiny" title="تحريك لأعلى" disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={15} /></button><button className="icon-button tiny" title="تحريك لأسفل" disabled={index === total - 1} onClick={() => onMove(1)}><ArrowDown size={15} /></button><button className="icon-button tiny danger-icon" title="حذف الخطوة" onClick={onDelete}><Trash2 size={15} /></button><button className="icon-button tiny" title={collapsed ? 'توسيع' : 'طيّ'} onClick={() => setCollapsed(!collapsed)}>{collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}</button></div></div>
    {!collapsed && <div className="step-card-body"><label className="field-label step-label-field">اسم الخطوة<input value={step.label || ''} maxLength={70} onChange={(event) => onLabel(event.target.value)} placeholder={action.title} /></label><div className="step-fields-grid">{action.fields.map((field) => <ActionField key={field.key} field={field} value={step.config[field.key]} onChange={(value) => onConfig(field.key, value)} />)}</div></div>}
  </article>;
}

function ActionField({ field, value, onChange }: { field: ActionField; value: string | number | boolean | undefined; onChange: (value: string | number | boolean) => void }) {
  const current = value ?? (field.type === 'toggle' ? false : '');
  const fieldId = useId();
  const helpId = field.help ? `${fieldId}-help` : undefined;
  if (field.type === 'toggle') return <label className="toggle-field"><span className="toggle-copy"><strong>{field.label}</strong>{field.help && <small>{field.help}</small>}</span><button type="button" role="switch" aria-checked={Boolean(current)} className={`toggle-switch ${current ? 'on' : ''}`} onClick={() => onChange(!current)}><i /></button></label>;
  return <div className={`field-label ${field.type === 'textarea' ? 'textarea-field' : ''}`}>
    <label htmlFor={fieldId}><span>{field.label}{field.required && <em> *</em>}</span></label>
    {field.type === 'textarea' ? <textarea id={fieldId} aria-describedby={helpId} required={field.required} rows={3} value={String(current)} placeholder={field.placeholder} onChange={(event) => onChange(event.target.value)} /> : field.type === 'select' ? <select id={fieldId} aria-describedby={helpId} required={field.required} value={String(current)} onChange={(event) => onChange(event.target.value)}>{field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <input id={fieldId} aria-describedby={helpId} required={field.required} type={field.type === 'number' ? 'number' : 'text'} min={field.min} max={field.max} value={typeof current === 'boolean' ? '' : String(current)} placeholder={field.placeholder} onChange={(event) => onChange(field.type === 'number' ? (event.target.value === '' ? '' : Number(event.target.value)) : event.target.value)} />}
    {field.help && <small id={helpId} className="field-help">{field.help}</small>}
  </div>;
}

function RunProgressModal({ data, desktop }: { data: { name: string; events: RunEvent[]; total: number }; desktop: boolean }) {
  return <div className="modal-scrim run-modal-scrim"><section className="run-modal panel" role="dialog" aria-modal="true" aria-label={desktop ? 'تشغيل الأتمتة' : 'معاينة الأتمتة'}><div className="run-modal-spinner"><LoaderCircle className="spin" size={24} /></div><span className="section-eyebrow">{desktop ? 'جار التنفيذ' : 'جار إعداد المعاينة'}</span><h3>{data.name}</h3><p>{desktop ? 'يجري تنفيذ الخطوات بالترتيب على الجهاز.' : 'المتصفح يعرض النتائج التجريبية فقط؛ لن تُعدّل أي ملفات.'}</p><div className="live-event-list">{data.events.length ? data.events.map((event) => <div key={event.id} className="live-event"><RunStatusIcon status={event.status} /><span><strong>{event.stepLabel}</strong><small>{event.message}</small></span></div>) : <div className="live-empty">تهيئة محرك الأتمتة...</div>}</div><div className="run-progress-bar" role="progressbar" aria-label="تقدم التشغيل" aria-valuemin={0} aria-valuemax={data.total} aria-valuenow={Math.min(data.total, data.events.length)}><i style={{ width: `${data.total ? Math.min(100, (data.events.length / data.total) * 100) : 0}%` }} /></div><small className="run-progress-count">{data.events.length.toLocaleString('ar-EG')} من {data.total.toLocaleString('ar-EG')} خطوة</small><small className="run-secure-note"><ShieldCheck size={14} />{desktop ? 'يتم التنفيذ محلياً وفق موافقتك' : 'معاينة فقط · لا وصول إلى ملفات الجهاز'}</small></section></div>;
}

function RunDetailModal({ run, onClose }: { run: RunLog; onClose: () => void }) {
  const statusLabel = run.status === 'success' ? 'اكتمل بنجاح' : run.status === 'failed' ? 'توقف مع خطأ' : run.status === 'cancelled' ? 'أُلغي قبل التنفيذ' : 'معاينة آمنة';
  const statusDetail = run.status === 'preview' ? 'هذه معاينة في المتصفح فقط؛ لم يتم تعديل أي ملف.' : run.status === 'cancelled' ? 'أُلغيت العملية من نافذة التأكيد؛ لم يتم تنفيذ أي خطوة.' : 'تفاصيل كل خطوة ومخرجاتها محفوظة محلياً.';
  return <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="run-detail-modal panel" role="dialog" aria-modal="true" aria-labelledby="run-detail-title"><header className="run-detail-header"><div><span className={`run-result-badge result-${run.status}`}><RunStatusIcon status={run.status} />{statusLabel}</span><h2 id="run-detail-title">{run.workflowName}</h2><p>{dateLabel(run.startedAt)} · {run.durationMs < 1000 ? `${run.durationMs} مللي ثانية` : `${(run.durationMs / 1000).toFixed(1)} ثانية`}</p></div><button className="icon-button" onClick={onClose} aria-label="إغلاق"><X size={19} /></button></header><div className={`run-summary-box summary-${run.status}`}><strong>{run.summary}</strong><small>{statusDetail}</small></div><div className="run-event-list">{run.events.length ? run.events.map((event, index) => <article className={`run-event-card event-${event.status}`} key={event.id}><div className="event-number">{String(index + 1).padStart(2, '0')}</div><div className="event-body"><div className="event-title-row"><strong>{event.stepLabel}</strong><span>{event.status === 'success' ? 'اكتملت' : event.status === 'failed' ? 'فشلت' : 'معاينة'}</span></div><p>{event.message}</p>{event.output && <pre>{event.output}</pre>}<small>{dateLabel(event.at)}</small></div></article>) : <EmptyState icon={<CircleHelp size={18} />} title="لا توجد تفاصيل خطوات" text="لم يتم تسجيل أي خطوة." compact />}</div><footer className="run-detail-footer"><span><ShieldCheck size={15} /> سجل محلي · {run.id.slice(0, 18)}</span><button className="button-primary" onClick={onClose}>تم <Check size={15} /></button></footer></section></div>;
}

function LicenseModal({ onClose }: { onClose: () => void }) {
  return <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="license-modal panel" role="dialog" aria-modal="true" aria-labelledby="license-modal-title"><header className="run-detail-header"><div><span className="run-result-badge result-preview"><ShieldAlert size={14} /> شروط الاستخدام</span><h2 id="license-modal-title">M11-PNCAL 1.0</h2><p>ترخيص شخصي وغير تجاري مع إسناد إلزامي.</p></div><button className="icon-button" onClick={onClose} aria-label="إغلاق"><X size={19} /></button></header><div className="license-full-text" dir="ltr"><pre>{LICENSE_TEXT}</pre></div><footer className="run-detail-footer"><span><ShieldCheck size={15} /> All Credits go to: M-Eleven</span><button className="button-primary" onClick={onClose}>إغلاق <Check size={15} /></button></footer></section></div>;
}

function ConfirmModal({ request, onCancel, onConfirm }: { request: ConfirmRequest; onCancel: () => void; onConfirm: () => void }) {
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'));
    focusable()[0]?.focus();
    const onTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    dialog.addEventListener('keydown', onTab);
    return () => { dialog.removeEventListener('keydown', onTab); previousFocus?.focus(); };
  }, []);
  return <div className="modal-scrim confirm-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <section ref={dialogRef} className="confirm-modal panel" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message">
      <div className={`confirm-icon ${request.destructive ? 'is-destructive' : ''}`}>{request.destructive ? <ShieldAlert size={22} /> : <CircleHelp size={22} />}</div>
      <h2 id="confirm-title">{request.title}</h2>
      <p id="confirm-message">{request.message}</p>
      <div className="confirm-actions"><button className="button-outline" onClick={onCancel}>إلغاء</button><button className={request.destructive ? 'button-danger' : 'button-primary'} onClick={onConfirm}>{request.confirmLabel || 'تأكيد'}</button></div>
    </section>
  </div>;
}
