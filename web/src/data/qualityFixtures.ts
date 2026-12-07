/**
 * 小型固定教学质量评估集（不依赖真实模型，也不联网）。
 *
 * 三层关注点：
 * 1. 结构校验：课程/题目/批改结果能否通过 schema 校验；
 * 2. 内容正确性：音标、词性、例句是否真的对应，题型配比是否正确；
 * 3. 教学适切性：讲解是否给出规则与易错点、批改标准是否覆盖多种合理答案。
 *
 * 真实模型的小样本验证另在 docs/PROGRESS.md 记录，不在这里伪造结论。
 */

export type FixtureGradeStatus = 'correct' | 'partial' | 'incorrect' | 'uncertain';
export type FixtureGradeVariant = 'correct' | 'en-zh' | 'zh-en';

export interface WordQualityCase {
  id: string;
  /** 为什么收录这个样本 */
  purpose: string;
  word: {
    term: string;
    phonetic?: string;
    meanings: string[];
    example: string;
    exampleTranslation?: string;
  };
  expect: 'ok' | 'reject';
}

/** 单词质量样本：正确样本要能通过，典型问题必须被拦下。 */
export const WORD_QUALITY_CASES: readonly WordQualityCase[] = [
  {
    id: 'word-ok',
    purpose: '英式音标 + 词性 + 例句含目标词',
    word: { term: 'commute', phonetic: '/kəˈmjuːt/', meanings: ['v. 通勤', 'n. 通勤路程'], example: 'She commutes to work by bus.', exampleTranslation: '她坐公交上班。' },
    expect: 'ok'
  },
  {
    id: 'word-inflected',
    purpose: '例句用屈折形式（commuted）也算用到这个词',
    word: { term: 'commute', phonetic: '/kəˈmjuːt/', meanings: ['v. 通勤'], example: 'He commuted to school last year.', exampleTranslation: '他去年走读。' },
    expect: 'ok'
  },
  {
    id: 'word-missing-phonetic',
    purpose: '缺英式音标 → 拒绝',
    word: { term: 'commute', meanings: ['v. 通勤'], example: 'She commutes to work.' },
    expect: 'reject'
  },
  {
    id: 'word-phonetic-no-slash',
    purpose: '音标没有斜杠 → 拒绝',
    word: { term: 'commute', phonetic: 'kəˈmjuːt', meanings: ['v. 通勤'], example: 'She commutes to work.' },
    expect: 'reject'
  },
  {
    id: 'word-meaning-no-pos',
    purpose: '释义没有词性前缀 → 拒绝',
    word: { term: 'commute', phonetic: '/kəˈmjuːt/', meanings: ['通勤'], example: 'She commutes to work.' },
    expect: 'reject'
  },
  {
    id: 'word-example-mismatch',
    purpose: '例句没用到目标词 → 拒绝',
    word: { term: 'commute', phonetic: '/kəˈmjuːt/', meanings: ['v. 通勤'], example: 'She goes to work by bus.' },
    expect: 'reject'
  }
];

export interface GradeCase {
  id: string;
  purpose: string;
  variant: FixtureGradeVariant;
  prompt: string;
  reference: string;
  focus?: string;
  /** 语义等价的不同表达，批改不应因为措辞不同就判错 */
  alternatives: string[];
  /** 允许判错的典型答案，附判定理由 */
  samples: { answer: string; status: FixtureGradeStatus; note: string }[];
}

