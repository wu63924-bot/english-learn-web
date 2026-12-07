import { db } from '../db/db';
import type { AnswerRecord, Grade, GradeStatus, Question } from '../types/domain';
import { todayKey } from '../utils/date';
import { recordKnowledgeAttempt, type AttemptOutcome } from '../services/knowledgeUpdate';

/** Deterministic id: re-saving the same question overwrites instead of duplicating. */
export function answerRecordId(courseId: string, moduleId: string, questionId: string): string {
  return `${courseId}:${moduleId}:${questionId}`;
}

export function gradeRecordId(answerId: string): string {
  return `grade:${answerId}`;
}

/** The module with the most recent saved answer, used to resume where the user left off. */
export async function getLastAnsweredModuleId(courseId: string): Promise<string | undefined> {
  const records = await db.answers.where('courseId').equals(courseId).toArray();
  return records.sort((a, b) => b.updatedAt - a.updatedAt)[0]?.moduleId;
}

export interface SaveAnswerInput {
  courseId: string;
  moduleId: string;
  question: Question;
  value: string;
}

function recordOf(input: SaveAnswerInput): AnswerRecord {
  return {
    id: answerRecordId(input.courseId, input.moduleId, input.question.id),
    courseId: input.courseId,
    moduleId: input.moduleId,
    questionId: input.question.id,
    questionKind: input.question.kind,
    value: input.value,
    dateKey: todayKey(),
    updatedAt: Date.now()
  };
}

/** Saves the raw answer without grading (drafts, open questions). */
export async function saveAnswer(input: SaveAnswerInput): Promise<AnswerRecord> {
  const record = recordOf(input);
  await db.answers.put(record);
  return record;
}

export interface SaveGradedAnswerInput extends SaveAnswerInput {
  status: GradeStatus;
  knowledgeIds?: string[];
}

/** Saves the answer and its local grade in one transaction. Wrong answers enter the mistake list; a correct answer clears the old mistake. */
export async function saveGradedAnswer(input: SaveGradedAnswerInput): Promise<{ answer: AnswerRecord; grade: Grade }> {
  const answer = recordOf(input);
  const now = Date.now();
  const grade: Grade = {
    id: gradeRecordId(answer.id),
    answerId: answer.id,
    status: input.status,
    source: 'local',
    gradedAt: now,
    knowledgeIds: input.knowledgeIds ?? []
  };
  await db.transaction('rw', [db.answers, db.grades, db.mistakes], async () => {
    await db.answers.put(answer);
    await db.grades.put(grade);
    if (input.status === 'incorrect') {
      await db.mistakes.put({
        id: answer.id,
        courseId: answer.courseId,
        moduleId: answer.moduleId,
        questionId: answer.questionId,
        wrongValue: input.value,
        reason: '作答错误',
        createdAt: now,
        updatedAt: now
      });
    } else {
      await db.mistakes.delete(answer.id);
    }
  });
  return { answer, grade };
}

export interface SaveAiGradeInput extends SaveAnswerInput {
  status: GradeStatus;
  feedback: string;
}

/** Saves an AI grade; a correct verdict clears the mistake, a partial one keeps it. */
export async function saveAiGrade(input: SaveAiGradeInput): Promise<boolean> {
  const answer = recordOf(input);
  const now = Date.now();
  const grade: Grade = {
    id: gradeRecordId(answer.id),
    answerId: answer.id,
    status: input.status,
    source: 'ai',
    feedback: input.feedback,
    gradedAt: now,
    knowledgeIds: []
  };
  let saved = false;
  await db.transaction('rw', [db.answers, db.grades, db.mistakes, db.courses, db.courseModules], async () => {
    // The course may be deleted while the grading request is still in flight.
    // Never recreate an answer that no longer has an owner.
    const [course, module] = await Promise.all([
      db.courses.get(answer.courseId),
      db.courseModules.get(answer.moduleId)
    ]);
    if (!course || !module) return;
    await db.answers.put(answer);
    await db.grades.put(grade);
    if (input.status === 'correct') {
      await db.mistakes.delete(answer.id);
    } else if (input.status === 'partial' || input.status === 'incorrect') {
      await db.mistakes.put({
        id: answer.id,
        courseId: answer.courseId,
        moduleId: answer.moduleId,
        questionId: answer.questionId,
        wrongValue: input.value,
        reason: input.status === 'incorrect' ? 'AI 判定错误' : 'AI 判定部分正确',
        createdAt: now,
        updatedAt: now
      });
    }
    saved = true;
  });
  return saved;
}

export interface ApplyAiGradeInput extends SaveAiGradeInput {
  question: Question;
  /** 知识点推进方向；null 表示「无法判断」，不推进 */
  outcome: AttemptOutcome | null;
}

/**
 * 在线批改落地：写入批改与推进知识点在同一事务里提交，
 * 避免出现「成绩已存、知识点没动」的半成品状态（离线队列早已这样处理）。
 */
export async function applyAiGrade(input: ApplyAiGradeInput): Promise<boolean> {
  return db.transaction('rw', [db.answers, db.grades, db.mistakes, db.courses, db.courseModules, db.knowledge], async () => {
    const saved = await saveAiGrade(input);
    if (!saved) return false;
    if (input.outcome) await recordKnowledgeAttempt(input.question, input.outcome);
    return true;
  });
}

export interface ModuleAnswers {
  answers: AnswerRecord[];
  grades: Map<string, Grade>;
}

export async function getModuleAnswers(courseId: string, moduleId: string): Promise<ModuleAnswers> {
  const answers = await db.answers
    .where('courseId')
    .equals(courseId)
    .and(answer => answer.moduleId === moduleId)
    .toArray();
  const grades = await db.grades.bulkGet(answers.map(answer => gradeRecordId(answer.id)));
  const map = new Map<string, Grade>();
  for (const grade of grades) if (grade) map.set(grade.answerId, grade);
  return { answers, grades: map };
}
