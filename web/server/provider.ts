import type { ChoiceQuestion, GrammarSection, GlossaryItem, PhraseItem, Question, WordItem } from '../src/types/domain.ts';
import type { GradeVariant } from './teachingSpec.ts';

export interface GenerateCourseRequest {
  number: number;
  topic: string;
  focus?: string;
  level?: string;
  goal?: string;
  /** 必须复习的词（来自学习者自己的单词记录），要出现在 words 里 */
  reviewTerms?: string[];
  /** 已经掌握的词，不要再当新词教 */
  excludeTerms?: string[];
}

export interface GradeRequest {
  prompt: string;
  reference: string;
  answer: string;
  keyPoints?: string[];
  /** 题型：改错 / 英译汉 / 汉译英，决定批改标准 */
  variant?: GradeVariant;
  /** 题目指定要考的知识点或要求用词 */
  focus?: string;
}

export interface TutorRequest {
  question: string;
  context?: string;
}

export interface DrillRequest {
  label: string;
  context?: string;
}

export interface Drill {
  prompt: string;
  options: { id: string; label: string }[];
  answerId: string;
  explanation: string;
}

export interface GeneratedCourse {
  title: string;
  topic: string;
  goal: string;
  level?: string;
  words: WordItem[];
  phrases?: PhraseItem[];
  grammarSections: GrammarSection[];
  grammarQuestions: ChoiceQuestion[];
  passage: string;
  passageTranslation?: string;
  passageGlossary?: GlossaryItem[];
  readingQuestions: Question[];
  knowledgeLabels: string[];
  reviewQuestions: Question[];
}

export type GradeStatus = 'correct' | 'partial' | 'incorrect' | 'uncertain';

export interface GradeResult {
  status: GradeStatus;
  feedback: string;
}

export interface TutorAnswer {
  answer: string;
}

export interface RawChoiceQuestion {
  kind: 'choice';
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
  section?: number;
  knowledge?: number;
}

export interface RawTranslateQuestion {
  kind: 'translate';
  prompt: string;
  reference: string;
  keyPoints?: string[];
  variant?: 'translate' | 'correct';
  instruction?: string;
  explanation?: string;
  knowledge?: number;
}

export type RawQuestion = RawChoiceQuestion | RawTranslateQuestion;

export interface RawCourse {
  title: string;
  topic: string;
  goal: string;
  level?: string;
  words: { term: string; phonetic?: string; meanings: string[]; example: string; exampleTranslation: string; examplePhrases?: { phrase: string; meaning: string }[] }[];
  phrases?: { phrase: string; meaning: string }[];
  grammarSections: {
    title: string;
    body: string;
    rule?: string;
    pattern?: string;
    signal?: string;
    trap?: { wrong: string; right: string; note?: string };
    examples?: { en: string; zh: string }[];
  }[];
  grammarQuestions: RawQuestion[];
  passage: string;
  passageTranslation?: string;
  passageGlossary?: { term: string; phonetic?: string; meaning: string }[];
  readingQuestions: RawQuestion[];
  knowledgeLabels: string[];
  reviewQuestions: RawQuestion[];
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export type PlanLevel = 'junior' | 'senior' | 'cet4' | 'cet6';

export interface PlanRequest {
  startNumber: number;
  startLevel: PlanLevel;
  targetLevel: PlanLevel;
  count: number;
  learned: string[];
  /** 本地语法大纲里还没学的点，按顺序给出，模型只负责主题与情境 */
  syllabus?: string[];
}

export interface PlanUnitDraft {
  topic: string;
  grammar: string;
  vocabulary: string;
  goal: string;
  level?: string;
}

export interface PlanResult {
  units: PlanUnitDraft[];
}

export interface ProviderResult<T> {
  data: T;
  usage: TokenUsage;
}

export interface AiProvider {
  generateCourse(request: GenerateCourseRequest, signal?: AbortSignal): Promise<ProviderResult<GeneratedCourse>>;
  grade(request: GradeRequest, signal?: AbortSignal): Promise<ProviderResult<GradeResult>>;
  tutor(request: TutorRequest, signal?: AbortSignal): Promise<ProviderResult<TutorAnswer>>;
  generateDrill(request: DrillRequest, signal?: AbortSignal): Promise<ProviderResult<Drill>>;
  generatePlan(request: PlanRequest, signal?: AbortSignal): Promise<ProviderResult<PlanResult>>;
}
