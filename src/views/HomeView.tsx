import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Circle,
  Play,
  RotateCcw,
  Sparkles,
  Target,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { StudyTaskItem } from '../types/study';
import { safeFetch } from '../utils/safeFetch';
import { FocusStreakGoalCard, type FocusGoalStats } from '../components/FocusStreakGoalCard';

interface HomeData {
  today: string;
  daily: {
    taskCount: number;
    completedCount: number;
    plannedMinutes: number;
    actualFocusMinutes: number;
    revisionsDueCount: number;
    tasks: StudyTaskItem[];
  };
  syllabus: {
    totalChapters?: number;
    completedChapters?: number;
    totalTopics: number;
    completedTopics: number;
    overallCompletionPercent: number;
    overallMasteryPercent: number;
    remainingEstimatedMinutes: number;
    bySubject: Array<{
      subjectId: number;
      subjectName: string;
      color: string;
      totalChapters?: number;
      completedChapters?: number;
      avgCompletion: number;
      avgMastery: number;
    }>;
  };
  revisionsDue: Array<{
    id: number;
    topic_id: number;
    topic_name: string;
    subject_name: string;
    scheduled_date: string;
  }>;
  upcomingExams: Array<{
    id: number;
    name: string;
    category: string;
    exam_date: string;
    remainingDays: number;
    totalTopics: number;
    completedTopics: number;
    readinessPercent: number;
  }>;
  motivation: {
    totalXp: number;
    level: number;
    streakDays: number;
  };
  focusGoal?: FocusGoalStats;
  unfinishedDebtCount: number;
  latestReport: {
    id: number;
    reportType: string;
    riskLevel: string;
    createdAt: string;
    summary: { overallAssessment?: string; whatShouldBeImproved?: string[] };
  } | null;
}

