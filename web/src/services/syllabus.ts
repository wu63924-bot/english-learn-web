import { SYLLABUS, type SyllabusPoint } from '../data/grammarSyllabus';

/**
 * 大纲相关的纯函数：只做文本归一与顺序对齐，不读数据库、不调 AI。
 * 目的：课程内容不再完全由模型临时规划，语法点顺序由本地大纲保证。
 */

/** 去掉空白、标点、括号与大小写差异，便于比较「现在完成时」和「现在完成时 have/has + 过去分词」。 */
export function normalizeSyllabusText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[（）()［］[\]「」『』，,。.;；:：、'’"“”]/g, ' ')
    .replace(/[+－-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Candidate {
  point: SyllabusPoint;
  /** 命中的词条长度，越长越具体，用于解决「被动语态」同时命中基础和进阶的问题 */
  weight: number;
}

function candidates(text: string): Candidate[] {
  const haystack = normalizeSyllabusText(text);
  if (!haystack) return [];
  const found: Candidate[] = [];
  for (const point of SYLLABUS) {
    for (const term of [point.label, ...(point.aliases ?? [])]) {
      const needle = normalizeSyllabusText(term);
      if (needle.length < 2) continue;
      if (haystack.includes(needle)) found.push({ point, weight: needle.length });
    }
  }
  return found;
}

/** 把任意中文/英文语法描述匹配回大纲条目；匹配不到返回 undefined。 */
export function matchSyllabusPoint(text: string | undefined): SyllabusPoint | undefined {
  if (!text) return undefined;
  const found = candidates(text);
  if (!found.length) return undefined;
  return found.reduce((best, item) => (item.weight > best.weight ? item : best)).point;
}

/** 没有学习路线时的兜底：按课号顺序取大纲条目，保证循序渐进且不重复。 */
export function syllabusPointForNumber(number: number): SyllabusPoint {
  const index = ((Math.max(1, Math.trunc(number)) - 1) % SYLLABUS.length + SYLLABUS.length) % SYLLABUS.length;
  return SYLLABUS[index];
}

/** 已学内容之外的后续大纲点，按大纲顺序返回，最多 count 个。 */
export function pendingSyllabusPoints(learned: string[], count: number): SyllabusPoint[] {
  if (count <= 0) return [];
  const covered = new Set<SyllabusPoint['id']>();
  for (const label of learned) {
    const point = matchSyllabusPoint(label);
    if (point) covered.add(point.id);
  }
  return SYLLABUS.filter(point => !covered.has(point.id)).slice(0, count);
}

export interface PlanAlignmentResult<T> {
  units: T[];
  /** 被大纲纠正过来的条数 */
  repaired: number;
  /** 大纲用完以后仍多出来的单元，保持模型原文 */
  leftover: number;
}

/**
 * 按顺序把模型给的语法点对齐到大纲：
 * - 能在待学清单里匹配到，就用大纲的规范名，并按顺序消耗该点；
 * - 匹配不到就补上下一个待学点（不改主题），保证不漏点、不重复；
 * - 待学点用完之后保持模型原文，不拒绝整批路线。
 */
export function alignPlanUnits<T extends { grammar: string }>(units: T[], points: SyllabusPoint[]): PlanAlignmentResult<T> {
  const remaining = [...points];
  const used = new Set<SyllabusPoint['id']>();
  let repaired = 0;
  let leftover = 0;

  const next = units.map(unit => {
    const matched = matchSyllabusPoint(unit.grammar);
    const usable = matched && !used.has(matched.id) && remaining.some(point => point.id === matched.id);
    if (usable) {
      used.add(matched.id);
      return { ...unit, grammar: matched.label };
    }
    const fallbackIndex = remaining.findIndex(point => !used.has(point.id));
    if (fallbackIndex >= 0) {
      const point = remaining[fallbackIndex];
      used.add(point.id);
      repaired += 1;
      return { ...unit, grammar: point.label };
    }
    leftover += 1;
    return unit;
  });

  return { units: next, repaired, leftover };
}

/** 大纲覆盖情况：哪些点学过、哪些还欠着，用于路线提示与评估。 */
export function syllabusCoverage(labels: string[]): { covered: SyllabusPoint[]; pending: SyllabusPoint[] } {
  const coveredIds = new Set<SyllabusPoint['id']>();
  for (const label of labels) {
    const point = matchSyllabusPoint(label);
    if (point) coveredIds.add(point.id);
  }
  const covered = SYLLABUS.filter(point => coveredIds.has(point.id));
  const pending = SYLLABUS.filter(point => !coveredIds.has(point.id));
  return { covered, pending };
}

/** 知识点标签是否属于大纲；供课程导入后做覆盖统计。 */
export function syllabusPointId(label: string): string | undefined {
  return matchSyllabusPoint(label)?.id;
}