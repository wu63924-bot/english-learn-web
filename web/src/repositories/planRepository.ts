import { db } from '../db/db';
import type { LearningPlan, LevelKey, PlanUnit } from '../types/domain';
import type { PlanUnitResult } from '../services/aiClient';
import { updateSettings } from './settingsRepository';
import { alignPlanUnits, pendingSyllabusPoints } from '../services/syllabus';

export const LEVEL_LABELS: Record<LevelKey, string> = {
  junior: '初中',
  senior: '高中',
  cet4: '四级',
  cet6: '六级'
};

export const LEVEL_CEFR: Record<LevelKey, string> = {
  junior: 'A2',
  senior: 'B1',
  cet4: 'B2',
  cet6: 'C1'
};

export async function getLearningPlan(): Promise<LearningPlan | undefined> {
  const settings = await db.settings.get('app');
  return settings?.learningPlan;
}

async function savePlan(plan: LearningPlan): Promise<void> {
  // 学习计划是设置行的嵌套字段：事务内读最新行再写，避免覆盖并发写入的其它字段。
  await updateSettings(settings => ({
    ...settings,
    learningPlan: { ...plan, updatedAt: Date.now() }
  }));
}

/** 对齐时参考的大纲点数量：够大以保留模型合理的自选顺序，只纠正完全不匹配的语法点。 */
const PLAN_ALIGN_POOL = 40;

export async function createPlan(input: {
  startLevel: LevelKey;
  targetLevel: LevelKey;
  startNumber: number;
  units: PlanUnitResult[];
  keep?: PlanUnit[];
}): Promise<LearningPlan> {
  // 先按大纲对齐语法点顺序，再入库，保证路线不漏点、不重复。
  const aligned = alignPlanUnits(
    input.units,
    pendingSyllabusPoints((input.keep ?? []).map(unit => unit.grammar), PLAN_ALIGN_POOL)
  ).units;
  const units: PlanUnit[] = [
    ...(input.keep ?? []),
    ...aligned.map((unit, index) => ({
      number: input.startNumber + index,
      topic: unit.topic,
      grammar: unit.grammar,
      vocabulary: unit.vocabulary,
      goal: unit.goal,
      level: unit.level,
      status: 'pending' as const
    }))
  ];
  const plan: LearningPlan = {
    startLevel: input.startLevel,
    targetLevel: input.targetLevel,
    units,
    updatedAt: Date.now()
  };
  await savePlan(plan);
  return plan;
}

/** 追加一批后续课程；始终接在已有规划的最大课号之后，避免编号穿插。 */
export async function appendPlanUnits(plan: LearningPlan, startNumber: number, units: PlanUnitResult[]): Promise<LearningPlan> {
  // 语法点对齐本地大纲：名称不规范就用大纲名称替换，用完为止，不另造语法点。
  const aligned = alignPlanUnits(units, pendingSyllabusPoints(plan.units.map(unit => unit.grammar), PLAN_ALIGN_POOL)).units;
  const numbers = new Set(plan.units.map(unit => unit.number));
  const planMax = plan.units.length ? Math.max(...plan.units.map(unit => unit.number)) + 1 : 1;
  let number = Math.max(startNumber, planMax);
  const added: PlanUnit[] = [];
  for (const unit of aligned) {
    while (numbers.has(number)) number += 1;
    numbers.add(number);
    added.push({
      number,
      topic: unit.topic,
      grammar: unit.grammar,
      vocabulary: unit.vocabulary,
      goal: unit.goal,
      level: unit.level,
      status: 'pending'
    });
    number += 1;
  }
  const next: LearningPlan = { ...plan, units: [...plan.units, ...added], updatedAt: Date.now() };
  await savePlan(next);
  return next;
}

export async function nextPendingUnit(plan?: LearningPlan): Promise<PlanUnit | undefined> {
  const current = plan ?? await getLearningPlan();
  if (!current) return undefined;
  const preferred = current.currentNumber !== undefined
    ? current.units.find(unit => unit.number === current.currentNumber && unit.status === 'pending')
    : undefined;
  return preferred ?? current.units.find(unit => unit.status === 'pending');
}

/** 指定下一课；找不到或已完成时返回 false。 */
export async function setPlanCurrent(number: number): Promise<boolean> {
  const plan = await getLearningPlan();
  if (!plan) return false;
  const unit = plan.units.find(item => item.number === number);
  if (!unit || unit.status !== 'pending') return false;
  await savePlan({ ...plan, currentNumber: number });
  return true;
}