export const HomeView: React.FC = () => {
  const { language, t, setActiveTab, startFocusSession, dataVersion, bumpDataVersion, showActionFeedback } = useApp();
  const isBn = language === 'bn';
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);

  const loadHome = useCallback(async () => {
    setLoading(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const res = await safeFetch(`/api/home?date=${today}`);
      if (res?.ok) {
        setData(await res.json());
      }
    } catch {
      // ignore transient network error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHome();
  }, [loadHome, dataVersion]);

  const handleSeedHsc = async () => {
    setSeeding(true);
    try {
      const res = await safeFetch('/api/onboarding/seed-hsc', { method: 'POST' });
      if (res?.ok) {
        bumpDataVersion();
        showActionFeedback(isBn ? 'HSC স্টার্টার সিলেবাস লোড হয়েছে!' : 'HSC starter syllabus loaded!');
      } else {
        showActionFeedback(isBn ? 'স্টার্টার সিলেবাস লোড করা যায়নি।' : 'Could not load starter syllabus.', 'error');
      }
    } catch {
      showActionFeedback(isBn ? 'নেটওয়ার্ক ত্রুটি, আবার চেষ্টা করুন।' : 'Network error, please retry.', 'error');
    } finally {
      setSeeding(false);
    }
  };

  const toggleTaskDone = async (task: StudyTaskItem) => {
    const nextStatus = task.status === 'completed' ? 'pending' : 'completed';
    try {
      const res = await safeFetch(`/api/tasks/${task.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res?.ok) {
        bumpDataVersion();
        showActionFeedback(
          nextStatus === 'completed'
            ? isBn ? `সম্পন্ন হয়েছে: ${task.title}` : `Completed: ${task.title}`
            : isBn ? `আবার পেন্ডিং করা হয়েছে: ${task.title}` : `Marked pending: ${task.title}`,
          nextStatus === 'completed' ? 'success' : 'info'
        );
      }
    } catch {
      showActionFeedback(isBn ? 'টাস্ক আপডেট করা যায়নি।' : 'Could not update task.', 'error');
    }
  };

  const getGreeting = () => {
    const h = new Date().getHours();
    if (h < 12) return t('greetingMorning');
    if (h < 17) return t('greetingAfternoon');
    if (h < 21) return t('greetingEvening');
    return t('greetingNight');
  };

  if (loading && !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-24 rounded-2xl bg-slate-200 dark:bg-slate-800" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="h-44 rounded-2xl bg-slate-200 dark:bg-slate-800" />
          <div className="h-44 rounded-2xl bg-slate-200 dark:bg-slate-800" />
        </div>
      </div>
    );
  }

  const nextTask = data?.daily.tasks.find((x) => x.status !== 'completed' && x.task_type !== 'rest');
  const taskPercent = data && data.daily.taskCount > 0
    ? Math.round((data.daily.completedCount / data.daily.taskCount) * 100)
    : 0;

  return (
    <div className="space-y-6">
      {/* Greeting & Date Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {new Date().toLocaleDateString(isBn ? 'bn-BD' : 'en-US', {
              weekday: 'long',
              year: 'numeric',
              month: 'long',
              day: 'numeric',
            })}
            {data && ` · ${isBn ? 'ধারাবাহিকতা' : 'Streak'}: ${data.motivation.streakDays}d · ${data.motivation.totalXp} XP`}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 mt-1 text-balance">
            {getGreeting()}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('planner')}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            {isBn ? 'আজকের প্ল্যান দেখুন' : 'Open Planner'}
          </button>
        </div>
      </section>

      {/* First-run / Empty Master Syllabus Callout */}
      {data && data.syllabus.totalTopics === 0 && (data.syllabus.totalChapters ?? 0) === 0 && (
        <section className="rounded-2xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30 p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
              {t('loadStarterTitle')}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{t('loadStarterDesc')}</p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedHsc}
              className="min-h-[44px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-medium cursor-pointer disabled:opacity-60"
            >
              {seeding ? t('loading') : t('loadStarterBtn')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('academics')}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {t('createManualBtn')}
            </button>
          </div>
        </section>
      )}

      {/* Primary Focal Action Row: Next Session + Today Progress */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-teal-600 dark:text-teal-400">{t('nextSession')}</p>
              {nextTask ? (
                <>
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                    {nextTask.title}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {[nextTask.subject_name, nextTask.topic_name, `${nextTask.estimated_minutes} ${t('mins')}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </>
              ) : (
                <>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-1">
                    {isBn ? 'আজকের কোনো নির্ধারিত সেশন বাকি নেই' : 'No pending tasks scheduled for today'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {isBn
                      ? 'প্ল্যানার থেকে কাজ যোগ করুন অথবা একটি ফ্রি ফোকাস সেশন শুরু করুন।'
                      : 'Add tasks in Planner or launch a quick focus session.'}
                  </p>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() =>
                startFocusSession({
                  taskId: nextTask?.id ?? null,
                  subjectId: nextTask?.subject_id ?? null,
                  topicId: nextTask?.topic_id ?? null,
                  taskTitle: nextTask?.title ?? (isBn ? 'আজকের ফোকাস সেশন' : 'Today Focus Session'),
                  subjectName: nextTask?.subject_name ?? '',
                  topicName: nextTask?.topic_name ?? '',
                  plannedMinutes: nextTask?.estimated_minutes ?? undefined,
                })
              }
              className="min-h-[44px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-medium inline-flex items-center gap-2 shrink-0 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              <span>{t('focusStart')}</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div>
              <span className="text-xs text-slate-500 dark:text-slate-400">{t('completedTasks')}</span>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {data?.daily.completedCount ?? 0}/{data?.daily.taskCount ?? 0}
              </p>
            </div>
            <div>
              <span className="text-xs text-slate-500 dark:text-slate-400">{t('focusMinutes')}</span>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {data?.daily.actualFocusMinutes ?? 0} {t('mins')}
              </p>
            </div>
            <div>
              <span className="text-xs text-slate-500 dark:text-slate-400">{t('todayProgress')}</span>
              <p className="text-xl font-bold font-mono tabular-nums text-teal-600 dark:text-teal-400 mt-0.5">
                {taskPercent}%
              </p>
            </div>
          </div>
        </div>

        {/* Upcoming Examination Milestone */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('upcomingExams')}</span>
              <CalendarClock className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            </div>
            {data && data.upcomingExams.length > 0 ? (
              <div className="mt-3 space-y-3">
                {data.upcomingExams.slice(0, 2).map((ex) => (
                  <div key={ex.id} className="pb-3 last:pb-0 border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words">{ex.name}</h3>
                      <span className="text-xs font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                        {ex.remainingDays} {t('daysLeft')}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                      {ex.exam_date} · {ex.completedTopics}/{ex.totalTopics} {t('topics')} · {ex.readinessPercent}%
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-4">
                {isBn ? 'কোনো পরীক্ষা এখনো নির্ধারিত হয়নি।' : 'No examination milestones scheduled yet.'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('planner')}
            className="mt-4 text-xs font-medium text-teal-600 dark:text-teal-400 inline-flex items-center gap-1 hover:underline cursor-pointer"
          >
            <span>{isBn ? 'টাইমলাইন ও পরীক্ষা দেখুন' : 'Manage Timeline & Exams'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* Pomodoro / Focus Streak & Weekly Study Goal */}
      <FocusStreakGoalCard
        stats={data?.focusGoal}
        isBn={isBn}
        onGoalUpdated={bumpDataVersion}
        showFeedback={showActionFeedback}
        onStartPomodoro={() =>
          startFocusSession({
            taskId: nextTask?.id ?? null,
            subjectId: nextTask?.subject_id ?? null,
            topicId: nextTask?.topic_id ?? null,
            taskTitle: nextTask?.title ?? (isBn ? 'পমোডোরো ফোকাস সেশন' : 'Pomodoro Focus Session'),
            subjectName: nextTask?.subject_name ?? '',
            topicName: nextTask?.topic_name ?? '',
            plannedMinutes: nextTask?.estimated_minutes ?? undefined,
          })
        }
      />

      {/* Daily Checklist + Revision Reminders */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t('dailyChecklist')}</h2>
            <button
              type="button"
              onClick={() => setActiveTab('planner')}
              className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
            >
              {isBn ? '+ কাজ যোগ করুন' : '+ Add Task'}
            </button>
          </div>
          {data && data.daily.tasks.length > 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.daily.tasks.slice(0, 6).map((task) => {
                const done = task.status === 'completed';
                return (
                  <div key={task.id} className="py-2.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleTaskDone(task)}
                      className="flex items-start gap-3 min-w-0 text-left flex-1 min-h-[40px] cursor-pointer"
                    >
                      {done ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <Circle className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm font-medium leading-snug break-words ${done ? 'line-through text-slate-400' : 'text-slate-900 dark:text-slate-100'}`}>
                          {task.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 break-words mt-0.5">
                          {[task.subject_name, t(task.time_block), `${task.estimated_minutes} ${t('mins')}`].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                    </button>
                    {!done && (
                      <button
                        type="button"
                        onClick={() =>
                          startFocusSession({
                            taskId: task.id,
                            subjectId: task.subject_id,
                            topicId: task.topic_id,
                            taskTitle: task.title,
                            subjectName: task.subject_name || '',
                            topicName: task.topic_name || '',
                            plannedMinutes: task.estimated_minutes,
                          })
                        }
                        aria-label="Start focus"
                        className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-teal-600 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950 cursor-pointer"
                      >
                        <Play className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
              {isBn ? 'আজকের জন্য কোনো টাস্ক তৈরি করা হয়নি।' : 'No daily tasks planned yet.'}
            </p>
          )}
        </div>

        {/* Revision Reminders & Study Debt Alert */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t('dueRevisions')}</h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('revision')}
                className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
              >
                {isBn ? 'রিভিশন ইনবক্স' : 'Open Inbox'}
              </button>
            </div>
            {data && data.revisionsDue.length > 0 ? (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.revisionsDue.map((r) => (
                  <div key={r.id} className="py-2.5 flex items-start sm:items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug break-words">{r.topic_name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 break-words mt-0.5">
                        {r.subject_name} · {r.scheduled_date}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('revision')}
                      className="text-xs font-medium text-teal-600 dark:text-teal-400 shrink-0 cursor-pointer"
                    >
                      {isBn ? 'রিভাইজ করুন' : 'Review'}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                {isBn ? 'আজ কোনো বকেয়া রিভিশন নেই।' : 'All scheduled revisions are up to date.'}
              </p>
            )}
          </div>

          {data && data.unfinishedDebtCount > 0 && (
            <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {isBn
                      ? `${data.unfinishedDebtCount}টি অসমাপ্ত কাজ রিকভারির অপেক্ষায়`
                      : `${data.unfinishedDebtCount} unfinished tasks need gentle recovery`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('planner')}
                className="text-xs font-semibold text-amber-700 dark:text-amber-300 hover:underline shrink-0 cursor-pointer"
              >
                {isBn ? 'রিকভার করুন' : 'Recover'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Syllabus Progress & Latest AI Observation */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t('syllabusOverview')}</h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {(data?.syllabus.totalChapters ?? 0) > 0
                ? `${data?.syllabus.completedChapters ?? 0}/${data?.syllabus.totalChapters ?? 0} ${isBn ? 'অধ্যায়' : 'ch'}`
                : `${data?.syllabus.completedTopics ?? 0}/${data?.syllabus.totalTopics ?? 0} ${t('topics')}`}{' '}
              · {Math.round((data?.syllabus.remainingEstimatedMinutes ?? 0) / 60)} {t('hours')} {isBn ? 'বাকি' : 'left'}
            </span>
          </div>

          {data && data.syllabus.bySubject.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {data.syllabus.bySubject.map((s) => (
                <div key={s.subjectId} className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200 leading-snug break-words">{s.subjectName}</span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {s.avgCompletion}% · {t('mastery')} {s.avgMastery}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full rounded-full transition-all" style={{ width: `${s.avgCompletion}%`, backgroundColor: s.color }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('noData')}</p>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t('latestAiInsight')}</h2>
              </div>
              <Target className="w-4 h-4 text-slate-400" />
            </div>
            {data?.latestReport ? (
              <div className="space-y-2 mt-2">
                <p className="text-xs font-medium text-teal-600 dark:text-teal-400">
                  {data.latestReport.reportType} · {data.latestReport.riskLevel}
                </p>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-4">
                  {data.latestReport.summary.overallAssessment ||
                    data.latestReport.summary.whatShouldBeImproved?.[0] ||
                    (isBn ? 'রিপোর্ট দেখতে প্ল্যানার বা অ্যানালিটিক্স খুলুন।' : 'Open Planner or Analytics to view the full report.')}
                </p>
              </div>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-3 leading-relaxed">
                {isBn
                  ? 'আপনার দৈনিক বা সাপ্তাহিক প্ল্যান তৈরি করে "AI প্ল্যান অডিট" চালালে এখানে প্রমাণ-ভিত্তিক পর্যবেক্ষণ দেখা যাবে।'
                  : 'Create a daily or weekly plan and run AI Plan Audit to see evidence-based insights here.'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('assistant')}
            className="mt-4 text-xs font-medium text-teal-600 dark:text-teal-400 inline-flex items-center gap-1 hover:underline cursor-pointer"
          >
            <span>{isBn ? 'AI সহায়কের সাথে কথা বলুন' : 'Ask AI Assistant'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>
    </div>
  );
};
