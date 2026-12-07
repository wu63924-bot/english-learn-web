/**
 * 难度自适应：只看最近一段时间的客观作答表现，规则可解释、不落数据库。
 * 目的不是精确评级，而是让后续课程别一直停在同一个难度。
 */

export const CEFR_LADDER: readonly string[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

/** 样本太少时不做判断，避免一两题就改难度。 */
export const MIN_SAMPLES = 10;
/** 正确率 >= 0.8 上调一档，< 0.5 下调一档。 */
export const RAISE_ACCURACY = 0.8;
export const LOWER_ACCURACY = 0.5;
/** 每 5 课安排一次阶段复习。 */
export const STAGE_REVIEW_EVERY = 5;

export interface PerformanceSample {
  total: number;
  accuracy: number;
}

export interface DifficultyAdvice {
  level: string;
  /** 直接写进生成提示的一句话说明 */
  hint: string;
  /** 本课是否安排成阶段复习课 */
  reviewCourse: boolean;
}

function levelIndex(level: string): number {
  const index = CEFR_LADDER.indexOf(level.trim().toUpperCase());
  return index >= 0 ? index : 2;
}

export function adaptLevel(current: string, stats: PerformanceSample): string {
  const index = levelIndex(current);
  if (stats.total < MIN_SAMPLES) return CEFR_LADDER[index];
  if (stats.accuracy >= RAISE_ACCURACY) return CEFR_LADDER[Math.min(CEFR_LADDER.length - 1, index + 1)];
  if (stats.accuracy < LOWER_ACCURACY) return CEFR_LADDER[Math.max(0, index - 1)];
  return CEFR_LADDER[index];
}

/** 课号每 STAGE_REVIEW_EVERY 的整数倍安排一次阶段复习，不额外存状态。 */
export function shouldInsertReviewCourse(number: number, every: number = STAGE_REVIEW_EVERY): boolean {
  const value = Math.trunc(number);
  if (!Number.isFinite(value) || value < 1) return false;
  return value % every === 0;
}

export function difficultyAdvice(input: { number: number; level: string; stats: PerformanceSample }): DifficultyAdvice {
  const level = adaptLevel(input.level, input.stats);
  const reviewCourse = shouldInsertReviewCourse(input.number);
  const parts: string[] = [];
  if (input.stats.total >= MIN_SAMPLES) {
    parts.push(`最近 ${input.stats.total} 道题的批改正确率约 ${Math.round(input.stats.accuracy * 100)}%，按 ${level} 组织内容`);
  } else {
    parts.push('练习样本还少，先以基础题和短例句为主');
  }
  if (reviewCourse) {
    parts.push('本课是阶段复习：词汇与语法都从已学内容里挑，不放新语法点，重点覆盖薄弱点');
  }
  return { level, hint: parts.join('；'), reviewCourse };
}