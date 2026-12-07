import { describe, expect, it } from 'vitest';
import {
  GRADUATE_STREAK,
  PASS_WRONG_COUNT,
  UNDO_LIMIT,
  pushUndo,
  rateSessionWord,
  resumeWordSession,
  sessionProgress,
  startWordSession,
  undoSessionWord
} from './wordSession';

const now = new Date(2026, 10, 16, 9, 0, 0);
const ids = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8'];

describe('word session queue', () => {
  it('graduates a word after two correct answers in a row', () => {
    let session = startWordSession('module', ids, now);
    expect(session.queue[0]).toBe('w1');

    let result = rateSessionWord(session, 'w1', 'known');
    expect(result.graduated).toBe(false);
    session = result.session;
    expect(session.queue).toContain('w1');
    // Reinserted after four new words, not immediately.
    expect(session.queue.indexOf('w1')).toBe(4);

    result = rateSessionWord(session, 'w1', 'known');
    expect(result.graduated).toBe(true);
    expect(result.session.queue).not.toContain('w1');
    expect(result.session.mastered).toBe(1);
  });

  it('resets the streak and reinserts an unknown word earlier', () => {
    let session = startWordSession('module', ids, now);
    let result = rateSessionWord(session, 'w1', 'known');
    session = result.session;
    result = rateSessionWord(session, 'w1', 'unknown');
    session = result.session;
    expect(session.entries.w1.correctStreak).toBe(0);
    expect(session.entries.w1.wrongCount).toBe(1);
    expect(session.queue.indexOf('w1')).toBe(3);
  });

  it('passes a word after three wrong attempts without blocking the session', () => {
    let session = startWordSession('module', ids, now);
    for (let attempt = 0; attempt < PASS_WRONG_COUNT; attempt += 1) {
      const result = rateSessionWord(session, 'w1', 'unknown');
      session = result.session;
      if (attempt < PASS_WRONG_COUNT - 1) expect(session.queue).toContain('w1');
    }
    expect(session.queue).not.toContain('w1');
    expect(session.entries.w1.passed).toBe(true);
    expect(session.entries.w1.wrongCount).toBe(PASS_WRONG_COUNT);
  });

  it('reinserts a fuzzy word once, then treats it as unknown', () => {
    let session = startWordSession('module', ids, now);
    let result = rateSessionWord(session, 'w1', 'fuzzy');
    session = result.session;
    expect(session.entries.w1.fuzzyUsed).toBe(true);
    expect(session.queue.indexOf('w1')).toBe(6);

    result = rateSessionWord(session, 'w1', 'fuzzy');
    session = result.session;
    expect(session.entries.w1.wrongCount).toBe(1);
    expect(session.queue.indexOf('w1')).toBe(3);
  });

  it('finishes only when the queue is empty', () => {
    let session = startWordSession('module', ['a', 'b'], now);
    let result = rateSessionWord(session, 'a', 'known');
    session = result.session;
    expect(result.finished).toBe(false);

    result = rateSessionWord(session, 'b', 'known');
    session = result.session;
    expect(result.finished).toBe(false);

    result = rateSessionWord(session, 'a', 'known');
    expect(result.finished).toBe(false);
    result = rateSessionWord(result.session, 'b', 'known');
    expect(result.finished).toBe(true);
    expect(sessionProgress(result.session)).toEqual({ mastered: 2, total: 2, remaining: 0 });
  });

  it('resumes a saved session on the same day and restarts on a new day', () => {
    let session = startWordSession('module', ids, now);
    session = rateSessionWord(session, 'w1', 'unknown').session;

    const resumed = resumeWordSession(session, 'module', ids, new Date(2026, 10, 16, 18, 0, 0));
    expect(resumed.queue[0]).toBe('w2');
    expect(resumed.queue).toContain('w1');

    const fresh = resumeWordSession(session, 'module', ids, new Date(2026, 10, 17, 8, 0, 0));
    expect(fresh.queue).toEqual(ids);
    expect(fresh.mastered).toBe(0);

    const otherScope = resumeWordSession(session, 'other', ids, now);
    expect(otherScope.queue).toEqual(ids);
  });

  it('keeps the graduate threshold at two correct answers', () => {
    expect(GRADUATE_STREAK).toBe(2);
  });

  it('undoes the last rating and restores the queue', () => {
    const base = startWordSession('module', ids, now);
    const rated = rateSessionWord(base, 'w1', 'known').session;
    const withUndo = pushUndo(rated, {
      wordId: 'w1',
      status: 'known',
      queue: [...base.queue],
      entry: { ...base.entries.w1 },
      mastered: base.mastered,
      review: null,
      at: now.getTime()
    });
    expect(withUndo.queue[0]).toBe('w2');

    const restored = undoSessionWord(withUndo);
    expect(restored.undo?.wordId).toBe('w1');
    expect(restored.session.queue).toEqual(base.queue);
    expect(restored.session.entries.w1).toEqual(base.entries.w1);
    expect(restored.session.mastered).toBe(0);
    expect(restored.session.undo).toEqual([]);
  });

  it('restores the graduation count and keeps an empty stack intact', () => {
    let session = startWordSession('module', ids, now);
    session = rateSessionWord(session, 'w1', 'known').session;
    const beforeGraduation = { ...session, mastered: session.mastered, queue: [...session.queue] };
    const graduated = rateSessionWord(session, 'w1', 'known').session;
    expect(graduated.mastered).toBe(1);
    const withUndo = pushUndo(graduated, {
      wordId: 'w1',
      status: 'known',
      queue: beforeGraduation.queue,
      entry: { ...beforeGraduation.entries.w1 },
      mastered: beforeGraduation.mastered,
      review: null,
      at: now.getTime()
    });
    expect(undoSessionWord(withUndo).session.mastered).toBe(0);

    const empty = startWordSession('module', ids, now);
    expect(undoSessionWord(empty)).toEqual({ session: empty });
  });

  it('caps the undo stack and keeps it across resume', () => {
    let session = startWordSession('module', ids, now);
    for (let step = 0; step < UNDO_LIMIT + 5; step += 1) {
      session = pushUndo(session, {
        wordId: 'w1',
        status: 'known',
        queue: [...session.queue],
        entry: { ...session.entries.w1 },
        mastered: 0,
        review: null,
        at: now.getTime() + step
      });
    }
    expect(session.undo).toHaveLength(UNDO_LIMIT);
    const resumed = resumeWordSession(session, 'module', ids, new Date(2026, 10, 16, 20, 0, 0));
    expect(resumed.undo).toHaveLength(UNDO_LIMIT);
    expect(resumed.undo?.[UNDO_LIMIT - 1].at).toBe(now.getTime() + UNDO_LIMIT + 4);
  });

  it('keeps an ungraduated review word in the queue when the recovered ids are passed in', () => {
    // 复习会话：认识一次未毕业，词被回插到队列末尾。
    const session = rateSessionWord(startWordSession('review:2026-12-07', ['w:commute'], now), 'w:commute', 'known').session;
    expect(session.queue).toEqual(['w:commute']);
    // 刷新后 due 列表里已经没有这个词；只要调用方把保存的队列 key 并入 ids，词就还在。
    const resumed = resumeWordSession(session, 'review:2026-12-07', ['w:commute'], now);
    expect(resumed.queue).toEqual(['w:commute']);
    // 反之，只用当天新算出的 due/fresh ids 恢复会把未毕业的词过滤掉——这是修复前的行为。
    // 反之，只用当天新算出的 due/fresh ids 恢复，未毕业的词会被过滤掉——这是修复前的行为。
    expect(resumeWordSession(session, 'review:2026-12-07', ['w:other'], now).queue).not.toContain('w:commute');
  });

  it('keeps a finished session finished instead of restarting it', () => {
    const ids = ['w:commute'];
    const finished = rateSessionWord(
      rateSessionWord(startWordSession('review:2026-12-07', ids, now), 'w:commute', 'known').session,
      'w:commute',
      'known'
    ).session;
    expect(finished.queue).toEqual([]);
    expect(finished.mastered).toBe(1);
    const resumed = resumeWordSession(finished, 'review:2026-12-07', ids, now);
    // 队列空、进度与回退栈都保留；调用方不应再用 startWordSession 重开一轮。
    expect(resumed.queue).toEqual([]);
    expect(resumed.mastered).toBe(1);
  });
});
