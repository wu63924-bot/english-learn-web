import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { initializeDatabase } from '../db/seed';
import { backupCounts, createBackup, parseBackup, restoreBackup } from './backupService';

// 迁移在 restoreBackup 的事务内执行；这里只替换实现以便注入失败。
vi.mock('./wordReviewMigration', async importOriginal => {
  const actual = await importOriginal<typeof import('./wordReviewMigration')>();
  return { ...actual, migrateWordReviews: vi.fn(actual.migrateWordReviews) };
});
import { migrateWordReviews } from './wordReviewMigration';

async function freshBackupText(): Promise<string> {
  const backup = await createBackup();
  return JSON.stringify(backup);
}

describe('backup service', () => {
  beforeEach(async () => {
    await db.delete();
    await initializeDatabase();
  });

  it('exports data that its own parser accepts', async () => {
    await db.settings.update('app', { aiAccessToken: 'secret-token' });
    const backup = await createBackup();
    expect(backup.app).toBe('EnglishLearn');
    expect(backup.version).toBe(5);
    expect(backup.data.courses).toHaveLength(2);
    expect(backup.data.settings[0]?.aiAccessToken).toBeUndefined();
    expect((await db.settings.get('app'))?.aiAccessToken).toBe('secret-token');
    const parsed = parseBackup(JSON.stringify(backup));
    expect(backupCounts(parsed)).toEqual({ courses: 2, answers: 0, mistakes: 0, studyDays: 0, historyDays: 0 });
  });

  it('accepts planned routes in the usage table after a real planning call', async () => {
    await db.aiUsage.put({
      id: '2026-11-15-plan',
      dateKey: '2026-11-15',
      kind: 'plan',
      model: 'deepseek-flash',
      tokensIn: 1200,
      tokensOut: 800,
      status: 'ok',
      createdAt: Date.now()
    });
    const backup = await createBackup();
    expect(backup.data.aiUsage.some(record => record.kind === 'plan')).toBe(true);
    const parsed = parseBackup(JSON.stringify(backup));
    expect(parsed.data.aiUsage.some(record => record.kind === 'plan')).toBe(true);
  });

  it('accepts a version 2 backup and fills the pending queue table', async () => {
    const legacy = JSON.parse(await freshBackupText());
    legacy.version = 2;
    delete legacy.data.pendingAi;
    const parsed = parseBackup(JSON.stringify(legacy));
    expect(parsed.version).toBe(5);
    expect(parsed.data.pendingAi).toEqual([]);
    expect(parsed.data.wordReviews).toEqual([]);
  });

  it('accepts a version 1 backup and fills the new table', async () => {
    const legacy = JSON.parse(await freshBackupText());
    legacy.version = 1;
    delete legacy.data.historyDays;
    const parsed = parseBackup(JSON.stringify(legacy));
    expect(parsed.version).toBe(5);
    expect(parsed.data.historyDays).toEqual([]);
  });

  it('rejects damaged or unrelated files', async () => {
    expect(() => parseBackup('{ not json')).toThrow('文件不是有效的 JSON');
    expect(() => parseBackup(JSON.stringify({ app: 'OtherApp', version: 1, data: {} }))).toThrow('这不是本应用的备份文件');
    expect(() => parseBackup(JSON.stringify({ app: 'EnglishLearn', version: 99, data: {} }))).toThrow('不支持的备份版本');
    expect(() => parseBackup(JSON.stringify({ app: 'EnglishLearn', version: 1 }))).toThrow('备份缺少数据段');

    const backup = JSON.parse(await freshBackupText());
    backup.data.courses = [backup.data.courses[0], backup.data.courses[0]];
    expect(() => parseBackup(JSON.stringify(backup))).toThrow('重复的数据标识');

    const broken = JSON.parse(await freshBackupText());
    broken.data.answers = [{
      id: 'a1', courseId: 'missing-course', moduleId: 'm', questionId: 'q',
      questionKind: 'choice', value: 'x', dateKey: '2026-11-09', updatedAt: 1
    }];
    expect(() => parseBackup(JSON.stringify(broken))).toThrow('数据引用不完整');

    const noSettings = JSON.parse(await freshBackupText());
    noSettings.data.settings = [];
    expect(() => parseBackup(JSON.stringify(noSettings))).toThrow('字段格式不正确');

    const badModule = JSON.parse(await freshBackupText());
    badModule.data.courseModules[0].content = { words: 'not-an-array' };
    expect(() => parseBackup(JSON.stringify(badModule))).toThrow('字段格式不正确');
  });

  it('restores a backup and drops newer local changes', async () => {
    const text = await freshBackupText();
    const backup = parseBackup(text);

    await db.courses.put({
      id: 'local-only', number: 99, title: 'Local', topic: 't', goal: 'g',
      source: 'sample', status: 'not_started', createdAt: 1, updatedAt: 1
    });
    expect((await db.courses.get('local-only'))?.id).toBe('local-only');

    await restoreBackup(backup);
    expect(await db.courses.get('local-only')).toBeUndefined();
    expect(await db.courses.count()).toBe(2);
    expect((await db.settings.get('app'))?.id).toBe('app');
  });


  it('leaves data untouched when parsing fails', async () => {
    const before = await db.courses.count();
    expect(() => parseBackup('{"app":"EnglishLearn","version":1,"data":{"courses":[]}}')).toThrow();
    expect(await db.courses.count()).toBe(before);
  });

  it('keeps the retired flag of known words in a backup round trip', async () => {
    const now = Date.now();
    await db.wordReviews.put({
      id: 'w:decide', term: 'decide', status: 'known', intervalDays: 1, dueAt: now,
      streak: 1, lapses: 0, firstSeenAt: now, lastReviewedAt: now, retiredAt: now, updatedAt: now
    });
    const parsed = parseBackup(await freshBackupText());
    expect(parsed.data.wordReviews).toHaveLength(1);
    expect(parsed.data.wordReviews[0].retiredAt).toBe(now);
  });
});

