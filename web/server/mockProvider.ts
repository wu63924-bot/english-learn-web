import type { ApiConfig } from './config.ts';
import { ApiError } from './errors.ts';
import type {
  AiProvider,
  Drill,
  DrillRequest,
  GeneratedCourse,
  GenerateCourseRequest,
  GradeRequest,
  GradeResult,
  PlanRequest,
  PlanResult,
  ProviderResult,
  RawCourse,
  TutorAnswer,
  TutorRequest
} from './provider.ts';
import { normalizeCourse, normalizeDrill, normalizeGrade, normalizePlan, normalizeTutor } from './schema.ts';
import { normalizeSpecText } from './teachingSpec.ts';

const MOCK_PLAN_TOPICS = [
  ['一般现在时与日常作息', '一般现在时第三人称单数', '日常作息词汇'],
  ['一般过去时与过去经历', '规则与不规则动词过去式', '周末活动词汇'],
  ['现在进行时与当下场景', 'be + doing 的用法', '天气与场景词汇'],
  ['比较级与最高级', '形容词比较级和最高级', '描述与评价词汇'],
  ['there be 句型', 'there be 的单复数', '房间与城市词汇'],
  ['when / if 引导的时间与条件句', '主将从现', '计划与天气词汇'],
  ['动词不定式', 'want/need/decide + to do', '目标与计划词汇'],
  ['动名词', 'enjoy/finish/avoid + doing', '兴趣与习惯词汇'],
  ['现在完成时', 'have/has + 过去分词', '经历与变化词汇'],
  ['被动语态', 'be + 过去分词', '新闻与流程词汇']
];

const MOCK_LEVELS: Record<string, string> = { junior: 'A2', senior: 'B1', cet4: 'B2', cet6: 'C1' };

/** Deterministic provider used for tests and offline development. No network, no cost. */
export class MockProvider implements AiProvider {
  private readonly config: Pick<ApiConfig, 'mockLatencyMs'>;

  constructor(config: Pick<ApiConfig, 'mockLatencyMs'>) {
    this.config = config;
  }

  async generateCourse(request: GenerateCourseRequest, signal?: AbortSignal): Promise<ProviderResult<GeneratedCourse>> {
    await delay(this.config.mockLatencyMs, signal);
    // 模拟模式下也要遵守「复习词进课、已掌握词不进课」的约定，否则真实链路与离线链路行为不一致。
    const raw = buildRawCourse(request);
    const excluded = new Set((request.excludeTerms ?? []).map(normalizeSpecText));
    const words = raw.words.filter(word => !excluded.has(normalizeSpecText(word.term)));
    const have = new Set(words.map(word => normalizeSpecText(word.term)));
    for (const term of request.reviewTerms ?? []) {
      const key = normalizeSpecText(term);
      if (!key || have.has(key)) continue;
      have.add(key);
      words.unshift(mockReviewWord(term));
    }
    const course = normalizeCourse({ ...raw, words }, `ai-${request.number}`, {
      reviewTerms: request.reviewTerms,
      excludeTerms: request.excludeTerms
    });
    return { data: course, usage: { inputTokens: 0, outputTokens: 0 } };
  }

  async grade(request: GradeRequest, signal?: AbortSignal): Promise<ProviderResult<GradeResult>> {
    await delay(this.config.mockLatencyMs, signal);
    return { data: normalizeGrade(mockGrade(request)), usage: { inputTokens: 0, outputTokens: 0 } };
  }

  async tutor(request: TutorRequest, signal?: AbortSignal): Promise<ProviderResult<TutorAnswer>> {
    await delay(this.config.mockLatencyMs, signal);
    const answer = `（模拟回答）你问的是「${request.question}」。当前为模拟模式，未调用真实模型；接入真实服务后会结合本课内容回答。`;
    return { data: normalizeTutor({ answer }), usage: { inputTokens: 0, outputTokens: 0 } };
  }

  async generateDrill(request: DrillRequest, signal?: AbortSignal): Promise<ProviderResult<Drill>> {
    await delay(this.config.mockLatencyMs, signal);
    const drill = normalizeDrill({
      prompt: 'She ___ English every day.',
      options: ['practice', 'practices', 'practicing', 'practiced'],
      answerIndex: 1,
      explanation: `第三人称单数用 practices（模拟题目，目标知识点：${request.label}）。`
    });
    return { data: drill, usage: { inputTokens: 0, outputTokens: 0 } };
  }

