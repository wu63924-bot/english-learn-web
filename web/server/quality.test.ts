import { describe, expect, it } from 'vitest';
import { normalizeCourse, normalizeGrade } from './schema.ts';
import { GRADE_STATUSES, checkWordQuality } from './teachingSpec.ts';
import { GRADE_CASES, REJECTED_COURSE_VARIANTS, SAMPLE_COURSE } from '../src/data/qualityFixtures.ts';
import { MockProvider } from './mockProvider.ts';
import { matchSyllabusPoint } from '../src/services/syllabus.ts';

/**
 * 固定质量评估集：只断言可客观判断的部分。
 * 真实模型的教学效果需要人工看样本，另行记录，不在这里用测试冒充。
 */
describe('quality fixtures — 结构层', () => {
  const course = normalizeCourse(SAMPLE_COURSE, 'q');

  it('normalizes the accepted sample with deterministic ids', () => {
    expect(course.words).toHaveLength(10);
    expect(course.words[0].id).toBe('q-w1');
    expect(course.words[9].id).toBe('q-w10');
    expect(course.grammarQuestions.map(question => question.id)).toEqual(['q-gq1', 'q-gq2', 'q-gq3', 'q-gq4', 'q-gq5']);
    expect(course.readingQuestions).toHaveLength(5);
    expect(course.reviewQuestions).toHaveLength(8);
  });

  it('keeps rule cards, section pointers and knowledge pointers', () => {
    expect(course.grammarSections).toHaveLength(2);
    expect(course.grammarSections[0].rule).toBeTruthy();
    expect(course.grammarSections[0].trap?.right).toBeTruthy();
    expect(course.grammarQuestions[0].sectionIndex).toBe(0);
    expect(course.grammarQuestions[1].sectionIndex).toBe(1);
    expect(course.knowledgeLabels).toHaveLength(3);
  });

  it('rejects the broken variants', () => {
    expect(() => normalizeCourse(REJECTED_COURSE_VARIANTS.missingRule, 'bad')).toThrow();
    expect(() => normalizeCourse(REJECTED_COURSE_VARIANTS.asciiPhonetic, 'bad')).toThrow();
  });
});

describe('quality fixtures — 内容正确性', () => {
  it('every accepted word carries British IPA, part of speech and a matching example', () => {
    for (const word of SAMPLE_COURSE.words) {
      expect(checkWordQuality(word), word.term).toBeUndefined();
    }
  });

  it('keeps the offline mock course inside the same teaching gates', async () => {
    const provider = new MockProvider({ mockLatencyMs: 0 });
    const { data } = await provider.generateCourse({ number: 7, topic: '学习习惯', level: 'B1' });
    for (const word of data.words) expect(checkWordQuality(word), word.term).toBeUndefined();
    // 已是 normalizeCourse 的产物：词量、题型配比与强制校验都通过
    expect(data.words.length).toBeGreaterThanOrEqual(10);
    expect(data.reviewQuestions.filter(question => question.kind === 'translate' && question.variant === 'correct')).toHaveLength(3);
  });

  it('keeps the review set at 3 corrections, 2 English-to-Chinese and 3 Chinese-to-English', () => {
    const corrections = SAMPLE_COURSE.reviewQuestions.filter(question => 'variant' in question && question.variant === 'correct');
    const chineseToEnglish = SAMPLE_COURSE.reviewQuestions.filter(question => question.prompt.includes('译成英文'));
    expect(corrections).toHaveLength(3);
    expect(chineseToEnglish).toHaveLength(3);
  });

  it('ties the knowledge labels back to the local syllabus', () => {
    const matched = SAMPLE_COURSE.knowledgeLabels.map(label => matchSyllabusPoint(label)?.id);
    expect(matched.filter(Boolean).length).toBeGreaterThanOrEqual(2);
  });
});

describe('quality fixtures — 批改与教学适切性', () => {
  it('covers all three question types with alternative acceptable answers', () => {
    const variants = new Set(GRADE_CASES.map(item => item.variant));
    expect([...variants].sort()).toEqual(['correct', 'en-zh', 'zh-en']);
    for (const item of GRADE_CASES) {
      expect(item.alternatives.length, item.id).toBeGreaterThan(0);
      expect(item.purpose.length, item.id).toBeGreaterThan(0);
    }
  });

  it('covers every verdict across the fixed grading set', () => {
    const statuses = new Set(GRADE_CASES.flatMap(item => item.samples.map(sample => sample.status)));
    expect([...statuses].sort()).toEqual(['correct', 'incorrect', 'partial', 'uncertain']);
    // 每个样本都要带判定理由，否则无法复核
    for (const item of GRADE_CASES) {
      for (const sample of item.samples) expect(sample.note.length, item.id).toBeGreaterThan(0);
    }
  });

  it('only uses the four allowed statuses and accepts them at schema level', () => {
    for (const item of GRADE_CASES) {
      for (const sample of item.samples) {
        expect(GRADE_STATUSES as readonly string[]).toContain(sample.status);
        expect(normalizeGrade({ status: sample.status, feedback: sample.note }).status).toBe(sample.status);
      }
    }
  });

  it('keeps 无法判断 for answers that cannot be judged at all', () => {
    const uncertain = GRADE_CASES.flatMap(item => item.samples.filter(sample => sample.status === 'uncertain'));
    expect(uncertain.length).toBeGreaterThan(0);
    // uncertain 不能用于「答成另一种语言」这类明确的错误
    const wrongLanguage = GRADE_CASES
      .flatMap(item => item.samples)
      .filter(sample => sample.answer.includes('Her teacher says'));
    expect(wrongLanguage.every(sample => sample.status === 'incorrect')).toBe(true);
  });
});