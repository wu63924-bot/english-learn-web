import { db } from '../db/db';
import type { PendingAiGrade } from '../types/domain';
import { AiError, gradeAnswer, type AiGrade } from './aiClient';
import { answerRecordId, saveAiGrade } from '../repositories/answerRepository';
import { recordKnowledgeAttempt } from './knowledgeUpdate';
import { deriveGradeVariant, type GradeVariant } from '../utils/gradeVariant';

export interface QueueGradeInput {
  courseId: string;
  moduleId: string;
  questionId: string;
  prompt: string;
  reference: string;
  answer: string;
  keyPoints?: string[];
  knowledgeIds?: string[];
  /** 改错 / 英译汉 / 汉译英 */
  variant?: GradeVariant;
  /** 题目要求或考查点 */
  focus?: string;
}

export interface QueueGradeResult {
  queued: boolean;
  grade?: AiGrade;
}

/** Grades now, or stores the request when the proxy is unreachable (offline). */
export async function gradeOrQueue(input: QueueGradeInput): Promise<QueueGradeResult> {
  try {
    const grade = await gradeAnswer(input);
    // 在线批改成功后清掉同一题残留的离线请求，避免稍后重试把旧结果覆盖到新批改上。
    await db.pendingAi.delete(`${input.courseId}:${input.moduleId}:${input.questionId}`);
    return { queued: false, grade };
  } catch (reason) {
    if (reason instanceof AiError && (reason.code === 'NETWORK' || reason.code === 'TIMEOUT')) {
      await db.pendingAi.put({
        id: `${input.courseId}:${input.moduleId}:${input.questionId}`,
        courseId: input.courseId,
        moduleId: input.moduleId,
        questionId: input.questionId,
        prompt: input.prompt,
        reference: input.reference,
        answer: input.answer,
        keyPoints: input.keyPoints,
        knowledgeIds: input.knowledgeIds,
        // 记下题型与考查点，联网后重试仍按同一套标准批改。
        variant: input.variant ?? deriveGradeVariant({ prompt: input.prompt }),
        focus: input.focus,
        status: 'pending',
        createdAt: Date.now()
      });
      return { queued: true };
    }
    throw reason;
  }
}

/** Retries queued grades; returns how many were completed. Network failures keep them pending. */
let processing: Promise<number> | null = null;

export function processPendingGrades(options: { retryFailed?: boolean } = {}): Promise<number> {
  if (processing) return processing;
  processing = runPendingGrades(options.retryFailed === true).finally(() => {
    processing = null;
  });
  return processing;
}

async function runPendingGrades(retryFailed: boolean): Promise<number> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  if (retryFailed) await requeueFailedGrades();
  const pending = await db.pendingAi.where('status').equals('pending').toArray();
  let done = 0;
  for (const item of pending) {
    try {
      const answerId = answerRecordId(item.courseId, item.moduleId, item.questionId);
      const current = await db.answers.get(answerId);
      if (current && current.value !== item.answer) {
        // The user edited this answer after it was queued. Never overwrite the newer text.
        await db.pendingAi.delete(item.id);
        continue;
      }
      const variant = item.variant ?? deriveGradeVariant({ prompt: item.prompt });
      const grade = await gradeAnswer({
        courseId: item.courseId,
        moduleId: item.moduleId,
        questionId: item.questionId,
        prompt: item.prompt,
        reference: item.reference,
        answer: item.answer,
        keyPoints: item.keyPoints,
        variant,
        focus: item.focus
      });
      const latest = await db.answers.get(answerId);
      if (latest && latest.value !== item.answer) {
        await db.pendingAi.delete(item.id);
        continue;
      }
      // 批改结果、知识点推进与队列清理在同一事务里提交：
      // 任一步失败整体回滚并标记失败，重试不会重复应用同一次批改。
      const applied = await db.transaction(
        'rw',
        [db.answers, db.grades, db.mistakes, db.courses, db.courseModules, db.knowledge, db.pendingAi],
        async () => {
          const stillLatest = await db.answers.get(answerId);
          if (stillLatest && stillLatest.value !== item.answer) return 'stale' as const;
          const saved = await saveAiGrade({
            courseId: item.courseId,
            moduleId: item.moduleId,
            question: { kind: 'translate', id: item.questionId, prompt: item.prompt, reference: item.reference, keyPoints: item.keyPoints },
            value: item.answer,
            status: grade.status,
            feedback: grade.feedback
          });
          // The course or module was deleted while the response was in flight.
          if (!saved) return 'deleted' as const;
          // 只有「无法判断」不推进知识点：错误属于真实作答结果，要记错题。
          if (grade.status !== 'uncertain') {
            await recordKnowledgeAttempt(
              { kind: 'translate', id: item.questionId, prompt: item.prompt, reference: item.reference, knowledgeIds: item.knowledgeIds },
              grade.status === 'correct' ? 'correct' : 'wrong'
            );
          }
          await db.pendingAi.delete(item.id);
          return 'applied' as const;
        }
      );
      if (applied !== 'applied') {
        await db.pendingAi.delete(item.id);
        continue;
      }
      done += 1;
    } catch (reason) {
      if (reason instanceof AiError && (reason.code === 'NETWORK' || reason.code === 'TIMEOUT')) {
        break;
      }
      await db.pendingAi.put({
        ...item,
        status: 'failed',
        error: reason instanceof Error ? reason.message : '批改失败',
        failedAt: Date.now()
      });
    }
  }
  return done;
}

/** User-triggered retry: failed items become pending again and keep their original text. */
export async function requeueFailedGrades(): Promise<number> {
  const failed = await db.pendingAi.where('status').equals('failed').toArray();
  if (!failed.length) return 0;
  await db.pendingAi.bulkPut(failed.map(item => ({ ...item, status: 'pending', error: undefined, failedAt: undefined })));
  return failed.length;
}

export async function pendingGradeCount(): Promise<number> {
  return db.pendingAi.where('status').equals('pending').count();
}

export async function failedGradeCount(): Promise<number> {
  return db.pendingAi.where('status').equals('failed').count();
}

export async function listPendingGrades(): Promise<PendingAiGrade[]> {
  return db.pendingAi.toArray();
}
