import { db } from '../db/db';

/**
 * 读取最近的作答表现，供难度自适应使用。
 * grades 表没有 gradedAt 索引，本地数据量很小，直接全表读再按时间过滤。
 */
export interface RecentPerformance {
  total: number;
  correct: number;
  partial: number;
  incorrect: number;
  accuracy: number;
}

export async function readRecentPerformance(windowDays = 14, now: number = Date.now()): Promise<RecentPerformance> {
  const since = now - windowDays * 24 * 60 * 60 * 1000;
  const grades = await db.grades.toArray();
  let correct = 0;
  let partial = 0;
  let incorrect = 0;
  for (const grade of grades) {
    if (grade.gradedAt < since) continue;
    if (grade.status === 'correct') correct += 1;
    else if (grade.status === 'partial') partial += 1;
    else if (grade.status === 'incorrect') incorrect += 1;
    // uncertain 只是「无法判断」，不计入正确率分母
  }
  const total = correct + partial + incorrect;
  return { total, correct, partial, incorrect, accuracy: total ? correct / total : 0 };
}