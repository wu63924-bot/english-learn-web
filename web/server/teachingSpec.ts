/**
 * 教学口径的单一来源：提示词（prompts.ts）与结构校验（schema.ts）都从这里取。
 *
 * 分层原则：
 * - 「强制」＝能用规则客观判断，模型违反就是真实错误，值得拒绝一次；
 * - 「弹性」＝教学偏好（数量、篇幅、风格），只写进提示词，不做运行时判断，避免无意义重试烧钱。
 */

export type GradeVariant = 'correct' | 'en-zh' | 'zh-en';

export const GRADE_VARIANTS: readonly GradeVariant[] = ['correct', 'en-zh', 'zh-en'];

export function isGradeVariant(value: unknown): value is GradeVariant {
  return typeof value === 'string' && (GRADE_VARIANTS as readonly string[]).includes(value);
}

export const GRADE_VARIANT_LABELS: Record<GradeVariant, string> = {
  correct: '改错题',
  'en-zh': '英译汉',
  'zh-en': '汉译英'
};

export const GRADE_STATUSES = ['correct', 'partial', 'incorrect', 'uncertain'] as const;
export type SpecGradeStatus = (typeof GRADE_STATUSES)[number];

export interface RubricLine {
  status: SpecGradeStatus;
  text: string;
}

/**
 * 四档状态的判定分界（三题型共用骨架）：
 * - 能指出「具体哪处错/漏」→ partial；整句结构不成立或意思不符 → incorrect；
 * - 只有在无法可靠判断（指代不明、答案与题目无关、过短无可评估）时才是 uncertain。
 * uncertain 不推进知识点，也不会被记成错题。
 */
export const GRADE_RUBRIC: Record<GradeVariant, { intro: string; criteria: RubricLine[] }> = {
  correct: {
    intro: '这是一道改错题：学生要把原句改写成正确的英文句子。',
    criteria: [
      { status: 'correct', text: '目标错误已改对，句子语法正确，原意保持不变；没有多余改动（大小写、标点微调不算多余改动）。' },
      { status: 'partial', text: '目标错误已改对，但另有多余改动（无必要地换词或改结构），或句中还留有另一处明显语法错误，而原意仍可看懂。' },
      { status: 'incorrect', text: '目标错误没改对、改成了另一种错误（如把时态改错）、或只换词不解决语法问题；句子语法仍不成立。' },
      { status: 'uncertain', text: '答案是空泛说明而不是改写后的句子，或内容与题目无关，无法判断是否改对。' }
    ]
  },
  'en-zh': {
    intro: '这是一道英译汉：学生要把英文句子译成中文。',
    criteria: [
      { status: 'correct', text: '主要信息与逻辑（谁、做了什么、时间、因果）都与原句一致，中文通顺；允许不同的合理措辞与句式。' },
      { status: 'partial', text: '主要意思在，但有可指认的漏译或误译（漏掉一个修饰成分、时态没译出、个别词义偏差），不改变整体理解。' },
      { status: 'incorrect', text: '意思相反、主体或动作张冠李戴、只译出个别词、或答成了英文，读不出原句的主要信息。' },
      { status: 'uncertain', text: '答案过短或语义模糊、指代不清，无法判断是否理解原句。' }
    ]
  },
  'zh-en': {
    intro: '这是一道汉译英：学生要把中文句子译成英文。',
    criteria: [
      { status: 'correct', text: '语义完整，语法正确，并使用了指定结构/要求用词（若题目有要求）；允许合理的不同表达与同义搭配。' },
      { status: 'partial', text: '语义基本完整但语法有可指认的错误（单复数、时态、非谓语、冠词等），或没用上指定结构/要求用词；句子仍可理解。' },
      { status: 'incorrect', text: '句子结构不成立（缺主谓、按中文语序硬拼）、语义与原句不符，或答成了中文。' },
      { status: 'uncertain', text: '答案过短、只是关键词罗列，无法判断句子是否成立。' }
    ]
  }
};

export function gradeRubricLines(variant: GradeVariant): string[] {
  return GRADE_RUBRIC[variant].criteria.map(line => `- ${line.status}：${line.text}`);
}

export function gradeStatusLabel(status: SpecGradeStatus): string {
  switch (status) {
    case 'correct':
      return '正确';
    case 'partial':
      return '部分正确';
    case 'incorrect':
      return '错误';
    default:
      return '无法判断';
  }
}

/** 课程要求的规模：提示词里说「恰好」，校验时只守下限，避免为了凑数反复重试。 */
export const COURSE_COUNTS = {
  words: 20,
  wordsMin: 10,
  wordsMax: 20,
  phrases: 5,
  grammarSections: 2,
  grammarQuestions: 5,
  readingQuestions: 5,
  reviewQuestions: 8,
  corrections: 3,
  chineseToEnglish: 3,
  knowledgeLabelsMin: 3,
  knowledgeLabelsMax: 5,
  reviewTermsMax: 5,
  excludeTermsMax: 200
} as const;

export const POS_PREFIXES = [
  'n.', 'v.', 'vt.', 'vi.', 'adj.', 'adv.', 'prep.', 'conj.', 'pron.', 'num.', 'art.', 'int.', 'aux.', 'phr.'
];

