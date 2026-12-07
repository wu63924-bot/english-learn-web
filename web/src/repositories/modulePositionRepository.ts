import { db } from '../db/db';
import { updateSettings } from './settingsRepository';

export interface ModulePosition {
  wordId?: string;
  questionId?: string;
}

/** 读取模块上次停留的位置；没有记录时返回 undefined。 */
export async function getModulePosition(moduleId: string): Promise<ModulePosition | undefined> {
  const settings = await db.settings.get('app');
  return settings?.modulePositions?.[moduleId];
}

/**
 * 记住模块当前停留的位置，点进模块时从这里继续。
 * 位置写在设置行的嵌套字段里，必须在事务内读最新行再合并，否则会覆盖同时发生的其它设置写入。
 */
export async function saveModulePosition(moduleId: string, position: ModulePosition): Promise<void> {
  await updateSettings(settings => {
    const current = settings.modulePositions?.[moduleId] ?? {};
    const next = { ...current, ...position };
    if (next.wordId === current.wordId && next.questionId === current.questionId) return undefined;
    return {
      ...settings,
      modulePositions: { ...(settings.modulePositions ?? {}), [moduleId]: next }
    };
  });
}
