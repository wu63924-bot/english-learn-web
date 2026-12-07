/**
 * 核心语法大纲：本地维护、按阶段递进，不从 AI 现编。
 *
 * 用途：
 * 1. 没有学习路线时，按课号顺序给出语法点（不再由 coursePlan 硬编码十几课）；
 * 2. 生成学习路线时，把「还没学的大纲点」按顺序交给模型当语法清单，模型只负责主题与情境；
 * 3. 生成课程后把 knowledge label 与大纲对齐，便于判断哪些点已覆盖、哪些还缺。
 *
 * 维护约定：只在最需要的地方增删条目；已有条目的 id 不要改（历史课程与知识点按 label 对齐）。
 */

export type SyllabusCefr = 'A2' | 'B1' | 'B2';

export interface SyllabusPoint {
  /** 稳定 id，改动会让历史对齐失效 */
  id: string;
  /** 阶段 1-6，数字越大越靠后 */
  stage: number;
  cefr: SyllabusCefr;
  /** 规范中文名，同时用作知识点标签与生成提示 */
  label: string;
  /** 一句话教学重点，写进生成提示，避免模型自由发挥 */
  focus: string;
  /** 归一匹配用的别名或关键词（含常见英文说法） */
  aliases?: string[];
}

export const STAGE_NAMES: Record<number, string> = {
  1: '基础句法与动词',
  2: '时态与连接',
  3: '完成体与非谓语入门',
  4: '从句与非谓语进阶',
  5: '四级长难句与翻译',
  6: '综合复习与四级实战'
};