describe('backup validation and restore safety', () => {
  beforeEach(async () => {
    await db.delete();
    await initializeDatabase();
    vi.mocked(migrateWordReviews).mockClear();
  });

  async function mutatedBackup(mutate: (data: Record<string, unknown[]>) => void): Promise<string> {
    const backup = await createBackup();
    const copy = JSON.parse(JSON.stringify(backup)) as { data: Record<string, unknown[]> };
    mutate(copy.data);
    return JSON.stringify(copy);
  }

  it('rejects an answer that points at a missing module', async () => {
    const text = await mutatedBackup(data => {
      data.answers.push({
        id: 'a1', courseId: 'sample-1', moduleId: 'missing-module', questionId: 'q1',
        questionKind: 'choice', dateKey: '2026-12-07', updatedAt: 1, value: 'a'
      });
    });
    expect(() => parseBackup(text)).toThrow('备份中的数据引用不完整');
  });

  it('rejects a queued grading that points at a missing module', async () => {
    const text = await mutatedBackup(data => {
      data.pendingAi.push({
        id: 'p1', courseId: 'sample-1', moduleId: 'missing-module', questionId: 'q1',
        prompt: 'p', reference: 'r', answer: 'a', status: 'pending', createdAt: 1
      });
    });
    expect(() => parseBackup(text)).toThrow('备份中的数据引用不完整');
  });

  it('rejects knowledge ids that no longer exist', async () => {
    const text = await mutatedBackup(data => {
      data.answers.push({
        id: 'a2', courseId: 'sample-1', moduleId: 'sample-1-word', questionId: 'q2',
        questionKind: 'choice', dateKey: '2026-12-07', updatedAt: 1, value: 'x'
      });
      data.grades.push({
        id: 'g2', answerId: 'a2', status: 'correct', source: 'local', gradedAt: 1, knowledgeIds: ['kp-missing']
      });
    });
    expect(() => parseBackup(text)).toThrow('备份中的数据引用不完整');
  });

  it('rejects malformed nested settings instead of failing later at runtime', async () => {
    const plan = await mutatedBackup(data => {
      (data.settings[0] as Record<string, unknown>).learningPlan = { startLevel: 'cet4' };
    });
    expect(() => parseBackup(plan)).toThrow('备份内容不完整或字段格式不正确');

    const positions = await mutatedBackup(data => {
      (data.settings[0] as Record<string, unknown>).modulePositions = { 'sample-1-word': { wordId: 5 } };
    });
    expect(() => parseBackup(positions)).toThrow('备份内容不完整或字段格式不正确');

    const sessions = await mutatedBackup(data => {
      (data.settings[0] as Record<string, unknown>).wordSessions = { scope: { queue: 'not-an-array' } };
    });
    // 进行中的会话只影响当天的调度，坏数据直接丢弃，不阻断整份备份的恢复。
    expect(parseBackup(sessions).data.settings[0]?.wordSessions).toBeUndefined();
  });

  it('accepts an old backup whose in-progress session lacks newer fields', async () => {
    // v4 时期的会话没有 total / startedAt / entries.fuzzyUsed / undo.term。
    const text = await mutatedBackup(data => {
      (data.settings[0] as Record<string, unknown>).wordSession = {
        scope: 'legacy-module',
        dateKey: '2026-11-09',
        queue: ['sample-1-w1'],
        entries: { 'sample-1-w1': { correctStreak: 1, wrongCount: 0 } },
        mastered: 0
      };
      (data.settings[0] as Record<string, unknown>).wordSessions = {
        'legacy-module': {
          scope: 'legacy-module',
          dateKey: '2026-11-09',
          queue: ['sample-1-w1'],
          entries: {},
          mastered: 0,
          total: 1,
          startedAt: 1,
          undo: [{ wordId: 'sample-1-w1', status: 'known', queue: [], mastered: 0, review: null, at: 1 }]
        }
      };
    });
    const parsed = parseBackup(text);
    const settings = parsed.data.settings[0] as unknown as Record<string, unknown>;
    // 缺字段的旧会话被丢弃；字段完整的保留（undo.term 是可选字段）。
    expect(settings.wordSession).toBeUndefined();
    expect(settings.wordSessions).toEqual({
      'legacy-module': {
        scope: 'legacy-module',
        dateKey: '2026-11-09',
        queue: ['sample-1-w1'],
        entries: {},
        mastered: 0,
        total: 1,
        startedAt: 1,
        undo: [{ wordId: 'sample-1-w1', status: 'known', queue: [], mastered: 0, review: null, at: 1 }]
      }
    });
  });

  it('accepts a backup that contains a real in-progress word session', async () => {
    const { saveWordSession } = await import('../repositories/settingsRepository');
    await saveWordSession({
      scope: 'sample-1-word',
      dateKey: '2026-12-07',
      queue: ['sample-1-w1'],
      entries: { 'sample-1-w1': { correctStreak: 1, wrongCount: 0, fuzzyUsed: false } },
      mastered: 0,
      total: 5,
      startedAt: 1,
      undo: [{
        wordId: 'sample-1-w2',
        status: 'known',
        queue: ['sample-1-w2', 'sample-1-w1'],
        entry: { correctStreak: 0, wrongCount: 0, fuzzyUsed: false },
        mastered: 0,
        review: null,
        term: 'commute',
        at: 2
      }]
    });
    const parsed = parseBackup(await freshBackupText());
    expect(parsed.data.settings[0]?.wordSessions?.['sample-1-word']?.queue).toEqual(['sample-1-w1']);
  });

  it('rolls the whole restore back when the word review migration fails', async () => {
    const backup = parseBackup(await freshBackupText());
    await db.courses.put({
      id: 'keep-me',
      number: 99,
      title: '本地新增',
      topic: 't',
      goal: 'g',
      source: 'ai',
      status: 'not_started',
      createdAt: 1,
      updatedAt: 1
    });
    vi.mocked(migrateWordReviews).mockRejectedValueOnce(new Error('boom'));
    await expect(restoreBackup(backup)).rejects.toThrow('boom');
    // 事务回滚后，原有数据（含上面的本地新增课程）完整保留。
    expect(await db.courses.get('keep-me')).toBeDefined();
    expect(await db.courses.count()).toBe(3);
  });
});
