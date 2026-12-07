import type { DrillRequest, GenerateCourseRequest, GradeRequest, PlanRequest, TutorRequest } from './provider.ts';
import {
  GRADE_RUBRIC,
  GRADE_VARIANT_LABELS,
  gradeRubricLines,
  renderCourseRules,
  type GradeVariant
} from './teachingSpec.ts';

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

const SYSTEM = '你是严谨的英语教学助手，服务对象是中文母语的成人学习者。只输出 JSON 对象，不要 Markdown 代码块，不要解释文字。';

const COURSE_SCHEMA = `{
  "title": "英文课程标题，3-60 字符",
  "topic": "课程主题，中文，不超过 40 字",
  "goal": "本节课学习目标，中文，一句话，不超过 80 字",
  "level": "CEFR 等级，如 A2、B1",
  "words": [
    { "term": "英文单词或短语", "phonetic": "国际音标，含斜杠", "meanings": ["词性与中文释义"], "example": "英文例句", "exampleTranslation": "中文译文", "examplePhrases": [{ "phrase": "例句里的常用搭配", "meaning": "中文释义" }] }
  ],
  "phrases": [{ "phrase": "enjoy reading", "meaning": "喜欢阅读" }],
  "grammarSections": [{
    "title": "要点标题，≤12 字",
    "rule": "一句话规则，≤24 字，直接说该怎么做",
    "pattern": "结构公式，如「主语 + have/has + 过去分词」",
    "signal": "判断信号词，如「since / for / already」；没有就省略",
    "trap": { "wrong": "典型错句", "right": "改正后的句子", "note": "一句中文说明错在哪，≤20 字" },
    "body": "中文补充讲解 2-4 句、60-140 字：说明为什么、例外或易混点；正文里的英文例句后面用括号给中文",
    "examples": [{ "en": "I enjoy reading.", "zh": "我喜欢阅读。" }]
  }],
  "grammarQuestions": [{ "kind": "choice", "prompt": "题干", "options": ["选项A","选项B","选项C","选项D"], "answerIndex": 0, "explanation": "中文解析，点明考的是哪条规则", "section": 0, "knowledge": 0 }],
  "passage": "英文短文，120-180 词",
  "passageTranslation": "中文译文",
  "passageGlossary": [
    { "term": "短文中未出现在 words 里的单词或短语", "phonetic": "/音标/", "meaning": "中文释义" }
  ],
  "readingQuestions": [
    { "kind": "choice", "prompt": "英文题干", "options": ["A","B","C","D"], "answerIndex": 0, "explanation": "中文解析", "knowledge": 1 }
  ],
  "knowledgeLabels": ["本节知识点，中文短句"],
  "reviewQuestions": [
    { "kind": "translate", "variant": "correct", "prompt": "改正这个句子：She wants to studying English.", "instruction": "改写为正确的英文句子：考查 want 后接 to do", "reference": "She wants to study English.", "explanation": "want 后接 to do", "knowledge": 0 },
    { "kind": "translate", "prompt": "把这句话译成中文：……", "instruction": "注意 decided 是过去式，wants 是一般现在时", "reference": "参考译文", "keyPoints": ["要点1"], "knowledge": 1 }
  ]
}`;

export function courseMessages(request: GenerateCourseRequest): ChatMessage[] {
  const review = request.reviewTerms?.length
    ? `本课要从这些「必须复习的词」里取前几个放进 words（给完整音标、词性与例句），再把剩余名额留给新词：${request.reviewTerms.join('、')}。`
    : '';
  const exclude = request.excludeTerms?.length
    ? `这些词学生已经掌握，不要再当作本课新词：${request.excludeTerms.slice(0, 60).join('、')}。`
    : '';
  const lines = [
    `请设计第 ${request.number} 节英语课，主题：${request.topic}。`,
    request.level ? `难度：${request.level}。` : '难度：A2-B1。',
    request.goal ? `学习目标：${request.goal}。` : '',
    request.focus ? `需要侧重：${request.focus}。` : '',
    review,
    exclude,
    '',
    ...renderCourseRules(),
    '',
    '格式要求：',
    '- 不要输出 id 字段，服务器会统一生成；',
    '- 所有字段扁平放在顶层，不要额外嵌套对象；',
    '- 必须输出完整且可解析的 JSON：每个 { 和 [ 都要有对应的 } 和 ]，不要在末尾截断；',
    '- 改错题用 {"kind":"translate","variant":"correct","prompt":"改正这个句子：<错误句>","instruction":"改写为正确的英文句子：考查 <语法点>","reference":"<正确句>","explanation":"<错因>","knowledge":n}；',
    '- 英译汉/汉译英用 {"kind":"translate","prompt":"把这句话译成中文：<英文句>" 或 "把这句话译成英文：<中文句>","instruction":"<要求或注意点>","reference":"<参考译文>","keyPoints":["要点"],"knowledge":n}；',
    '- 每道开放题都要带 instruction（不超过 80 字）：改错题写清考查的规则，汉译英写「要求：使用 …」且不要给出英文单词提示；',
    '- 每道题带 "knowledge"：它是 knowledgeLabels 的下标（0 开始）；单选题还要带 answerIndex（正确选项下标 0-3）与 section（grammarSections 下标）；',
    '',
    '输出 JSON 结构：',
    COURSE_SCHEMA
  ];
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: lines.filter(Boolean).join('\n') }
  ];
}

