import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Card, PageHeader } from '../components/UI';
import { backupCounts, createBackup, parseBackup, restoreBackup } from '../services/backupService';
import { generateCourse, getAiHealth, aiBaseUrl, AiError, type AiHealth } from '../services/aiClient';
import { saveGeneratedCourse, nextCourseNumber } from '../services/courseImport';
import { nextCourseInput, ensurePlanBatch, nextPlanStartNumber, courseFocus, planSyllabusLabels } from '../services/nextCourse';
import {
  appendPlanUnits,
  createPlan,
  getLearningPlan,
  LEVEL_LABELS,
  markUnitGenerated,
  markUnitSkipped,
  planReplacement,
  reconcilePlanStatus,
  removePlanUnit,
  setPlanCurrent,
  updateUnitTopic
} from '../repositories/planRepository';
import { pinCourse } from '../repositories/courseRepository';
import { deleteCourseRecord } from '../repositories/recordRepository';
import type { LearningPlan, LevelKey, PlanUnit } from '../types/domain';
import { generatePlan } from '../services/aiClient';
import { getTodayUsage } from '../repositories/aiUsageRepository';
import type { AiUsageSummary } from '../repositories/aiUsageRepository';
import { listWeakLabels } from '../repositories/knowledgeRepository';
import { courseVocabularyPlan } from '../repositories/wordReviewRepository';
import { failedGradeCount, listPendingGrades, pendingGradeCount, processPendingGrades } from '../services/aiQueue';
import { getAiAccessToken, getSyncToken, setAiAccessToken, setSyncToken } from '../repositories/settingsRepository';
import { downloadSnapshot, SyncError, uploadSnapshot } from '../services/syncClient';
import { resetAllData } from '../services/resetService';
import {
  applyHistoryImport,
  getHistorySummary,
  HISTORY_WEAK_POINTS,
  parseHistoryImport,
  previewHistoryImport,
  type HistoryImportFile,
  type HistoryPreview
} from '../services/historyImport';
import type { BackupFile } from '../types/domain';
import { todayKey } from '../utils/date';
import { downloadJson } from '../utils/download';

