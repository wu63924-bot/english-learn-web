import { coursePreset } from '../data/coursePlan';
import { appendPlanUnits, getLearningPlan, LEVEL_CEFR, nextPendingUnit } from '../repositories/planRepository';
import { readRecentPerformance } from '../repositories/performanceRepository';
import type { LearningPlan, LevelKey } from '../types/domain';
import { difficultyAdvice } from './adaptation';
import { generatePlan } from './aiClient';
import { nextCourseNumber } from './courseImport';
import { pendingSyllabusPoints } from './syllabus';

/** 一批规划的课程数，与服务端保持一致。 */
export const PLAN_BATCH = 10;

/**
 * 规划时交给模型的语法清单：按本地大纲顺序取出还没排进来的点。
 * 已规划（含未完成）的单元也算已占用，避免同一语法点排两次。
 */
export function planSyllabusLabels(plan: LearningPlan | undefined, count = PLAN_BATCH): string[] {
  const grammar = (plan?.units ?? []).map(unit => unit.grammar);
  return pendingSyllabusPoints(grammar, count).map(point => point.label);
}

/** 下一批规划的起始课号：接在已有规划（或已生成课程）的最大编号之后。 */
export async function nextPlanStartNumber(): Promise<number> {
  const [plan, courseNumber] = await Promise.all([getLearningPlan(), nextCourseNumber()]);
  const planMax = plan?.units.length ? Math.max(...plan.units.map(unit => unit.number)) + 1 : 1;
  return Math.max(courseNumber, planMax);
}

/** 路线里没有待学课的时候，自动续一批 10 课；失败就交给预设兜底。 */
export async function ensurePlanBatch(): Promise<LearningPlan | undefined> {
  const plan = await getLearningPlan();
  if (!plan) return undefined;
  if (plan.units.some(unit => unit.status === 'pending')) return plan;
  try {
    const startNumber = await nextPlanStartNumber();
    const units = await generatePlan({
      startNumber,
      startLevel: plan.startLevel,
      targetLevel: plan.targetLevel,
      learned: plan.units.filter(unit => unit.status === 'done').map(unit => unit.topic),
      syllabus: planSyllabusLabels(plan)
    });
    return await appendPlanUnits(plan, startNumber, units);
  } catch {
    return plan;
  }
}

export interface NextCourseInput {
  number: number;
  topic: string;
  level: string;
  goal?: string;
  /** 路线里这一课的语法点与词汇方向，生成时带入 */
  grammar?: string;
  vocabulary?: string;
  /** 对应学习路线里的课号，生成成功后标记为已生成 */
  planUnitNumber?: number;
  /** 难度自适应说明，写进生成提示 */
  difficultyHint?: string;
  /** 本节是否为阶段复习课 */
  reviewCourse?: boolean;
}

/** 把路线要点、薄弱点与难度说明合成生成提示，服务端上限 300 字。 */
export function courseFocus(input: NextCourseInput, weak: string[] = []): string | undefined {
  const text = [
    input.grammar ? `本课语法点：${input.grammar}` : '',
    input.vocabulary ? `词汇方向：${input.vocabulary}` : '',
    weak.length ? `需侧重：${weak.slice(0, 3).join('；')}` : '',
    input.difficultyHint ?? '',
    input.reviewCourse ? '阶段复习：不引入新语法点' : ''
  ].filter(Boolean).join('；');
  return text.slice(0, 280) || undefined;
}

/**
 * 下一课：有学习路线就用路线里的下一课，否则回到大纲预设。
 * 难度按最近批改表现调整，每 5 课安排一次阶段复习。
 */
export async function nextCourseInput(): Promise<NextCourseInput> {
  const [plan, unit, stats] = await Promise.all([getLearningPlan(), nextPendingUnit(), readRecentPerformance()]);
  let base: NextCourseInput;
  if (plan && unit) {
    base = {
      number: unit.number,
      topic: unit.topic,
      level: unit.level ?? LEVEL_CEFR[plan.targetLevel as LevelKey],
      goal: unit.goal,
      grammar: unit.grammar,
      vocabulary: unit.vocabulary,
      planUnitNumber: unit.number
    };
  } else {
    const number = await nextCourseNumber();
    const preset = coursePreset(number);
    base = { number, topic: preset.topic, level: preset.level, goal: preset.goal, grammar: preset.grammar };
  }
  const advice = difficultyAdvice({ number: base.number, level: base.level, stats });
  return { ...base, level: advice.level, difficultyHint: advice.hint, reviewCourse: advice.reviewCourse };
}