export function gradeMessages(request: GradeRequest): ChatMessage[] {
  const variant: GradeVariant = request.variant ?? 'en-zh';
  const rubric = GRADE_RUBRIC[variant];
  const points = request.keyPoints?.length ? `\n参考要点：${request.keyPoints.join('；')}` : '';
  const focus = request.focus ? `\n本题要求或考查点：${request.focus}` : '';
  return [
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content: [
        `请批改一道${GRADE_VARIANT_LABELS[variant]}的答案。${rubric.intro}`,
        `题目：${request.prompt}`,
        `参考译文：${request.reference}${points}${focus}`,
        `学生答案：${request.answer}`,
        '',
        '判定标准（只能选一个）：',
        ...gradeRubricLines(variant),
        '',
        '通用要求：',
        '- 允许语义等价的替代表达，不要因为用词与参考不同就判错；',
        '- 忽略大小写、标点与拼写小错，但要在反馈里点出来；',
        '- 参考要点用来判断覆盖情况，不是逐条硬匹配；',
        '- feedback 用中文：先给结论，再指出最关键的一处问题或亮点，不超过 120 字。',
        '只输出 JSON：{"status":"correct|partial|incorrect|uncertain","feedback":"中文说明，不超过 120 字"}'
      ].join('\n')
    }
  ];
}

const PLAN_SCHEMA = `{
  "units": [
    {
      "topic": "课程主题，中文，≤40 字",
      "grammar": "本节语法点，中文短句",
      "vocabulary": "词汇方向，中文",
      "goal": "学习目标，一句话",
      "level": "CEFR 等级，如 A2、B1、B2"
    }
  ]
}`;

const LEVEL_LABELS: Record<PlanRequest['startLevel'], string> = {
  junior: '初中',
  senior: '高中',
  cet4: '四级',
  cet6: '六级'
};

export function planMessages(request: PlanRequest): ChatMessage[] {
  const syllabus = request.syllabus ?? [];
  const lines = [
    `请为一名英语学习者规划 ${request.count} 节课，从第 ${request.startNumber} 课开始。`,
    `当前等级：${LEVEL_LABELS[request.startLevel]}；目标等级：${LEVEL_LABELS[request.targetLevel]}。`,
    request.learned.length ? `已经学过的主题（不要重复）：${request.learned.slice(0, 40).join('；')}。` : '',
    '',
    '要求：',
    `- 恰好 ${request.count} 节课，按难度递进，覆盖从当前等级到目标等级的核心语法与词汇；`,
    '- 每节课只聚焦一个语法点，主题具体、一节课内能学完；',
    '- 主题和语法点不要与已学内容重复；',
    '- level 用 CEFR 表示，随进度从当前等级逐步升到目标等级；',
    '- 只输出 JSON 对象，不要 Markdown 代码块，不要解释文字。',
    syllabus.length
      ? `- 语法点顺序已由本地大纲定好，请按顺序使用：第 1 课用「${syllabus[0]}」，第 2 课用第 2 个，依次往下；grammar 字段原样照抄清单里的名称，不要自己另挑语法点。主题与情境由你设计，但要能自然承载该语法点。`
      : '',
    syllabus.length ? `待学语法清单：${syllabus.join('；')}。` : '',
    '',
    '输出结构：',
    PLAN_SCHEMA
  ];
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: lines.filter(Boolean).join('\n') }
  ];
}

export function tutorMessages(request: TutorRequest): ChatMessage[] {
  const context = request.context ? `\n当前课程内容：${request.context}` : '';
  return [
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content: [
        `学生的问题：${request.question}${context}`,
        '',
        '用中文简明回答，控制在 200 字以内。围绕本课内容解释；不确定时直接说不确定，不要编造教材内容。',
        '只输出 JSON：{"answer":"回答内容"}'
      ].join('\n')
    }
  ];
}

export function drillMessages(request: DrillRequest): ChatMessage[] {
  const context = request.context ? `\n参考本课内容：${request.context}` : '';
  return [
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content: [
        `请针对知识点「${request.label}」出一道英语单选题。${context}`,
        '',
        '要求：',
        '- 4 个选项，只有一个明确正确答案，干扰项要合理；',
        '- 题干简短，难度 A2–B1，不考本知识点以外的内容；',
        '- 解析用中文说明原因；',
        '- 只输出 JSON：{"prompt":"题干","options":["A","B","C","D"],"answerIndex":0,"explanation":"中文解析"}'
      ].join('\n')
    }
  ];
}