export function SettingsPage() {
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [busy, setBusy] = useState(false);

  const [health, setHealth] = useState<AiHealth | null>(null);
  const [usage, setUsage] = useState<AiUsageSummary>({ requests: 0, tokens: 0 });
  const [nextNumber, setNextNumber] = useState<number | null>(null);
  const [nextTopic, setNextTopic] = useState('');
  const [nextLevel, setNextLevel] = useState('');
  const [generating, setGenerating] = useState(false);
  const [generatedId, setGeneratedId] = useState<string | null>(null);
  const [aiMessage, setAiMessage] = useState('');
  const [aiError, setAiError] = useState('');

  const historyInput = useRef<HTMLInputElement>(null);
  const [historyData, setHistoryData] = useState<HistoryImportFile | null>(null);
  const [historyPreview, setHistoryPreview] = useState<HistoryPreview | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [historyStatus, setHistoryStatus] = useState('');
  const [importing, setImporting] = useState(false);
  const [historySummary, setHistorySummary] = useState<{ days: number; studiedDays: number; importedAt?: number } | null>(null);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [bridgeError, setBridgeError] = useState('');
  const [historyText, setHistoryText] = useState('');
  const [weakLabels, setWeakLabels] = useState<string[]>([]);
  const [pendingGrades, setPendingGrades] = useState(0);
  const [failedGrades, setFailedGrades] = useState(0);
  const [lastFailedGrade, setLastFailedGrade] = useState<{ error?: string } | null>(null);
  const [resetting, setResetting] = useState(false);
  const [accessToken, setAccessToken] = useState('');
  const [tokenStatus, setTokenStatus] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const [plan, setPlan] = useState<LearningPlan | null>(null);
  const [startLevel, setStartLevel] = useState<LevelKey>('senior');
  const [targetLevel, setTargetLevel] = useState<LevelKey>('cet4');
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState('');
  const [editingUnit, setEditingUnit] = useState<{ number: number; topic: string } | null>(null);
  const [planMessage, setPlanMessage] = useState('');
  const [syncToken, setSyncTokenState] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncStatus, setSyncStatus] = useState('');
  const [syncError, setSyncError] = useState('');
  const [syncForce, setSyncForce] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([getAiHealth(), getTodayUsage(), nextCourseInput(), getHistorySummary(), listWeakLabels(), getAiAccessToken(), reconcilePlanStatus(), failedGradeCount(), listPendingGrades(), getSyncToken()]).then(([healthResult, usageResult, next, historyResult, weak, token, savedPlan, failed, queued, sync]) => {
      if (!active) return;
      setHealth(healthResult);
      setUsage(usageResult);
      setNextNumber(next.number);
      setNextTopic(next.topic);
      setNextLevel(next.level);
      setHistorySummary(historyResult);
      setWeakLabels(weak);
      setPendingGrades(queued.filter(item => item.status === 'pending').length);
      setFailedGrades(failed);
      setLastFailedGrade(queued.filter(item => item.status === 'failed')
        .sort((a, b) => (b.failedAt ?? 0) - (a.failedAt ?? 0))[0] ?? null);
      setAccessToken(token);
      setSyncTokenState(sync);
      if (savedPlan) {
        setPlan(savedPlan);
        setStartLevel(savedPlan.startLevel);
        setTargetLevel(savedPlan.targetLevel);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleExport() {
    setError('');
    setBusy(true);
    try {
      const backup = await createBackup();
      downloadJson(`english-learning-backup-${todayKey()}.json`, backup);
      setStatus('备份已导出到下载文件夹。');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '导出失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSyncToken() {
    await setSyncToken(syncToken);
    // 换过口令就不再沿用上一轮的「确认覆盖」状态
    setSyncForce(false);
    setSyncStatus(syncToken.trim() ? '同步口令已保存在本机。' : '已清除同步口令。');
  }

  async function handleUploadSnapshot() {
    if (syncBusy) return;
    const token = syncToken.trim();
    if (!token) {
      setSyncError('先填写并保存同步口令。');
      return;
    }
    setSyncBusy(true);
    setSyncError('');
    setSyncStatus('');
    try {
      // 乐观并发：先读云端版本再上传，避免把另一台设备刚写入的快照覆盖掉。
      // 只有「云端还没有快照」才算空仓直写；读取失败要中止，不能悄悄降级成强制覆盖。
      let expected: string | null = null;
      if (!syncForce) {
        try {
          expected = (await downloadSnapshot(token)).updatedAt;
        } catch (reason) {
          const empty = reason instanceof SyncError && (reason.code === 'SYNC_EMPTY' || reason.status === 404);
          if (!empty) throw reason;
        }
      }
      const backup = await createBackup();
      const result = await uploadSnapshot(JSON.stringify(backup), token, { expectedUpdatedAt: expected });
      setSyncForce(false);
      setSyncStatus(`已上传本机快照（${Math.round(result.bytes / 1024)} KB）。另一台设备可以在这里恢复。`);
    } catch (reason) {
      if (reason instanceof SyncError && reason.code === 'SYNC_CONFLICT') {
        setSyncForce(true);
        setSyncError('云端快照已被其他设备更新。先用「从云端恢复」核对；确认要用本机覆盖时，再点一次「上传本机」。');
        return;
      }
      setSyncError(reason instanceof Error ? reason.message : '上传失败');
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleDownloadSnapshot() {
    if (syncBusy) return;
    if (!syncToken.trim()) {
      setSyncError('先填写并保存同步口令。');
      return;
    }
    setSyncBusy(true);
    // 恢复会改写本机数据，之前挂着的「确认覆盖」状态作废
    setSyncForce(false);
    setSyncError('');
    setSyncStatus('');
    try {
      const cloud = await downloadSnapshot(syncToken.trim());
      const parsed = parseBackup(cloud.text);
      const counts = backupCounts(parsed);
      const when = new Date(cloud.updatedAt);
      const stamp = Number.isNaN(when.getTime()) ? cloud.updatedAt : when.toLocaleString('zh-CN');
      const confirmed = window.confirm(
        `云端快照：${stamp}\n${counts.courses} 节课程 · ${counts.answers} 条作答 · ${counts.mistakes} 条错题\n\n恢复会覆盖本机全部数据。确认前会自动下载一份本机备份。继续？`
      );
      if (!confirmed) {
        setSyncStatus('已取消恢复，本机数据未改变。');
        return;
      }
      const local = await createBackup();
      downloadJson(`english-learning-before-sync-${todayKey()}.json`, local);
      await restoreBackup(parsed);
      setSyncStatus('已从云端恢复，正在重新加载…');
      window.setTimeout(() => window.location.reload(), 700);
    } catch (reason) {
      setSyncError(reason instanceof Error ? reason.message : '恢复失败');
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleResetAll() {
    if (resetting) return;
    const confirmed = window.confirm('将删除全部课程、作答、批改、错题、复习、学习统计和历史导入，回到首次打开状态。\n\n确认前会先自动下载一份当前数据备份。确定继续？');
    if (!confirmed) return;
    setResetting(true);
    setError('');
    setStatus('');
    try {
      const backup = await createBackup();
      downloadJson(`english-learning-before-reset-${todayKey()}.json`, backup);
      await resetAllData();
      setStatus('已清空，正在重新加载…');
      window.setTimeout(() => window.location.reload(), 700);
    } catch (reason) {
      setError(`清空失败：${reason instanceof Error ? reason.message : '未知错误'}`);
      setResetting(false);
    }
  }

  async function handleSaveToken() {
    if (savingToken) return;
    setSavingToken(true);
    setTokenStatus('');
    try {
      await setAiAccessToken(accessToken);
      setAccessToken(accessToken.trim());
      setTokenStatus(accessToken.trim() ? '访问口令已保存。' : '访问口令已清除。');
    } catch (reason) {
      setTokenStatus(reason instanceof Error ? `保存失败：${reason.message}` : '保存失败');
    } finally {
      setSavingToken(false);
    }
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError('');
    setStatus('');
    setPending(null);
    try {
      const backup = parseBackup(await file.text());
      setPending(backup);
      setStatus('文件校验通过，确认后才会替换本机数据。');
    } catch (reason) {
      setError(`导入失败：${reason instanceof Error ? reason.message : '文件无法识别'}`);
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function confirmRestore() {
    if (!pending || busy) return;
    setBusy(true);
    setError('');
    try {
      const current = await createBackup();
      downloadJson(`english-learning-pre-restore-${todayKey()}.json`, current);
      await restoreBackup(pending);
      setStatus('恢复完成，正在重新加载…');
      window.setTimeout(() => window.location.reload(), 700);
    } catch (reason) {
      setError(`恢复失败，本机数据未改变：${reason instanceof Error ? reason.message : '未知错误'}`);
      setBusy(false);
    }
  }

  async function handleCreatePlan() {
    if (planBusy) return;
    setPlanBusy(true);
    setPlanError('');
    try {
      const startNumber = await nextPlanStartNumber();
      const learned = (plan?.units ?? [])
        .filter(unit => unit.status === 'done')
        .map(unit => `${unit.topic}（${unit.grammar}）`);
      const units = await generatePlan({ startNumber, startLevel, targetLevel, learned, syllabus: planSyllabusLabels(plan ?? undefined) });
      const created = await createPlan({ startLevel, targetLevel, startNumber, units });
      setPlan(created);
      await refreshNext();
    } catch (reason) {
      setPlanError(reason instanceof AiError ? reason.message : reason instanceof Error ? reason.message : '路线生成失败');
    } finally {
      setPlanBusy(false);
    }
  }

  async function handleAppendPlan() {
    if (!plan || planBusy) return;
    setPlanBusy(true);
    setPlanError('');
    try {
      const startNumber = await nextPlanStartNumber();
      const learned = plan.units.map(unit => `${unit.topic}（${unit.grammar}）`);
      const units = await generatePlan({
        startNumber,
        startLevel: plan.startLevel,
        targetLevel: plan.targetLevel,
        learned,
        syllabus: planSyllabusLabels(plan)
      });
      setPlan(await appendPlanUnits(plan, startNumber, units));
    } catch (reason) {
      setPlanError(reason instanceof AiError ? reason.message : reason instanceof Error ? reason.message : '续规划失败');
    } finally {
      setPlanBusy(false);
    }
  }

  async function handleReplan() {
    if (planBusy) return;
    setPlanBusy(true);
    setPlanError('');
    try {
      // Keep the finished units untouched until the new route is valid. A failed
      // request must not leave the learner without the existing pending plan.
      const current = await getLearningPlan() ?? plan ?? undefined;
      const { keep, startNumber } = planReplacement(current, await nextCourseNumber());
      const learned = keep.map(unit => `${unit.topic}（${unit.grammar}）`);
      const units = await generatePlan({ startNumber, startLevel, targetLevel, learned, syllabus: planSyllabusLabels(current) });
      const created = await createPlan({
        startLevel,
        targetLevel,
        startNumber,
        units,
        keep
      });
      setPlan(created);
      await refreshNext();
    } catch (reason) {
      setPlanError(reason instanceof AiError ? reason.message : reason instanceof Error ? reason.message : '重新规划失败');
    } finally {
      setPlanBusy(false);
    }
  }

  async function handleSkipUnit(number: number) {
    await markUnitSkipped(number);
    setPlan(await getLearningPlan() ?? null);
    await refreshNext();
  }

  async function handleSaveTopic() {
    if (!editingUnit) return;
    await updateUnitTopic(editingUnit.number, editingUnit.topic);
    setEditingUnit(null);
    setPlan(await getLearningPlan() ?? null);
    await refreshNext();
  }

  async function handlePinUnit(unit: PlanUnit) {
    setPlanMessage('');
    if (unit.courseId) {
      await pinCourse(unit.courseId);
      setPlanMessage(`已把第 ${unit.number} 课设为当前课程`);
    } else {
      const ok = await setPlanCurrent(unit.number);
      if (!ok) {
        setPlanMessage('这节课已经不能作为下一课，换一节试试。');
        return;
      }
      setPlanMessage(`下一课已切换到第 ${unit.number} 课`);
      await refreshNext();
    }
    setPlan(await getLearningPlan() ?? null);
  }

  async function handleRemoveUnit(unit: PlanUnit) {
    if (unit.courseId) {
      const confirmed = window.confirm(`删除第 ${unit.number} 课？会同时删除这节课的学习记录，不可恢复。`);
      if (!confirmed) return;
      await deleteCourseRecord(unit.courseId);
    }
    await removePlanUnit(unit.number);
    setPlanMessage(`已删除第 ${unit.number} 课`);
    setPlan(await getLearningPlan() ?? null);
    await refreshNext();
  }

  async function refreshGradeCounts(work?: Promise<number>) {
    if (work) await work;
    const [pending, failed, items] = await Promise.all([pendingGradeCount(), failedGradeCount(), listPendingGrades()]);
    setPendingGrades(pending);
    setFailedGrades(failed);
    setLastFailedGrade(items.filter(item => item.status === 'failed')
      .sort((a, b) => (b.failedAt ?? 0) - (a.failedAt ?? 0))[0] ?? null);
  }

  async function refreshNext() {
    const next = await nextCourseInput();
    setNextNumber(next.number);
    setNextTopic(next.topic);
    setNextLevel(next.level);
  }

  async function handleGenerate() {
    if (generating) return;
    setGenerating(true);
    setAiError('');
    setAiMessage('');
    try {
      await ensurePlanBatch();
      const input = await nextCourseInput();
      const vocab = await courseVocabularyPlan();
      const { course, provider } = await generateCourse({
        number: input.number,
        topic: input.topic,
        level: input.level,
        goal: input.goal,
        focus: courseFocus(input, weakLabels),
        // 词汇分工：模糊/到期的词进本课复习，已掌握的词不再当新词
        reviewTerms: vocab.reviewTerms,
        excludeTerms: vocab.excludeTerms
      });
      const saved = await saveGeneratedCourse({ number: input.number, payload: course, provider });
      if (input.planUnitNumber !== undefined) await markUnitGenerated(input.planUnitNumber, saved.course.id);
      setGeneratedId(saved.course.id);
      setAiMessage(saved.existing
        ? `第 ${input.number} 课已存在，没有重复生成。`
        : `已生成第 ${input.number} 课《${saved.course.title}》${provider === 'mock' ? '（模拟内容）' : ''}，点击打开。`);
      const [nextHealth, nextUsage, next] = await Promise.all([getAiHealth(), getTodayUsage(), nextCourseInput()]);
      setHealth(nextHealth);
      setUsage(nextUsage);
      setNextNumber(next.number);
      setNextTopic(next.topic);
      setNextLevel(next.level);
      setPlan(await getLearningPlan() ?? null);
      setWeakLabels(await listWeakLabels());
    } catch (reason) {
      setAiError(reason instanceof AiError ? reason.message : reason instanceof Error ? reason.message : '生成失败');
    } finally {
      setGenerating(false);
    }
  }

  async function loadHistory(text: string) {
    setHistoryError('');
    setHistoryStatus('');
    setHistoryPreview(null);
    setHistoryData(null);
    try {
      const parsed = parseHistoryImport(text);
      setHistoryData(parsed);
      setHistoryPreview(await previewHistoryImport(parsed));
    } catch (reason) {
      setHistoryError(`历史文件无法识别：${reason instanceof Error ? reason.message : '格式不正确'}`);
    }
  }

  async function handleHistoryFile(file: File | undefined) {
    if (!file) return;
    try {
      await loadHistory(await file.text());
    } finally {
      if (historyInput.current) historyInput.current.value = '';
    }
  }

  async function confirmHistoryImport() {
    if (!historyData || importing) return;
    setImporting(true);
    setHistoryError('');
    try {
      const backup = await createBackup();
      downloadJson(`english-learning-pre-import-${todayKey()}.json`, backup);
      await applyHistoryImport(historyData, { markWeakpointsForReview: true });
      setHistoryStatus(
        `已导入 ${historyData.days.length} 天记录，${historyData.days.filter(day => day.choiceAnswers.length + day.englishAttempts.length + day.chineseAttempts.length > 0).length
        } 天有作答；写入 ${HISTORY_WEAK_POINTS.length} 个“需巩固”知识点。没有写入任何成绩或完成状态。`
      );
      setHistoryData(null);
      setHistoryPreview(null);
      setHistoryText('');
      setHistorySummary(await getHistorySummary());
      await refreshNext();
      setWeakLabels(await listWeakLabels());
    } catch (reason) {
      setHistoryError(`导入失败，本机数据未改变：${reason instanceof Error ? reason.message : '未知错误'}`);
    } finally {
      setImporting(false);
    }
  }

  async function handleBridgeCourse() {
    if (bridgeBusy) return;
    setBridgeBusy(true);
    setBridgeError('');
    setAiMessage('');
    try {
      const nextInput = await nextCourseInput();
      const number = nextInput.number;
      const { course, provider } = await generateCourse({
        number,
        topic: '衔接复习：第三人称单数、过去时、there be、比较级、并列句',
        level: 'A2',
        goal: '用诊断题检查历史薄弱点，决定哪些需要进入复习',
        focus: HISTORY_WEAK_POINTS.map(point => point.label).join('；')
      });
      const saved = await saveGeneratedCourse({ number, payload: course, provider });
      setGeneratedId(saved.course.id);
      setAiMessage(`已生成衔接复习课（第 ${number} 课《${saved.course.title}》），点击打开。`);
      await refreshNext();
      setHealth(await getAiHealth());
      setWeakLabels(await listWeakLabels());
    } catch (reason) {
      setBridgeError(reason instanceof AiError ? reason.message : reason instanceof Error ? reason.message : '生成失败');
    } finally {
      setBridgeBusy(false);
    }
  }

  const counts = pending ? backupCounts(pending) : null;

  return (
    <>
      <div className="back-row">
        <button type="button" className="back-button" onClick={() => navigate(-1)} aria-label="返回">‹</button>
      </div>
      <PageHeader eyebrow="设置" title="学习设置" subtitle="数据、AI 与课程生成" />

      <Card title="数据">
        <p className="muted">数据只保存在这台设备的浏览器里。换设备或清理浏览器前先导出备份。</p>
        <div className="data-actions">
          <button type="button" className="ghost-button" onClick={() => { void handleExport(); }} disabled={busy}>
            导出备份
          </button>
          <button type="button" className="ghost-button" onClick={() => fileInput.current?.click()} disabled={busy}>
            导入备份
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          className="hidden-input"
          aria-label="导入备份文件"
          onChange={event => { void handleFile(event.target.files?.[0]); }}
        />

        {pending && counts && (
          <div className="restore-panel">
            <p className="restore-title">待恢复的备份</p>
            <p className="muted">
              {counts.courses} 节课程 · {counts.answers} 条作答 · {counts.mistakes} 条错题 · {counts.studyDays} 天记录
            </p>
            <p className="notice">恢复会覆盖当前全部数据。确认前会自动下载一份当前数据的备份。</p>
            <div className="button-row">
              <button type="button" className="ghost-button" onClick={() => setPending(null)} disabled={busy}>取消</button>
              <button type="button" className="primary-button compact" onClick={() => { void confirmRestore(); }} disabled={busy}>
                {busy ? '正在恢复…' : '确认恢复'}
              </button>
            </div>
          </div>
        )}

        {status && <p className="status-text">{status}</p>}
        {error && <p className="error-text">{error}</p>}
      </Card>

      <Card title="设备同步">
        <p className="muted">
          手机和平板用同一个同步口令，把整份快照上传到你的云端；另一台设备点「从云端恢复」。
          快照不含 AI 口令和同步口令本身。
        </p>
        <label className="form-field">
          <span>同步口令（只保存在本机）</span>
          <input
            className="text-input"
            type="password"
            value={syncToken}
            onChange={event => setSyncTokenState(event.target.value)}
            placeholder="与服务端 SYNC_TOKEN 一致"
            aria-label="同步口令"
          />
        </label>
        <div className="data-actions">
          <button type="button" className="ghost-button" onClick={() => { void handleSaveSyncToken(); }} disabled={syncBusy}>
            保存口令
          </button>
          <button type="button" className="ghost-button" onClick={() => { void handleUploadSnapshot(); }} disabled={syncBusy || !syncToken.trim()}>
            {syncBusy ? '请稍候…' : '上传本机'}
          </button>
        </div>
        <button
          type="button"
          className="ghost-button"
          onClick={() => { void handleDownloadSnapshot(); }}
          disabled={syncBusy || !syncToken.trim()}
        >
          从云端恢复
        </button>
        {syncStatus && <p className="status-text">{syncStatus}</p>}
        {syncError && <p className="error-text">{syncError}</p>}
      </Card>

      <Card title="历史导入">
        <details className="ai-connect">
          <summary>展开导入工具{historySummary?.days ? ` · 已导入 ${historySummary.days} 天` : ''}</summary>
        <p className="muted">导入从 ChatGPT 或课程材料整理出的学习历史。只写“学过／出现过”，不写成绩、错题或掌握状态。</p>
        {historySummary && historySummary.days > 0 && (
          <p className="ai-status">
            已导入 {historySummary.days} 天，其中 {historySummary.studiedDays} 天有作答
            {historySummary.importedAt ? ` · ${new Date(historySummary.importedAt).toLocaleDateString('zh-CN')}` : ''}
          </p>
        )}
        <div className="button-row">
          <button type="button" className="ghost-button" onClick={() => historyInput.current?.click()} disabled={importing}>
            选择历史文件
          </button>
          {historySummary?.importedAt && (
            <button type="button" className="ghost-button" onClick={() => { void handleBridgeCourse(); }} disabled={bridgeBusy}>
              {bridgeBusy ? '正在生成…' : '生成衔接复习课'}
            </button>
          )}
        </div>
        <input
          ref={historyInput}
          type="file"
          accept="application/json,.json"
          className="hidden-input"
          aria-label="导入历史文件"
          onChange={event => { void handleHistoryFile(event.target.files?.[0]); }}
        />

        <label className="form-field history-paste">
          <span>或粘贴 JSON（不方便选文件时）</span>
          <textarea
            className="answer-textarea"
            rows={3}
            value={historyText}
            onChange={event => setHistoryText(event.target.value)}
            aria-label="粘贴历史 JSON"
            placeholder='{"source":"ChatGPT 分享","days":[...]}'
            spellCheck={false}
          />
        </label>
        <button
          type="button"
          className="ghost-button"
          onClick={() => { void loadHistory(historyText); }}
          disabled={!historyText.trim() || importing}
        >
          解析粘贴内容
        </button>

        {historyPreview && (
          <div className="restore-panel">
            <p className="restore-title">{historyPreview.title ?? historyPreview.source}</p>
            <p className="muted">
              {historyPreview.totalDays} 天 · 有作答 {historyPreview.studiedDays} 天 · 仅标记 {historyPreview.listedOnlyDays} 天 · 共 {historyPreview.answerCount} 条作答
            </p>
            <p className="muted">
              将写入 {historyPreview.newKnowledge} 个新知识点（已存在 {historyPreview.existingKnowledge} 个），其中 {historyPreview.weakPoints.length} 个标为“需巩固”。
            </p>
            <ul className="weak-list">
              {historyPreview.weakPoints.map(point => (
                <li key={point.label}>
                  <strong>{point.label}</strong>
                  <span>{point.evidence}</span>
                </li>
              ))}
            </ul>
            <p className="notice">不会写入分数、错题或完成状态；确认前会自动下载一份当前数据备份。</p>
            <div className="button-row">
              <button type="button" className="ghost-button" onClick={() => { setHistoryData(null); setHistoryPreview(null); }} disabled={importing}>
                取消
              </button>
              <button type="button" className="primary-button compact" onClick={() => { void confirmHistoryImport(); }} disabled={importing}>
                {importing ? '正在导入…' : '确认导入'}
              </button>
            </div>
          </div>
        )}

        {historyStatus && <p className="status-text">{historyStatus}</p>}
        {historyError && <p className="error-text">{historyError}</p>}
        {bridgeError && <p className="error-text">{bridgeError}</p>}
        </details>
      </Card>

      <Card title="学习路线">
        <p className="muted">选当前等级和目标等级，系统按 10 课一批规划；学完一课再生成下一课，不会一次生成全部。</p>
        <div className="plan-levels">
          <label className="form-field">
            <span>当前等级</span>
            <select
              className="text-input"
              value={startLevel}
              onChange={event => setStartLevel(event.target.value as LevelKey)}
              aria-label="当前等级"
            >
              {(Object.keys(LEVEL_LABELS) as LevelKey[]).map(level => (
                <option key={level} value={level}>{LEVEL_LABELS[level]}</option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <span>目标等级</span>
            <select
              className="text-input"
              value={targetLevel}
              onChange={event => setTargetLevel(event.target.value as LevelKey)}
              aria-label="目标等级"
            >
              {(Object.keys(LEVEL_LABELS) as LevelKey[]).map(level => (
                <option key={level} value={level}>{LEVEL_LABELS[level]}</option>
              ))}
            </select>
          </label>
        </div>

        {plan ? (
          <>
            <p className="plan-summary">
              {LEVEL_LABELS[plan.startLevel]} → {LEVEL_LABELS[plan.targetLevel]} · 已规划 {plan.units.length} 课
            </p>
            <ul className="plan-list">
              {plan.units.map(unit => (
                <li key={unit.number} className={`plan-item ${unit.status}`}>
                  <div className="plan-item-main">
                    <span className="plan-number">第 {unit.number} 课</span>
                    <span className="plan-topic">{unit.topic}</span>
                    <span className="plan-meta">{unit.grammar} · {unit.level ?? '—'}</span>
                  </div>
                  <div className="plan-item-actions">
                    {editingUnit?.number === unit.number ? (
                      <>
                        <input
                          className="text-input plan-topic-input"
                          value={editingUnit.topic}
                          onChange={event => setEditingUnit({ ...editingUnit, topic: event.target.value })}
                          aria-label="新主题"
                        />
                        <button type="button" className="ghost-button" onClick={() => { void handleSaveTopic(); }}>保存</button>
                        <button type="button" className="ghost-button" onClick={() => setEditingUnit(null)}>取消</button>
                      </>
                    ) : (
                      <>
                        {unit.status === 'done' && (
                          <>
                            <span className="plan-badge done">已完成</span>
                            {unit.courseId && (
                              <button type="button" className="ghost-button" onClick={() => { void handlePinUnit(unit); }}>设为当前</button>
                            )}
                          </>
                        )}
                        {unit.status === 'generated' && (
                          <>
                            <span className="plan-badge generated">已生成</span>
                            {unit.courseId && (
                              <button type="button" className="ghost-button" onClick={() => { void handlePinUnit(unit); }}>设为当前</button>
                            )}
                          </>
                        )}
                        {unit.status === 'skipped' && <span className="plan-badge">已跳过</span>}
                        {unit.status === 'pending' && (
                          <>
                            <button type="button" className="ghost-button" onClick={() => setEditingUnit({ number: unit.number, topic: unit.topic })}>换主题</button>
                            <button type="button" className="ghost-button" onClick={() => { void handlePinUnit(unit); }}>设为当前</button>
                            <button type="button" className="ghost-button" onClick={() => { void handleSkipUnit(unit.number); }}>跳过</button>
                          </>
                        )}
                        <button
                          type="button"
                          className="ghost-button danger"
                          onClick={() => { void handleRemoveUnit(unit); }}
                        >
                          删除
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <div className="button-row">
              <button type="button" className="ghost-button" onClick={() => { void handleAppendPlan(); }} disabled={planBusy}>
                续规划 10 课
              </button>
              <button type="button" className="ghost-button" onClick={() => { void handleReplan(); }} disabled={planBusy}>
                重新规划
              </button>
            </div>
            <p className="muted">改等级后点“重新规划”，会保留已完成课程，重排后面的课。</p>
            {planMessage && <p className="status-text">{planMessage}</p>}
          </>
        ) : (
          <button type="button" className="primary-button" onClick={() => { void handleCreatePlan(); }} disabled={planBusy}>
            {planBusy ? '正在规划…' : '生成 10 课路线'}
          </button>
        )}
        {planBusy && plan && <p className="muted">正在调用 AI 规划，请稍候…</p>}
        {planError && <p className="error-text">{planError}</p>}
      </Card>

      <Card title="AI 与课程">
        <details className="ai-connect">
          <summary>连接与口令</summary>
        <p className="ai-status">
          代理地址：{aiBaseUrl()}
          <br />
          {health
            ? `已连接 · ${health.provider === 'mock' ? '模拟模式（不花钱）' : '真实模型'} · 服务端今日调用 ${health.requests} / ${health.maxRequests}`
            : '未连接（先运行 npm run dev:api）'}
        </p>
        <p className="muted">本机今日记录：{usage.requests} 次调用 · {usage.tokens} tokens</p>
        {health?.authRequired && !accessToken.trim() && (
          <p className="error-text">服务已开启访问口令，请填写后保存，否则 AI 调用会被拒绝。</p>
        )}
        <label className="form-field">
          <span>访问口令（只保存在本机）</span>
          <input
            className="text-input"
            type="password"
            value={accessToken}
            onChange={event => setAccessToken(event.target.value)}
            placeholder="与服务端 AI_ACCESS_TOKEN 一致"
            aria-label="访问口令"
          />
        </label>
        <button type="button" className="ghost-button" onClick={() => { void handleSaveToken(); }} disabled={savingToken}>
          {savingToken ? '正在保存…' : '保存访问口令'}
        </button>
        {tokenStatus && <p className="status-text">{tokenStatus}</p>}
        {(pendingGrades > 0 || failedGrades > 0) && (
          <p className="ai-status">
            {pendingGrades > 0 ? `待批改 ${pendingGrades} 条（离线排队）` : '暂无排队批改'}
            {failedGrades > 0 ? ` · 失败 ${failedGrades} 条` : ''}
            。联网后会自动处理。
            {pendingGrades > 0 && (
              <button
                type="button"
                className="ghost-button"
                style={{ marginLeft: 8, minHeight: 34, padding: '0 10px' }}
                onClick={() => { void refreshGradeCounts(processPendingGrades()); }}
              >
                立即处理
              </button>
            )}
            {failedGrades > 0 && (
              <button
                type="button"
                className="ghost-button"
                style={{ marginLeft: 8, minHeight: 34, padding: '0 10px' }}
                onClick={() => { void refreshGradeCounts(processPendingGrades({ retryFailed: true })); }}
              >
                重试失败
              </button>
            )}
          </p>
        )}
        {failedGrades > 0 && lastFailedGrade?.error && (
          <p className="error-text">最近一次失败：{lastFailedGrade.error}</p>
        )}
        </details>

        <div className="ai-form">
          <div className="ai-preset">
            <span className="eyebrow">下一课</span>
            <strong>{nextNumber ? `第 ${nextNumber} 课` : '尚未确定'}</strong>
            <p>{nextTopic || '—'}</p>
            <p className="muted">等级 {nextLevel || '—'} · 主题按学习路线或预设自动选择</p>
          </div>
          <button type="button" className="primary-button" onClick={() => { void handleGenerate(); }} disabled={generating || nextNumber === null}>
            {generating ? '正在生成…' : '生成并保存这节课'}
          </button>
          {weakLabels.length > 0 && (
            <p className="notice">当前薄弱点会带入生成要求：{weakLabels.join('、')}</p>
          )}
        </div>
        {aiMessage && (
          <p className="status-text">
            {aiMessage} {generatedId && <Link to={`/course/${generatedId}`}>打开课程</Link>}
          </p>
        )}
        {aiError && <p className="error-text">{aiError}</p>}
        {health?.provider === 'mock' && <p className="notice">模拟模式生成的内容只用于验证流程，不能当真实学习材料。</p>}
      </Card>

      <p className="settings-foot">英语学习 0.1.0 · 数据只在本机</p>

      <section className="danger-zone">
        <p className="danger-title">清空全部数据</p>
        <p className="muted">清空不可恢复，会删除全部学习数据并重新写入两节示例课程；操作前自动下载备份。</p>
        <button type="button" className="ghost-button danger" onClick={() => { void handleResetAll(); }} disabled={busy || resetting}>
          {resetting ? '正在清空…' : '清空全部数据'}
        </button>
      </section>
    </>
  );
}
