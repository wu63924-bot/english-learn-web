import { describe, expect, it } from 'vitest';
import {
  COURSE_RULES,
  GRADE_RUBRIC,
  GRADE_STATUSES,
  checkWordQuality,
  exampleContainsTerm,
  hasPosPrefix,
  isIpaPhonetic,
  renderCourseRules,
  validateCourseDraft
} from './teachingSpec.ts';
import { WORD_QUALITY_CASES } from '../src/data/qualityFixtures.ts';
import { courseMessages, gradeMessages, planMessages } from './prompts.ts';
import { normalizeGrade } from './schema.ts';

describe('teaching spec', () => {
  it('renders exactly the rule texts that the validators enforce', () => {
    const rendered = renderCourseRules().join('\n');
    for (const rule of COURSE_RULES) {
      expect(rendered, rule.key).toContain(rule.text);
    }
    // 每条强制规则都要有对应的运行时校验，否则提示词与校验会再次漂移
    expect(COURSE_RULES.every(rule => typeof rule.check === 'function')).toBe(true);
    // 强制与弹性必须分开写，避免把教学偏好也当成硬失败
    expect(rendered).toContain('硬性要求');
    expect(rendered).toContain('弹性要求');
  });

  it('validates British IPA, part of speech and example usage', () => {
    expect(isIpaPhonetic('/ˈhæbɪt/')).toBe(true);
    expect(isIpaPhonetic('ˈhæbɪt')).toBe(false);
    expect(hasPosPrefix('n. 习惯')).toBe(true);
    expect(hasPosPrefix('习惯')).toBe(false);
    expect(exampleContainsTerm('commute', 'She commutes to work.')).toBe(true);
    expect(exampleContainsTerm('commute', 'She goes to work.')).toBe(false);
  });

  it('agrees with the fixed word quality fixture set', () => {
    for (const item of WORD_QUALITY_CASES) {
      const problem = checkWordQuality(item.word);
      if (item.expect === 'ok') expect(problem, item.id).toBeUndefined();
      else expect(problem, item.id).toBeTruthy();
    }
  });

  it('rejects drafts that skip rule cards, counts or review composition', () => {
    expect(validateCourseDraft({ words: [], grammarSections: [{ title: 'x', body: 'y' }] }) ?? '').toContain('grammar-sections');
    expect(validateCourseDraft({
      words: [
        { term: 'a', phonetic: '/ə/', meanings: ['n. 甲'], example: 'A is here.' },
        { term: 'a', phonetic: '/ə/', meanings: ['n. 甲'], example: 'A is here.' }
      ],
      grammarSections: [
        { rule: 'r', pattern: 'p', trap: {} },
        { rule: 'r', pattern: 'p', trap: {} }
      ]
    }) ?? '').toContain('words-unique');
  });

  it('requires at least one review term to appear in the course', () => {
    const draft = {
      words: [{ term: 'habit', phonetic: '/ˈhæbɪt/', meanings: ['n. 习惯'], example: 'Habit matters.' }],
      grammarSections: [{ rule: 'r', pattern: 'p', trap: {} }, { rule: 'r', pattern: 'p', trap: {} }],
      reviewTerms: ['commute']
    };
    expect(validateCourseDraft(draft) ?? '').toContain('words-review-coverage');
    expect(validateCourseDraft({ ...draft, reviewTerms: ['habit'] }) ?? '').not.toContain('words-review-coverage');
  });

  it('gives a distinct rubric for each question type with four statuses', () => {
    for (const variant of ['correct', 'en-zh', 'zh-en'] as const) {
      const statuses = GRADE_RUBRIC[variant].criteria.map(line => line.status);
      expect(statuses).toEqual([...GRADE_STATUSES]);
      const text = gradeMessages({ prompt: 'p', reference: 'r', answer: 'a', variant }).map(message => message.content).join('\n');
      expect(text).toContain(GRADE_RUBRIC[variant].intro);
      expect(text).toContain('incorrect');
      expect(text).toContain('uncertain');
      expect(text).toContain('替代表达');
    }
    // 三类题型的判定标准不能是同一段话
    const correctText = GRADE_RUBRIC.correct.criteria.map(line => line.text).join();
    const translatorText = GRADE_RUBRIC['zh-en'].criteria.map(line => line.text).join();
    expect(correctText).not.toBe(translatorText);
  });

  it('accepts all four grade statuses and rejects anything else', () => {
    for (const status of GRADE_STATUSES) {
      expect(normalizeGrade({ status, feedback: '说明' }).status).toBe(status);
    }
    expect(() => normalizeGrade({ status: 'maybe', feedback: '说明' })).toThrow();
  });

  it('passes review words and mastered words into the course prompt', () => {
    const text = courseMessages({ number: 3, topic: '通勤', reviewTerms: ['commute'], excludeTerms: ['habit'] })
      .map(message => message.content).join('\n');
    expect(text).toContain('必须复习的词');
    expect(text).toContain('commute');
    expect(text).toContain('已经掌握');
    expect(text).toContain('habit');
  });

  it('gives the planner the ordered syllabus instead of letting it pick', () => {
    const text = planMessages({
      startNumber: 5,
      startLevel: 'senior',
      targetLevel: 'cet4',
      count: 10,
      learned: [],
      syllabus: ['一般现在时与第三人称单数', '比较级与最高级']
    }).map(message => message.content).join('\n');
    expect(text).toContain('按顺序使用');
    expect(text).toContain('一般现在时与第三人称单数');
    expect(text).toContain('原样照抄');
  });
});