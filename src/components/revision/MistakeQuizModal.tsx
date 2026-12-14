import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  HelpCircle,
  Play,
  RotateCcw,
  SkipForward,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import type { SubjectItem } from '../../types/study';
import { apiFetch } from '../../utils/apiClient';
import { parseMediaAttachments, type MediaAttachment } from '../../utils/localBlobStore';
import { extractHttpUrlsFromText } from '../../utils/urlButtonHelper';
import { AssistiveTextarea } from '../AssistiveInput';
import { AttachmentStrip } from '../AttachmentStrip';
import { FormattedStudyText } from '../FormattedStudyText';
import { LinkActionButton } from '../LinkActionButton';

export interface QuizMistakeItem {
  id: number;
  subject_id: number | null;
  chapter_id: number | null;
  topic_id: number | null;
  subject_name?: string;
  chapter_name?: string;
  topic_name?: string;
  question_text: string;
  image_path: string | null;
  attempted_solution: string;
  correct_solution: string;
  category: string;
  personal_explanation: string;
  mistake_date: string;
  is_corrected: number;
}

interface MistakeQuizModalProps {
  open: boolean;
  onClose: () => void;
  mistakes: QuizMistakeItem[];
  subjects: SubjectItem[];
  chapters: Array<{ id: number; name: string; subjectId: number; subjectName: string }>;
  initialSubjectId?: string;
  initialChapterId?: string;
  isBn: boolean;
  onOpenViewer: (title: string, attachments: MediaAttachment[], index: number) => void;
  onRefresh: () => void;
  showFeedback: (message: string, type?: 'success' | 'error' | 'info') => void;
}

type QuizOutcome = 'correct' | 'needs_practice' | 'skipped';

interface QuizAnswerLog {
  mistake: QuizMistakeItem;
  outcome: QuizOutcome;
}

