import type { WordReview } from '../types/domain';

/**
 * 课程词汇挑选：把「该复习的词」和「已经掌握的词」分开。
 * 纯函数，方便测试；数据来自 wordReviews 表。
 */

export const REVIEW_TERMS_MAX = 5;
export const EXCLUDE_TERMS_MAX = 200;

/**
 * 需要复习的词：模糊或不认识、且已到期，按到期时间从早到晚取，最多 max 个。
 * 已标记「已认识」或已退休的词不参与。
 */
export function pickReviewTerms(reviews: WordReview[], now: number = Date.now(), max: number = REVIEW_TERMS_MAX): string[] {
  const picked: string[] = [];
  const seen = new Set<string>();
  const sorted = reviews
    .filter(review => review.retiredAt === undefined && review.status !== 'known' && review.dueAt <= now)
    .sort((a, b) => a.dueAt - b.dueAt);
  for (const review of sorted) {
    const key = review.term.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    picked.push(review.term.trim());
    if (picked.length >= max) break;
  }
  return picked;
}

/**
 * 已掌握的词：不要再当新词教。包含「已认识」与已退休的词。
 * 数量上限只是防止提示词过长，超出部分直接丢掉。
 */
export function pickExcludeTerms(reviews: WordReview[], max: number = EXCLUDE_TERMS_MAX): string[] {
  const seen = new Set<string>();
  const picked: string[] = [];
  const sorted = [...reviews].sort((a, b) => b.lastReviewedAt - a.lastReviewedAt);
  for (const review of sorted) {
    if (review.retiredAt === undefined && review.status !== 'known') continue;
    const key = review.term.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    picked.push(review.term.trim());
    if (picked.length >= max) break;
  }
  return picked;
}