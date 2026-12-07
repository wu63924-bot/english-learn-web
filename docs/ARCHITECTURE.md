# 架构

状态：**与代码同步**。技术选型、数据模型、批改与 AI、PWA、备份、部署均已实现；每节的“已实现 / 实机待验收”标注为准确状态，未验证项见 `PROGRESS.md`。

## 1. 技术选型

与 FitFlow 一致，降低迁移成本：

| 层 | 选择 | 来源 |
| --- | --- | --- |
| 构建 | Vite 8 + TypeScript | FitFlow 已实证 |
| UI | React 19 + react-router 8 | FitFlow 已实证 |
| 存储 | Dexie 4 over IndexedDB | FitFlow 已实证 |
| PWA | vite-plugin-pwa 1.3（Workbox，提示更新） | FitFlow 已实证 |
| 后端代理 | Node 原生 `http`，独立进程，无框架 | FitFlow 已实证 |
| AI | DeepSeek OpenAI 兼容接口（`https://api.deepseek.com`，`deepseek-flash`） | 官方文档已核对，见 §5 |

不引入 UI 组件库、状态库、图表库。样式沿用 FitFlow 的单一 CSS + CSS 变量做法，移动优先、`max-width` 居中。

## 2. 目录（目标）

```
web/
  src/
    db/            Dexie 定义、版本迁移、幂等种子
    repositories/  按表拆分的读写函数
    services/      业务服务：批改、复习调度、备份、AI 调用、导入
    pages/         今日 / 复习 / 记录 / 设置 / 课程
    components/    AppShell、UI 基础组件、课程模块组件
    types/         领域类型
    utils/         日期、格式化、纯函数规则
  server/          AI 代理（课程生成、批改、问老师）
  docs/            验收记录
```

规则：页面不直接 import `db`；只有 `db/` 与 `repositories/` 接触 Dexie。

## 3. 数据模型（目标）

```
courses        id, dateKey, status, topic, source(ai|sample|import), createdAt
courseModules  id, courseId, kind(word|grammar|reading|review), order, status
answers        id, courseId, moduleId, itemId, value, savedAt, grade(obj|ai|none)
grades         id, answerId, correct, score, feedback, aiStatus
knowledge      id, label, stage, status(unseen|learning|needs_review|mastered)
reviews        id, knowledgeId, dueDate, reason, state(pending|done)
mistakes       id, knowledgeId, courseId, itemId, reason, createdAt
historyDays    id, dayNumber, topic, source, evidence(studied|listed_only), answerCount, confirmed
studyDays      dateKey(主键), seconds, coursesCompleted, firstActiveAt
aiUsage        id, dateKey, kind, model, tokensIn, tokensOut, status, costEstimate
pendingAi      id, courseId, moduleId, questionId, answer, status(pending|failed), createdAt
wordReviews    id, courseId, moduleId, wordId, term, status(known|fuzzy|unknown), retiredAt?, updatedAt
settings       id='app', aiBudget, appVersion, historyImportedAt, aiAccessToken, knowledgeUnifiedAt
```

版本管理沿用 FitFlow 的做法：`db.version(n).stores({...})`，破坏性结构变化时显式写 `upgrade()`；数据库名独立（例如 `EnglishLearnDB`），不与 FitFlow 共用。当前为 v4（新增单词反馈表）。

## 4. 状态与日期规则

- 课程状态：`not_started → in_progress → completed`。**课程不因跨天自动结束**（与 FitFlow 的 `expireWorkoutSessions` 相反，见 P0 报告）。
- 模块状态：`todo → draft → answered → graded`；开放题多一个 `awaiting_ai`。
- 学习日：以设备本地 `00:00` 为日界，`dateKey` 生成日期键。
- 学习天数：同一 `dateKey` 只记 1 天，且需满足“完成 ≥1 个模块”或“累计 ≥5 分钟”。
- 跨天时长：按本地日期分段归属，课程本身保持同一 `courseId`。

## 5. 批改与 AI