function shuffleItems<T>(list: T[]): T[] {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const MistakeQuizModal: React.FC<MistakeQuizModalProps> = ({
  open,
  onClose,
  mistakes,
  subjects,
  chapters,
  initialSubjectId = '',
  initialChapterId = '',
  isBn,
  onOpenViewer,
  onRefresh,
  showFeedback,
}) => {
  const [stage, setStage] = useState<'setup' | 'active' | 'summary'>('setup');
  const [subjectId, setSubjectId] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [category, setCategory] = useState('all');
  const [statusScope, setStatusScope] = useState<'uncorrected' | 'all'>('uncorrected');
  const [countLimit, setCountLimit] = useState<'all' | '5' | '10' | '15'>('all');
  const [shuffleOn, setShuffleOn] = useState(true);
  const [timerPerQ, setTimerPerQ] = useState<number>(0);

  // Active quiz state
  const [deck, setDeck] = useState<QuizMistakeItem[]>([]);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [scratchpad, setScratchpad] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [quizStartedAt, setQuizStartedAt] = useState(0);
  const [quizElapsedSec, setQuizElapsedSec] = useState(0);
  const [logs, setLogs] = useState<QuizAnswerLog[]>([]);
  const [newlyCorrected, setNewlyCorrected] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStage('setup');
    setSubjectId(initialSubjectId || '');
    setChapterId(initialChapterId || '');
    setCategory('all');
    const hasUncorrected = mistakes.some((m) => !m.is_corrected);
    setStatusScope(hasUncorrected ? 'uncorrected' : 'all');
    setDeck([]);
    setIndex(0);
    setRevealed(false);
    setScratchpad('');
    setLogs([]);
    setNewlyCorrected(0);
  }, [open, initialSubjectId, initialChapterId, mistakes]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const m of mistakes) {
      if (m.category) set.add(m.category);
    }
    return Array.from(set);
  }, [mistakes]);

  const filteredChapters = useMemo(() => {
    if (!subjectId || subjectId === '__unassigned__') return chapters;
    return chapters.filter((c) => c.subjectId === Number(subjectId));
  }, [chapters, subjectId]);

  const matchingPool = useMemo(() => {
    return mistakes.filter((m) => {
      if (statusScope === 'uncorrected' && m.is_corrected) return false;
      if (subjectId === '__unassigned__') {
        if (m.subject_id) return false;
      } else if (subjectId && String(m.subject_id || '') !== subjectId) {
        return false;
      }
      if (chapterId === '__unassigned__') {
        if (m.chapter_id) return false;
      } else if (chapterId && String(m.chapter_id || '') !== chapterId) {
        return false;
      }
      if (category !== 'all' && m.category !== category) return false;
      return true;
    });
  }, [mistakes, statusScope, subjectId, chapterId, category]);

  useEffect(() => {
    if (!open || stage !== 'active' || timerPerQ <= 0 || revealed) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, stage, timerPerQ, revealed, index]);

  if (!open) return null;

  const startQuiz = (customPool?: QuizMistakeItem[]) => {
    const basePool = customPool ?? matchingPool;
    if (basePool.length === 0) return;
    const ordered = shuffleOn ? shuffleItems(basePool) : [...basePool];
    const limit = customPool ? ordered.length : countLimit === 'all' ? ordered.length : Number(countLimit);
    const chosen = ordered.slice(0, limit);
    setDeck(chosen);
    setIndex(0);
    setRevealed(false);
    setScratchpad('');
    setSecondsLeft(timerPerQ);
    setQuizStartedAt(Date.now());
    setQuizElapsedSec(0);
    setLogs([]);
    setNewlyCorrected(0);
    setStage('active');
  };

  const currentItem = deck[index];

  const advanceNext = (nextLogs: QuizAnswerLog[]) => {
    if (index + 1 >= deck.length) {
      setQuizElapsedSec(Math.max(1, Math.round((Date.now() - quizStartedAt) / 1000)));
      setStage('summary');
      onRefresh();
    } else {
      setIndex((i) => i + 1);
      setRevealed(false);
      setScratchpad('');
      setSecondsLeft(timerPerQ);
      setLogs(nextLogs);
    }
  };

  const handleGrade = async (outcome: QuizOutcome) => {
    if (!currentItem || submitting) return;
    setSubmitting(true);
    try {
      if (outcome === 'correct') {
        await apiFetch(`/api/mistakes/${currentItem.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_corrected: true }),
        });
        if (!currentItem.is_corrected) {
          setNewlyCorrected((c) => c + 1);
        }
      } else if (outcome === 'needs_practice') {
        await apiFetch(`/api/mistakes/${currentItem.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            is_corrected: false,
            scheduleRevision: Boolean(currentItem.topic_id),
          }),
        });
      }
      const nextLogs = [...logs, { mistake: currentItem, outcome }];
      setLogs(nextLogs);
      advanceNext(nextLogs);
    } catch {
      showFeedback(
        isBn ? 'কুইজ ফলাফল সংরক্ষণ করা যায়নি।' : 'Could not save quiz progress.',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const correctCount = logs.filter((l) => l.outcome === 'correct').length;
  const needsPracticeItems = logs
    .filter((l) => l.outcome === 'needs_practice' || l.outcome === 'skipped')
    .map((l) => l.mistake);
  const accuracy = logs.length > 0 ? Math.round((correctCount / logs.length) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isBn ? 'ভুলের খাতা কুইজ মোড' : 'Mistake Notebook Quiz Mode'}
    >
      <div className="w-full max-w-2xl max-h-[92vh] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <HelpCircle className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                {isBn ? 'ভুলের খাতা কুইজ মোড' : 'Mistake Notebook Quiz Mode'}
              </h2>
              {stage === 'active' && deck.length > 0 && (
                <p className="text-[11px] font-mono tabular-nums text-slate-500">
                  {isBn ? `প্রশ্ন ${index + 1} / ${deck.length}` : `Question ${index + 1} of ${deck.length}`} ·{' '}
                  {isBn ? `সঠিক: ${correctCount}` : `Correct: ${correctCount}`}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {stage === 'active' && timerPerQ > 0 && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-mono tabular-nums font-semibold ${
                  secondsLeft === 0
                    ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                    : secondsLeft <= 15
                    ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>{secondsLeft === 0 ? (isBn ? 'সময় শেষ' : "Time's up") : formatClock(secondsLeft)}</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                if (stage === 'active' && logs.length > 0) onRefresh();
                onClose();
              }}
              aria-label={isBn ? 'বন্ধ করুন' : 'Close'}
              className="min-h-[36px] min-w-[36px] rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {stage === 'setup' && (
            <div className="space-y-4">
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {isBn
                  ? 'আগে করা ভুল প্রশ্নগুলো থেকে সরাসরি কুইজ দিন। নিজে সমাধান চেষ্টা করে উত্তর মিলিয়ে "সঠিক হয়েছে" বা "আবার অনুশীলন প্রয়োজন" হিসেবে চিহ্নিত করুন।'
                  : 'Test yourself directly on recorded mistakes. Attempt the solution, reveal the answer, and mark corrected or schedule re-practice.'}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {isBn ? 'বিষয়' : 'Subject'}
                  </label>
                  <select
                    value={subjectId}
                    onChange={(e) => {
                      setSubjectId(e.target.value);
                      setChapterId('');
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="">{isBn ? 'সব বিষয়' : 'All Subjects'}</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name}
                      </option>
                    ))}
                    {mistakes.some((m) => !m.subject_id) && (
                      <option value="__unassigned__">{isBn ? 'সাধারণ / অনির্ধারিত' : 'Unassigned'}</option>
                    )}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {isBn ? 'অধ্যায়' : 'Chapter'}
                  </label>
                  <select
                    value={chapterId}
                    onChange={(e) => setChapterId(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="">{isBn ? 'সব অধ্যায়' : 'All Chapters'}</option>
                    {filteredChapters.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {!subjectId ? `${c.subjectName} — ${c.name}` : c.name}
                      </option>
                    ))}
                    {mistakes.some((m) => !m.chapter_id) && (
                      <option value="__unassigned__">{isBn ? 'অনির্ধারিত অধ্যায়' : 'Unassigned Chapter'}</option>
                    )}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {isBn ? 'ভুলের ধরন' : 'Mistake Category'}
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="all">{isBn ? 'সব ধরন' : 'All Categories'}</option>
                    {availableCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {isBn ? 'কুইজের প্রশ্ন সংখ্যা' : 'Question Count'}
                  </label>
                  <select
                    value={countLimit}
                    onChange={(e) => setCountLimit(e.target.value as 'all' | '5' | '10' | '15')}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="all">{isBn ? 'সবগুলো' : 'All Matching'}</option>
                    <option value="5">5</option>
                    <option value="10">10</option>
                    <option value="15">15</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {isBn ? 'ভুলের অবস্থা' : 'Mistake Status'}
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setStatusScope('uncorrected')}
                      className={`min-h-[36px] rounded-lg text-xs font-medium cursor-pointer ${
                        statusScope === 'uncorrected'
                          ? 'bg-white dark:bg-slate-900 shadow-sm text-teal-700 dark:text-teal-300'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {isBn ? 'শুধু অসংশোধিত' : 'Uncorrected'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusScope('all')}
                      className={`min-h-[36px] rounded-lg text-xs font-medium cursor-pointer ${
                        statusScope === 'all'
                          ? 'bg-white dark:bg-slate-900 shadow-sm text-teal-700 dark:text-teal-300'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {isBn ? 'সব ভুল' : 'All Mistakes'}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {isBn ? 'প্রতি প্রশ্নে টাইমার (ঐচ্ছিক)' : 'Per-Question Timer (Optional)'}
                  </label>
                  <select
                    value={String(timerPerQ)}
                    onChange={(e) => setTimerPerQ(Number(e.target.value))}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="0">{isBn ? 'টাইমার বন্ধ' : 'No Timer'}</option>
                    <option value="60">{isBn ? '১ মিনিট (৬০ সে.)' : '1 min (60s)'}</option>
                    <option value="120">{isBn ? '২ মিনিট (১২০ সে.)' : '2 min (120s)'}</option>
                    <option value="180">{isBn ? '৩ মিনিট (১৮০ সে.)' : '3 min (180s)'}</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shuffleOn}
                  onChange={(e) => setShuffleOn(e.target.checked)}
                  className="w-4 h-4 accent-teal-600"
                />
                <span>{isBn ? 'প্রশ্নগুলো এলোমেলো (Shuffle) ক্রমে দিন' : 'Shuffle question order'}</span>
              </label>

              <div className="rounded-xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30 p-3.5 flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-teal-800 dark:text-teal-200">
                  {isBn
                    ? `নির্বাচিত ফিল্টারে ${matchingPool.length}টি প্রশ্ন পাওয়া গেছে`
                    : `${matchingPool.length} matching question(s) ready`}
                </span>
                <button
                  type="button"
                  disabled={matchingPool.length === 0}
                  onClick={() => startQuiz()}
                  className="min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-4 h-4" />
                  <span>{isBn ? 'কুইজ শুরু করুন' : 'Start Quiz'}</span>
                </button>
              </div>
            </div>
          )}

          {stage === 'active' && currentItem && (
            <div className="space-y-4">
              <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <progress
                  value={index + 1}
                  max={Math.max(1, deck.length)}
                  className="w-full h-1.5 block accent-teal-600"
                />
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="font-mono tabular-nums break-words">
                    {[
                      currentItem.subject_name,
                      currentItem.chapter_name,
                      currentItem.topic_name,
                      currentItem.category,
                      currentItem.mistake_date,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <span
                    className={`font-semibold ${
                      currentItem.is_corrected ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                  >
                    {currentItem.is_corrected
                      ? isBn
                        ? 'পূর্বে সংশোধিত'
                        : 'Previously Corrected'
                      : isBn
                      ? 'অনুশীলন প্রয়োজন'
                      : 'Needs Practice'}
                  </span>
                </div>

                <div className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 leading-relaxed">
                  <FormattedStudyText text={currentItem.question_text} />
                </div>

                {(() => {
                  const files = parseMediaAttachments(currentItem.image_path, currentItem.question_text);
                  const links = extractHttpUrlsFromText(currentItem.question_text);
                  return (
                    <>
                      {files.length > 0 && (
                        <AttachmentStrip
                          attachments={files}
                          isBn={isBn}
                          onOpenViewer={(attIdx) =>
                            onOpenViewer(
                              currentItem.question_text.slice(0, 60) || (isBn ? 'প্রশ্নের ছবি' : 'Question Attachment'),
                              files,
                              attIdx
                            )
                          }
                        />
                      )}
                      {links.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {links.map((lnk) => (
                            <LinkActionButton key={lnk} url={lnk} isBn={isBn} />
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block">
                  {isBn ? 'আপনার রাফ সমাধান / উত্তর লিখে চেষ্টা করুন (ঐচ্ছিক)' : 'Your Practice Attempt / Scratchpad (Optional)'}
                </label>
                <AssistiveTextarea
                  rows={3}
                  value={scratchpad}
                  onValueChange={setScratchpad}
                  placeholder={isBn ? 'এখানে নিজের উত্তর লিখে যাচাই করুন...' : 'Write your attempt before revealing the answer...'}
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              {!revealed ? (
                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleGrade('skipped')}
                    className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                    <span>{isBn ? 'স্কিপ / পরবর্তী' : 'Skip / Next'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setRevealed(true)}
                    className="min-h-[44px] px-5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Eye className="w-4 h-4" />
                    <span>{isBn ? 'সঠিক সমাধান দেখুন' : 'Reveal Answer'}</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-2.5">
                    {currentItem.correct_solution ? (
                      <div className="text-xs sm:text-sm text-emerald-900 dark:text-emerald-200">
                        <strong className="block text-xs text-emerald-700 dark:text-emerald-300 mb-0.5">
                          {isBn ? 'সঠিক সমাধান:' : 'Correct Solution:'}
                        </strong>
                        <FormattedStudyText text={currentItem.correct_solution} />
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        {isBn
                          ? 'এই ভুলের জন্য আলাদা সঠিক সমাধান টেক্সট সংরক্ষিত নেই।'
                          : 'No written correct solution saved for this item.'}
                      </p>
                    )}

                    {currentItem.attempted_solution && (
                      <div className="text-xs text-rose-700 dark:text-rose-300 pt-1 border-t border-emerald-200/70 dark:border-emerald-900/50">
                        <strong>{isBn ? 'পূর্বের ভুল সমাধান: ' : 'Previous Attempt: '}</strong>
                        <FormattedStudyText text={currentItem.attempted_solution} />
                      </div>
                    )}

                    {currentItem.personal_explanation && (
                      <div className="text-xs text-slate-700 dark:text-slate-300 pt-1 border-t border-emerald-200/70 dark:border-emerald-900/50">
                        <strong>{isBn ? 'ব্যাখ্যা: ' : 'Explanation: '}</strong>
                        <FormattedStudyText text={currentItem.personal_explanation} />
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleGrade('correct')}
                      className="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{isBn ? 'সঠিক হয়েছে (সংশোধিত)' : 'Got It (Corrected)'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleGrade('needs_practice')}
                      className="min-h-[44px] px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-4 h-4 shrink-0" />
                      <span>{isBn ? 'আবার অনুশীলন প্রয়োজন' : 'Needs Re-Practice'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleGrade('skipped')}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <SkipForward className="w-3.5 h-3.5 shrink-0" />
                      <span>{isBn ? 'স্কিপ / পরবর্তী' : 'Skip / Next'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {stage === 'summary' && (
            <div className="space-y-4 py-2">
              <div className="text-center space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-teal-50 dark:bg-teal-950/50 text-teal-600 dark:text-teal-400 flex items-center justify-center mx-auto">
                  <Trophy className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  {isBn ? 'কুইজ সম্পন্ন হয়েছে!' : 'Quiz Complete!'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isBn
                    ? `মোট ${logs.length}টি প্রশ্ন অনুশীলন করা হয়েছে · সময়: ${formatClock(quizElapsedSec)}`
                    : `Practiced ${logs.length} question(s) · Time: ${formatClock(quizElapsedSec)}`}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-center">
                  <span className="text-[11px] text-slate-500">{isBn ? 'সঠিকতা' : 'Accuracy'}</span>
                  <p className="text-xl font-bold font-mono tabular-nums text-teal-600 dark:text-teal-400 mt-0.5">
                    {accuracy}%
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-center">
                  <span className="text-[11px] text-slate-500">{isBn ? 'সঠিক উত্তর' : 'Correct'}</span>
                  <p className="text-xl font-bold font-mono tabular-nums text-emerald-600 mt-0.5">
                    {correctCount}/{logs.length}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-center">
                  <span className="text-[11px] text-slate-500">{isBn ? 'আবার চর্চা' : 'Retry'}</span>
                  <p className="text-xl font-bold font-mono tabular-nums text-amber-600 mt-0.5">
                    {needsPracticeItems.length}
                  </p>
                </div>
              </div>

              {newlyCorrected > 0 && (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-200">
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>
                    {isBn
                      ? `দারুণ! ${newlyCorrected}টি ভুল সংশোধিত হয়েছে (+${newlyCorrected * 20} XP অর্জিত)।`
                      : `Nice work! Marked ${newlyCorrected} mistake(s) as corrected (+${newlyCorrected * 20} XP).`}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                {needsPracticeItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => startQuiz(needsPracticeItems)}
                    className="min-h-[40px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{isBn ? 'ভুলগুলো আবার কুইজ দিন' : 'Retry Missed'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStage('setup')}
                  className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {isBn ? 'নতুন কুইজ সেটআপ' : 'New Setup'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {isBn ? 'সম্পন্ন' : 'Done'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