export const SYLLABUS: readonly SyllabusPoint[] = [
  // 阶段 1
  {
    id: 'noun-plural',
    stage: 1,
    cefr: 'A2',
    label: '名词单复数与可数不可数',
    focus: '规则复数、不规则复数、不可数名词不直接加 -s',
    aliases: ['名词复数', '可数名词', '不可数名词', 'plural']
  },
  {
    id: 'article',
    stage: 1,
    cefr: 'A2',
    label: '冠词 a/an/the 的基本选择',
    focus: '首次提到用 a/an，再次提到用 the，泛指复数与不可数不用冠词',
    aliases: ['冠词', 'a an the', 'article']
  },
  {
    id: 'pronoun',
    stage: 1,
    cefr: 'A2',
    label: '人称代词与物主代词',
    focus: '主格、宾格、形容词性物主代词各就各位',
    aliases: ['代词', '物主代词', 'pronoun']
  },
  {
    id: 'present-simple',
    stage: 1,
    cefr: 'A2',
    label: '一般现在时与第三人称单数',
    focus: '第三人称单数动词加 -s/-es；否定与疑问用 do/does 后回原形',
    aliases: ['一般现在时', '第三人称单数', 'present simple']
  },
  {
    id: 'frequency-adverb',
    stage: 1,
    cefr: 'A2',
    label: '频率副词的位置',
    focus: '实义动词前、be 动词后；句末位置是典型错误',
    aliases: ['频率副词', 'always usually never', 'frequency']
  },
  {
    id: 'past-simple-regular',
    stage: 1,
    cefr: 'A2',
    label: '一般过去时（规则动词）',
    focus: '-ed 的读音与拼写变化；否定与疑问用 did 后回原形',
    aliases: ['一般过去时规则动词', '规则动词过去式', 'past simple']
  },
  {
    id: 'past-simple-irregular',
    stage: 1,
    cefr: 'A2',
    label: '一般过去时（不规则动词）',
    focus: '高频不规则过去式（go/went, take/took, buy/bought…）与常见时间状语',
    aliases: ['不规则动词过去式', '不规则过去时']
  },
  {
    id: 'there-be',
    stage: 1,
    cefr: 'A2',
    label: 'there be 句型',
    focus: '就近一致、单复数选择、与 have 的区别',
    aliases: ['there be', '存在句']
  },
  {
    id: 'preposition-place',
    stage: 1,
    cefr: 'A2',
    label: '方位与时间介词',
    focus: 'in/on/at 的位置与时间用法，避免逐字直译',
    aliases: ['介词', '方位介词', '时间介词', 'preposition']
  },
  {
    id: 'comparison',
    stage: 1,
    cefr: 'A2',
    label: '比较级与最高级',
    focus: '-er/-est 与 more/most 的选择、than 与 the 的搭配、不规则形式',
    aliases: ['比较级', '最高级', 'comparison']
  },

  // 阶段 2
  {
    id: 'present-continuous',
    stage: 2,
    cefr: 'A2',
    label: '现在进行时',
    focus: 'be + doing 表示正在发生；与一般现在时的使用场景区分',
    aliases: ['现在进行时', 'present continuous']
  },
  {
    id: 'future-plan',
    stage: 2,
    cefr: 'A2',
    label: '将来表达：be going to 与 will',
    focus: '已计划用 be going to，临时决定用 will；主将从现出现在条件与时间从句',
    aliases: ['一般将来时', 'be going to', 'will', 'future']
  },
  {
    id: 'modal-basic',
    stage: 2,
    cefr: 'A2',
    label: '情态动词 can/could/may/must',
    focus: '情态动词后接动词原形，不随人称变化；推测与许可的语气差别',
    aliases: ['情态动词', 'modal verb', 'can must']
  },
  {
    id: 'imperative-suggestion',
    stage: 2,
    cefr: 'A2',
    label: '祈使句与提建议',
    focus: '祈使句以动词原形开头；Why not / You had better 的固定结构',
    aliases: ['祈使句', '提建议', 'imperative']
  },
  {
    id: 'quantifier',
    stage: 2,
    cefr: 'A2',
    label: 'some/any/much/many 与数量表达',
    focus: '可数不可数决定 much/many 与 a lot of 的选择',
    aliases: ['数量词', 'some any', 'much many', 'quantifier']
  },
  {
    id: 'coordination',
    stage: 2,
    cefr: 'A2',
    label: '并列句 and/but/or/so',
    focus: '两个完整句子用并列连词连接，不用逗号直接连',
    aliases: ['并列句', '并列连词', 'coordination']
  },
  {
    id: 'time-clause',
    stage: 2,
    cefr: 'B1',
    label: '时间状语从句 when/while/as soon as',
    focus: '主将从现；while 后多接进行时',
    aliases: ['时间状语从句', 'when while', 'time clause']
  },
  {
    id: 'condition-clause',
    stage: 2,
    cefr: 'B1',
    label: '条件状语从句 if 与主将从现',
    focus: 'if 从句用一般现在时，主句用将来时',
    aliases: ['条件状语从句', '主将从现', 'if 从句']
  },
  {
    id: 'past-continuous',
    stage: 2,
    cefr: 'B1',
    label: '过去进行时',
    focus: 'was/were + doing；与一般过去时搭配讲背景与打断',
    aliases: ['过去进行时', 'past continuous']
  },
  {
    id: 'stage-2-review',
    stage: 2,
    cefr: 'A2',
    label: '阶段复习：时态与连接',
    focus: '把一般现在时、过去时、进行时与并列/从句在同一篇短文里对比',
    aliases: ['阶段复习', '时态综合']
  },

  // 阶段 3
  {
    id: 'present-perfect',
    stage: 3,
    cefr: 'B1',
    label: '现在完成时 have/has + 过去分词',
    focus: '经历、结果、持续三类用法；与一般过去时的时间状语区分',
    aliases: ['现在完成时', 'present perfect', 'have done']
  },
  {
    id: 'present-perfect-continuous',
    stage: 3,
    cefr: 'B1',
    label: '现在完成进行时',
    focus: 'have/has been doing 强调持续与未结束',
    aliases: ['现在完成进行时', 'have been doing']
  },
  {
    id: 'past-perfect',
    stage: 3,
    cefr: 'B1',
    label: '过去完成时',
    focus: 'had done 表示过去的过去；与 before/after/by the time 搭配',
    aliases: ['过去完成时', 'past perfect', 'had done']
  },
  {
    id: 'passive-basic',
    stage: 3,
    cefr: 'B1',
    label: '被动语态（一般时态）',
    focus: 'be + 过去分词；动作承受者作主语时才用被动',
    aliases: ['被动语态', 'passive voice']
  },
  {
    id: 'passive-advanced',
    stage: 3,
    cefr: 'B1',
    label: '被动语态（完成时与情态动词）',
    focus: 'have been done、must be done；by 短语何时省略',
    aliases: ['被动语态进阶', '完成时被动']
  },
  {
    id: 'infinitive-object',
    stage: 3,
    cefr: 'B1',
    label: '动词不定式作宾语',
    focus: 'want/hope/decide/plan/learn + to do；否定形式 not to do',
    aliases: ['动词不定式', 'to do', 'infinitive']
  },
  {
    id: 'gerund-object',
    stage: 3,
    cefr: 'B1',
    label: '动名词作宾语',
    focus: 'enjoy/finish/keep/avoid/practise + doing；介词后接 doing',
    aliases: ['动名词', 'doing', 'gerund']
  },
  {
    id: 'to-do-vs-doing',
    stage: 3,
    cefr: 'B1',
    label: 'to do 与 doing 的差别',
    focus: 'remember/forget/stop/try 两类宾语的意义差别',
    aliases: ['to do 与 doing', '意义差别', 'stop doing']
  },
  {
    id: 'relative-basic',
    stage: 3,
    cefr: 'B1',
    label: '定语从句 who/which/that',
    focus: '先行词决定关系词；that 的可用与禁用场景',
    aliases: ['定语从句', '关系代词', 'relative clause', 'who which that']
  },
  {
    id: 'relative-adverb',
    stage: 3,
    cefr: 'B1',
    label: '定语从句 where/when/whose',
    focus: '关系副词在从句中作状语；whose 表示所属',
    aliases: ['关系副词', 'where when whose']
  },

  // 阶段 4
  {
    id: 'object-clause-basic',
    stage: 4,
    cefr: 'B1',
    label: '宾语从句 that/if/whether',
    focus: '连接词不可省略的情况；whether 与 if 的取舍',
    aliases: ['宾语从句', 'object clause', 'whether']
  },
  {
    id: 'object-clause-wh',
    stage: 4,
    cefr: 'B1',
    label: '宾语从句的语序',
    focus: '疑问词引导的从句用陈述语序',
    aliases: ['宾语从句语序', '陈述语序']
  },
  {
    id: 'adverbial-contrast',
    stage: 4,
    cefr: 'B1',
    label: '让步与原因状语从句',
    focus: 'although/because/since 不与 but 连用',
    aliases: ['状语从句', '让步从句', '原因从句', 'although because']
  },
  {
    id: 'purpose-result',
    stage: 4,
    cefr: 'B1',
    label: '目的与结果：so that 与 to do',
    focus: 'so that 后接完整句，to do 后接动词原形',
    aliases: ['目的状语', '结果状语', 'so that']
  },
  {
    id: 'participle-adverbial',
    stage: 4,
    cefr: 'B1',
    label: '非谓语作状语 doing/done',
    focus: '主动关系用 doing，被动关系用 done，逻辑主语与主句一致',
    aliases: ['非谓语作状语', '分词作状语', 'participle']
  },
  {
    id: 'participle-attributive',
    stage: 4,
    cefr: 'B1',
    label: '分词短语作定语',
    focus: 'a running man 与 a broken window 的主动被动差别',
    aliases: ['分词作定语', '现在分词', '过去分词']
  },
  {
    id: 'reported-speech',
    stage: 4,
    cefr: 'B1',
    label: '间接引语与时态后移',
    focus: '主句为过去时，从句时态相应后移；人称与时间状语同步调整',
    aliases: ['间接引语', '宾语从句时态', 'reported speech']
  },
  {
    id: 'subjunctive-wish',
    stage: 4,
    cefr: 'B2',
    label: '虚拟语气 wish 与 if I were',
    focus: '与现在、过去事实相反的结构；wish 后用过去时/过去完成时',
    aliases: ['虚拟语气', 'wish', 'subjunctive']
  },
  {
    id: 'cleft-sentence',
    stage: 4,
    cefr: 'B2',
    label: '强调句 It is … that',
    focus: '强调成分放在 It is 之后；与定语从句区分',
    aliases: ['强调句', 'cleft', 'it is that']
  },
  {
    id: 'inversion-basic',
    stage: 4,
    cefr: 'B2',
    label: '倒装基础 so/neither 与否定词提前',
    focus: 'so/neither 后接助动词与主语；否定词置句首部分倒装',
    aliases: ['倒装', 'inversion', 'neither']
  },

  // 阶段 5
  {
    id: 'long-sentence-skeleton',
    stage: 5,
    cefr: 'B2',
    label: '四级长难句：先抓主干再挂修饰',
    focus: '先找主谓宾，再把从句与非谓语当修饰处理',
    aliases: ['长难句', '主干', 'long sentence']
  },
  {
    id: 'reading-paraphrase',
    stage: 5,
    cefr: 'B2',
    label: '四级阅读同义替换',
    focus: '题干与原文的同义改写、否定与程度词的偷换',
    aliases: ['同义替换', 'paraphrase', '阅读同义替换']
  },
  {
    id: 'reading-main-idea',
    stage: 5,
    cefr: 'B2',
    label: '四级阅读主旨与细节定位',
    focus: '主旨看首末段与重复话题；细节靠题干关键词定位',
    aliases: ['阅读主旨', '细节题', 'main idea']
  },
  {
    id: 'translation-split',
    stage: 5,
    cefr: 'B2',
    label: '四级翻译：中文流水句拆分',
    focus: '先断意群再定主谓，一句中文拆成一句或两句英文',
    aliases: ['流水句', '中文长句拆分', 'translation split']
  },
  {
    id: 'translation-collocation',
    stage: 5,
    cefr: 'B2',
    label: '四级翻译：常见搭配与文化词',
    focus: '固定搭配优先于逐字直译；文化词用解释性译法',
    aliases: ['翻译搭配', '文化词翻译', 'collocation']
  },
  {
    id: 'correction-types',
    stage: 5,
    cefr: 'B2',
    label: '改错常见类型',
    focus: '单复数、时态、非谓语、主谓一致、搭配五类高频错点',
    aliases: ['改错', 'error correction']
  },
  {
    id: 'subject-clause',
    stage: 5,
    cefr: 'B2',
    label: '主语从句与 it 形式主语',
    focus: 'that 从句作主语时的形式主语 it',
    aliases: ['主语从句', '形式主语', 'subject clause']
  },
  {
    id: 'with-structure',
    stage: 5,
    cefr: 'B2',
    label: 'with 复合结构与独立主格',
    focus: 'with + 宾语 + 补足语表示伴随状态',
    aliases: ['with 复合结构', '独立主格']
  },
  {
    id: 'stage-5-review',
    stage: 5,
    cefr: 'B1',
    label: '阶段复习：从句与非谓语综合',
    focus: '同一篇文章里同时出现定语从句、状语从句与非谓语',
    aliases: ['阶段复习从句', '从句综合']
  },

  // 阶段 6
  {
    id: 'clause-comprehensive',
    stage: 6,
    cefr: 'B2',
    label: '从句综合辨析',
    focus: '名词性从句与定语从句的边界；连接词与关系词不混用',
    aliases: ['从句综合', '从句辨析']
  },
  {
    id: 'nonfinite-comprehensive',
    stage: 6,
    cefr: 'B2',
    label: '非谓语综合辨析',
    focus: 'to do / doing / done 在句中承担的成分',
    aliases: ['非谓语综合', '非谓语辨析']
  },
  {
    id: 'tense-voice-comprehensive',
    stage: 6,
    cefr: 'B2',
    label: '时态与语态综合',
    focus: '时态与主被动组合时的助动词链条',
    aliases: ['时态语态综合', '语态综合']
  },
  {
    id: 'cet4-trap',
    stage: 6,
    cefr: 'B2',
    label: '四级高频语法陷阱',
    focus: '主谓一致、平行结构、比较结构、修饰语位置',
    aliases: ['语法陷阱', '主谓一致', '平行结构']
  },
  {
    id: 'cet4-translation-practice',
    stage: 6,
    cefr: 'B2',
    label: '四级翻译实战：句式与衔接',
    focus: '短句合并、连接词选择、避免中式英语',
    aliases: ['翻译实战', '句式衔接']
  },
  {
    id: 'stage-6-review',
    stage: 6,
    cefr: 'B2',
    label: '阶段复习与查漏',
    focus: '按错题与薄弱知识点定向复习，不再引入新语法点',
    aliases: ['阶段复习', '查漏补缺']
  }
];

/** 大纲共 6 个阶段 */
export const SYLLABUS_STAGES: readonly number[] = [1, 2, 3, 4, 5, 6];