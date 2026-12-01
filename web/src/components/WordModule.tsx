import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { CourseModule, SessionUndo, WordReview, WordReviewStatus, WordSession } from '../types/domain';
import {
  countWordReviews,
  removeWordReview,
  restoreWordReview,
  retiredWordIdsForModule,
  saveWordRating,
  wordReviewsForModule,
  wordStatusesForModule
} from '../repositories/wordReviewRepository';
import { getStudySummary } from '../repositories/studyRepository';
import { getWordSession, saveWordSession } from '../repositories/settingsRepository';
import { pushUndo, rateSessionWord, resumeWordSession, sessionProgress, undoSessionWord } from '../services/wordSession';
import { useWordSpeech } from '../hooks/useWordSpeech';
import { examplePhrasesFor } from '../utils/phrases';
import { SpeakerIcon } from './SpeakerIcon';
import { WordSketchPad } from './WordSketchPad';

interface Props {
  module: CourseModule<'word'>;
  alreadyDone: boolean;
  onFinish: () => void;
}

/** 上次学习距今的天数；没有记录就是新词。 */
function ageLabel(review: WordReview | undefined, now: Date): string {
  if (!review || !review.lastReviewedAt) return '新词';
  const days = Math.floor((now.getTime() - review.lastReviewedAt) / 86_400_000);
  if (days <= 0) return '今天学过';
  return `${days} 天前学过`;
}

