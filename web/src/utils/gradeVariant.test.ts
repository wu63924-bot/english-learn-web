import { describe, expect, it } from 'vitest';
import { deriveGradeVariant } from './gradeVariant';

describe('grade variant', () => {
  it('treats an explicit correction task as 改错', () => {
    expect(deriveGradeVariant({ variant: 'correct', prompt: '改正这个句子：She want go.' })).toBe('correct');
  });

  it('reads 译成英文 prompts as 汉译英 even without a variant field', () => {
    expect(deriveGradeVariant({ prompt: '把这句话译成英文：我想学习。' })).toBe('zh-en');
    expect(deriveGradeVariant({ prompt: '把这句话翻译成英文：她很忙。' })).toBe('zh-en');
  });

  it('defaults to 英译汉 for translation prompts and legacy records', () => {
    expect(deriveGradeVariant({ prompt: '把这句话译成中文：I enjoy reading.' })).toBe('en-zh');
    expect(deriveGradeVariant({ variant: 'translate', prompt: '把这句话译成中文：She works.' })).toBe('en-zh');
    expect(deriveGradeVariant({ prompt: '' })).toBe('en-zh');
  });
});