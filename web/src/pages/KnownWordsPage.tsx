import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ErrorState, LoadingState, PageHeader } from '../components/UI';
import { listRetiredWords, unretireWord } from '../repositories/wordReviewRepository';
import type { WordReview } from '../types/domain';
import { dateKey } from '../utils/date';

/** 已认识词库：单词模块里点「已认识」后移到这里，不再进后续单词模块。 */
export function KnownWordsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [words, setWords] = useState<WordReview[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void listRetiredWords()
      .then(items => {
        if (active) setWords(items);
      })
      .catch(reason => {
        if (active) setError(reason instanceof Error ? reason.message : '读取已认识词库失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function remove(word: WordReview) {
    if (busy) return;
    setBusy(word.term);
    try {
      await unretireWord(word.term);
      setWords(current => current.filter(item => item.id !== word.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '移出失败');
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} />;

  return (
    <>
      <div className="back-row">
        <Link className="back-button" to="/records" aria-label="返回记录">‹</Link>
        <span className="back-hint">已认识词库</span>
      </div>
      <PageHeader
        eyebrow="词库"
        title={`已认识 ${words.length} 个词`}
        subtitle="这些词不再出现在单词模块和到期复习里，移出后会重新加入学习"
      />

      {words.length === 0 ? (
        <article className="card">
          <p className="muted">还没有标记的词。在单词模块里点「已认识」就会出现在这里。</p>
        </article>
      ) : (
        <ul className="known-word-list">
          {words.map(word => (
            <li key={word.id} className="known-word-item">
              <div className="known-word-head">
                <span className="known-word-term">{word.term}</span>
                {word.phonetic && <span className="word-phonetic">{word.phonetic}</span>}
                {word.retiredAt !== undefined && (
                  <span className="known-word-date">{dateKey(new Date(word.retiredAt))} 标记</span>
                )}
              </div>
              {word.meanings?.length ? (
                <ul className="word-meanings">
                  {word.meanings.map(meaning => <li key={meaning}>{meaning}</li>)}
                </ul>
              ) : null}
              {word.example && <p className="word-example">{word.example}</p>}
              {word.exampleTranslation && <p className="word-example-translation">{word.exampleTranslation}</p>}
              <button
                type="button"
                className="ghost-button known-word-remove"
                onClick={() => { void remove(word); }}
                disabled={busy !== null}
              >
                {busy === word.term ? '移出中…' : '移出词库'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}