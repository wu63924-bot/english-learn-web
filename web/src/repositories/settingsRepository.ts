import { db } from '../db/db';
import type { AppSettings, WordSession } from '../types/domain';

/**
 * 设置单例（id='app'）的唯一写入入口。
 *
 * 读、合并、写在同一事务内完成，避免「读到旧行 → 整条写回」覆盖并发写入的其它字段。
 * 允许在已有事务中调用（Dexie 会把它当作只涉及 settings 表的子事务）。
 * 记录不存在时保持原有语义：不自动创建，直接返回 undefined。
 */
export async function updateSettings(
  mutator: (current: AppSettings) => AppSettings | undefined
): Promise<AppSettings | undefined> {
  return db.transaction('rw', db.settings, async () => {
    const current = await db.settings.get('app');
    if (!current) return undefined;
    const next = mutator(current);
    if (!next) return current;
    const updated: AppSettings = { ...next, id: 'app', updatedAt: Date.now() };
    await db.settings.put(updated);
    return updated;
  });
}

/** 只保留最近四个单词会话，避免设置行无限增长；纯函数，便于单测。 */
export function keepRecentWordSessions(
  sessions: Record<string, WordSession> | undefined
): Record<string, WordSession> {
  const entries = Object.entries(sessions ?? {});
  return Object.fromEntries(
    entries
      .sort(([, left], [, right]) => right.startedAt - left.startedAt)
      .slice(0, 4)
  );
}

/** 合并一个会话进 wordSessions，并清掉第一版的单字段存储。 */
export function mergeWordSession(current: AppSettings, session: WordSession): AppSettings {
  return {
    ...current,
    wordSession: undefined,
    wordSessions: keepRecentWordSessions({ ...(current.wordSessions ?? {}), [session.scope]: session })
  };
}

export async function getAiAccessToken(): Promise<string> {
  const settings = await db.settings.get('app');
  return settings?.aiAccessToken?.trim() ?? '';
}

export async function setAiAccessToken(token: string): Promise<void> {
  const trimmed = token.trim();
  await updateSettings(current => ({ ...current, aiAccessToken: trimmed || undefined }));
}

/** 设备同步口令；只保存在本机，随备份导出前会被剔除。 */
export async function getSyncToken(): Promise<string> {
  const settings = await db.settings.get('app');
  return settings?.syncToken?.trim() ?? '';
}

export async function setSyncToken(token: string): Promise<void> {
  const trimmed = token.trim();
  await updateSettings(current => ({ ...current, syncToken: trimmed || undefined }));
}

export async function getAutoSpeakWord(): Promise<boolean> {
  const settings = await db.settings.get('app');
  return settings?.autoSpeakWord === true;
}

export async function setAutoSpeakWord(enabled: boolean): Promise<void> {
  await updateSettings(current => ({ ...current, autoSpeakWord: enabled }));
}

/** 读取进行中的单词队列；跨天由调用方判断是否作废。 */
export async function getWordSession(scope?: string): Promise<WordSession | undefined> {
  const settings = await db.settings.get('app');
  if (!settings) return undefined;
  if (!scope) return settings.wordSession;
  const byScope = settings.wordSessions?.[scope];
  if (byScope) return byScope;
  // 兼容第一版单字段存储。
  return settings.wordSession?.scope === scope ? settings.wordSession : undefined;
}

export async function saveWordSession(session: WordSession): Promise<void> {
  await updateSettings(current => mergeWordSession(current, session));
}

export async function clearWordSession(scope?: string): Promise<void> {
  await updateSettings(current => {
    if (!scope) return { ...current, wordSession: undefined, wordSessions: undefined };
    const merged = { ...(current.wordSessions ?? {}) };
    delete merged[scope];
    return { ...current, wordSession: undefined, wordSessions: merged };
  });
}