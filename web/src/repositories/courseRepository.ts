import { db } from '../db/db';
import type { Course, CourseModule, ModuleKind, ModuleStatus, PhraseItem } from '../types/domain';
import { todayKey } from '../utils/date';
import { markUnitDoneByCourse } from './planRepository';
import { addCompletedCourse, addStudySeconds } from './studyRepository';
import { updateSettings } from './settingsRepository';

/** 取若干单词模块的短语表，用于复习卡片给例句做搭配注释。 */
export async function listModulePhrases(moduleIds: string[]): Promise<Record<string, PhraseItem[]>> {
  const unique = [...new Set(moduleIds.filter(Boolean))];
  if (!unique.length) return {};
  const modules = await db.courseModules.bulkGet(unique);
  const result: Record<string, PhraseItem[]> = {};
  for (const module of modules) {
    if (!module || module.kind !== 'word') continue;
    const wordModule = module as CourseModule<'word'>;
    if (wordModule.content.phrases?.length) {
      result[wordModule.id] = wordModule.content.phrases;
    }
  }
  return result;
}

export async function listCourses(): Promise<Course[]> {
  const courses = await db.courses.toArray();
  return courses.sort((a, b) => a.number - b.number);
}

export async function getCourse(id: string): Promise<Course | undefined> {
  return db.courses.get(id);
}

export async function getCourseModules(courseId: string): Promise<CourseModule[]> {
  return db.courseModules.where('courseId').equals(courseId).sortBy('order');
}

export async function getCourseModule(courseId: string, kind: ModuleKind): Promise<CourseModule | undefined> {
  const modules = await getCourseModules(courseId);
  return modules.find(module => module.kind === kind);
}

export async function updateModuleStatus(moduleId: string, status: ModuleStatus): Promise<void> {
  await db.courseModules.update(moduleId, { status });
}

/** 把某节课设为当前课程；首页优先显示它。 */
export async function pinCourse(courseId: string): Promise<void> {
  await updateSettings(settings => ({ ...settings, currentCourseId: courseId }));
}

/**
 * The course shown on the home page: an unfinished started course wins,
 * otherwise the lowest-numbered unstarted AI lesson, then the lowest-numbered course.
 */
export async function getCurrentCourse(): Promise<Course | undefined> {
  const settings = await db.settings.get('app');
  if (settings?.currentCourseId) {
    const pinned = await db.courses.get(settings.currentCourseId);
    if (pinned && pinned.status !== 'completed') return pinned;
  }
  const started = await db.courses.where('status').equals('in_progress').toArray();
  if (started.length) {
    return started.sort((a, b) => (b.startedDate ?? '').localeCompare(a.startedDate ?? ''))[0];
  }
  const courses = await listCourses();
  const unstarted = courses.filter(course => course.status === 'not_started');
  const nextAi = unstarted
    .filter(course => course.source === 'ai')
    .sort((a, b) => a.number - b.number)[0];
  return nextAi ?? unstarted[0];
}

/**
 * 标记课程完成。
 * 返回本次调用是否真的完成了课程：已完成过的课程返回 false，调用方据此避免重复计数。
 */
export async function completeCourse(id: string): Promise<boolean> {
  let completed = false;
  await db.transaction('rw', [db.courses, db.settings], async () => {
    const course = await db.courses.get(id);
    if (!course || course.status === 'completed') return;
    await db.courses.put({
      ...course,
      status: 'completed',
      completedDate: todayKey(),
      updatedAt: Date.now()
    });
    // A pinned course must stop being "current" once it is finished.
    const settings = await db.settings.get('app');
    if (settings?.currentCourseId === id) {
      await db.settings.put({ ...settings, currentCourseId: undefined, updatedAt: Date.now() });
    }
    completed = true;
  });
  // Only a real course completion may mark the planned unit as learned.
  if (completed) await markUnitDoneByCourse(id);
  return completed;
}

/**
 * 完成一个模块的原子写入：模块状态、学习日计数、课程完成、学习路线回写。
 *
 * 全部放在同一个事务里，任一步失败整体回滚；模块是否已 graded 以数据库里的真实状态为准，
 * 因此重复点击或从其它标签页重复提交都不会重复计数。
 */
export async function completeModuleFlow(moduleId: string): Promise<boolean> {
  return db.transaction(
    'rw',
    [db.courseModules, db.courses, db.settings, db.studyDays],
    async () => {
      const module = await db.courseModules.get(moduleId);
      if (!module) return false;
      const wasGraded = module.status === 'graded';
      await updateModuleStatus(moduleId, 'graded');
      if (!wasGraded) await addStudySeconds(0, 1);
      const modules = await getCourseModules(module.courseId);
      if (modules.every(item => item.status === 'graded')) {
        if (await completeCourse(module.courseId)) await addCompletedCourse();
      }
      return true;
    }
  );
}
export async function startCourse(id: string): Promise<Course | undefined> {
  return db.transaction('rw', db.courses, async () => {
    const course = await db.courses.get(id);
    if (!course) return undefined;
    if (course.status !== 'not_started') return course;
    const updated: Course = {
      ...course,
      status: 'in_progress',
      startedDate: todayKey(),
      updatedAt: Date.now()
    };
    await db.courses.put(updated);
    return updated;
  });
}
