import { describe, expect, it } from 'vitest';
import { parseWorkspaceBackup } from '../../src/renderer/lib/storage';

const validBackup = {
  product: 'M11 Automate',
  schemaVersion: 1,
  exportedAt: '2026-12-16T12:00:00.000Z',
  workflows: [{
    id: 'flow-test',
    name: 'تدفق اختبار',
    description: '',
    color: '#17765a',
    steps: [],
  }],
  schedules: [],
};

describe('workspace backup parsing', () => {
  it('validates a backup without mutating the saved workspace', () => {
    window.localStorage.setItem('m11-automate.workflows.v1', 'current-workspace');
    window.localStorage.setItem('m11-automate.schedules.v1', 'current-schedules');

    const parsed = parseWorkspaceBackup(validBackup);

    expect(parsed.workflows).toHaveLength(1);
    expect(parsed.schedules).toEqual([]);
    expect(window.localStorage.getItem('m11-automate.workflows.v1')).toBe('current-workspace');
    expect(window.localStorage.getItem('m11-automate.schedules.v1')).toBe('current-schedules');
  });

  it('rejects unsupported backup versions before any workspace data is changed', () => {
    window.localStorage.setItem('m11-automate.workflows.v1', 'current-workspace');

    expect(() => parseWorkspaceBackup({ ...validBackup, schemaVersion: 2 })).toThrow('إصدار النسخة الاحتياطية غير مدعوم.');
    expect(window.localStorage.getItem('m11-automate.workflows.v1')).toBe('current-workspace');
  });
});
