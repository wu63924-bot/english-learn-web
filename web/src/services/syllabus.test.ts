import { describe, expect, it } from 'vitest';
import { SYLLABUS } from '../data/grammarSyllabus';
import { coursePreset } from '../data/coursePlan';
import {
  alignPlanUnits,
  matchSyllabusPoint,
  normalizeSyllabusText,
  pendingSyllabusPoints,
  syllabusCoverage,
  syllabusPointForNumber
} from './syllabus';

describe('grammar syllabus', () => {
  it('keeps ids unique and stages ordered from easy to hard', () => {
    const ids = SYLLABUS.map(point => point.id);
    expect(new Set(ids).size).toBe(ids.length);
    const stages = SYLLABUS.map(point => point.stage);
    expect(stages).toEqual([...stages].sort((a, b) => a - b));
    expect(SYLLABUS.every(point => point.label.trim().length > 0 && point.focus.trim().length > 0)).toBe(true);
  });

  it('normalizes 全角括号与大小写差异', () => {
    expect(normalizeSyllabusText('现在完成时（have/has + 过去分词）')).toContain('现在完成时');
    expect(normalizeSyllabusText('HAVE DONE')).toBe('have done');
  });

  it('matches a grammar description back to the most specific point', () => {
    expect(matchSyllabusPoint('主将从现')?.id).toBe('condition-clause');
    expect(matchSyllabusPoint('定语从句 who/which/that')?.id).toBe('relative-basic');
    // 「被动语态」同时命中基础与进阶时，取更具体的那个
    expect(matchSyllabusPoint('被动语态（完成时与情态动词）')?.id).toBe('passive-advanced');
    expect(matchSyllabusPoint('这节课讲点别的')).toBeUndefined();
  });

  it('walks the syllabus in order by lesson number and never returns undefined', () => {
    expect(syllabusPointForNumber(1)).toEqual(SYLLABUS[0]);
    expect(syllabusPointForNumber(2)).toEqual(SYLLABUS[1]);
    expect(syllabusPointForNumber(SYLLABUS.length + 1)).toEqual(SYLLABUS[0]);
    expect(syllabusPointForNumber(0)).toEqual(SYLLABUS[0]);
  });

  it('skips learned points when planning the next batch', () => {
    const pending = pendingSyllabusPoints(['一般现在时', '比较级'], 5);
    expect(pending).toHaveLength(5);
    expect(pending.map(point => point.id)).not.toContain('present-simple');
    expect(pending.map(point => point.id)).not.toContain('comparison');
  });

  it('aligns AI grammar choices onto the syllabus without dropping units', () => {
    const points = pendingSyllabusPoints([], 10);
    const aligned = alignPlanUnits(
      [
        { topic: 'A', grammar: '一般现在时' },
        { topic: 'B', grammar: '完全不存在的语法点' },
        { topic: 'C', grammar: '一般现在时' }
      ],
      points
    );
    expect(aligned.units).toHaveLength(3);
    expect(aligned.units[0].grammar).toBe(matchSyllabusPoint('一般现在时')?.label);
    // 匹配不到的点换成待学清单里还没用过的点，而不是原样保留
    expect(aligned.repaired).toBeGreaterThanOrEqual(1);
    expect(aligned.units[2].grammar).not.toBe(aligned.units[0].grammar);
    expect(aligned.leftover).toBe(0);
  });

  it('keeps AI wording when the syllabus pool is exhausted', () => {
    const aligned = alignPlanUnits([{ topic: 'A', grammar: '影分身之术' }, { topic: 'B', grammar: '另一个自造点' }], []);
    expect(aligned.units[1].grammar).toBe('另一个自造点');
    expect(aligned.leftover).toBe(2);
  });

  it('reports covered and pending points for路线提示', () => {
    const { covered, pending } = syllabusCoverage(['现在完成时', '定语从句 who/which/that']);
    expect(covered.map(point => point.id)).toEqual(['present-perfect', 'relative-basic']);
    expect(pending.length).toBe(SYLLABUS.length - 2);
  });

  it('derives fallback presets from the syllabus instead of a generic topic', () => {
    const preset = coursePreset(5);
    expect(preset.grammar).toBe(SYLLABUS[4].label);
    expect(preset.topic).toContain(SYLLABUS[4].label);
    // 手写预设仍然保留，但语法点交给大纲
    const legacy = coursePreset(24);
    expect(legacy.topic).toContain('现在完成时');
    expect(legacy.grammar).toBe(matchSyllabusPoint(legacy.topic)?.label);
  });

  it('matches every built-in preset to a syllabus point', () => {
    // 手写预设的主题必须能落回大纲，否则会退化成按课号取点、与主题不匹配
    for (const number of [21, 22, 23, 24, 25, 26, 27, 28, 29, 30]) {
      const preset = coursePreset(number);
      expect(matchSyllabusPoint(preset.topic), preset.topic).toBeDefined();
      expect(preset.grammar).toBe(matchSyllabusPoint(preset.topic)?.label);
    }
  });
});