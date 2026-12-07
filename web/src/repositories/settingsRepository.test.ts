import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { initializeDatabase } from '../db/seed';
import type { WordSession } from '../types/domain';
import {
  clearWordSession,
  getAutoSpeakWord,
  getSyncToken,
  getWordSession,
  keepRecentWordSessions,
  saveWordSession,
  setAutoSpeakWord,
  setSyncToken,
  updateSettings
} from './settingsRepository';

function session(scope: string, startedAt = Date.now()): WordSession {
  return {
    scope,
    dateKey: '2026-12-07',
    queue: ['sample-1-w1'],
    entries: { 'sample-1-w1': { correctStreak: 0, wrongCount: 0, fuzzyUsed: false } },
    mastered: 0,
    total: 1,
    startedAt,
    undo: []
  };
}

describe('settings singleton', () => {
  beforeEach(async () => {
    await db.delete();
    await initializeDatabase();
  });

  it('keeps both changes when two writers touch the same row concurrently', async () => {
    // 读改写不在同一事务时，后写的整行会覆盖先写的字段。
    await Promise.all([
      setAutoSpeakWord(true),
      saveWordSession(session('sample-1-word'))
    ]);
    expect(await getAutoSpeakWord()).toBe(true);
    expect(await getWordSession('sample-1-word')).toMatchObject({ scope: 'sample-1-word' });
  });

  it('keeps three concurrent fields and the sync token', async () => {
    await Promise.all([
      setAutoSpeakWord(false),
      setSyncToken('sync-1'),
      saveWordSession(session('review:2026-12-07'))
    ]);
    const row = await db.settings.get('app');
    expect(row?.autoSpeakWord).toBe(false);
    expect(await getSyncToken()).toBe('sync-1');
    expect(row?.wordSessions?.['review:2026-12-07']).toBeDefined();
  });

  it('keeps only the four most recent sessions and drops the legacy field', async () => {
    await updateSettings(current => ({ ...current, wordSession: session('legacy', 1) }));
    for (let index = 0; index < 5; index += 1) {
      await saveWordSession(session(`module:${index}`, 1000 + index));
    }
    const row = await db.settings.get('app');
    expect(row?.wordSession).toBeUndefined();
    expect(Object.keys(row?.wordSessions ?? {})).toEqual(['module:4', 'module:3', 'module:2', 'module:1']);
  });

  it('clears only the requested scope', async () => {
    await saveWordSession(session('review:2026-12-07', 1000));
    await saveWordSession(session('sample-1-word', 2000));
    await clearWordSession('review:2026-12-07');
    expect(await getWordSession('review:2026-12-07')).toBeUndefined();
    expect(await getWordSession('sample-1-word')).toBeDefined();
  });

  it('clears every scope when no scope is given', async () => {
    await saveWordSession(session('review:2026-12-07', 1000));
    await saveWordSession(session('sample-1-word', 2000));
    await clearWordSession();
    const row = await db.settings.get('app');
    expect(row?.wordSessions).toBeUndefined();
    expect(row?.wordSession).toBeUndefined();
  });

  it('drops the oldest sessions by startedAt', () => {
    const kept = keepRecentWordSessions({
      a: session('a', 10),
      b: session('b', 40),
      c: session('c', 30),
      d: session('d', 20),
      e: session('e', 50)
    });
    expect(Object.keys(kept)).toEqual(['e', 'b', 'c', 'd']);
  });

  it('does not create the row when settings are missing', async () => {
    await db.settings.clear();
    await expect(setAutoSpeakWord(true)).resolves.toBeUndefined();
    expect(await db.settings.get('app')).toBeUndefined();
  });

  it('propagates a failed write so callers can react', async () => {
    const spy = vi.spyOn(db.settings, 'put').mockRejectedValueOnce(new Error('boom'));
    await expect(setAutoSpeakWord(true)).rejects.toThrow('boom');
    spy.mockRestore();
    expect(await getAutoSpeakWord()).toBe(false);
  });
});