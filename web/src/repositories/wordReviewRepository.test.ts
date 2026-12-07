import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { initializeDatabase } from '../db/seed';
import type { WordSession } from '../types/domain';
import { getWordSession } from './settingsRepository';
import {
  countNewWordsToday,
  countRetiredWords,
  countWordReviews,
  listDueWordReviews,
  listNewWordCandidates,
  listRetiredWords,
  rateWordStep,
  recoverSessionWords,
  retireWord,
  retiredWordIdsForModule,
  saveWordRating,
  undoWordStep,
  unretireWord,
  wordStatusesForModule
} from './wordReviewRepository';

const now = new Date(2026, 10, 10, 9, 0, 0);

describe('word review repository', () => {
  beforeEach(async () => {
    await db.delete();
    await initializeDatabase();
  });

  it('keeps one record per written form across courses', async () => {
    await saveWordRating({ term: 'Want', status: 'fuzzy', courseId: 'c1', moduleId: 'm1', wordId: 'w1', meanings: ['v. 想要'], now });
    await saveWordRating({ term: 'want', status: 'known', courseId: 'c2', moduleId: 'm2', wordId: 'w9', meanings: ['v. 需要'], now });

    const all = await db.wordReviews.toArray();
    expect(all).toHaveLength(1);
    expect(all[0].meanings).toEqual(['v. 想要', 'v. 需要']);
    expect(all[0].courseId).toBe('c2');
    expect(all[0].status).toBe('known');
  });

  it('schedules known words forward and unknown words immediately', async () => {
    const known = await saveWordRating({ term: 'decide', status: 'known', now });
    const unknown = await saveWordRating({ term: 'hope', status: 'unknown', now });

    expect(known.intervalDays).toBe(1);
    expect(known.dueAt).toBeGreaterThan(now.getTime());
    expect(unknown.intervalDays).toBe(0);
    expect(unknown.dueAt).toBe(now.getTime());
    expect(unknown.lapses).toBe(1);
  });

  it('lists due words with unknown first', async () => {
    await saveWordRating({ term: 'decide', status: 'unknown', now });
    await saveWordRating({ term: 'hope', status: 'fuzzy', now });
    await saveWordRating({ term: 'plan', status: 'known', now });

    const due = await listDueWordReviews(now);
    expect(due.map(item => item.term)).toEqual(['decide']);

    const tomorrow = new Date(2026, 10, 11, 8, 0, 0);
    expect((await listDueWordReviews(tomorrow)).map(item => item.term)).toEqual(['decide', 'hope', 'plan']);
  });

  it('offers new words from course word lists and respects the limit', async () => {
    const candidates = await listNewWordCandidates(2);
    expect(candidates).toHaveLength(2);

    await saveWordRating({ term: candidates[0].term, status: 'known', now });
    const next = await listNewWordCandidates(5);
    expect(next.some(item => item.term === candidates[0].term)).toBe(false);
  });

  it('counts words first rated today', async () => {
    await saveWordRating({ term: 'decide', status: 'unknown', now });
    await saveWordRating({ term: 'hope', status: 'fuzzy', now });
    await saveWordRating({ term: 'plan', status: 'known', now: new Date(2026, 10, 9, 9, 0, 0) });

    expect(await countNewWordsToday(now)).toBe(2);
    expect(await countWordReviews()).toMatchObject({ learning: 2, known: 1 });
  });

  it('returns statuses for the words of one module', async () => {
    const words = [{ id: 'sample-1-w1', term: 'routine' }, { id: 'sample-1-w2', term: 'commute' }];
    await saveWordRating({ term: 'routine', status: 'fuzzy', now });

    const statuses = await wordStatusesForModule(words);
    expect(statuses).toEqual({ 'sample-1-w1': 'fuzzy' });
  });

  it('moves a retired word into the known library and hides it from due lists', async () => {
    const retired = await retireWord({ term: 'decide', now });
    expect(retired.status).toBe('known');
    expect(retired.retiredAt).toBe(now.getTime());

    expect(await listDueWordReviews(new Date(2026, 11, 20))).toEqual([]);
    expect((await listRetiredWords()).map(item => item.term)).toEqual(['decide']);
    expect(await countRetiredWords()).toBe(1);
    expect(await countWordReviews()).toMatchObject({ due: 0, known: 1 });

    const retiredIds = await retiredWordIdsForModule([
      { id: 'sample-1-w1', term: 'decide' },
      { id: 'sample-1-w2', term: 'hope' }
    ]);
    expect([...retiredIds]).toEqual(['sample-1-w1']);
  });

  it('brings a retired word back into the queue when removed from the library', async () => {
    await retireWord({ term: 'decide', now });
    await unretireWord('decide', now);

    expect(await listRetiredWords()).toEqual([]);
    const due = await listDueWordReviews(new Date(2026, 11, 20));
    expect(due.map(item => item.term)).toEqual(['decide']);
  });

  it('restores the previous record through the undo step', async () => {
    const before = await saveWordRating({ term: 'hope', status: 'unknown', now });
    const session: WordSession = {
      scope: 'sample-1-word',
      dateKey: '2026-12-07',
      queue: ['sample-1-w1'],
      entries: { 'sample-1-w1': { correctStreak: 0, wrongCount: 0, fuzzyUsed: false } },
      mastered: 0,
      total: 1,
      startedAt: 1,
      undo: []
    };
    const rated = await rateWordStep({
      session,
      key: 'sample-1-w1',
      status: 'retired',
      rating: { term: 'hope', now }
    });
    expect((await db.wordReviews.get(before.id))?.retiredAt).toBe(now.getTime());

    await undoWordStep(rated.session, 'hope');
    const restored = await db.wordReviews.get(before.id);
    expect(restored?.status).toBe('unknown');
    expect(restored?.retiredAt).toBeUndefined();
  });
});