### 复习规则（已实现）

- 状态：未学习 → 学习中 ⇄ 需巩固 → 已掌握；单次对错不翻转状态。
- 需巩固：连续答错 2 次进入；连续答对 2 次回到学习中。
- 已掌握：学习中连续答对 3 次，且跨至少 3 个不同日期，才进入；连续答错 2 次才回落。
- 到期：优先看 `nextReviewDate`；只有没有排期的“需巩固”才立即到期。
- 间隔：1 → 3 → 7 天（学习中），已掌握 14 天；答错次日复习。
- 实现为纯函数 `src/services/reviewRules.ts`，多日行为由单元测试固定。
- 题目通过 `knowledgeIds` 关联知识点；知识点按规范化标签生成稳定 id（`kp-...`），历史导入、各课程与复习共用同一份记录，启动时合并旧课号 id。
- 客观题：本地比对，纯函数，`utils/` 内实现，可单测。
- 开放题：P1 显示“待批改”；P2 由代理批改，返回 `correct | partial | incorrect | uncertain`（`incorrect` 与 `uncertain` 分开：前者记错题，后者只显示“暂无法判断”）。判定标准按题型（改错 / 英译汉 / 汉译英）分别定义，见第 11 节。
- 代理接口（已实现，默认 mock）：`POST /api/course/generate`、`POST /api/grade`、`POST /api/tutor`、`POST /api/drill`、`GET /health`。
- 代理约束（已实现）：CORS 白名单（`ALLOWED_ORIGINS`，部署时必须加入实际站点来源）、个人访问口令（`AI_ACCESS_TOKEN`，请求带 `X-Access-Token`）、64KB 请求体上限、30s 超时、失败重试 1 次、每分钟限流、并发上限、结构化日志（不记录密钥与作答内容）、请求参数逐项限长。
- 密钥只在后端进程环境变量；前端仅持有公开 API 地址。
- 去重（已实现）：前端按请求键单飞合并；服务端按 `Idempotency-Key` 缓存 10 分钟；课程写入使用确定性 id `ai-<课号>`，重复保存返回已有课程。
- 预算（已实现，进程内）：每日请求数与 token 上限，超限返回 402；本地 `aiUsage` 表持久记录本机用量。进程重启后服务端计数清零。
- 真实模型（DeepSeek，已按官方文档核对）：
  - base URL `https://api.deepseek.com`，模型 `deepseek-flash`（旧名 `deepseek-v4-flash` 仍可用）。
  - `response_format: {"type":"json_object"}` 支持，但提示词必须含 `json` 字样，否则 400；本应用系统提示词已包含。
  - JSON 模式下不可解析的输出会被替换为空格，可能返回空 `content`；实现中对空内容自动重试一次。
  - `finish_reason=length` 视为失败并提示提高 `AI_MAX_OUTPUT_TOKENS`（默认 8000）。
  - 默认关闭思考模式（`thinking: {"type":"disabled"}`），省钱且降低延迟；思考模式会忽略 `temperature`。
  - 官方未提供严格 JSON Schema 保证，因此服务端逐字段校验仍是唯一准入。
  - 实测：嵌套 schema 下模型会漏闭合括号，已改为扁平 schema；JSON 解析失败重试一次。
  - 2026-12-07 实测：本地 `.env` 的真实密钥调用 `/api/course/generate` 与 `/api/grade` 均返回 `AI_AUTH_ERROR`（0 token 消耗），需要在控制台轮换密钥后重测；mock 链路与全量自动化测试不受影响。
  - 课程 JSON 输出较长，`AI_MAX_OUTPUT_TOKENS` 默认 8000；`finish_reason=length` 视为失败。

## 6. PWA（已实现，实机待验收）

