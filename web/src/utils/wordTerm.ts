/**
 * A word is identified by its written form, so "Want" and "want" share one
 * review record across courses. Only casing and outer punctuation are removed;
 * inflected forms (walk / walking) stay separate on purpose.
 */
export function normalizeWordTerm(term: string): string {
  return term
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[.,!?;:'"“”‘’()[\]{}]+/, '')
    .replace(/[.,!?;:'"“”‘’()[\]{}]+$/, '')
    .toLowerCase();
}

export function wordReviewId(term: string): string {
  return `w:${normalizeWordTerm(term)}`;
}

/**
 * 会话队列 key → 词形。
 * 模块会话用课程里的 wordId（无法反推词形），复习会话用 `new:<term>` 或 `w:<term>`。
 */
export function sessionKeyTerm(key: string): string | undefined {
  if (key.startsWith('w:')) return key.slice(2);
  if (key.startsWith('new:')) return key.slice(4);
  return undefined;
}
