import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { initializeDatabase } from '../db/seed';
import { createPlan } from '../repositories/planRepository';
import { courseFocus, nextCourseInput } from './nextCourse';

describe('next course input', () => {
  beforeEach(async () => {
    await db.delete();
    await initializeDatabase();
  });

  it('carries the planned grammar and vocabulary into generation', async () => {
    await createPlan({
      startLevel: 'senior', targetLevel: 'cet4', startNumber: 33,
      units: [{ topic: '条件句', grammar: '主将从现', vocabulary: '时间与条件', goal: '说清条件', level: 'B1' }]
    });
    const input = await nextCourseInput();
    // 语法点会被对齐到本地大纲的规范名称
    expect(input).toMatchObject({ number: 33, topic: '条件句', grammar: '条件状语从句 if 与主将从现', vocabulary: '时间与条件' });

    const focus = courseFocus(input, ['一般现在时']);
    expect(focus).toContain('本课语法点：条件状语从句 if 与主将从现');
    expect(focus).toContain('词汇方向：时间与条件');
    expect(focus).toContain('需侧重：一般现在时');
  });

  it('falls back to the syllabus grammar without a learning plan', async () => {
    const input = await nextCourseInput();
    // 没有学习路线时，语法点来自本地大纲，而不是让模型自由发挥。
    expect(input.grammar).toBeTruthy();
    expect(courseFocus(input)).toContain('本课语法点：');
  });

  it('keeps the focus hint within the server limit', () => {
    const long = courseFocus({ number: 1, topic: 't', level: 'B1', grammar: '语'.repeat(300) }, []);
    expect((long ?? '').length).toBeLessThanOrEqual(280);
  });
});