  async generatePlan(request: PlanRequest, signal?: AbortSignal): Promise<ProviderResult<PlanResult>> {
    await delay(this.config.mockLatencyMs, signal);
    const level = MOCK_LEVELS[request.targetLevel] ?? 'B1';
    const units = Array.from({ length: request.count }, (_, index) => {
      const [topic, grammar, vocabulary] = MOCK_PLAN_TOPICS[index % MOCK_PLAN_TOPICS.length];
      return {
        topic,
        grammar,
        vocabulary,
        goal: `掌握${grammar}，能围绕「${vocabulary}」完成一次综合练习`,
        level: index < request.count / 2 ? MOCK_LEVELS[request.startLevel] ?? 'A2' : level
      };
    });
    return { data: normalizePlan({ units }, request.count), usage: { inputTokens: 0, outputTokens: 0 } };
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError('AI_TIMEOUT'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new ApiError('AI_TIMEOUT'));
    }, { once: true });
  });
}

function normalize(value: string): string {
  return value.normalize('NFKC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase().replace(/[.!?。！？]+$/, '');
}

function mockGrade(request: GradeRequest): GradeResult {
  const expected = normalize(request.reference);
  const actual = normalize(request.answer);
  if (!actual) return { status: 'uncertain', feedback: '没有看到有效答案，无法判断。' };
  const variant = request.variant ?? 'en-zh';
  if (variant === 'zh-en' && !/[a-z]/.test(actual)) {
    return { status: 'incorrect', feedback: '答案里没有英文句子（模拟批改）。' };
  }
  if (variant === 'en-zh' && !/[\u4e00-\u9fa5]/.test(actual)) {
    return { status: 'incorrect', feedback: '答案不是中文译文（模拟批改）。' };
  }
  if (actual === expected) return { status: 'correct', feedback: '与参考译文一致（模拟批改）。' };
  const points = request.keyPoints ?? [];
  const hit = points.filter(point => {
    const key = point.split(/[\s：:，,。]+/).filter(Boolean)[0];
    return key ? actual.includes(normalize(key)) : false;
  }).length;
  if (points.length && hit / points.length >= 0.5) {
    return { status: 'partial', feedback: '覆盖了部分要点，仍有遗漏（模拟批改）。' };
  }
  return { status: 'uncertain', feedback: '模拟模式无法判断语义是否等价，请人工核对。' };
}

/** 模拟模式下的复习词占位：结构完整、能被校验，但不追求真实音标。 */
function mockReviewWord(term: string): RawCourse['words'][number] {
  return {
    term,
    phonetic: '/ˈmɒk/',
    meanings: ['n. 复习词（模拟占位）'],
    example: `We review the word ${term} in class.`,
    exampleTranslation: `我们在课上复习 ${term} 这个词。`
  };
}

function buildRawCourse(request: GenerateCourseRequest): RawCourse {
  const topic = request.topic;
  return {
    title: `Mock Lesson: ${topic}`,
    topic,
    goal: request.goal ?? `围绕「${topic}」完成一次听说读写综合练习`,
    level: request.level ?? 'B1',
    words: [
      {
        term: 'habit',
        phonetic: '/ˈhæbɪt/',
        meanings: ['n. 习惯'],
        example: 'Reading for ten minutes a day is a good habit.',
        exampleTranslation: '每天读十分钟是个好习惯。'
      },
      {
        term: 'progress',
        phonetic: '/ˈprɑːɡres/',
        meanings: ['n. 进步', 'v. 前进'],
        example: 'She made steady progress in speaking.',
        exampleTranslation: '她的口语稳步进步。'
      },
      {
        term: 'review',
        phonetic: '/rɪˈvjuː/',
        meanings: ['v. 复习', 'n. 回顾'],
        example: 'Review yesterday’s notes before the next lesson.',
        exampleTranslation: '下节课前复习昨天的笔记。',
        examplePhrases: [{ phrase: 'review notes', meaning: '复习笔记' }]
      },
      {
        term: 'focus',
        phonetic: '/ˈfoʊkəs/',
        meanings: ['v. 集中注意力', 'n. 重点'],
        example: 'Focus on one grammar point at a time.',
        exampleTranslation: '一次专注一个语法点。',
        examplePhrases: [{ phrase: 'focus on', meaning: '专注于' }]
      },
      {
        term: 'spare',
        phonetic: '/sper/',
        meanings: ['adj. 空闲的'],
        example: 'Use your spare time to listen to English.',
        exampleTranslation: '用空闲时间听英语。'
      },
      {
        term: 'steady',
        phonetic: '/ˈstedi/',
        meanings: ['adj. 稳定的'],
        example: 'She keeps a steady habit of reading.',
        exampleTranslation: '她保持着稳定阅读的习惯。'
      },
      {
        term: 'article',
        phonetic: '/ˈɑːtɪkl/',
        meanings: ['n. 文章'],
        example: 'She reads a short article every morning.',
        exampleTranslation: '她每天早上读一篇短文。'
      },
      {
        term: 'podcast',
        phonetic: '/ˈpɒdkɑːst/',
        meanings: ['n. 播客'],
        example: 'He listens to a podcast on the way to work.',
        exampleTranslation: '他上班路上听播客。'
      },
      {
        term: 'instead',
        phonetic: '/ɪnˈsted/',
        meanings: ['adv. 代替；反而'],
        example: 'Instead of studying for hours, she studies every day.',
        exampleTranslation: '她不熬夜长时间学习，而是每天学一点。'
      },
      {
        term: 'teacher',
        phonetic: '/ˈtiːtʃə/',
        meanings: ['n. 老师'],
        example: 'Her teacher says progress comes from small steps.',
        exampleTranslation: '她的老师说进步来自小步积累。'
      },
      {
        term: 'practise',
        phonetic: '/ˈpræktɪs/',
        meanings: ['v. 练习'],
        example: 'She practises English every morning.',
        exampleTranslation: '她每天早上练英语。'
      },
      {
        term: 'notes',
        phonetic: '/nəʊts/',
        meanings: ['n. 笔记'],
        example: 'He writes down three notes every day.',
        exampleTranslation: '他每天记三条笔记。'
      },
      {
        term: 'lesson',
        phonetic: '/ˈlesn/',
        meanings: ['n. 课程'],
        example: 'Each lesson takes twenty minutes.',
        exampleTranslation: '每节课二十分钟。'
      },
      {
        term: 'quiet',
        phonetic: '/ˈkwaɪət/',
        meanings: ['adj. 安静的'],
        example: 'The library is quiet in the morning.',
        exampleTranslation: '早上图书馆很安静。'
      },
      {
        term: 'early',
        phonetic: '/ˈɜːli/',
        meanings: ['adv. 早'],
        example: 'She gets up early on weekdays.',
        exampleTranslation: '她工作日早起。'
      },
      {
        term: 'remember',
        phonetic: '/rɪˈmembə/',
        meanings: ['v. 记得'],
        example: 'I remember ten new words a day.',
        exampleTranslation: '我每天记住十个新词。'
      },
      {
        term: 'goal',
        phonetic: '/ɡəʊl/',
        meanings: ['n. 目标'],
        example: 'My goal is twenty minutes a day.',
        exampleTranslation: '我的目标是每天二十分钟。'
      },
      {
        term: 'mistake',
        phonetic: '/mɪˈsteɪk/',
        meanings: ['n. 错误'],
        example: 'Every mistake becomes a review card.',
        exampleTranslation: '每个错误都会变成复习卡。'
      },
      {
        term: 'plan',
        phonetic: '/plæn/',
        meanings: ['n. 计划', 'v. 计划'],
        example: 'Her plan is simple and steady.',
        exampleTranslation: '她的计划简单而稳定。'
      },
      {
        term: 'library',
        phonetic: '/ˈlaɪbrəri/',
        meanings: ['n. 图书馆'],
        example: 'She studies in the library on Sundays.',
        exampleTranslation: '她周日去图书馆学习。'
      }
    ],
    phrases: [
      { phrase: 'practise speaking English', meaning: '练习说英语' },
      { phrase: 'keep a habit', meaning: '保持习惯' },
      { phrase: 'write down new words', meaning: '记下新词' },
      { phrase: 'listen to a podcast', meaning: '听播客' },
      { phrase: 'make progress', meaning: '取得进步' }
    ],
    grammarSections: [
      {
        title: '一般现在时',
        rule: '第三人称单数动词加 -s',
        pattern: '主语 + 动词(-s/-es) · 否定 do/does not + 原形',
        signal: 'every day / usually / often',
        trap: { wrong: 'She does not practices on Sundays.', right: 'She does not practise on Sundays.', note: 'does not 后回原形，不再加 -s' },
        body: '一般现在时表示习惯、规律和事实。加 -s 只发生在肯定句的第三人称单数上。否定和疑问一旦用了 does，后面就交回动词原形。',
        examples: [
          { en: 'She practices English every morning.', zh: '她每天早上练英语。' },
          { en: 'She does not practise on Sundays.', zh: '她周日不练习。' }
        ]
      },
      {
        title: '频率副词',
        rule: '实义动词前，be 动词后',
        pattern: '主语 + always/often/never + 实义动词 · 主语 + be + often/never',
        signal: 'always / usually / often / never',
        trap: { wrong: 'She never is late for class.', right: 'She is never late for class.', note: '频率副词站到 be 后面' },
        body: '频率副词表示做某事的频繁程度，位置固定：实义动词前，be 动词后。放在句末或 be 前面都是典型错误。',
        examples: [
          { en: 'I always review my notes.', zh: '我总是复习笔记。' },
          { en: 'She is often tired after work.', zh: '她下班后常常很累。' }
        ]
      }
    ],
    grammarQuestions: [
      { kind: 'choice', prompt: 'She ___ English every morning.', options: ['practice', 'practices', 'practicing', 'practiced'], answerIndex: 1, explanation: '主语 she 是第三人称单数，动词加 -s。', section: 0, knowledge: 0 },
      { kind: 'choice', prompt: 'He doesn’t ___ time for TV.', options: ['has', 'have', 'having', 'had'], answerIndex: 1, explanation: 'doesn’t 后用动词原形。', section: 0, knowledge: 0 },
      { kind: 'choice', prompt: 'I ___ review my notes before class.', options: ['always', 'am always', 'always am', 'review always'], answerIndex: 0, explanation: '频率副词放在实义动词前。', section: 1, knowledge: 1 },
      { kind: 'choice', prompt: 'They ___ study on Sundays.', options: ['don’t', 'doesn’t', 'aren’t', 'not'], answerIndex: 0, explanation: '复数主语用 don’t 加动词原形。', section: 0, knowledge: 0 },
      { kind: 'choice', prompt: 'She ___ late for class.', options: ['never is', 'is never', 'never be', 'be never'], answerIndex: 1, explanation: '频率副词放在 be 动词之后。', section: 1, knowledge: 1 }
    ],
    passage: 'Mia practices English for twenty minutes every morning. She usually reads a short article and writes down three new words. Before class, she reviews her notes for five minutes. She does not study for long hours; instead, she keeps a steady habit. On busy days, she listens to a podcast while walking to work. Her teacher says progress comes from small steps, not from one long night of study.',
    passageTranslation: '米娅每天早上练二十分钟英语。她通常读一篇短文，记下三个新词。上课前，她用五分钟复习笔记。她不会长时间学习，而是保持稳定的习惯。忙碌的日子里，她走路去上班时听播客。老师说，进步来自小步积累，而不是熬一个长夜。',
    passageGlossary: [
      { term: 'steady', phonetic: '/ˈstedi/', meaning: '稳定的' },
      { term: 'article', phonetic: '/ˈɑːtɪkl/', meaning: '文章' },
      { term: 'notes', phonetic: '/nəʊts/', meaning: '笔记' },
      { term: 'instead', phonetic: '/ɪnˈsted/', meaning: '而是；代替' },
      { term: 'progress', phonetic: '/ˈprəʊɡres/', meaning: '进步' },
      { term: 'podcast', phonetic: '/ˈpɒdkɑːst/', meaning: '播客' },
      { term: 'while', phonetic: '/waɪl/', meaning: '当……的时候' },
      { term: 'long hours', phonetic: '/lɒŋ ˈaʊəz/', meaning: '长时间' }
    ],
    readingQuestions: [
      {
        kind: 'choice',
        prompt: 'What does Mia usually do in the morning?',
        options: ['She writes three articles.', 'She reads and notes new words.', 'She goes to class.', 'She sleeps longer.'],
        answerIndex: 1,
        explanation: '文中说她读一篇短文并记下三个新词。',
        knowledge: 2
      },
      {
        kind: 'choice',
        prompt: 'How long does Mia practise English every morning?',
        options: ['Five minutes.', 'Ten minutes.', 'Twenty minutes.', 'One hour.'],
        answerIndex: 2,
        explanation: '第一句写明 twenty minutes。',
        knowledge: 2
      },
      {
        kind: 'choice',
        prompt: 'What does she do while walking to work?',
        options: ['She reads a book.', 'She listens to a podcast.', 'She writes emails.', 'She calls her teacher.'],
        answerIndex: 1,
        explanation: '文中说走路去上班时听播客。',
        knowledge: 2
      },
      {
        kind: 'choice',
        prompt: 'What does her teacher say about progress?',
        options: ['It comes from long nights.', 'It comes from small steps.', 'It comes from tests.', 'It comes from travel.'],
        answerIndex: 1,
        explanation: '老师说进步来自小步积累。',
        knowledge: 2
      },
      {
        kind: 'choice',
        prompt: 'Which sentence is true about Mia?',
        options: ['She studies for long hours.', 'She keeps a steady habit.', 'She never reviews notes.', 'She skips English on busy days.'],
        answerIndex: 1,
        explanation: '文中强调她保持稳定习惯，而不是长时间学习。',
        knowledge: 2
      }
    ],
    knowledgeLabels: ['一般现在时第三人称单数', '频率副词的位置', '保持稳定的学习习惯'],
    reviewQuestions: [
      { kind: 'translate', variant: 'correct', prompt: '改正这个句子：She want to study English.', instruction: '改写为正确的英文句子：考查 want 后接 to do', reference: 'She wants to study English.', explanation: '主语 she 是第三人称单数，want 要加 -s。', knowledge: 0 },
      { kind: 'translate', variant: 'correct', prompt: '改正这个句子：He enjoys to play basketball.', instruction: '改写为正确的英文句子：考查 enjoy 后接 doing', reference: 'He enjoys playing basketball.', explanation: 'enjoy 后面接 doing。', knowledge: 0 },
      { kind: 'translate', variant: 'correct', prompt: '改正这个句子：I am good at speak English.', instruction: '改写为正确的英文句子：介词 at 后面接 doing', reference: 'I am good at speaking English.', explanation: '介词 at 后面接动词 -ing。', knowledge: 1 },
      { kind: 'translate', prompt: '把这句话译成中文：She practises English for twenty minutes every morning.', instruction: '注意 practise 是英式拼写，for 后接时间段', reference: '她每天早上练二十分钟英语。', keyPoints: ['practise 练习', 'for + 时间'], knowledge: 2 },
      { kind: 'translate', prompt: '把这句话译成中文：Progress comes from small steps.', instruction: '注意 progress 是不可数名词', reference: '进步来自小步积累。', keyPoints: ['progress 进步', 'come from 来自'], knowledge: 2 },
      { kind: 'translate', prompt: '把这句话译成英文：我想学习英语。', instruction: '要求：使用 want to do', reference: 'I want to study English.', keyPoints: ['want to do'], knowledge: 0 },
      { kind: 'translate', prompt: '把这句话译成英文：她喜欢读英语书。', instruction: '要求：使用 enjoy doing，注意第三人称单数', reference: 'She enjoys reading English books.', keyPoints: ['enjoy doing', '第三人称单数'], knowledge: 0 },
      { kind: 'translate', prompt: '把这句话译成英文：我擅长打篮球。', instruction: '要求：使用 be good at doing', reference: 'I am good at playing basketball.', keyPoints: ['be good at doing'], knowledge: 1 },
    ]
  };
}