/** 从路线里移除一节课；已生成的课程不在这里删除。 */
export async function removePlanUnit(number: number): Promise<void> {
  const plan = await getLearningPlan();
  if (!plan) return;
  await savePlan({
    ...plan,
    units: plan.units.filter(unit => unit.number !== number),
    ...(plan.currentNumber === number ? { currentNumber: undefined } : {})
  });
}

export async function markUnitDone(number: number, courseId: string): Promise<void> {
  const plan = await getLearningPlan();
  if (!plan) return;
  const next: LearningPlan = {
    ...plan,
    units: plan.units.map(unit => (unit.number === number ? { ...unit, status: 'done', courseId } : unit)),
    ...(plan.currentNumber === number ? { currentNumber: undefined } : {})
  };
  await savePlan(next);
}

/** 课程已生成但还没有学完；只有真正完成课程后才标记 done。 */
export async function markUnitGenerated(number: number, courseId: string): Promise<void> {
  const plan = await getLearningPlan();
  if (!plan) return;
  const unit = plan.units.find(item => item.number === number);
  if (!unit || unit.status === 'done') return;
  await savePlan({
    ...plan,
    units: plan.units.map(item => (item.number === number ? { ...item, status: 'generated', courseId } : item)),
    ...(plan.currentNumber === number ? { currentNumber: undefined } : {})
  });
}

/** 课程完成后回写路线；找不到对应单元就忽略。 */
export async function markUnitDoneByCourse(courseId: string): Promise<void> {
  const plan = await getLearningPlan();
  if (!plan) return;
  const unit = plan.units.find(item => item.courseId === courseId);
  if (!unit || unit.status === 'done') return;
  await savePlan({
    ...plan,
    units: plan.units.map(item => (item.courseId === courseId ? { ...item, status: 'done', courseId } : item)),
    ...(plan.currentNumber === unit.number ? { currentNumber: undefined } : {})
  });
}

/**
 * 早期版本把“已生成”当成“已完成”。读取时按课程真实完成状态纠正一次，
 * 只在确实不一致时写回，避免继续虚增学习进度。
 */
export async function reconcilePlanStatus(): Promise<LearningPlan | undefined> {
  const plan = await getLearningPlan();
  if (!plan) return undefined;
  let changed = false;
  const units = await Promise.all(plan.units.map(async unit => {
    if (unit.status !== 'done' || !unit.courseId) return unit;
    const course = await db.courses.get(unit.courseId);
    if (course?.status === 'completed') return unit;
    changed = true;
    return { ...unit, status: 'generated' as const };
  }));
  if (!changed) return plan;
  const next: LearningPlan = { ...plan, units };
  await savePlan(next);
  return next;
}

export async function markUnitSkipped(number: number): Promise<void> {
  const plan = await getLearningPlan();
  if (!plan) return;
  await savePlan({
    ...plan,
    units: plan.units.map(unit => (unit.number === number ? { ...unit, status: 'skipped' } : unit))
  });
}

export async function updateUnitTopic(number: number, topic: string): Promise<void> {
  const plan = await getLearningPlan();
  if (!plan) return;
  const trimmed = topic.trim();
  if (!trimmed) return;
  await savePlan({
    ...plan,
    units: plan.units.map(unit => (unit.number === number ? { ...unit, topic: trimmed } : unit))
  });
}

/** 重新规划：保留已完成，删掉从 fromNumber 起未完成的课。 */
export async function dropPendingFrom(fromNumber: number): Promise<LearningPlan | undefined> {
  const plan = await getLearningPlan();
  if (!plan) return undefined;
  const next: LearningPlan = {
    ...plan,
    units: plan.units.filter(unit => unit.status === 'done' || unit.number < fromNumber)
  };
  await savePlan(next);
  return next;
}

/** 重新规划的替换计划：只保留真正完成的单元，新批次从其最大课号之后开始。 */
export function planReplacement(plan: LearningPlan | undefined, courseNumber: number): {
  keep: PlanUnit[];
  startNumber: number;
} {
  const keep = (plan?.units ?? []).filter(unit => unit.status === 'done');
  const keptMax = keep.reduce((max, unit) => Math.max(max, unit.number), 0);
  return { keep, startNumber: Math.max(courseNumber, keptMax + 1) };
}

export async function planProgress(plan?: LearningPlan): Promise<{ done: number; total: number; nextNumber?: number }> {
  const current = plan ?? await getLearningPlan();
  if (!current) return { done: 0, total: 0 };
  const planned = current.units.filter(unit => unit.status !== 'skipped');
  const done = planned.filter(unit => unit.status === 'done').length;
  const next = planned.find(unit => unit.status === 'pending');
  return { done, total: planned.length, nextNumber: next?.number };
}