export function WordModule({ module, alreadyDone, onFinish }: Props) {
  const words = module.content.words;
  const [searchParams] = useSearchParams();
  const targetWord = searchParams.get('word');
  const [session, setSession] = useState<WordSession | null>(null);
  const [reviews, setReviews] = useState<Record<string, WordReviewStatus>>({});
  const [records, setRecords] = useState<Record<string, WordReview>>({});
  const [retiredIds, setRetiredIds] = useState<Set<string>>(() => new Set());
  const [dueCount, setDueCount] = useState(0);
  const [minutes, setMinutes] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restored, setRestored] = useState(false);
  const [finished, setFinished] = useState(false);
  const [hint, setHint] = useState('');

  const ids = useMemo(() => words.map(word => word.id), [words]);
  // 已认识的词永久移出队列，只留在词库。
  const activeIds = useMemo(() => ids.filter(id => !retiredIds.has(id)), [ids, retiredIds]);
  const currentId = session?.queue[0];
  const word = currentId ? words.find(item => item.id === currentId) : undefined;
  const speech = useWordSpeech(word?.term);

  useEffect(() => {
    let active = true;
    void Promise.all([
      wordStatusesForModule(words),
      wordReviewsForModule(words),
      retiredWordIdsForModule(words),
      getWordSession(module.id),
      getStudySummary(),
      countWordReviews()
    ]).then(([statuses, recordsResult, retired, saved, study, counts]) => {
      if (!active) return;
      setReviews(statuses);
      setRecords(recordsResult);
      setRetiredIds(retired);
      setDueCount(counts.due);
      setMinutes(study.todayMinutes);
      const queueIds = ids.filter(id => !retired.has(id));
      // 指定了某个词时把它提到队首，方便从课程页直接跳到该词。
      const ordered = targetWord && queueIds.includes(targetWord)
        ? [targetWord, ...queueIds.filter(id => id !== targetWord)]
        : queueIds;
      let next = resumeWordSession(saved, module.id, ordered);
      if (!next.queue.length && ordered.length) next = resumeWordSession(undefined, module.id, ordered);
      setSession(next);
      setRestored(true);
    });
    return () => {
      active = false;
    };
  }, [module.id, ids, targetWord, words]);

  useEffect(() => {
    setRevealed(false);
  }, [currentId]);

  async function applyRating(status: WordReviewStatus | 'retired') {
    if (!session || !word || saving) return;
    setSaving(true);
    setHint('');
    try {
      const phrasesForWord = examplePhrasesFor(word, module.content.phrases ?? []);
      const undo: SessionUndo = {
        wordId: word.id,
        status,
        queue: [...session.queue],
        entry: session.entries[word.id] ? { ...session.entries[word.id] } : undefined,
        mastered: session.mastered,
        review: records[word.id] ? { ...records[word.id] } : null,
        at: Date.now()
      };
      const rated = status === 'retired'
        ? { ...session, queue: session.queue.filter(id => id !== word.id), mastered: session.mastered + 1 }
        : rateSessionWord(session, word.id, status).session;
      const nextSession = pushUndo(rated, undo);
      setSession(nextSession);
      setRevealed(false);
      await saveWordSession(nextSession);
      const saved = await saveWordRating({
        term: word.term,
        status: status === 'retired' ? 'known' : status,
        retire: status === 'retired',
        courseId: module.courseId,
        moduleId: module.id,
        wordId: word.id,
        phonetic: word.phonetic,
        meanings: word.meanings,
        example: word.example,
        exampleTranslation: word.exampleTranslation,
        examplePhrases: phrasesForWord.length ? phrasesForWord : undefined,
        now: new Date(undo.at)
      });
      setRecords(current => ({ ...current, [word.id]: saved }));
      setReviews(current => ({ ...current, [word.id]: saved.status }));
      if (status === 'retired') {
        setRetiredIds(current => new Set(current).add(word.id));
        setHint(`已把 ${word.term} 放进已认识词库`);
      }
      if (!nextSession.queue.length) setFinished(true);
    } finally {
      setSaving(false);
    }
  }

  async function undoLast() {
    if (!session || saving) return;
    if (!(session.undo ?? []).length) return;
    setSaving(true);
    try {
      const { session: restoredSession, undo } = undoSessionWord(session);
      if (!undo) return;
      setSession(restoredSession);
      setFinished(false);
      setRevealed(false);
      await saveWordSession(restoredSession);
      const term = words.find(item => item.id === undo.wordId)?.term ?? '';
      const review = undo.review;
      if (review) {
        await restoreWordReview(review);
        setRecords(current => ({ ...current, [undo.wordId]: review }));
        setReviews(current => ({ ...current, [undo.wordId]: review.status }));
        setRetiredIds(current => {
          const next = new Set(current);
          if (review.retiredAt !== undefined) next.add(undo.wordId);
          else next.delete(undo.wordId);
          return next;
        });
      } else if (term) {
        await removeWordReview(term);
        setRecords(current => {
          const next = { ...current };
          delete next[undo.wordId];
          return next;
        });
        setReviews(current => {
          const next = { ...current };
          delete next[undo.wordId];
          return next;
        });
        setRetiredIds(current => {
          const next = new Set(current);
          next.delete(undo.wordId);
          return next;
        });
      }
      setHint(term ? `已回退到 ${term}` : '已回退上一步');
    } finally {
      setSaving(false);
    }
  }

  function reveal() {
    if (!revealed) setRevealed(true);
  }

  if (!restored) return <p className="muted">正在准备单词…</p>;

  const phrases = module.content.phrases ?? [];
  // 分母是本轮开始时的词数，标「已认识」时分子加一也不会出现 4/2。
  const total = session ? session.total : activeIds.length;
  const progress = session ? sessionProgress(session) : { mastered: 0, total, remaining: activeIds.length };
  const canUndo = Boolean(session && (session.undo ?? []).length) && !saving;
  /** 词库里移出过的词可能让毕业数超过分母，这里夹一下 */
  const done = Math.min(progress.mastered, total);
  const examplePhrases = word ? examplePhrasesFor(word, phrases) : [];
  const currentStatus = word ? reviews[word.id] : undefined;
  const currentAge = word ? ageLabel(records[word.id], new Date()) : '新词';

  if (!word) {
    const allRetired = total === 0 && ids.length > 0;
    return (
      <div className="word-module">
        <div className="word-session-stats">
          <div><span>本轮单词</span><b>{done}/{total}</b></div>
          <div><span>到期复习</span><b>{dueCount}</b></div>
          <div><span>学习时间</span><b>{minutes}m</b></div>
        </div>
        <article className="card word-card">
          <h2 className="word-term">
            {allRetired ? '本课单词都标为已认识了' : finished ? '本轮过完了' : '没有要学的单词了'}
          </h2>
          <p className="muted">
            {allRetired
              ? '它们都在记录页的「已认识词库」里，需要时可以从那里移出。'
              : finished
                ? '随时可以回退上一步纠正误点，或直接完成本模块。'
                : '这个模块的单词都已经学过了。'}
          </p>
          <div className="word-action-bar">
            {canUndo && (
              <button type="button" className="ghost-button dock-back" onClick={() => { void undoLast(); }}>
                ↶ 回退
              </button>
            )}
            <button type="button" className="primary-button" onClick={onFinish}>
              完成单词模块
            </button>
          </div>
          {hint && <p className="muted">{hint}</p>}
        </article>
      </div>
    );
  }

  return (
    <div className="word-module">
      <div className="word-session-stats">
        <div><span>今日新词</span><b>{done}/{total}</b></div>
        <div><span>到期复习</span><b>{dueCount}</b></div>
        <div><span>学习时间</span><b>{minutes}m</b></div>
      </div>

      <div className="word-progress-track" aria-hidden="true">
        <i style={{ width: `${(done / Math.max(1, total)) * 100}%` }} />
      </div>

      <p className="word-age"><span>{currentAge}</span></p>

      <article
        className={`card word-card word-card-tap${revealed ? ' revealed' : ''}`}
        onClick={reveal}
        role="button"
        tabIndex={0}
        aria-label={revealed ? `${word.term} 的释义` : '点击查看答案'}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            reveal();
          }
        }}
      >
        <div className="word-card-top">
          <p className="word-tag">{revealed ? '已揭示' : '先回忆'}</p>
          {speech.supported && (
            <button
              type="button"
              className={`auto-speak${speech.autoSpeak ? ' on' : ''}`}
              onClick={event => { event.stopPropagation(); speech.toggle(); }}
              aria-pressed={speech.autoSpeak}
            >
              自动读{speech.autoSpeak ? '开' : '关'}
            </button>
          )}
        </div>
        <div className="word-term-row">
          <h2 className="word-term">{word.term}</h2>
          <button
            type="button"
            className="word-retire-button"
            onClick={event => { event.stopPropagation(); void applyRating('retired'); }}
            disabled={saving}
            aria-label="标记为已认识，之后不再出现"
          >
            已认识
          </button>
        </div>
        <div className="word-sound">
          {word.phonetic && <span className="word-phonetic">{word.phonetic}</span>}
          {speech.supported && (
            <button
              type="button"
              className="speak-button"
              onClick={event => { event.stopPropagation(); speech.speak(); }}
              aria-label={`朗读 ${word.term}`}
            >
              <SpeakerIcon />
            </button>
          )}
        </div>
        {revealed ? (
          <div className="word-reveal-panel">
            <ul className="word-meanings">
              {word.meanings.map(meaning => <li key={meaning}>{meaning}</li>)}
            </ul>
            <p className="word-example">{word.example}</p>
            <p className="word-example-translation">{word.exampleTranslation}</p>
            {examplePhrases.length > 0 && (
              <ul className="example-phrases">
                {examplePhrases.map(item => (
                  <li key={item.phrase}>
                    <span className="example-phrase-en">{item.phrase}</span>
                    <span className="example-phrase-zh">{item.meaning}</span>
                  </li>
                ))}
              </ul>
            )}
            {word.note && <p className="word-note">{word.note}</p>}
          </div>
        ) : (
          <p className="word-reveal-hint">尝试回想释义<br />点击卡片查看答案</p>
        )}
        <WordSketchPad resetKey={word.id} />
      </article>

      {phrases.length > 0 && (
        <details className="phrase-block">
          <summary>重要短语 · {phrases.length} 条</summary>
          <ul className="phrase-list">
            {phrases.map(item => (
              <li key={item.phrase}>
                <span className="phrase-en">{item.phrase}</span>
                <span className="phrase-zh">{item.meaning}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="word-action-dock">
        {alreadyDone && <p className="notice dock-notice">这个模块已完成过；现在是再练一轮，不影响记录。</p>}
        <div className="word-action-bar word-action-bar-large">
          <button
            type="button"
            className={`word-rate unknown big${currentStatus === 'unknown' ? ' active' : ''}`}
            onClick={() => { if (!revealed) { setRevealed(true); return; } void applyRating('unknown'); }}
            disabled={saving}
          >
            不认识
          </button>
          <button
            type="button"
            className={`word-rate fuzzy small${currentStatus === 'fuzzy' ? ' active' : ''}`}
            onClick={() => { reveal(); void applyRating('fuzzy'); }}
            disabled={saving}
            aria-label="模糊"
          >
            模糊
          </button>
          <button
            type="button"
            className={`word-rate known big${currentStatus === 'known' ? ' active' : ''}`}
            onClick={() => { void applyRating('known'); }}
            disabled={saving}
          >
            认识
          </button>
        </div>
        <div className="word-undo-row">
          <button
            type="button"
            className="ghost-button dock-back"
            onClick={() => { void undoLast(); }}
            disabled={!canUndo}
          >
            ↶ 回退
          </button>
          {hint && <span className="word-undo-hint">{hint}</span>}
        </div>
      </div>
    </div>
  );
}