/** 批改样本：覆盖三类题型、多种合理答案与常见错法。 */
export const GRADE_CASES: readonly GradeCase[] = [
  {
    id: 'correct-simple',
    purpose: '改错：目标错误改对且原意不变',
    variant: 'correct',
    prompt: '改正这个句子：She want to study English.',
    reference: 'She wants to study English.',
    focus: '改写为正确的英文句子：考查第三人称单数与 want to do',
    alternatives: ['She wants to study English.'],
    samples: [
      { answer: 'She wants to study English.', status: 'correct', note: '目标错误（want→wants）已改对' },
      { answer: 'She wants to studies English.', status: 'incorrect', note: '改出新错误' },
      { answer: 'want 后面要加 s', status: 'uncertain', note: '不是改写后的句子' }
    ]
  },
  {
    id: 'correct-multi-error',
    purpose: '改错：改对目标错误但另有错处 → 部分正确',
    variant: 'correct',
    prompt: '改正这个句子：I am good at speak English.',
    reference: 'I am good at speaking English.',
    focus: '介词 at 后面接 doing',
    alternatives: ['I am good at speaking English.'],
    samples: [
      { answer: 'I am good at speaking English.', status: 'correct', note: '介词后接 doing' },
      { answer: 'I am good at speaking English good.', status: 'partial', note: '目标错误改对，但句尾多余成分' }
    ]
  },
  {
    id: 'en-zh-main-idea',
    purpose: '英译汉：允许不同的合理措辞',
    variant: 'en-zh',
    prompt: '把这句话译成中文：Progress comes from small steps.',
    reference: '进步来自小步积累。',
    alternatives: ['进步源于一点一滴的积累。', '进步来自小的进步累积。'],
    samples: [
      { answer: '进步来自小步积累。', status: 'correct', note: '与参考一致' },
      { answer: '进步来自小步。', status: 'partial', note: '丢掉「积累」这一层，但主要意思在' },
      { answer: '进步需要大步前进。', status: 'incorrect', note: '意思相反' }
    ]
  },
  {
    id: 'en-zh-wrong-language',
    purpose: '英译汉：答成英文属于错误而不是无法判断',
    variant: 'en-zh',
    prompt: '把这句话译成中文：Her teacher says progress comes from small steps.',
    reference: '她的老师说进步来自小步积累。',
    alternatives: ['老师说，进步是一点一点积累出来的。'],
    samples: [
      { answer: 'Her teacher says progress comes from small steps.', status: 'incorrect', note: '没有翻译' }
    ]
  },
  {
    id: 'zh-en-structure',
    purpose: '汉译英：语法错误可指认 → 部分正确；结构不成立 → 错误',
    variant: 'zh-en',
    prompt: '把这句话译成英文：她想学习英语。',
    reference: 'She wants to study English.',
    focus: '要求：使用 want to do',
    alternatives: ['She would like to study English.', 'She wants to learn English.'],
    samples: [
      { answer: 'She wants to study English.', status: 'correct', note: '用上指定结构且语法正确' },
      { answer: 'She want to study English.', status: 'partial', note: '第三称单数漏 -s，但句子可理解' },
      { answer: '她想学习英语', status: 'incorrect', note: '答成中文' }
    ]
  }
];