- DB v4：新增 `pendingAi` 与 `wordReviews` 表；备份升到 v4，仍接受 v1–v3。
- precache：HTML、JS、CSS、PNG / SVG 图标、字体；**不缓存** API 响应。
- 更新策略：`registerType: 'prompt'`。新版本就绪时顶部显示“有新版本可用”，用户点击后才重载，避免页面打开期间被接管。
- 图标：`icon-192.png`、`icon-512.png`（含 maskable）；manifest 使用 PNG，兼容 iOS 主屏图标。
- 离线：应用外壳由 Service Worker 提供；课程与作答数据在 IndexedDB，可离线打开与作答。AI 批改在断网或超时时写入 `pendingAi`，启动或恢复联网时自动重试，设置页可手动“立即处理”。
- iOS Safari 存储可能被系统回收，因此提供手动导出备份与提醒文案。

## 7. 备份与恢复

沿用 FitFlow 已验证的结构：

1. 导出文件包含 `app` 标识、`version`、`exportedAt`、`data`。
2. 导入时逐字段校验，再校验主键唯一与引用完整。
3. 恢复在**单个读写事务**内清空并写入，失败整体回滚。
4. 恢复前自动导出当前数据为“恢复前备份”。
5. 版本升级路径在 `parseBackup` 内归一化旧版本；v4 新增单词反馈，v3 新增待批改队列，旧版本导入时补空表。

## 8. 部署（配置已实现，尚未上线）

沿用 FitFlow 的两段式部署，详细步骤见 `docs/DEPLOY.md`：

- 前端：GitHub Pages。`build:github` 使用 `GITHUB_PAGES_BASE`（默认 `/<仓库名>/`）生成子路径资源、`404.html` 与 `.nojekyll`；workflow 在推送 `main` 后自动发布，仓库变量名用 `PAGES_BASE`。
- 后端：阿里云 FC 3.0 Web Function。`build:api` 把 `server/` 编译到 `api-dist/server`，只含 JS 与零依赖 `package.json`；密钥通过 FC 环境变量注入。服务端代码变化时由 `.github/workflows/deploy-fc.yml` 自动更新代码。
- 连接：前端构建时从 `web/.env.github` 读取 `VITE_AI_API_URL`，写入 FC HTTPS 地址；代理 `ALLOWED_ORIGINS` 加入 Pages 来源。
- 限制：代理没有账号鉴权，公网使用需要额外的访问控制。

## 9. 已知风险

| 风险 | 影响 | 处理 |
| --- | --- | --- |
| iOS 存储回收 | 数据丢失 | 备份为必需功能 + 备份提醒 |
| AI 结构化输出不稳定 | 课程缺字段 | 服务端严格校验，失败不落库 |
| 课程包含错误内容 | 学错 | 示例课程人工核对；真实课程可标注、可修正 |
| 跨天课程与时长口径 | 统计错误 | 固定“开始日归属 + 分日时长”规则并有测试 |
| 单文件 CSS 膨胀 | 维护成本 | 首版沿用，超过约 1500 行再拆分 |

## 10. 数据一致性与事务边界（2026-12-07）

外部审查指出多处“读改写分散、跨表写入不成事务”的问题，第一批修复后确立以下边界，后续改动需遵守：

- **一次用户可见的业务操作 = 一个 Dexie 事务。** 跨表写入不再由组件串起多次独立提交。
- **仓储层的组合函数**（不在组件里）：
  - `updateSettings(mutator)`：设置单例（`id='app'`）的唯一写入口。事务内读最新行 → 由 mutator 合并 → 写回；口令、自动朗读、单词会话、模块位置、学习计划、错题计划都走它。允许在已有事务内调用（Dexie 子事务，表范围必须 ⊆ 外层）。
  - `rateWordStep()` / `undoWordStep()`：单词评级与回退。`db.transaction('rw', [db.wordReviews, db.settings])` 内读前态 → 计算会话（复用 `services/wordSession.ts` 纯函数）→ 写单词记录 → 写会话队列。`SessionUndo.review` 是点击前一刻的真实记录，`SessionUndo.term` 记录词形供回退定位。
  - `completeModuleFlow()`：模块完成。`db.transaction('rw', [db.courseModules, db.courses, db.settings, db.studyDays])` 内依次写模块状态、学习日计数、课程完成、学习路线回写；`completeCourse()` 返回“本次是否真的完成”，用于防止重复计数；是否已 graded 以数据库记录为准。
  - `restoreBackup()`：清库、写入 13 张表与单词记录迁移在同一个事务内完成。
  - `services/aiQueue.ts` 的离线批改提交段：`saveAiGrade` + `recordKnowledgeAttempt` + 清理队列同一事务，网络请求始终在事务外。
