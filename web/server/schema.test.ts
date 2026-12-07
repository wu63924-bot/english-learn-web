import { describe, expect, it } from 'vitest';
import { normalizeCourse } from './schema.ts';

const choice = (prompt: string) => ({
  kind: 'choice',
  prompt,
  options: ['a', 'b', 'c', 'd'],
  answerIndex: 0,
  explanation: 'E',
  knowledge: 0
});

const raw = {
  title: 'Test',
  topic: 'Test topic',
  goal: 'Test goal',
  level: 'A2',
  words: [
    { term: 'one', phonetic: '/wʌn/', meanings: ['num. 一'], example: 'One book.', exampleTranslation: '一本书。' },
    { term: 'two', phonetic: '/tuː/', meanings: ['num. 二'], example: 'Two books.', exampleTranslation: '两本书。' },
    { term: 'three', phonetic: '/θriː/', meanings: ['num. 三'], example: 'Three books.', exampleTranslation: '三本书。' },
    { term: 'four', phonetic: '/fɔː/', meanings: ['num. 四'], example: 'Four books.', exampleTranslation: '四本书。' },
    { term: 'five', phonetic: '/faɪv/', meanings: ['num. 五'], example: 'Five books.', exampleTranslation: '五本书。' },
    { term: 'six', phonetic: '/sɪks/', meanings: ['num. 六'], example: 'Six books.', exampleTranslation: '六本书。' },
    { term: 'seven', phonetic: '/ˈsevn/', meanings: ['num. 七'], example: 'Seven books.', exampleTranslation: '七本书。' },
    { term: 'eight', phonetic: '/eɪt/', meanings: ['num. 八'], example: 'Eight books.', exampleTranslation: '八本书。' },
    { term: 'nine', phonetic: '/naɪn/', meanings: ['num. 九'], example: 'Nine books.', exampleTranslation: '九本书。' },
    { term: 'ten', phonetic: '/ten/', meanings: ['num. 十'], example: 'Ten books.', exampleTranslation: '十本书。' }
  ],
  phrases: [
    { phrase: 'enjoy reading', meaning: '喜欢阅读' },
    { phrase: 'be good at', meaning: '擅长' }
  ],
  grammarSections: [
    {
      title: '一般现在时',
      rule: '第三人称单数动词加 -s',
      pattern: '主语 + 动词(-s)',
      trap: { wrong: 'She go.', right: 'She goes.', note: '主语单数' },
      body: 'Test body.',
      examples: [{ en: 'I enjoy reading.', zh: '我喜欢阅读。' }]
    },
    {
      title: '动名词',
      rule: '介词后接 doing',
      pattern: '介词 + doing',
      trap: { wrong: 'good at speak', right: 'good at speaking', note: '介词后接 doing' },
      body: 'Second body.',
      examples: [{ en: 'I am good at speaking.', zh: '我擅长说话。' }]
    }
  ],
  grammarQuestions: [choice('G1'), choice('G2'), choice('G3'), choice('G4'), choice('G5')],
  passage: 'A test passage with extra words.',
  passageTranslation: '测试短文。',
  passageGlossary: [{ term: 'extra', phonetic: '/ˈekstrə/', meaning: '额外的' }],
  readingQuestions: [choice('R1'), choice('R2'), choice('R3'), choice('R4'), choice('R5')],
  knowledgeLabels: ['一般现在时', '动名词作宾语', '学习习惯'],
  reviewQuestions: [
    { kind: 'translate', variant: 'correct', prompt: '改正：He enjoy to read.', instruction: '改写为正确的英文句子：考查 enjoy 后接 doing', reference: 'He enjoys reading.', explanation: 'enjoy 接 doing', knowledge: 0 },
    { kind: 'translate', variant: 'correct', prompt: '改正：She want go.', reference: 'She wants to go.', explanation: '第三人称单数', knowledge: 0 },
    { kind: 'translate', variant: 'correct', prompt: '改正：I am good at speak.', reference: 'I am good at speaking.', explanation: '介词后接 doing', knowledge: 0 },
    { kind: 'translate', prompt: '把这句话译成中文：I enjoy reading.', reference: '我喜欢阅读。', knowledge: 0 },
    { kind: 'translate', prompt: '把这句话译成中文：She wants to go.', reference: '她想去。', knowledge: 0 },
    { kind: 'translate', prompt: '把这句话译成英文：我喜欢阅读。', reference: 'I enjoy reading.', knowledge: 0 },
    { kind: 'translate', prompt: '把这句话译成英文：她想学习。', reference: 'She wants to study.', knowledge: 0 },
    { kind: 'translate', prompt: '把这句话译成英文：他擅长游泳。', reference: 'He is good at swimming.', knowledge: 0 },
  ]
};