/** 结构校验用课程样本：所有强制要求都满足，作为「合格线」。 */
export const SAMPLE_COURSE = {
  title: 'Commuting and Habits',
  topic: '通勤与学习习惯',
  goal: '能用一般现在时描述日常安排，掌握 10 个通勤主题词',
  level: 'B1',
  words: [
    { term: 'commute', phonetic: '/kəˈmjuːt/', meanings: ['v. 通勤'], example: 'I commute to work by bus.', exampleTranslation: '我坐公交上班。' },
    { term: 'habit', phonetic: '/ˈhæbɪt/', meanings: ['n. 习惯'], example: 'Reading is a good habit.', exampleTranslation: '阅读是个好习惯。' },
    { term: 'routine', phonetic: '/ruːˈtiːn/', meanings: ['n. 常规'], example: 'My morning routine starts at six.', exampleTranslation: '我的晨间常规从六点开始。' },
    { term: 'crowded', phonetic: '/ˈkraʊdɪd/', meanings: ['adj. 拥挤的'], example: 'The bus is crowded in the morning.', exampleTranslation: '早上公交很挤。' },
    { term: 'schedule', phonetic: '/ˈʃedjuːl/', meanings: ['n. 日程'], example: 'My schedule is tight this week.', exampleTranslation: '这周日程很紧。' },
    { term: 'delay', phonetic: '/dɪˈleɪ/', meanings: ['n. 延误', 'v. 推迟'], example: 'The train delay made me late.', exampleTranslation: '火车延误让我迟到了。' },
    { term: 'steady', phonetic: '/ˈstedi/', meanings: ['adj. 稳定的'], example: 'She keeps a steady pace.', exampleTranslation: '她保持稳定的节奏。' },
    { term: 'review', phonetic: '/rɪˈvjuː/', meanings: ['v. 复习'], example: 'I review new words on the bus.', exampleTranslation: '我在公交上复习新词。' },
    { term: 'podcast', phonetic: '/ˈpɒdkɑːst/', meanings: ['n. 播客'], example: 'He listens to a podcast while walking.', exampleTranslation: '他走路时听播客。' },
    { term: 'progress', phonetic: '/ˈprəʊɡres/', meanings: ['n. 进步'], example: 'Small steps bring real progress.', exampleTranslation: '小步积累带来真正的进步。' }
  ],
  phrases: [
    { phrase: 'commute to work', meaning: '通勤上班' },
    { phrase: 'keep a habit', meaning: '保持习惯' },
    { phrase: 'be crowded with', meaning: '挤满了' },
    { phrase: 'on schedule', meaning: '按计划' },
    { phrase: 'make progress', meaning: '取得进步' }
  ],
  grammarSections: [
    {
      title: '一般现在时',
      rule: '第三人称单数动词加 -s',
      pattern: '主语 + 动词(-s/-es)',
      signal: 'every day / usually',
      trap: { wrong: 'She commute by bus.', right: 'She commutes by bus.', note: '主语单数要加 -s' },
      body: '一般现在时讲习惯与规律。加 -s 只发生在肯定句的第三人称单数上；用了 does 之后动词回原形。',
      examples: [
        { en: 'She commutes by bus.', zh: '她坐公交通勤。' },
        { en: 'She does not drive to work.', zh: '她不开车上班。' }
      ]
    },
    {
      title: '频率副词位置',
      rule: '实义动词前，be 动词后',
      pattern: '主语 + often/never + 动词',
      signal: 'often / never / always',
      trap: { wrong: 'She never is late.', right: 'She is never late.', note: '频率副词放在 be 后面' },
      body: '频率副词表示频繁程度。位置固定：实义动词之前，be 动词之后。放句末是典型中式错误。',
      examples: [
        { en: 'I often review words on the bus.', zh: '我常在公交上复习单词。' },
        { en: 'He is never late.', zh: '他从不迟到。' }
      ]
    }
  ],
  grammarQuestions: [
    { kind: 'choice', prompt: 'She ___ to work by bus.', options: ['commute', 'commutes', 'commuting', 'commuted'], answerIndex: 1, explanation: '主语 she 是第三人称单数，动词加 -s。', section: 0, knowledge: 0 },
    { kind: 'choice', prompt: 'He ___ reviews words on the bus.', options: ['often', 'is often', 'often is', 'reviews often'], answerIndex: 0, explanation: '频率副词放在实义动词前。', section: 1, knowledge: 1 },
    { kind: 'choice', prompt: 'They ___ study on Sundays.', options: ["don't", "doesn't", "aren't", 'not'], answerIndex: 0, explanation: '复数主语用 don’t 加动词原形。', section: 0, knowledge: 0 },
    { kind: 'choice', prompt: 'She ___ late for class.', options: ['never is', 'is never', 'never be', 'be never'], answerIndex: 1, explanation: '频率副词放在 be 动词后。', section: 1, knowledge: 1 },
    { kind: 'choice', prompt: 'My morning routine ___ at six.', options: ['start', 'starts', 'starting', 'started'], answerIndex: 1, explanation: '主语 routine 是单数，动词加 -s。', section: 0, knowledge: 0 }
  ],
  passage: 'Mia commutes to work by bus every morning. The bus is usually crowded, but she keeps a steady habit: she reviews ten words and listens to a short podcast. Her morning routine starts at six, so her schedule is tight. When the train has a delay, she still reviews her notes instead of checking her phone. Her teacher says small steps bring real progress. Mia agrees, because a crowded bus is a good classroom if you use the time well.',
  passageTranslation: '米娅每天早上坐公交通勤。公交通常很挤，但她保持着稳定的习惯：复习十个单词，再听一段短播客。她的晨间常规从六点开始，所以日程很紧。火车延误时，她依然复习笔记，而不是刷手机。老师说小步积累带来真正的进步。米娅同意，因为只要会利用时间，拥挤的公交也是好教室。',
  passageGlossary: [
    { term: 'tight', phonetic: '/taɪt/', meaning: '紧的' },
    { term: 'still', phonetic: '/stɪl/', meaning: '仍然' },
    { term: 'check', phonetic: '/tʃek/', meaning: '查看' },
    { term: 'agree', phonetic: '/əˈɡriː/', meaning: '同意' },
    { term: 'classroom', phonetic: '/ˈklɑːsruːm/', meaning: '教室' }
  ],
  readingQuestions: [
    { kind: 'choice', prompt: 'How does Mia go to work?', options: ['By car.', 'By bus.', 'On foot.', 'By train.'], answerIndex: 1, explanation: '第一句写明 by bus。', knowledge: 0 },
    { kind: 'choice', prompt: 'What does she do on the bus?', options: ['She sleeps.', 'She reviews words and listens to a podcast.', 'She calls her teacher.', 'She reads a novel.'], answerIndex: 1, explanation: '文中说复习十个单词、听短播客。', knowledge: 0 },
    { kind: 'choice', prompt: 'When does her morning routine start?', options: ['At five.', 'At six.', 'At seven.', 'At eight.'], answerIndex: 1, explanation: '文中说 starts at six。', knowledge: 0 },
    { kind: 'choice', prompt: 'What does she do when the train has a delay?', options: ['She goes home.', 'She keeps reviewing notes.', 'She checks her phone.', 'She waits quietly.'], answerIndex: 1, explanation: '文中说依然复习笔记。', knowledge: 0 },
    { kind: 'choice', prompt: 'What does her teacher say?', options: ['Big tests bring progress.', 'Small steps bring real progress.', 'Buses are bad classrooms.', 'Phones help learning.'], answerIndex: 1, explanation: '老师说小步积累带来真正的进步。', knowledge: 0 }
  ],
  knowledgeLabels: ['一般现在时与第三人称单数', '频率副词的位置', '利用通勤时间复习'],
  reviewQuestions: [
    { kind: 'translate', variant: 'correct', prompt: '改正这个句子：She commute by bus.', instruction: '改写为正确的英文句子：考查第三人称单数', reference: 'She commutes by bus.', explanation: '主语 she 是第三人称单数。', knowledge: 0 },
    { kind: 'translate', variant: 'correct', prompt: '改正这个句子：He never is late.', instruction: '改写为正确的英文句子：考查频率副词位置', reference: 'He is never late.', explanation: '频率副词放在 be 动词后。', knowledge: 1 },
    { kind: 'translate', variant: 'correct', prompt: '改正这个句子：My routine start at six.', instruction: '改写为正确的英文句子：考查主谓一致', reference: 'My routine starts at six.', explanation: '主语 routine 是单数。', knowledge: 0 },
    { kind: 'translate', prompt: '把这句话译成中文：The bus is usually crowded.', instruction: '注意 usually 的位置', reference: '公交通常很挤。', keyPoints: ['usually 通常', 'crowded 拥挤的'], knowledge: 2 },
    { kind: 'translate', prompt: '把这句话译成中文：Small steps bring real progress.', instruction: '注意 progress 是不可数名词', reference: '小步积累带来真正的进步。', keyPoints: ['progress 进步'], knowledge: 2 },
    { kind: 'translate', prompt: '把这句话译成英文：我坐公交上班。', instruction: '要求：使用 commute', reference: 'I commute to work by bus.', keyPoints: ['commute to work'], knowledge: 0 },
    { kind: 'translate', prompt: '把这句话译成英文：她保持稳定的习惯。', instruction: '要求：使用 keep a steady habit，注意第三人称单数', reference: 'She keeps a steady habit.', keyPoints: ['keep a steady habit'], knowledge: 1 },
    { kind: 'translate', prompt: '把这句话译成英文：我经常在公交上复习单词。', instruction: '要求：使用频率副词 often', reference: 'I often review words on the bus.', keyPoints: ['often', 'review'], knowledge: 1 }
  ]
};

/** 故意不合格的课程片段：用于确认校验不会放行。 */
export const REJECTED_COURSE_VARIANTS = {
  missingRule: { title: 'Bad', topic: '语法讲解缺规则', goal: '测试', level: 'A2', words: [], grammarSections: [{ title: '无规则', body: '只有正文。' }], phrases: [], grammarQuestions: [], readingQuestions: [], reviewQuestions: [], knowledgeLabels: [], passage: 'x' },
  asciiPhonetic: { title: 'Bad', topic: '音标没有斜杠', goal: '测试', level: 'A2', words: [{ term: 'habit', phonetic: 'habit', meanings: ['n. 习惯'], example: 'Habit is powerful.', exampleTranslation: '习惯很有力量。' }], grammarSections: [], phrases: [], grammarQuestions: [], readingQuestions: [], reviewQuestions: [], knowledgeLabels: [], passage: 'x' }
} as const;