- **设置写入的调用方**：`settingsRepository` 的所有 setter、`saveModulePosition()`、`savePlan()`、`getOrCreateDrillPlan()`、`pinCourse()`。需要读其它表才能算出结果的操作，先在事务外算好，再在 mutator 里确认没有被并发改过（见 `getOrCreateDrillPlan`）。
- **复习一轮结束**：`ReviewPage.finishWordSession()` 清掉当天的 `review:<dateKey>` 会话，下一轮从头开始；刷新不清，完成页与回退仍保留。
- **备份放宽的一处**：`parseBackup` 对进行中的单词会话采用「校验不过就丢弃」，因为会话只是当日调度状态；其余嵌套字段仍按严格校验拒绝。
- **纯函数保持纯**：`wordSession.ts`、`wordReviewRules.ts`、`reviewRules.ts`、`utils/*` 不碰数据库，规则可单测。
- **禁止**：事务回调内 await 网络请求或计时器（Dexie 事务会失活）；用组件 state 判定“是否需要写入”。
- **兼容性**：第一批修复不改 DB schema（仍为 v5）、不改备份版本（仍为 5），存量数据与 v1–v5 备份无需迁移。

## 11. 教学口径与生成/批改机制（2026-12-07，第二批）

- **单一来源**：`web/server/teachingSpec.ts` 同时定义「强制要求（可校验）」与「弹性要求（只写提示词）」。`prompts.ts` 用 `renderCourseRules()` 生成硬性段落，`schema.ts` 的 `normalizeCourse()` 调 `validateCourseDraft()`。`server/teachingSpec.test.ts` 断言每条强制规则都出现在提示词里且有对应 `check`，防止两边再次漂移。
- **强制 vs 弹性**：强制＝可客观判断（单词 term 去重、音标 `/…/`、释义词性前缀、例句含目标词、复习题 3 改错 + 3 汉译英、语法 2 段含 rule/pattern/trap、知识点 3-5 条、题目数量）；弹性＝数量目标与篇幅（词数目标 20、下限 10；phrases 约 5；passage 120-180 词）。校验只守下限，避免为凑数反复重试。
- **语法大纲**：`src/data/grammarSyllabus.ts`（6 阶段、按难度排序、中文 label + 一句教学重点 + 匹配别名）是课程顺序的来源，`src/services/syllabus.ts` 提供匹配与对齐纯函数。三条路径：有学习路线时 `planMessages` 收到待学有序清单，模型只设计主题、`grammar` 原样照抄；`planRepository.createPlan/appendPlanUnits` 入库前 `alignPlanUnits()` 纠偏（能匹配就换成大纲规范名，匹配不上才补下一个待学点，清单用完保留原值，不重试）；没有路线时 `coursePreset(number)` 直接取大纲条目。
- **词汇新/复习分工**：`src/services/vocabSelection.ts` 从 `wordReviews` 取「模糊或不认识且到期」的词（≤5）作 `reviewTerms`、取「已认识 / 已退休」的词（≤200）作 `excludeTerms`。提示词要求复习词进 words；`normalizeCourse()` 对 `excludeTerms` 做**确定性剔除**（已掌握的词直接移除，剩余不到 10 个才拒绝整节课），而不是让整节课失败重试。
- **批改分型**：`GradeRequest.variant`（`correct` / `en-zh` / `zh-en`）+ `focus`（题目要求或考查点）。客户端 `deriveGradeVariant()` 从题目推导，旧课程与旧离线队列没有 variant 时同样按题干兜底。`GRADE_RUBRIC` 为三类题型各写四档判据，分界是「能否指出具体错误」与「语义是否等价」。`incorrect` 已加入 `schema.normalizeGrade`、`aiClient` 白名单与 `domain.GradeStatus`，这三处必须同步修改。
- **状态处置**：`correct` → 知识点答对、清错题；`partial` / `incorrect` → 知识点答错 + 写入 `mistakes`（reason 区分）；`uncertain` → 不推进知识点、不记错题，可改答案后重批。`saveAiGrade()` 仍是唯一写入口，在线批改与离线重试共用。
- **难度自适应**：`src/services/adaptation.ts` 纯函数（样本 <10 不动；正确率 ≥0.8 上调一档、<0.5 下调一档，A1–C1 clamp；每 5 课安排阶段复习），数据由 `src/repositories/performanceRepository.ts` 读 `grades`（`uncertain` 不计入分母）。结果以 `level` 与 `difficultyHint` 注入提示，不改生成接口语义，也不落数据库。
- **质量评估集**：`src/data/qualityFixtures.ts`（单词质量样本、三类题型批改样本与替代表达、合格/不合格课程样本），断言分三层：结构（`normalizeCourse` / `normalizeGrade`）、内容正确性（音标、词性、例句、题型配比、大纲匹配）、教学适切性（四档 rubric 齐全、替代表达、阶段复习提示）。真实模型的教学效果仍需人工看样本，不用测试冒充。
- **幂等键**：课程生成键并入 `focus` / `level` 哈希，避免自适应难度或复习课变化后命中旧缓存；批改键并入 `variant`。离线队列主键仍是 `courseId:moduleId:questionId`，与幂等键无关。
- **兼容性**：不改 DB schema（v5）、不改备份版本（5）。新增字段全部可选（`PendingAiGrade.variant/focus`、`PlanRequest.syllabus`、`GenerateCourseRequest.reviewTerms/excludeTerms`），旧备份、旧课程、旧队列照旧可用；旧课程无 variant 时按题干推导批改类型。