describe('course schema', () => {
  it('keeps phrases, grammar examples and question variants', () => {
    const course = normalizeCourse(raw, 'test');
    expect(course.phrases).toEqual([
      { phrase: 'enjoy reading', meaning: '喜欢阅读' },
      { phrase: 'be good at', meaning: '擅长' }
    ]);
    expect(course.grammarSections[0].examples).toEqual([{ en: 'I enjoy reading.', zh: '我喜欢阅读。' }]);
    expect(course.reviewQuestions.filter(question => question.kind === 'translate' && question.variant === 'correct')).toHaveLength(3);
    const first = course.reviewQuestions[0];
    expect(first.kind === 'translate' && first.instruction).toBe('改写为正确的英文句子：考查 enjoy 后接 doing');
  });

  it('keeps a reading glossary and fills missing phonetics', () => {
    const course = normalizeCourse(raw, 'test');
    expect(course.passageGlossary).toEqual([
      { term: 'extra', phonetic: '/ˈekstrə/', meaning: '额外的' }
    ]);
  });

  it('keeps up to twenty glossary entries', () => {
    const many = Array.from({ length: 25 }, (_, index) => ({ term: `word${index}`, meaning: '释义' }));
    const course = normalizeCourse({ ...raw, passageGlossary: many }, 'test');
    expect(course.passageGlossary).toHaveLength(20);
  });

  it('accepts a course without a glossary for older providers', () => {
    const course = normalizeCourse({ ...raw, passageGlossary: undefined }, 'test');
    expect(course.passageGlossary).toBeUndefined();
  });

  it('keeps grammar rule cards and question sections', () => {
    const withCards = {
      ...raw,
      grammarSections: [
        {
          title: 'Test',
          rule: '第三人称单数加 -s',
          pattern: '主语 + 动词(-s)',
          signal: 'every day',
          trap: { wrong: 'She go.', right: 'She goes.', note: '主语单数' },
          body: 'Test body.'
        },
        {
          title: 'Second',
          rule: '介词后接 doing',
          pattern: '介词 + doing',
          trap: { wrong: 'good at speak', right: 'good at speaking', note: '介词后接 doing' },
          body: 'Second body.'
        }
      ],
      grammarQuestions: [
        { ...choice('G1'), section: 0 },
        { ...choice('G2'), section: 5 },
        choice('G3'), choice('G4'), choice('G5')
      ]
    };
    const course = normalizeCourse(withCards, 'test');
    expect(course.grammarSections[0]).toMatchObject({
      rule: '第三人称单数加 -s',
      pattern: '主语 + 动词(-s)',
      signal: 'every day',
      trap: { wrong: 'She go.', right: 'She goes.', note: '主语单数' }
    });
    expect(course.grammarQuestions[0].sectionIndex).toBe(0);
    expect(course.grammarQuestions[1].sectionIndex).toBeUndefined();
  });

  it('rejects the wrong number of questions', () => {
    expect(() => normalizeCourse({ ...raw, grammarQuestions: raw.grammarQuestions.slice(0, 4) }, 'test')).toThrow();
    expect(() => normalizeCourse({ ...raw, readingQuestions: raw.readingQuestions.slice(0, 4) }, 'test')).toThrow();
    expect(() => normalizeCourse({ ...raw, reviewQuestions: raw.reviewQuestions.slice(0, 7) }, 'test')).toThrow();
  });

  it('rejects review sets without exactly three correction tasks', () => {
    const withoutCorrection = raw.reviewQuestions.map(question => {
      if (question.kind !== 'translate') return question;
      const { variant, ...rest } = question;
      void variant;
      return rest;
    });
    expect(() => normalizeCourse({ ...raw, reviewQuestions: withoutCorrection }, 'test')).toThrow();
  });

  it('rejects review sets without exactly three Chinese to English tasks', () => {
    const replaced = raw.reviewQuestions.map((question, index) => index === 7
      ? { ...question, prompt: '把这句话译成中文：I enjoy reading.' }
      : question);
    expect(() => normalizeCourse({ ...raw, reviewQuestions: replaced }, 'test')).toThrow();
  });
});
