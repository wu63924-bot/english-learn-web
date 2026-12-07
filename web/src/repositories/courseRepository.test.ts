import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { initializeDatabase, seedSampleCourses } from '../db/seed';
import { completeCourse, completeModuleFlow, getCourseModules, getCurrentCourse, listCourses, pinCourse, startCourse, updateModuleStatus } from './courseRepository';
import { todayKey } from '../utils/date';

describe('course repository', () => {
  beforeEach(async () => {
    await db.delete();
    await initializeDatabase();
  });

  it('seeds sample courses once', async () => {
    expect(await listCourses()).toHaveLength(2);
    expect(await db.courseModules.count()).toBe(8);
    await seedSampleCourses();
    expect(await listCourses()).toHaveLength(2);
    expect(await db.courseModules.count()).toBe(8);
  });

  it('returns modules in lesson order', async () => {
    const modules = await getCourseModules('sample-1');
    expect(modules.map(module => module.kind)).toEqual(['word', 'grammar', 'reading', 'review']);
  });

  it('starts at the first unstarted course', async () => {
    expect((await getCurrentCourse())?.id).toBe('sample-1');
  });

  it('prefers the lowest-numbered unstarted AI lesson over the sample courses', async () => {
    await db.courses.put({
      id: 'ai-21',
      number: 21,
      title: '第 21 课',
      topic: '第三周综合测试',
      goal: '继续历史进度',
      source: 'ai',
      status: 'not_started',
      createdAt: Date.now(),
      updatedAt: Date.now()
    });
    await db.courses.put({
      id: 'ai-22',
      number: 22,
      title: '第 22 课',
      topic: '动词不定式',
      goal: '继续历史进度',
      source: 'ai',
      status: 'not_started',
      createdAt: Date.now() + 1_000,
      updatedAt: Date.now() + 1_000
    });
    expect((await getCurrentCourse())?.id).toBe('ai-21');
  });

  it('marks a course in progress and keeps the start date', async () => {
    const started = await startCourse('sample-1');
    expect(started?.status).toBe('in_progress');
    expect(started?.startedDate).toBe(todayKey());

    const again = await startCourse('sample-1');
    expect(again?.startedDate).toBe(started?.startedDate);
    expect((await getCurrentCourse())?.id).toBe('sample-1');
    expect((await db.courses.get('sample-1'))?.status).toBe('in_progress');
  });

  it('returns nothing for an unknown course', async () => {
    expect(await startCourse('missing')).toBeUndefined();
  });

  it('updates a module status and keeps it', async () => {
    await updateModuleStatus('sample-1-word', 'graded');
    expect((await db.courseModules.get('sample-1-word'))?.status).toBe('graded');
    expect((await getCourseModules('sample-1'))[0].status).toBe('graded');
    await updateModuleStatus('sample-1-word', 'graded');
    expect(await db.courseModules.count()).toBe(8);
  });

  it('stops pinning a course once it is completed', async () => {
    await startCourse('sample-1');
    await pinCourse('sample-1');
    expect((await getCurrentCourse())?.id).toBe('sample-1');

    await completeCourse('sample-1');
    expect((await db.settings.get('app'))?.currentCourseId).toBeUndefined();
    expect((await getCurrentCourse())?.id).toBe('sample-2');
  });

  it('ignores a pinned course that is already completed', async () => {
    await completeCourse('sample-1');
    const settings = await db.settings.get('app');
    await db.settings.put({ ...settings!, currentCourseId: 'sample-1', updatedAt: Date.now() });
    expect((await getCurrentCourse())?.id).toBe('sample-2');
  });

  it('completes a course and moves on to the next one', async () => {
    await startCourse('sample-1');
    await completeCourse('sample-1');
    const completed = await db.courses.get('sample-1');
    expect(completed?.status).toBe('completed');
    expect(completed?.completedDate).toBe(todayKey());
    expect((await getCurrentCourse())?.id).toBe('sample-2');
    await completeCourse('sample-1');
    expect((await db.courses.get('sample-1'))?.completedDate).toBe(todayKey());
  });

  it('keeps an unfinished course across days', async () => {
    const started = await startCourse('sample-1');
    await db.courses.put({ ...started!, startedDate: '2026-01-01' });
    const current = await getCurrentCourse();
    expect(current?.id).toBe('sample-1');
    expect(current?.startedDate).toBe('2026-01-01');
  });
});

describe('module completion flow', () => {
  beforeEach(async () => {
    await db.delete();
    await initializeDatabase();
  });

  it('reports whether a course was really completed', async () => {
    expect(await completeCourse('sample-1')).toBe(true);
    expect(await completeCourse('sample-1')).toBe(false);
    expect(await completeCourse('missing')).toBe(false);
  });

  it('writes module status, study day, course completion and the plan in one go', async () => {
    await startCourse('sample-1');
    await pinCourse('sample-1');
    await db.settings.update('app', {
      learningPlan: {
        startLevel: 'cet4',
        targetLevel: 'cet6',
        units: [{ number: 1, topic: '日常', grammar: '一般现在时', vocabulary: '作息', goal: '能描述一天', status: 'generated', courseId: 'sample-1' }],
        updatedAt: Date.now()
      }
    });

    for (const kind of ['word', 'grammar', 'reading', 'review']) {
      expect(await completeModuleFlow(`sample-1-${kind}`)).toBe(true);
    }

    expect((await db.courses.get('sample-1'))?.status).toBe('completed');
    const day = await db.studyDays.get(todayKey());
    expect(day?.modulesCompleted).toBe(4);
    expect(day?.coursesCompleted).toBe(1);
    expect((await db.settings.get('app'))?.currentCourseId).toBeUndefined();
    expect((await db.settings.get('app'))?.learningPlan?.units[0].status).toBe('done');
  });

  it('does not count the same module or course twice', async () => {
    await startCourse('sample-1');
    for (const kind of ['word', 'grammar', 'reading', 'review']) {
      await completeModuleFlow(`sample-1-${kind}`);
    }
    for (const kind of ['word', 'grammar', 'reading', 'review']) {
      await completeModuleFlow(`sample-1-${kind}`);
    }
    const day = await db.studyDays.get(todayKey());
    expect(day?.modulesCompleted).toBe(4);
    expect(day?.coursesCompleted).toBe(1);
  });

  it('rolls the whole module completion back when a later write fails', async () => {
    await startCourse('sample-1');
    // 学习日写入失败时，同一个事务里的模块状态也必须回滚。
    const spy = vi.spyOn(db.studyDays, 'put').mockRejectedValueOnce(new Error('boom'));
    await expect(completeModuleFlow('sample-1-review')).rejects.toThrow('boom');
    spy.mockRestore();
    expect((await db.courseModules.get('sample-1-review'))?.status).not.toBe('graded');
    expect(await db.studyDays.get(todayKey())).toBeUndefined();
  });

  it('keeps the course open until every module is graded', async () => {
    await startCourse('sample-1');
    await completeModuleFlow('sample-1-word');
    expect((await db.courses.get('sample-1'))?.status).toBe('in_progress');
    const day = await db.studyDays.get(todayKey());
    expect(day?.modulesCompleted).toBe(1);
    expect(day?.coursesCompleted).toBe(0);
  });
});