## 12. 服务端加固与同步一致性（2026-12-07，第三批）

- **幂等缓存隔离**：缓存键从「客户端 key」改为「接口 + key」（`path\u0000key`），同一 key 落到不同接口不会拿到别接口的结果；同接口同 key 的合法重试仍命中缓存。条目上限 200 条，写入前先清过期项，仍占满才整体清空（单人使用下宁可少一次缓存，也不让长驻进程内存无限增长）。
- **同步写入的乐观并发**：`POST /api/sync` 支持请求头 `X-Expected-Updated-At`。带上它时，服务端比较云端当前版本，不一致返回 409 `SYNC_CONFLICT`；不带视为「用户确认覆盖」，兼容旧客户端。客户端「上传本机」先 `GET` 取版本再上传，只有「云端还没有快照」（404 / `SYNC_EMPTY`）才当空仓直写，**读取失败一律中止**，不会静默降级成覆盖。
- **冲突后的处理**：设置页提示「云端快照已被其他设备更新」，引导先「从云端恢复」核对；用户确认要继续覆盖时再点一次上传（前端 `syncForce` 状态放行）。切换同步口令或执行云端恢复都会清掉该状态，避免残留导致误覆盖。
- **同步限流**：`/api/sync` 与 AI 接口共用同一限流器（键前缀 `sync:`），防止拿到口令后的大量上传。
- **存储层时间源统一**：`SyncStore.write()` 返回的 `updatedAt` 与 `read()` 使用同一来源（文件 `mtime` / OSS `last-modified`），避免写入返回值与后续读取不一致。
- **已知限制**：`read` 与 `write` 之间仍有极小 TOCTOU 窗口，两台设备同时上传时后写仍可能胜出；单人单设备场景接受，多设备同时写入时应先各自恢复核对。
- **兼容性**：不改 DB schema（v5）与备份版本（5）；同步快照结构未变，旧备份仍可上传与恢复。
