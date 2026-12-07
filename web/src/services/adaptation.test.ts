import { describe, expect, it } from 'vitest';
import { adaptLevel, difficultyAdvice, shouldInsertReviewCourse, MIN_SAMPLES } from './adaptation';

describe('difficulty adaptation', () => {
  it('keeps the level when there are too few samples', () => {
    expect(adaptLevel('B1', { total: MIN_SAMPLES - 1, accuracy: 1 })).toBe('B1');
    expect(adaptLevel('A2', { total: 0, accuracy: 0 })).toBe('A2');
  });

  it('raises one step above 0.8 and lowers below 0.5', () => {
    expect(adaptLevel('B1', { total: 20, accuracy: 0.85 })).toBe('B2');
    expect(adaptLevel('B1', { total: 20, accuracy: 0.4 })).toBe('A2');
    expect(adaptLevel('B1', { total: 20, accuracy: 0.65 })).toBe('B1');
  });

  it('clamps at both ends of the ladder', () => {
    expect(adaptLevel('C1', { total: 40, accuracy: 0.95 })).toBe('C1');
    expect(adaptLevel('A1', { total: 40, accuracy: 0.1 })).toBe('A1');
    // 无法识别的等级按 B1 处理，不崩
    expect(adaptLevel('', { total: 0, accuracy: 0 })).toBe('B1');
  });

  it('inserts a stage review every five lessons', () => {
    expect(shouldInsertReviewCourse(5)).toBe(true);
    expect(shouldInsertReviewCourse(10)).toBe(true);
    expect(shouldInsertReviewCourse(7)).toBe(false);
    expect(shouldInsertReviewCourse(0)).toBe(false);
  });

  it('explains the decision in the generation hint', () => {
    const review = difficultyAdvice({ number: 10, level: 'B1', stats: { total: 20, accuracy: 0.9 } });
    expect(review.level).toBe('B2');
    expect(review.reviewCourse).toBe(true);
    expect(review.hint).toContain('阶段复习');
    expect(review.hint).toContain('90%');

    const early = difficultyAdvice({ number: 3, level: 'A2', stats: { total: 2, accuracy: 1 } });
    expect(early.level).toBe('A2');
    expect(early.reviewCourse).toBe(false);
    expect(early.hint).toContain('样本还少');
  });
});