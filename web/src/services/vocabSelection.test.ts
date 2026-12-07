import { describe, expect, it } from 'vitest';
import type { WordReview } from '../types/domain';
import { pickExcludeTerms, pickReviewTerms, REVIEW_TERMS_MAX } from './vocabSelection';

function review(overrides: Partial<WordReview> & { term: string }): WordReview {
  return {
    id: `w:${overrides.term.toLowerCase()}`,
    status: 'unknown',
    intervalDays: 0,
    dueAt: 0,
    streak: 0,
    lapses: 0,
    firstSeenAt: 0,
    lastReviewedAt: 0,
    updatedAt: 0,
    ...overrides
  };
}

describe('course vocabulary selection', () => {
  it('picks due fuzzy/unknown words in due order and skips known or retired ones', () => {
    const reviews = [
      review({ term: 'late', dueAt: 500 }),
      review({ term: 'early', dueAt: 100, status: 'fuzzy' }),
      review({ term: 'known', dueAt: 50, status: 'known' }),
      review({ term: 'retired', dueAt: 50, retiredAt: 1 }),
      review({ term: 'future', dueAt: 9_999 })
    ];
    expect(pickReviewTerms(reviews, 1_000)).toEqual(['early', 'late']);
  });

  it('caps the review list and ignores duplicates by term', () => {
    const reviews = Array.from({ length: REVIEW_TERMS_MAX + 3 }, (_, index) => review({ term: `word${index}`, dueAt: index }));
    reviews.push(review({ term: 'Word0', dueAt: 0 }));
    const picked = pickReviewTerms(reviews, 10_000);
    expect(picked).toHaveLength(REVIEW_TERMS_MAX);
    expect(new Set(picked.map(term => term.toLowerCase())).size).toBe(picked.length);
  });

  it('treats known and retired words as already mastered', () => {
    const reviews = [
      review({ term: 'a', status: 'known' }),
      review({ term: 'b', retiredAt: 5 }),
      review({ term: 'c', status: 'fuzzy' })
    ];
    expect(pickExcludeTerms(reviews).sort()).toEqual(['a', 'b']);
  });

  it('caps the exclude list so the prompt stays short', () => {
    const reviews = Array.from({ length: 250 }, (_, index) => review({ term: `w${index}`, status: 'known' }));
    expect(pickExcludeTerms(reviews, 200)).toHaveLength(200);
  });
});