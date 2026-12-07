import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { initializeDatabase } from '../db/seed';
import type { KnowledgePoint } from '../types/domain';
import { failedGradeCount, gradeOrQueue, listPendingGrades, pendingGradeCount, processPendingGrades, requeueFailedGrades } from './aiQueue';

const input = {
  courseId: 'ai-9',
  moduleId: 'ai-9-reading',
  questionId: 'ai-9-rq2',
  prompt: '把这句话译成中文：Small steps matter.',
  reference: '小步积累很重要。',
  answer: '小步很重要。',
  knowledgeIds: ['ai-9-k1']
};

function point(): KnowledgePoint {
  return {
    id: 'ai-9-k1',
    label: '翻译要点',
    kind: 'pattern',
    stage: 9,
    status: 'learning',
    correctStreak: 0,
    wrongStreak: 0,
    source: 'ai',
    updatedAt: 0
  };
}

function envelope(status: string): Response {
  return {
    ok: true,
    json: async () => ({
      data: { status, feedback: '反馈' },
      usage: { inputTokens: 10, outputTokens: 5 },
      meta: { provider: 'mock', cached: false }
    })
  } as Response;
}

describe('offline AI grading queue', () => {
  beforeEach(async () => {
    vi.unstubAllGlobals();
    await db.delete();
    await initializeDatabase();
    await db.knowledge.put(point());
    // The queue now refuses grades whose course or module no longer exists.
    await db.courses.put({
      id: 'ai-9', number: 9, title: '测试课', topic: '测试', goal: '测试',
      source: 'ai', status: 'in_progress', createdAt: 0, updatedAt: 0
    });
    await db.courseModules.put({
      id: 'ai-9-reading', courseId: 'ai-9', kind: 'reading', order: 3, status: 'todo',
      content: { passage: 'Small steps matter.', questions: [] }
    });
  });

  it('queues a grade when the proxy is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const result = await gradeOrQueue(input);
    expect(result.queued).toBe(true);
    expect(await pendingGradeCount()).toBe(1);
    const queued = await listPendingGrades();
    expect(queued[0]?.answer).toBe('小步很重要。');
  });

  it('grades queued answers once the proxy answers and updates knowledge', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await gradeOrQueue(input);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(envelope('correct')));
    expect(await processPendingGrades()).toBe(1);
    expect(await pendingGradeCount()).toBe(0);

    const stored = await db.answers.get('ai-9:ai-9-reading:ai-9-rq2');
    expect(stored?.value).toBe('小步很重要。');
    const grade = await db.grades.get('grade:ai-9:ai-9-reading:ai-9-rq2');
    expect(grade?.status).toBe('correct');
    expect((await db.knowledge.get('ai-9-k1'))?.correctStreak).toBe(1);
  });

  it('treats an incorrect verdict as a real mistake and advances knowledge', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await gradeOrQueue(input);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(envelope('incorrect')));
    expect(await processPendingGrades()).toBe(1);

    const stored = await db.grades.get('grade:ai-9:ai-9-reading:ai-9-rq2');
    expect(stored?.status).toBe('incorrect');
    // 错误是真实作答结果：知识点记错，错题本留档
    expect((await db.knowledge.get('ai-9-k1'))?.wrongStreak).toBe(1);
    expect(await db.mistakes.get('ai-9:ai-9-reading:ai-9-rq2')).toBeTruthy();
  });

  it('leaves knowledge and mistakes untouched for an uncertain verdict', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await gradeOrQueue(input);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(envelope('uncertain')));
    expect(await processPendingGrades()).toBe(1);

    expect((await db.grades.get('grade:ai-9:ai-9-reading:ai-9-rq2'))?.status).toBe('uncertain');
    expect((await db.knowledge.get('ai-9-k1'))?.wrongStreak).toBe(0);
    expect(await db.mistakes.get('ai-9:ai-9-reading:ai-9-rq2')).toBeUndefined();
  });

  it('derives the grade variant for legacy queued records that have none', async () => {
    await db.pendingAi.put({
      id: 'ai-9:ai-9-reading:ai-9-legacy',
      courseId: 'ai-9',
      moduleId: 'ai-9-reading',
      questionId: 'ai-9-legacy',
      prompt: '把这句话译成英文：她想学习。',
      reference: 'She wants to study.',
      answer: 'She wants to study.',
      status: 'pending',
      createdAt: 0
    });
    const bodies: { variant?: string; focus?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return envelope('correct');
    }));

    expect(await processPendingGrades()).toBe(1);
    // 旧记录没有 variant 字段：按题干推导成「汉译英」，而不是退回通用标准
    expect(bodies[0]?.variant).toBe('zh-en');
  });

  it('does not overwrite a newer answer with a stale queued grade', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await gradeOrQueue(input);

    await db.answers.put({
      id: 'ai-9:ai-9-reading:ai-9-rq2',
      courseId: 'ai-9',
      moduleId: 'ai-9-reading',
      questionId: 'ai-9-rq2',
      questionKind: 'translate',
      value: '修改后的新答案。',
      dateKey: '2026-11-09',
      updatedAt: Date.now()
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(envelope('correct')));
    expect(await processPendingGrades()).toBe(0);
    expect((await db.answers.get('ai-9:ai-9-reading:ai-9-rq2'))?.value).toBe('修改后的新答案。');
    expect(await db.grades.count()).toBe(0);
    expect(await pendingGradeCount()).toBe(0);
  });

  it('marks a queued item failed when the proxy rejects the payload', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await gradeOrQueue(input);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: { code: 'AI_BAD_RESPONSE', message: '内容不合法' } })
    } as Response));
    expect(await processPendingGrades()).toBe(0);
    const queued = await listPendingGrades();
    expect(queued[0]?.status).toBe('failed');
  });

  it('counts failed items separately and retries them on request', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await gradeOrQueue(input);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: { code: 'AI_BAD_RESPONSE', message: '口令无效' } })
    } as Response));
    await processPendingGrades();

    expect(await pendingGradeCount()).toBe(0);
    expect(await failedGradeCount()).toBe(1);
    expect((await listPendingGrades())[0]?.error).toContain('口令无效');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(envelope('correct')));
    expect(await processPendingGrades({ retryFailed: true })).toBe(1);
    expect(await failedGradeCount()).toBe(0);
    expect((await db.grades.get('grade:ai-9:ai-9-reading:ai-9-rq2'))?.status).toBe('correct');
  });

  it('drops a returned grade when the course was deleted while grading', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await gradeOrQueue(input);

    await db.courseModules.delete('ai-9-reading');
    await db.courses.delete('ai-9');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(envelope('correct')));
    expect(await processPendingGrades()).toBe(0);
    expect(await db.answers.count()).toBe(0);
    expect(await db.grades.count()).toBe(0);
    expect(await pendingGradeCount()).toBe(0);
  });

  it('clears a stale queued request when the online grade succeeds', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await gradeOrQueue(input);
    expect(await pendingGradeCount()).toBe(1);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(envelope('correct')));
    const result = await gradeOrQueue(input);
    expect(result.queued).toBe(false);
    // 旧请求被清掉，稍后重试不会把早期结果盖到这次批改上。
    expect(await pendingGradeCount()).toBe(0);
    expect(await failedGradeCount()).toBe(0);
  });

  it('does not commit a partial grade when the knowledge update fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await gradeOrQueue(input);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(envelope('correct')));
    const spy = vi.spyOn(db.knowledge, 'put').mockRejectedValueOnce(new Error('boom'));
    expect(await processPendingGrades()).toBe(0);
    spy.mockRestore();

    // 批改结果与知识点推进整体回滚，只把队列项标记失败。
    expect(await db.grades.count()).toBe(0);
    expect(await db.answers.count()).toBe(0);
    expect((await listPendingGrades())[0]?.status).toBe('failed');
    expect((await db.knowledge.get('ai-9-k1'))?.correctStreak).toBe(0);

    // 重试成功一次，知识点只推进一次。
    await requeueFailedGrades();
    expect(await processPendingGrades()).toBe(1);
    expect((await db.knowledge.get('ai-9-k1'))?.correctStreak).toBe(1);
    expect(await pendingGradeCount()).toBe(0);
  });
});
