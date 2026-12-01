import { db } from '../db/db';
import type { CourseModule, PhraseItem, WordItem, WordReview, WordReviewStatus } from '../types/domain';
import { applyWordRating } from '../services/wordReviewRules';
import { normalizeWordTerm, wordReviewId } from '../utils/wordTerm';

export { wordReviewId } from '../utils/wordTerm';

const RANK: Record<WordReviewStatus, number> = { unknown: 0, fuzzy: 1, known: 2 };

export interface WordRatingInput {
  term: string;
  status: WordReviewStatus;
  courseId?: string;
  moduleId?: string;
  wordId?: string;
  phonetic?: string;
  meanings?: string[];
  example?: string;
  exampleTranslation?: string;
  examplePhrases?: PhraseItem[];
  now?: Date;
  /** 标记「已认识」：同时写入 retiredAt，之后不再进单词模块 */
  retire?: boolean;
}

function mergeMeanings(current: string[] | undefined, next: string[] | undefined): string[] | undefined {
  if (!next?.length) return current;
  if (!current?.length) return [...next];
  return [...new Set([...current, ...next])];
}

/** 写入一次评级；同一个词在任何课程里评级都会更新同一条记录。 */
export async function saveWordRating(input: WordRatingInput): Promise<WordReview> {
  const now = input.now ?? new Date();
  const id = wordReviewId(input.term);
  const existing = await db.wordReviews.get(id);
  const base: WordReview = existing ?? {
    id,
    term: input.term.trim(),
    status: input.status,
    intervalDays: 0,
    dueAt: now.getTime(),
    streak: 0,
    lapses: 0,
    firstSeenAt: now.getTime(),
    lastReviewedAt: 0,
    updatedAt: now.getTime()
  };
  const merged: WordReview = {
    ...base,
    term: input.term.trim() || base.term,
    phonetic: input.phonetic ?? base.phonetic,
    meanings: mergeMeanings(base.meanings, input.meanings),
    example: input.example ?? base.example,
    exampleTranslation: input.exampleTranslation ?? base.exampleTranslation,
    examplePhrases: input.examplePhrases ?? base.examplePhrases,
    courseId: input.courseId ?? base.courseId,
    moduleId: input.moduleId ?? base.moduleId,
    wordId: input.wordId ?? base.wordId,
    firstSeenAt: existing ? base.firstSeenAt : now.getTime()
  };
  const applied = applyWordRating({ review: merged, status: input.status, now });
  const next: WordReview = input.retire ? { ...applied, retiredAt: now.getTime() } : applied;
  await db.wordReviews.put(next);
  return next;
}

/** 读取模块内每个词的当前评级，键是课程里的 wordId。 */
export async function wordStatusesForModule(
  words: Pick<WordItem, 'id' | 'term'>[]
): Promise<Record<string, WordReviewStatus>> {
  const ids = words.map(word => wordReviewId(word.term));
  const records = await db.wordReviews.bulkGet(ids);
  const byId = new Map<string, WordReviewStatus>();
  records.forEach(record => {
    if (record) byId.set(record.id, record.status);
  });
  const result: Record<string, WordReviewStatus> = {};
  for (const word of words) {
    const status = byId.get(wordReviewId(word.term));
    if (status) result[word.id] = status;
  }
  return result;
}

/** 模块内每个词的完整复习记录，键是课程里的 wordId。 */
export async function wordReviewsForModule(
  words: Pick<WordItem, 'id' | 'term'>[]
): Promise<Record<string, WordReview>> {
  const records = await db.wordReviews.bulkGet(words.map(word => wordReviewId(word.term)));
  const result: Record<string, WordReview> = {};
  records.forEach((record, index) => {
    if (record) result[words[index].id] = record;
  });
  return result;
}

/** 到期单词：不认识的排前面，其余按到期时间；已认识的词不再出现。 */
export async function listDueWordReviews(now: Date = new Date()): Promise<WordReview[]> {
  const items = await db.wordReviews.where('dueAt').belowOrEqual(now.getTime()).toArray();
  return items
    .filter(item => item.retiredAt === undefined)
    .sort((a, b) => RANK[a.status] - RANK[b.status] || a.dueAt - b.dueAt);
}

export interface NewWordCandidate {
  term: string;
  phonetic?: string;
  meanings: string[];
  example: string;
  exampleTranslation: string;
  examplePhrases?: PhraseItem[];
  courseId: string;
  moduleId: string;
  wordId: string;
}

