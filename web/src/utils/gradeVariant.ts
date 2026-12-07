import type { TranslateQuestion } from '../types/domain';

/** 批改分型：改错、英译汉、汉译英各有不同的判定标准。 */
export type GradeVariant = 'correct' | 'en-zh' | 'zh-en';

/**
 * 从题目本身推导批改类型。
 * 生成课程时 variant 只标了『correct』，翻译题靠题干里的「译成英文/译成中文」区分；
 * 老课程与离线队列里的旧记录没有 variant 字段，也走这里兜底。
 */
export function deriveGradeVariant(question: Pick<TranslateQuestion, 'variant' | 'prompt'>): GradeVariant {
  if (question.variant === 'correct') return 'correct';
  const prompt = question.prompt ?? '';
  if (prompt.includes('译成英文') || prompt.includes('译为英文') || prompt.includes('翻译成英文')) return 'zh-en';
  return 'en-zh';
}

export const GRADE_VARIANT_TEXT: Record<GradeVariant, string> = {
  correct: '改错',
  'en-zh': '英译汉',
  'zh-en': '汉译英'
};