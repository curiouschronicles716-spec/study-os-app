import React, { useEffect, useState } from 'react';
import { CheckCircle2, Flame, Pencil, Play, Target, Timer, X } from 'lucide-react';
import { apiFetch } from '../utils/apiClient';
import { safeReadJson } from '../utils/safeFetch';

export interface FocusGoalStats {
  focusStreakDays: number;
  longestFocusStreak: number;
  todayFocusMinutes: number;
  todayPomodoros: number;
  todaySessionsCount: number;
  weeklyFocusMinutes: number;
  weeklyPomodoros: number;
  weeklySessionsCount: number;
  weeklyTargetHours: number;
  weeklyTargetMinutes: number;
  dailyTargetMinutes: number;
  weeklyProgressPercent: number;
  pomodoroUnitMins: number;
  weeklyDays: Array<{
    date: string;
    focusMinutes: number;
    sessionsCount: number;
    pomodoros: number;
    metDailyGoal: boolean;
  }>;
}

interface FocusStreakGoalCardProps {
  stats?: FocusGoalStats;
  isBn: boolean;
  onGoalUpdated: () => void;
  showFeedback: (message: string, type?: 'success' | 'error' | 'info') => void;
  onStartPomodoro?: () => void;
}

function formatDuration(mins: number, isBn: boolean): string {
  const safe = Math.max(0, Math.round(mins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return isBn ? `${m} মি.` : `${m}m`;
  if (m === 0) return isBn ? `${h} ঘ.` : `${h}h`;
  return isBn ? `${h} ঘ. ${m} মি.` : `${h}h ${m}m`;
}

function formatShortDay(isoDate: string, isBn: boolean): string {
  try {
    const dt = new Date(`${isoDate}T12:00:00Z`);
    return dt.toLocaleDateString(isBn ? 'bn-BD' : 'en-US', { weekday: 'short' });
  } catch {
    return isoDate.slice(5);
  }
}

export const FocusStreakGoalCard: React.FC<FocusStreakGoalCardProps> = ({
  stats,
  isBn,
  onGoalUpdated,
  showFeedback,
  onStartPomodoro,
}) => {
  const [editing, setEditing] = useState(false);
  const [weeklyHoursInput, setWeeklyHoursInput] = useState(stats?.weeklyTargetHours ?? 15);
  const [dailyMinsInput, setDailyMinsInput] = useState(stats?.dailyTargetMinutes ?? 60);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!stats || editing) return;
    setWeeklyHoursInput(stats.weeklyTargetHours);
    setDailyMinsInput(stats.dailyTargetMinutes);
  }, [stats, editing]);

  if (!stats) return null;

  const todayPercent =
    stats.dailyTargetMinutes > 0
      ? Math.min(100, Math.round((stats.todayFocusMinutes / stats.dailyTargetMinutes) * 100))
      : 0;

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/focus/weekly-goal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target_hours: weeklyHoursInput,
          daily_target_minutes: dailyMinsInput,
        }),
      });
      const out = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(out.error || 'Failed to update goal');
      setEditing(false);
      onGoalUpdated();
      showFeedback(
        isBn ? 'সাপ্তাহিক পড়াশোনার গোল ও দৈনিক টার্গেট আপডেট হয়েছে।' : 'Weekly and daily study goals updated.'
      );
    } catch (err) {
      showFeedback(
        (err as Error).message || (isBn ? 'গোল সংরক্ষণ করা যায়নি।' : 'Could not save study goal.'),
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Flame className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-snug">
              {isBn ? 'পমোডোরো ফোকাস স্ট্রিক ও সাপ্তাহিক গোল' : 'Pomodoro Focus Streak & Weekly Goal'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isBn
                ? `১ পমোডোরো = ~${stats.pomodoroUnitMins} মিনিট · দৈনিক লক্ষ্য ${stats.dailyTargetMinutes} মিনিট`
                : `1 Pomodoro = ~${stats.pomodoroUnitMins}m · Daily target ${stats.dailyTargetMinutes}m`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            {editing ? <X className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
            <span>{editing ? (isBn ? 'বাতিল' : 'Cancel') : isBn ? 'গোল সেট করুন' : 'Edit Goal'}</span>
          </button>

          {onStartPomodoro && (
            <button
              type="button"
              onClick={onStartPomodoro}
              className="min-h-[38px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isBn ? 'পমোডোরো শুরু' : 'Start Pomodoro'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Weekly & Daily Goal Editor */}
      {editing && (
        <form
          onSubmit={handleSaveGoal}
          className="rounded-xl border border-teal-200 dark:border-teal-900/70 bg-teal-50/50 dark:bg-teal-950/30 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
        >
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-200 block">
              {isBn ? 'সাপ্তাহিক লক্ষ্য (ঘণ্টা)' : 'Weekly Target (Hours)'}
            </label>
            <input
              type="number"
              min={1}
              max={140}
              value={weeklyHoursInput}
              onChange={(e) => setWeeklyHoursInput(Number(e.target.value))}
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-200 block">
              {isBn ? 'দৈনিক লক্ষ্য (মিনিট)' : 'Daily Target (Minutes)'}
            </label>
            <input
              type="number"
              min={10}
              max={600}
              step={5}
              value={dailyMinsInput}
              onChange={(e) => setDailyMinsInput(Number(e.target.value))}
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[40px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? (isBn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : isBn ? 'গোল সংরক্ষণ করুন' : 'Save Goal'}
          </button>
        </form>
      )}

      {/* 3 Core Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        {/* Streak */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{isBn ? 'ফোকাস স্ট্রিক' : 'Focus Streak'}</span>
            <Flame className="w-4 h-4 text-amber-500" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {stats.focusStreakDays} {isBn ? 'দিন' : 'days'}
          </p>
          <p className="text-[11px] font-mono tabular-nums text-slate-500">
            {isBn ? `সর্বোচ্চ স্ট্রিক: ${stats.longestFocusStreak} দিন` : `Best streak: ${stats.longestFocusStreak}d`}
          </p>
        </div>

        {/* Today's Pomodoros */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{isBn ? 'আজকের পমোডোরো' : "Today's Pomodoros"}</span>
            <Timer className="w-4 h-4 text-teal-600 dark:text-teal-400" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats.todayPomodoros}
            </p>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {stats.todayFocusMinutes}/{stats.dailyTargetMinutes} {isBn ? 'মি.' : 'm'} ({todayPercent}%)
            </span>
          </div>
          <progress
            value={todayPercent}
            max={100}
            className="w-full h-1.5 rounded-full overflow-hidden block accent-teal-600"
          />
        </div>

        {/* Weekly Study Goal */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{isBn ? 'সাপ্তাহিক পড়াশোনার গোল' : 'Weekly Study Goal'}</span>
            <Target className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-teal-600 dark:text-teal-400">
              {formatDuration(stats.weeklyFocusMinutes, isBn)}
            </p>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              / {stats.weeklyTargetHours} {isBn ? 'ঘ.' : 'h'} ({stats.weeklyProgressPercent}%)
            </span>
          </div>
          <progress
            value={stats.weeklyProgressPercent}
            max={100}
            className="w-full h-1.5 rounded-full overflow-hidden block accent-emerald-600"
          />
          <p className="text-[11px] font-mono tabular-nums text-slate-500">
            {isBn
              ? `গত ৭ দিনে ${stats.weeklyPomodoros} পমোডোরো · ${stats.weeklySessionsCount} সেশন`
              : `${stats.weeklyPomodoros} pomodoros · ${stats.weeklySessionsCount} sessions (7d)`}
          </p>
        </div>
      </div>

      {/* 7-Day Activity Strip */}
      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>{isBn ? 'গত ৭ দিনের ফোকাস ধারাবাহিকতা' : 'Last 7 Days Focus Consistency'}</span>
          <span className="font-mono tabular-nums">
            {stats.weeklyDays.filter((d) => d.metDailyGoal).length}/7 {isBn ? 'দিন লক্ষ্য পূরণ' : 'goals met'}
          </span>
        </div>

        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {stats.weeklyDays.map((day) => {
            const hasAny = day.focusMinutes > 0;
            return (
              <div
                key={day.date}
                title={`${day.date}: ${day.focusMinutes}m (${day.pomodoros} pomodoros)`}
                className={`rounded-xl border p-2 text-center space-y-1 transition-colors ${
                  day.metDailyGoal
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                    : hasAny
                    ? 'border-teal-200 dark:border-teal-900 bg-teal-50/50 dark:bg-teal-950/20 text-teal-800 dark:text-teal-200'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 text-slate-400'
                }`}
              >
                <p className="text-[10px] font-medium truncate">{formatShortDay(day.date, isBn)}</p>
                <div className="flex items-center justify-center min-h-[20px]">
                  {day.metDailyGoal ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <span className="text-xs font-mono tabular-nums font-bold">
                      {hasAny ? `${day.pomodoros}🍅` : '—'}
                    </span>
                  )}
                </div>
                <p className="text-[10px] font-mono tabular-nums">
                  {day.focusMinutes > 0 ? `${day.focusMinutes}m` : '0m'}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