/** 课程词表里还没评过级的词，按课程顺序取前 limit 个。 */
export async function listNewWordCandidates(limit: number): Promise<NewWordCandidate[]> {
  if (limit <= 0) return [];
  const [courses, modules, seen] = await Promise.all([
    db.courses.toArray(),
    db.courseModules.toArray(),
    db.wordReviews.toArray()
  ]);
  const seenIds = new Set(seen.map(item => item.id));
  const courseOrder = new Map(courses.map(course => [course.id, course.number]));
  const wordModules = modules
    .filter((module): module is CourseModule<'word'> => module.kind === 'word')
    .sort((a, b) => (courseOrder.get(a.courseId) ?? 0) - (courseOrder.get(b.courseId) ?? 0) || a.order - b.order);
  const picked = new Map<string, NewWordCandidate>();
  for (const module of wordModules) {
    for (const word of module.content.words) {
      const key = normalizeWordTerm(word.term);
      if (!key || seenIds.has(`w:${key}`) || picked.has(key)) continue;
      picked.set(key, {
        term: word.term,
        phonetic: word.phonetic,
        meanings: word.meanings,
        example: word.example,
        exampleTranslation: word.exampleTranslation,
        examplePhrases: word.examplePhrases,
        courseId: module.courseId,
        moduleId: module.id,
        wordId: word.id
      });
      if (picked.size >= limit) return [...picked.values()];
    }
  }
  return [...picked.values()];
}

export async function countNewWordsToday(now: Date = new Date()): Promise<number> {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return db.wordReviews.where('firstSeenAt').between(start, end, true, false).count();
}

/** 已评过级但还没记住的词，供复习页说明本轮内容。 */
export async function countWordReviews(): Promise<{ due: number; learning: number; known: number }> {
  const items = await db.wordReviews.toArray();
  const now = Date.now();
  let due = 0;
  let learning = 0;
  let known = 0;
  for (const item of items) {
    if (item.retiredAt !== undefined) {
      known += 1;
      continue;
    }
    if (item.dueAt <= now) due += 1;
    if (item.status === 'known') known += 1;
    else learning += 1;
  }
  return { due, learning, known };
}

/** 标记「已认识」：status 记为 known，并写入 retiredAt，之后不再进单词模块。 */
export async function retireWord(input: Omit<WordRatingInput, 'status' | 'retire'>): Promise<WordReview> {
  return saveWordRating({ ...input, status: 'known', retire: true });
}

/** 移出已认识词库：清掉 retiredAt，这个词会重新进单词模块与到期队列。 */
export async function unretireWord(term: string, now: Date = new Date()): Promise<void> {
  const existing = await db.wordReviews.get(wordReviewId(term));
  if (!existing || existing.retiredAt === undefined) return;
  const { retiredAt, ...rest } = existing;
  void retiredAt;
  await db.wordReviews.put({ ...rest, updatedAt: now.getTime() });
}

/** 已认识词库：按标记时间倒序。 */
export async function listRetiredWords(): Promise<WordReview[]> {
  const items = await db.wordReviews.where('status').equals('known').toArray();
  return items
    .filter(item => item.retiredAt !== undefined)
    .sort((left, right) => (right.retiredAt ?? 0) - (left.retiredAt ?? 0));
}

export async function countRetiredWords(): Promise<number> {
  const items = await db.wordReviews.where('status').equals('known').toArray();
  return items.filter(item => item.retiredAt !== undefined).length;
}

/** 模块里已被标为「已认识」的 wordId，用于把它们排除出单词队列。 */
export async function retiredWordIdsForModule(
  words: Pick<WordItem, 'id' | 'term'>[]
): Promise<Set<string>> {
  const records = await db.wordReviews.bulkGet(words.map(word => wordReviewId(word.term)));
  const retired = new Set<string>();
  records.forEach((record, index) => {
    if (record?.retiredAt !== undefined) retired.add(words[index].id);
  });
  return retired;
}

/** 回退用：把单词记录恢复成点击前的快照。 */
export async function restoreWordReview(review: WordReview): Promise<void> {
  await db.wordReviews.put(review);
}

/** 回退用：点击前本来没有记录，就把记录删掉。 */
export async function removeWordReview(term: string): Promise<void> {
  await db.wordReviews.delete(wordReviewId(term));
}
