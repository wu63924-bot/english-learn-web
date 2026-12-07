import { db } from '../db/db';
import type {
  CourseModule,
  PhraseItem,
  SessionUndo,
  WordItem,
  WordReview,
  WordReviewStatus,
  WordSession
} from '../types/domain';
import { applyWordRating } from '../services/wordReviewRules';
import { pushUndo, rateSessionWord, undoSessionWord } from '../services/wordSession';
import { mergeWordSession, updateSettings } from './settingsRepository';
import { normalizeWordTerm, sessionKeyTerm, wordReviewId } from '../utils/wordTerm';
import { pickExcludeTerms, pickReviewTerms } from '../services/vocabSelection';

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
/**
 * 合并一次评级。纯函数：给定「点击前的记录」与本次输入，算出要写入的记录。
 * 供 saveWordRating 与事务版 rateWordStep 共用，保证两条路径行为一致。
 */
export function buildWordRating(
  existing: WordReview | undefined,
  input: WordRatingInput,
  now: Date = input.now ?? new Date()
): WordReview {
  const base: WordReview = existing ?? {
    id: wordReviewId(input.term),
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
  return input.retire ? { ...applied, retiredAt: now.getTime() } : applied;
}

/** 写入一次评级；同一个词在任何课程里评级都会更新同一条记录。 */
export async function saveWordRating(input: WordRatingInput): Promise<WordReview> {
  const now = input.now ?? new Date();
  const id = wordReviewId(input.term);
  return db.transaction('rw', db.wordReviews, async () => {
    const existing = await db.wordReviews.get(id);
    const next = buildWordRating(existing, input, now);
    await db.wordReviews.put(next);
    return next;
  });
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

/*
 * 回退单独的两个写函数（restoreWordReview / removeWordReview）已删除：
 * 回退必须与会话还原同事务，统一走 undoWordStep()。
 */
export interface RateWordStepInput {
  /** 点击前的会话 */
  session: WordSession;
  /** 会话队列里的 key（模块用 wordId，复习用 new:<term> / w:<term>） */
  key: string;
  /** 本次评级；'retired' 表示「已认识」 */
  status: WordReviewStatus | 'retired';
  /** 评级关联的课程与词信息，不含 status / retire */
  rating: Omit<WordRatingInput, 'status' | 'retire'>;
}

export interface RateWordStepResult {
  /** 已推进的会话（含新压入的回退记录） */
  session: WordSession;
  /** 写入后的单词记录 */
  saved: WordReview;
  /** 点击前的单词记录；null 表示当时还没有 */
  previous: WordReview | null;
}

/**
 * 一次评级的原子业务操作：在同一个事务里读前态、写单词记录、写会话队列。
 * 任一步失败整体回滚，不会留下「队列已前进、记录未写入」的部分提交。
 */
export async function rateWordStep(input: RateWordStepInput): Promise<RateWordStepResult> {
  const now = input.rating.now ?? new Date();
  const id = wordReviewId(input.rating.term);
  return db.transaction('rw', [db.wordReviews, db.settings], async () => {
    // 前态必须在本事务内读，才能保证回退还原的是「点击前一刻」的状态。
    const previous = (await db.wordReviews.get(id)) ?? null;
    const undo: SessionUndo = {
      wordId: input.key,
      status: input.status,
      queue: [...input.session.queue],
      entry: input.session.entries[input.key] ? { ...input.session.entries[input.key] } : undefined,
      mastered: input.session.mastered,
      review: previous ? { ...previous } : null,
      term: input.rating.term.trim() || undefined,
      at: now.getTime()
    };
    const rated = input.status === 'retired'
      ? {
          ...input.session,
          queue: input.session.queue.filter(key => key !== input.key),
          mastered: input.session.mastered + 1
        }
      : rateSessionWord(input.session, input.key, input.status).session;
    const session = pushUndo(rated, undo);
    const saved = buildWordRating(previous ?? undefined, {
      ...input.rating,
      status: input.status === 'retired' ? 'known' : input.status,
      retire: input.status === 'retired'
    }, now);
    await db.wordReviews.put(saved);
    await updateSettings(current => mergeWordSession(current, session));
    return { session, saved, previous };
  });
}

export interface UndoWordStepResult {
  /** 还原后的会话 */
  session: WordSession;
  /** 被撤销的那一步；栈空时为 undefined */
  undo?: SessionUndo;
}

/**
 * 回退一步的原子业务操作：还原会话队列、还原单词记录，两者同一事务。
 * `fallbackTerm` 用于旧会话（当时还没有记录词形）时定位要删除的记录。
 */
export async function undoWordStep(session: WordSession, fallbackTerm?: string): Promise<UndoWordStepResult> {
  const { session: restored, undo } = undoSessionWord(session);
  if (!undo) return { session };
  const term = undo.term ?? fallbackTerm ?? sessionKeyTerm(undo.wordId) ?? '';
  await db.transaction('rw', [db.wordReviews, db.settings], async () => {
    await updateSettings(current => mergeWordSession(current, restored));
    if (undo.review) await db.wordReviews.put(undo.review);
    else if (term) await db.wordReviews.delete(wordReviewId(term));
  });
  return { session: restored, undo };
}

/**
 * 刷新/重进后补齐会话队列：按会话 key 取回仍然存在的单词记录，并保留队列里的原始 key。
 *
 * 复习会话的 key 是 new:<term> / w:<term>；即使该词已经因为评级而离开当天的到期列表
 * （或不再出现在新词候选里），记录仍在 wordReviews 中，可以完整还原成卡片继续学完本轮。
 * 保留原始 key 是必要的：直接改用记录 id 会让 saved.queue 在恢复时被过滤掉。
 */
export async function recoverSessionWords(
  queueKeys: string[]
): Promise<Array<{ key: string; review: WordReview }>> {
  const entries = queueKeys
    .map(key => ({ key, term: sessionKeyTerm(key) }))
    .filter((entry): entry is { key: string; term: string } => Boolean(entry.term));
  if (!entries.length) return [];
  const records = await db.wordReviews.bulkGet(entries.map(entry => wordReviewId(entry.term)));
  const byId = new Map<string, WordReview>();
  for (const record of records) if (record) byId.set(record.id, record);
  const recovered: Array<{ key: string; review: WordReview }> = [];
  for (const entry of entries) {
    const review = byId.get(wordReviewId(entry.term));
    if (review) recovered.push({ key: entry.key, review });
  }
  return recovered;
}

/**
 * 生成课程前的词汇分工：哪些词必须复习、哪些词已经掌握不要再教。
 * 只读，不写库。
 */
export async function courseVocabularyPlan(now: number = Date.now()): Promise<{ reviewTerms: string[]; excludeTerms: string[] }> {
  const reviews = await db.wordReviews.toArray();
  return { reviewTerms: pickReviewTerms(reviews, now), excludeTerms: pickExcludeTerms(reviews) };
}