describe('atomic word rating step', () => {
  function sessionWith(key: string, scope = 'sample-1-word'): WordSession {
    return {
      scope,
      dateKey: '2026-12-07',
      queue: [key, 'sample-1-w2'],
      entries: { [key]: { correctStreak: 0, wrongCount: 0, fuzzyUsed: false } },
      mastered: 0,
      total: 2,
      startedAt: 1,
      undo: []
    };
  }

  const rating = { term: 'commute', courseId: 'sample-1', moduleId: 'sample-1-word', wordId: 'sample-1-w1', now };

  beforeEach(async () => {
    await db.delete();
    await initializeDatabase();
  });

  it('writes the word record and the session queue together', async () => {
    const result = await rateWordStep({
      session: sessionWith('sample-1-w1'),
      key: 'sample-1-w1',
      status: 'known',
      rating
    });
    expect(result.previous).toBeNull();
    expect(result.saved.status).toBe('known');
    expect(result.session.queue).toEqual(['sample-1-w2', 'sample-1-w1']);
    expect(result.session.undo).toHaveLength(1);
    expect(await db.wordReviews.get('w:commute')).toEqual(result.saved);
    expect(await getWordSession('sample-1-word')).toEqual(result.session);
  });

  it('uses the state just before the click as the undo snapshot', async () => {
    const first = await rateWordStep({
      session: sessionWith('sample-1-w1'),
      key: 'sample-1-w1',
      status: 'known',
      rating
    });
    // 同一个词在本轮第二次被评级：回退快照必须是第一次评级之后的状态，而不是挂载时的旧值。
    const second = await rateWordStep({
      session: first.session,
      key: 'sample-1-w1',
      status: 'unknown',
      rating
    });
    expect(second.previous).toEqual(first.saved);
    const undo = (second.session.undo ?? [])[(second.session.undo ?? []).length - 1];
    expect(undo.review).toEqual(first.saved);
    expect(undo.queue).toEqual(first.session.queue);
  });

  it('rolls the word record back when the session write fails', async () => {
    const spy = vi.spyOn(db.settings, 'put').mockRejectedValueOnce(new Error('boom'));
    await expect(rateWordStep({
      session: sessionWith('sample-1-w1'),
      key: 'sample-1-w1',
      status: 'known',
      rating
    })).rejects.toThrow('boom');
    spy.mockRestore();
    expect(await db.wordReviews.get('w:commute')).toBeUndefined();
    expect(await getWordSession('sample-1-word')).toBeUndefined();
  });

  it('records retiredAt and keeps the pre-state for the retired path', async () => {
    const before = await saveWordRating({ term: 'commute', status: 'fuzzy', now });
    const result = await rateWordStep({
      session: sessionWith('sample-1-w1'),
      key: 'sample-1-w1',
      status: 'retired',
      rating
    });
    expect(result.previous).toEqual(before);
    expect(result.saved.retiredAt).toBe(now.getTime());
    expect(result.session.queue).toEqual(['sample-1-w2']);
    expect(result.session.mastered).toBe(1);
  });

  it('restores both the queue and the record on undo', async () => {
    const before = await saveWordRating({ term: 'commute', status: 'unknown', now });
    const result = await rateWordStep({
      session: sessionWith('sample-1-w1'),
      key: 'sample-1-w1',
      status: 'known',
      rating
    });
    const undone = await undoWordStep(result.session, 'commute');
    expect(undone.undo?.review).toEqual(before);
    expect(undone.session.queue).toEqual(['sample-1-w1', 'sample-1-w2']);
    expect(undone.session.mastered).toBe(0);
    expect(await db.wordReviews.get('w:commute')).toEqual(before);
    expect(await getWordSession('sample-1-word')).toEqual(undone.session);
  });

  it('removes a freshly created record when undoing the first rating', async () => {
    const result = await rateWordStep({
      session: sessionWith('sample-1-w1'),
      key: 'sample-1-w1',
      status: 'known',
      rating
    });
    await undoWordStep(result.session);
    expect(await db.wordReviews.get('w:commute')).toBeUndefined();
    expect(await getWordSession('sample-1-word')).toMatchObject({ queue: ['sample-1-w1', 'sample-1-w2'] });
  });

  it('recovers ungraduated review words that left the due list', async () => {
    // 复习会话里第一个回合：认识一次但未毕业（需要连续两次），词被排到后面。
    const first = await rateWordStep({
      session: sessionWith('new:commute', 'review:2026-12-07'),
      key: 'new:commute',
      status: 'known',
      rating
    });
    expect(first.session.queue).toContain('new:commute');
    // 刷新后：due 列表已不含该词、新词候选也把它当成已学；只能靠记录补回卡片。
    const recovered = await recoverSessionWords(first.session.queue);
    expect(recovered).toEqual([{ key: 'new:commute', review: first.saved }]);
  });

  it('ignores module keys when recovering because they are not word forms', async () => {
    await saveWordRating({ term: 'commute', status: 'known', now });
    expect(await recoverSessionWords(['sample-1-w1', 'sample-1-w2'])).toEqual([]);
  });
});