export function normalizeSpecText(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9\u4e00-\u9fa5' -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 英式音标要求用斜杠包裹，例如 /ˈhæbɪt/。 */
export function isIpaPhonetic(value: string): boolean {
  const text = value.trim();
  return text.length >= 3 && text.startsWith('/') && text.endsWith('/');
}

export function hasPosPrefix(meaning: string): boolean {
  const text = meaning.trim().toLowerCase();
  return POS_PREFIXES.some(prefix => text.startsWith(prefix));
}

/** 例句里必须出现目标词本身，或它的常见屈折形式（-s/-ed/-ing/-ly 等）。 */
export function exampleContainsTerm(term: string, example: string): boolean {
  const word = normalizeSpecText(term);
  const sentence = normalizeSpecText(example);
  if (!word || !sentence) return false;
  if (sentence.includes(word)) return true;
  const stems = [word.replace(/(e|y)$/, ''), word.replace(/'s$/, ''), word.slice(0, Math.max(4, word.length - 2))];
  return stems.some(stem => stem.length >= 4 && sentence.includes(stem));
}

export interface SpecWord {
  term?: unknown;
  phonetic?: unknown;
  meanings?: unknown;
  example?: unknown;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 汉译英题干的常见写法；模型偶尔改写说法，这里放宽识别，避免整节课被拒。 */
export function isChineseToEnglishPrompt(prompt: string): boolean {
  const text = prompt ?? '';
  return text.includes('译成英文') || text.includes('译为英文') || text.includes('翻译成英文');
}

/** 单词教学的强制要求；返回第一条不满足的原因。 */
export function checkWordQuality(word: SpecWord): string | undefined {
  const term = asText(word.term).trim();
  if (!term) return '单词缺少 term';
  const phonetic = asText(word.phonetic).trim();
  if (!phonetic) return `单词「${term}」缺少英式音标`;
  if (!isIpaPhonetic(phonetic)) return `单词「${term}」的音标要写成 /.../ 形式`;
  const meanings = Array.isArray(word.meanings) ? word.meanings : [];
  if (!meanings.length) return `单词「${term}」缺少中文释义`;
  const badMeaning = meanings.find(meaning => !hasPosPrefix(asText(meaning)));
  if (badMeaning !== undefined) return `单词「${term}」的释义要以词性开头（如 n. / v. / adj.）：${asText(badMeaning)}`;
  const example = asText(word.example);
  if (!example.trim()) return `单词「${term}」缺少例句`;
  if (!exampleContainsTerm(term, example)) return `单词「${term}」的例句里没有用到这个词`;
  return undefined;
}

export interface CourseRule {
  key: string;
  /** 写进提示词的硬性要求文本 */
  text: string;
  /** 运行时校验；返回问题描述表示不通过 */
  check?: (draft: CourseDraft) => string | undefined;
}

export interface CourseDraft {
  words?: SpecWord[];
  phrases?: unknown[];
  grammarSections?: { title?: unknown; body?: unknown; rule?: unknown; pattern?: unknown; trap?: unknown }[];
  grammarQuestions?: unknown[];
  readingQuestions?: unknown[];
  reviewQuestions?: { kind?: unknown; variant?: unknown; prompt?: unknown }[];
  knowledgeLabels?: unknown[];
  passage?: unknown;
  reviewTerms?: string[];
  excludeTerms?: string[];
}

function wordKeys(draft: CourseDraft): string[] {
  return (draft.words ?? []).map(word => normalizeSpecText(asText(word.term)));
}

/**
 * 强制要求：与提示词共用一份文本，测试保证「有 check 的规则都出现在提示词里」。
 */
export const COURSE_RULES: readonly CourseRule[] = [
  {
    key: 'words-unique',
    text: `- words 恰好 ${COURSE_COUNTS.words} 个，不重复（同一词的不同形式只算一次）；`,
    check: draft => {
      const keys = wordKeys(draft).filter(Boolean);
      const duplicate = keys.find((key, index) => keys.indexOf(key) !== index);
      return duplicate ? `单词重复：${duplicate}` : undefined;
    }
  },
  {
    key: 'words-phonetic',
    text: '- 每个词必须给英式音标，用斜杠包裹，例如 /ˈhæbɪt/；',
    check: draft => {
      for (const word of draft.words ?? []) {
        const problem = checkWordQuality({ ...word, meanings: word.meanings ?? ['n. 占位'] });
        if (problem && problem.includes('音标')) return problem;
      }
      return undefined;
    }
  },
  {
    key: 'words-meaning-pos',
    text: '- 每条中文释义以词性开头，如「n. 习惯」「v. 复习」；一个词有多个词性就分条写；',
    check: draft => {
      for (const word of draft.words ?? []) {
        const meanings = Array.isArray(word.meanings) ? word.meanings : [];
        const bad = meanings.find(meaning => !hasPosPrefix(asText(meaning)));
        if (bad !== undefined) return `单词「${asText(word.term)}」的释义缺少词性前缀`;
      }
      return undefined;
    }
  },
  {
    key: 'words-example-match',
    text: '- 例句必须真正用到这个词，并且中文译文与例句含义对应，不要写成通用套话；',
    check: draft => {
      for (const word of draft.words ?? []) {
        const term = asText(word.term);
        if (term && !exampleContainsTerm(term, asText(word.example))) return `单词「${term}」的例句没有用到这个词`;
      }
      return undefined;
    }
  },
  {
    key: 'words-review-coverage',
    text: `- 若给了「必须复习的词」，这些词要出现在 words 里（最多 ${COURSE_COUNTS.reviewTermsMax} 个），并给完整字段；`,
    check: draft => {
      const required = (draft.reviewTerms ?? []).map(normalizeSpecText).filter(Boolean);
      if (!required.length) return undefined;
      const have = new Set(wordKeys(draft));
      const missing = required.filter(term => !have.has(term));
      if (missing.length === required.length) return `复习词一个都没写进 words：${missing.join('、')}`;
      return undefined;
    }
  },
  {
    key: 'grammar-sections',
    text: `- grammarSections ${COURSE_COUNTS.grammarSections} 段，每段都要有 rule（一句话规则）、pattern（结构公式）、trap（错句→正确句）；`,
    check: draft => {
      const sections = draft.grammarSections ?? [];
      if (sections.length < COURSE_COUNTS.grammarSections) return '语法讲解不足 2 段';
      const lacking = sections.find(section => !asText(section.rule).trim() || !asText(section.pattern).trim() || !section.trap);
      return lacking ? '语法讲解缺少 rule、pattern 或 trap' : undefined;
    }
  },
  {
    key: 'question-counts',
    text: `- grammarQuestions ${COURSE_COUNTS.grammarQuestions} 道单选、readingQuestions ${COURSE_COUNTS.readingQuestions} 道单选、reviewQuestions ${COURSE_COUNTS.reviewQuestions} 道（前 ${COURSE_COUNTS.corrections} 道改错，后 ${COURSE_COUNTS.chineseToEnglish} 道汉译英）；`,
    check: draft => {
      if ((draft.grammarQuestions ?? []).length !== COURSE_COUNTS.grammarQuestions) return '语法题不是 5 道';
      if ((draft.readingQuestions ?? []).length !== COURSE_COUNTS.readingQuestions) return '阅读题不是 5 道';
      if ((draft.reviewQuestions ?? []).length !== COURSE_COUNTS.reviewQuestions) return '复习题不是 8 道';
      return undefined;
    }
  },
  {
    key: 'review-composition',
    text: '- 复习题顺序固定：前 3 道改错（variant=correct）、接着 2 道英译汉、最后 3 道汉译英；',
    check: draft => {
      const questions = draft.reviewQuestions ?? [];
      const corrections = questions.filter(question => question.variant === 'correct').length;
      const chineseToEnglish = questions.filter(question =>
        isChineseToEnglishPrompt(asText(question.prompt))).length;
      if (corrections !== COURSE_COUNTS.corrections) return '改错题不是 3 道';
      if (chineseToEnglish !== COURSE_COUNTS.chineseToEnglish) return '汉译英不是 3 道';
      return undefined;
    }
  },
  {
    key: 'knowledge-labels',
    text: `- knowledgeLabels ${COURSE_COUNTS.knowledgeLabelsMin}-${COURSE_COUNTS.knowledgeLabelsMax} 条，用中文短句，优先照抄本节课的语法点名称；`,
    check: draft => {
      const labels = draft.knowledgeLabels ?? [];
      if (labels.length < COURSE_COUNTS.knowledgeLabelsMin) return '知识点不足 3 条';
      if (labels.length > COURSE_COUNTS.knowledgeLabelsMax) return '知识点过多';
      return undefined;
    }
  }
];

/** 只写进提示词的弹性要求：不做运行时校验，避免为教学偏好反复重试。 */
export const ELASTIC_RULES: readonly string[] = [
  '- phrases 约 5 条：从本课单词出发的常用搭配，每条给英文和中文，不要与单词例句重复；没有合适的就少给几条；',
  '- 每个词的 examplePhrases 0-2 条，只在例句里确实有常用搭配时给，不要硬凑；',
  '- passage 120-180 词，句子长度与难度符合本课等级；',
  '- 语法 body 写 2-4 句、60-140 字，讲为什么、例外或易混点，不重复 rule 和 pattern；',
  '- 例句、解释、译文都用学习者当前等级能读懂的语言，不要用生僻词解释生僻词。'
];

/** 把强制与弹性要求渲染成提示词段落。 */
export function renderCourseRules(): string[] {
  return ['硬性要求（不满足会被判为无效课程）：', ...COURSE_RULES.map(rule => rule.text), '', '弹性要求（按本课内容调整）：', ...ELASTIC_RULES];
}

/** 逐条校验课程草案，返回第一条不满足的强制要求。 */
export function validateCourseDraft(draft: CourseDraft): string | undefined {
  for (const rule of COURSE_RULES) {
    const problem = rule.check?.(draft);
    if (problem) return `[${rule.key}] ${problem}`;
  }
  return undefined;
}