import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Award, BarChart3, Clock, Flame, Play, Plus, RefreshCw, ShieldCheck, Smartphone, Sparkles, Square, Trash2, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  classifyAndroidAppCategory,
  getNativeAppUsageRange,
  openUsageAccessSettings,
} from '../native/studyOsNative';
import { apiFetch } from '../utils/apiClient';
import { safeFetch, safeReadJson } from '../utils/safeFetch';
import { FocusStreakGoalCard, type FocusGoalStats } from '../components/FocusStreakGoalCard';

interface AnalyticsPayload {
  rangeMetrics: {
    totalTasks: number;
    completedTasks: number;
    plannedMinutes: number;
    actualFocusMinutes: number;
    adherencePercent: number;
    focusSessionsCount: number;
    totalDistractions: number;
    revisionsCompleted: number;
    mistakesLogged: number;
    subjectFocusMinutes: Record<string, number>;
  };
  motivation: {
    totalXp: number;
    level: number;
    streakDays: number;
    focusCompleted: number;
    revisionsDone: number;
    mistakesFixed: number;
    badges: Array<{ id: string; earned: boolean; progress: number; target: number }>;
  };
  focusGoal?: FocusGoalStats;
  dailySeries: Array<{ date: string; focusMinutes: number; plannedMinutes: number }>;
  reports: Array<{
    id: number;
    report_type: string;
    target_key: string;
    risk_level: string;
    created_at: string;
    summary: {
      recordedFacts?: string[];
      aiInterpretations?: string[];
      whatWentWell?: string[];
      whatDidNotGoAsPlanned?: string[];
      whatCausedDifference?: string;
      whatShouldBeImproved?: string[];
      overallAssessment?: string;
    };
  }>;
}

interface UsageAppSummary {
  app_name: string;
  package_name: string;
  category: string;
  source: string;
  total_minutes: number;
  focus_minutes: number;
  open_count: number;
}

export const AnalyticsView: React.FC = () => {
  const {
    language,
    t,
    dataVersion,
    bumpDataVersion,
    setActiveTab,
    showActionFeedback,
    nativeCaps,
    syncNativeAppUsage,
  } = useApp();
  const isBn = language === 'bn';
  const [syncingUsage, setSyncingUsage] = useState(false);

  const [range, setRange] = useState<'7d' | '30d'>('7d');
  const [usageRange, setUsageRange] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const usageDays = usageRange === 'daily' ? 1 : usageRange === 'weekly' ? 7 : 30;
  const didMountSyncRef = useRef(false);

  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [focusHistory, setFocusHistory] = useState<Array<Record<string, unknown>>>([]);
  const [usageData, setUsageData] = useState<{
    records: Array<Record<string, unknown>>;
    byCategory: Array<{ category: string; total_minutes: number; focus_minutes: number }>;
    byApp: UsageAppSummary[];
    totals: { total_minutes: number; focus_minutes: number; distracting_minutes: number };
  }>({
    records: [],
    byCategory: [],
    byApp: [],
    totals: { total_minutes: 0, focus_minutes: 0, distracting_minutes: 0 },
  });

  // Usage logger form
  const [appName, setAppName] = useState('');
  const [appCat, setAppCat] = useState('Study');
  const [appMins, setAppMins] = useState(30);
  const [duringFocus, setDuringFocus] = useState(false);

  // Quick In-Browser Stopwatch
  const [timerAppName, setTimerAppName] = useState('YouTube');
  const [timerCategory, setTimerCategory] = useState('Study');
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState(0);
  const [importMsg, setImportMsg] = useState('');

  // Performance Report Generator
  const [genPeriod, setGenPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [genLoading, setGenLoading] = useState(false);
  const [genError, setGenError] = useState('');

  const loadAnalytics = useCallback(async () => {
    try {
      const [an, fh, us] = await Promise.all([
        safeFetch(`/api/analytics/overview?range=${range}`),
        safeFetch('/api/focus/history'),
        safeFetch(`/api/usage?days=${usageDays}`),
      ]);
      if (an?.ok) setData(await an.json());
      if (fh?.ok) setFocusHistory((await fh.json()).sessions || []);

      let finalUsage = us?.ok
        ? await us.json()
        : {
            records: [],
            byCategory: [],
            byApp: [],
            totals: { total_minutes: 0, focus_minutes: 0, distracting_minutes: 0 },
          };

      // For Weekly (7d) & Monthly (30d) on Android, query UsageStatsManager directly for accurate multi-day OS stats
      if (nativeCaps.isNativeAndroid && nativeCaps.usageAccessGranted && usageDays > 1) {
        const nativeRange = await getNativeAppUsageRange(usageDays);
        if (nativeRange.granted && Array.isArray(nativeRange.apps) && nativeRange.apps.length > 0) {
          const manualRecords = ((finalUsage.records || []) as Array<Record<string, unknown>>).filter(
            (r) => String(r.source || '') !== 'android_native'
          );
          const catMap = new Map<string, { category: string; total_minutes: number; focus_minutes: number }>();
          const appMap = new Map<string, UsageAppSummary>();
          let totalMinutes = 0;
          let focusMinutes = 0;
          let distractingMinutes = 0;

          for (const a of nativeRange.apps) {
            const mins = Math.max(0, Math.round(Number(a.minutes || 0)));
            if (mins <= 0) continue;
            const name = a.appName || a.packageName;
            const cat = classifyAndroidAppCategory(name, a.packageName);
            totalMinutes += mins;
            if (cat === 'Entertainment' || cat === 'Social Media' || cat === 'Gaming') {
              distractingMinutes += mins;
            }
            const cEntry = catMap.get(cat) ?? { category: cat, total_minutes: 0, focus_minutes: 0 };
            cEntry.total_minutes += mins;
            catMap.set(cat, cEntry);

            const key = name.toLowerCase();
            const existing = appMap.get(key);
            if (existing) {
              existing.total_minutes += mins;
            } else {
              appMap.set(key, {
                app_name: name,
                package_name: a.packageName,
                category: cat,
                source: 'android_native',
                total_minutes: mins,
                focus_minutes: 0,
                open_count: 1,
              });
            }
          }

          for (const r of manualRecords) {
            const mins = Number(r.durationMinutes || 0);
            const cat = String(r.category || 'Other');
            const focusM = r.duringFocus ? mins : 0;
            totalMinutes += mins;
            focusMinutes += focusM;
            if (cat === 'Entertainment' || cat === 'Social Media' || cat === 'Gaming') {
              distractingMinutes += mins;
            }
            const cEntry = catMap.get(cat) ?? { category: cat, total_minutes: 0, focus_minutes: 0 };
            cEntry.total_minutes += mins;
            cEntry.focus_minutes += focusM;
            catMap.set(cat, cEntry);

            const rName = String(r.appName || 'App');
            const key = rName.toLowerCase();
            const existing = appMap.get(key);
            if (existing) {
              existing.total_minutes += mins;
              existing.focus_minutes += focusM;
              existing.open_count += Number(r.openCount || 1);
            } else {
              appMap.set(key, {
                app_name: rName,
                package_name: String(r.packageName || ''),
                category: cat,
                source: String(r.source || 'manual'),
                total_minutes: mins,
                focus_minutes: focusM,
                open_count: Number(r.openCount || 1),
              });
            }
          }

          finalUsage = {
            records: finalUsage.records || [],
            byCategory: Array.from(catMap.values()).sort((a, b) => b.total_minutes - a.total_minutes),
            byApp: Array.from(appMap.values()).sort((a, b) => b.total_minutes - a.total_minutes).slice(0, 35),
            totals: {
              total_minutes: totalMinutes,
              focus_minutes: focusMinutes,
              distracting_minutes: distractingMinutes,
            },
          };
        }
      }

      setUsageData(finalUsage);
    } catch {
      // ignore transient network errors
    }
  }, [nativeCaps.isNativeAndroid, nativeCaps.usageAccessGranted, range, usageDays]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics, dataVersion]);

  // Silently sync today's native Android UsageStats when Analytics opens
  useEffect(() => {
    if (!nativeCaps.isNativeAndroid || !nativeCaps.usageAccessGranted || didMountSyncRef.current) return;
    didMountSyncRef.current = true;
    syncNativeAppUsage(true).catch(() => {});
  }, [nativeCaps.isNativeAndroid, nativeCaps.usageAccessGranted, syncNativeAppUsage]);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => setTimerSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const stopAndLogTimer = async () => {
    setTimerRunning(false);
    const mins = Math.max(1, Math.round(timerSeconds / 60));
    if (timerAppName.trim()) {
      try {
        await safeFetch('/api/usage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            app_name: timerAppName.trim(),
            category: timerCategory,
            duration_minutes: mins,
            during_focus: false,
            source: 'stopwatch',
          }),
        });
        bumpDataVersion();
        showActionFeedback(
          isBn ? `${timerAppName.trim()}-এর ${mins} মিনিট ব্যবহার সংরক্ষিত হয়েছে।` : `Logged ${mins}m for ${timerAppName.trim()}.`
        );
      } catch {
        showActionFeedback(isBn ? 'ব্যবহার সংরক্ষণ করা যায়নি।' : 'Could not log usage.', 'error');
      }
    }
    setTimerSeconds(0);
  };

  const handleUsageFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportMsg('');
    try {
      const text = await file.text();
      let items: Array<{ app_name: string; category?: string; duration_minutes: number; record_date?: string; open_count?: number }> = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed.records) ? parsed.records : Array.isArray(parsed.items) ? parsed.items : [];
        items = rawList.map((r: Record<string, unknown>) => ({
          app_name: String(r.app_name || r.appName || r.app || '').trim(),
          category: String(r.category || 'Other'),
          duration_minutes: Number(r.duration_minutes ?? r.durationMinutes ?? r.minutes ?? 0),
          record_date: r.record_date || r.recordDate ? String(r.record_date || r.recordDate) : undefined,
          open_count: Number(r.open_count ?? r.openCount ?? 1),
        }));
      } else {
        const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        lines.forEach((line, idx) => {
          const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
          if (idx === 0 && /app/i.test(cols[0])) return;
          const name = cols[0];
          const mins = Number(cols[1]);
          if (name && Number.isFinite(mins)) {
            items.push({
              app_name: name,
              duration_minutes: mins,
              category: cols[2] || 'Other',
              record_date: cols[3] || undefined,
            });
          }
        });
      }
      if (items.length === 0) throw new Error(isBn ? 'ফাইলে বৈধ অ্যাপ ব্যবহারের ডেটা পাওয়া যায়নি।' : 'No valid usage records found in file.');
      const res = await apiFetch('/api/usage/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Import failed');
      const msg = isBn ? `${out.imported}টি অ্যাপের ব্যবহার যুক্ত হয়েছে।` : `Imported ${out.imported} app usage record(s).`;
      setImportMsg(msg);
      showActionFeedback(msg);
      bumpDataVersion();
    } catch (err) {
      const msg = (err as Error).message;
      setImportMsg(msg);
      showActionFeedback(msg, 'error');
    } finally {
      e.target.value = '';
    }
  };

  const generatePerfReport = async () => {
    setGenLoading(true);
    setGenError('');
    try {
      const today = new Date().toISOString().slice(0, 10);
      const key = genPeriod === 'monthly' ? today.slice(0, 7) : today;
      const res = await apiFetch('/api/ai/performance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodType: genPeriod, targetKey: key }),
      });
      const out = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(out.error || 'Failed');
      bumpDataVersion();
      showActionFeedback(isBn ? 'পারফরম্যান্স বিশ্লেষণ রিপোর্ট তৈরি হয়েছে।' : 'Performance report generated.');
    } catch (err) {
      const msg = (err as Error).message;
      setGenError(msg);
      showActionFeedback(msg, 'error');
    } finally {
      setGenLoading(false);
    }
  };

  const logAppUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appName.trim()) {
      showActionFeedback(isBn ? 'অ্যাপের নাম লিখুন।' : 'Enter an app name.', 'error');
      return;
    }
    try {
      const name = appName.trim();
      await safeFetch('/api/usage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_name: name,
          category: appCat,
          duration_minutes: appMins,
          during_focus: duringFocus,
        }),
      });
      setAppName('');
      bumpDataVersion();
      showActionFeedback(isBn ? `${name}-এর ${appMins} মিনিট ব্যবহার যুক্ত হয়েছে।` : `Logged ${appMins}m for ${name}.`);
    } catch {
      showActionFeedback(isBn ? 'অ্যাপ ব্যবহার যুক্ত করা যায়নি।' : 'Failed to log usage.', 'error');
    }
  };

  const maxBar = Math.max(60, ...(data?.dailySeries.map((d) => Math.max(d.focusMinutes, d.plannedMinutes)) ?? [60]));
  const maxAppMins = Math.max(1, ...(usageData.byApp?.map((a) => a.total_minutes) ?? [1]));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <h1 className="text-xl sm:text-2xl font-bold">{t('navAnalytics')}</h1>
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 self-start">
          {(['7d', '30d'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-medium cursor-pointer ${
                range === r ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {r === '7d' ? (isBn ? 'গত ৭ দিন' : 'Last 7 Days') : (isBn ? 'গত ৩০ দিন' : 'Last 30 Days')}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Summary */}
      {data && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <span className="text-xs text-slate-500">{isBn ? 'মোট ফোকাস সময়' : 'Total Focus Time'}</span>
            <p className="text-2xl font-bold font-mono tabular-nums mt-1">{data.rangeMetrics.actualFocusMinutes}m</p>
            <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
              {data.rangeMetrics.focusSessionsCount} {isBn ? 'সেশন' : 'sessions'} · {data.rangeMetrics.totalDistractions} {isBn ? 'বিচ্যুতি' : 'distractions'}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <span className="text-xs text-slate-500">{isBn ? 'পরিকল্পনা বনাম প্রকৃত' : 'Plan Adherence'}</span>
            <p className="text-2xl font-bold font-mono tabular-nums text-teal-600 dark:text-teal-400 mt-1">
              {data.rangeMetrics.adherencePercent}%
            </p>
            <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
              {data.rangeMetrics.completedTasks}/{data.rangeMetrics.totalTasks} {isBn ? 'কাজ' : 'tasks'}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <span className="text-xs text-slate-500">{isBn ? 'সম্পন্ন রিভিশন' : 'Revisions Completed'}</span>
            <p className="text-2xl font-bold font-mono tabular-nums mt-1">{data.rangeMetrics.revisionsCompleted}</p>
            <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
              {data.rangeMetrics.mistakesLogged} {isBn ? 'ভুল নথিভুক্ত' : 'mistakes logged'}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <span className="text-xs text-slate-500">{isBn ? 'ধারাবাহিকতা ও XP' : 'Consistency & XP'}</span>
            <p className="text-2xl font-bold font-mono tabular-nums mt-1 flex items-center gap-1.5">
              <Flame className="w-5 h-5 text-amber-500" />
              <span>{data.motivation.streakDays}d</span>
            </p>
            <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
              Lv.{data.motivation.level} · {data.motivation.totalXp} XP
            </p>
          </div>
        </section>
      )}

      {/* Pomodoro / Focus Streak & Weekly Study Goal */}
      <FocusStreakGoalCard
        stats={data?.focusGoal}
        isBn={isBn}
        onGoalUpdated={bumpDataVersion}
        showFeedback={showActionFeedback}
      />

      {/* Plan vs Actual Daily Trend Chart + Motivation Badges */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-teal-600" />
              <span>{isBn ? 'পরিকল্পিত বনাম প্রকৃত ফোকাস (মিনিট)' : 'Planned vs Actual Focus (Minutes)'}</span>
            </h2>
            <span className="text-xs text-slate-400">{isBn ? 'সবুজ: প্রকৃত · ধূসর: পরিকল্পিত' : 'Teal: Actual · Slate: Planned'}</span>
          </div>

          <div className="h-44 flex items-end gap-1.5 pt-4 overflow-x-auto">
            {data?.dailySeries.map((day) => {
              const pH = Math.round((day.plannedMinutes / maxBar) * 100);
              const fH = Math.round((day.focusMinutes / maxBar) * 100);
              return (
                <div key={day.date} className="flex-1 min-w-[20px] flex flex-col items-center gap-1 h-full justify-end">
                  <div className="w-full flex items-end justify-center gap-0.5 h-32">
                    <div className="w-2.5 rounded-t bg-slate-200 dark:bg-slate-700" style={{ height: `${Math.max(4, pH)}%` }} title={`Planned: ${day.plannedMinutes}m`} />
                    <div className="w-2.5 rounded-t bg-teal-600" style={{ height: `${Math.max(4, fH)}%` }} title={`Focus: ${day.focusMinutes}m`} />
                  </div>
                  <span className="text-[10px] font-mono tabular-nums text-slate-400">{day.date.slice(5)}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Award className="w-4 h-4 text-teal-600" />
            <span>{t('tabMotivation')}</span>
          </h2>
          <div className="space-y-2.5">
            {data?.motivation.badges.map((b) => (
              <div key={b.id} className="flex items-center justify-between text-xs py-1.5 border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                <span className={b.earned ? 'font-semibold text-teal-600 dark:text-teal-400' : 'text-slate-500'}>
                  {b.id.replace('_', ' ')}
                </span>
                <span className="font-mono tabular-nums text-slate-400">
                  {b.progress}/{b.target} {b.earned ? '✓' : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* AI Performance Analyst */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-600" />
              <span>{t('tabReports')}</span>
            </h2>
            <p className="text-xs text-slate-500">
              {isBn
                ? 'রেকর্ড করা তথ্য এবং AI ব্যাখ্যা স্পষ্টভাবে আলাদা করে দেখানো হয়।'
                : 'Separates verified recorded facts from Gemini interpretations.'}
            </p>
          </div>
          <div className="flex items-center gap-2 min-w-0 max-w-full">
            <select
              value={genPeriod}
              onChange={(e) => setGenPeriod(e.target.value as 'daily' | 'weekly' | 'monthly')}
              className="min-h-[40px] min-w-0 max-w-full truncate px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="daily">{t('tabDaily')}</option>
              <option value="weekly">{t('tabWeekly')}</option>
              <option value="monthly">{t('tabMonthly')}</option>
            </select>
            <button
              type="button"
              disabled={genLoading}
              onClick={generatePerfReport}
              className="min-h-[40px] px-4 rounded-xl bg-teal-600 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              {genLoading ? t('loading') : isBn ? 'রিপোর্ট তৈরি করুন' : 'Generate Report'}
            </button>
          </div>
        </div>

        {genError && <p className="text-xs text-rose-600">{genError}</p>}

        <div className="space-y-3">
          {data?.reports.filter((r) => r.report_type.startsWith('perf_')).map((rep) => (
            <div key={rep.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              <div className="flex justify-between font-mono text-slate-400">
                <span>{rep.report_type.toUpperCase()} · {rep.target_key}</span>
                <span>{rep.created_at}</span>
              </div>
              {rep.summary.recordedFacts && (
                <div>
                  <strong className="text-slate-700 dark:text-slate-200">{isBn ? 'রেকর্ডকৃত তথ্য:' : 'Recorded Facts:'}</strong>{' '}
                  {rep.summary.recordedFacts.join(' · ')}
                </div>
              )}
              {rep.summary.whatWentWell && (
                <div className="text-emerald-700 dark:text-emerald-400">
                  <strong>{isBn ? 'যা ভালো হয়েছে:' : 'What went well:'}</strong> {rep.summary.whatWentWell.join(' · ')}
                </div>
              )}
              {rep.summary.whatDidNotGoAsPlanned && (
                <div className="text-amber-700 dark:text-amber-400">
                  <strong>{isBn ? 'যা পরিকল্পনামতো হয়নি:' : 'What missed:'}</strong> {rep.summary.whatDidNotGoAsPlanned.join(' · ')}
                </div>
              )}
              {rep.summary.whatCausedDifference && (
                <div><strong>{isBn ? 'কারণ:' : 'Cause:'}</strong> {rep.summary.whatCausedDifference}</div>
              )}
              {rep.summary.whatShouldBeImproved && (
                <div className="text-teal-700 dark:text-teal-300">
                  <strong>{isBn ? 'উন্নতির ক্ষেত্র:' : 'Improvements:'}</strong> {rep.summary.whatShouldBeImproved.join(' · ')}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Digital Behavior (24h Mobile Companion Sync + CSV Import + Timer + Top Apps) & Focus History */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-teal-600" />
              <span>{t('tabBehavior')}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2.5">
              {nativeCaps.isNativeAndroid ? (
                <>
                  <button
                    type="button"
                    disabled={syncingUsage}
                    onClick={async () => {
                      setSyncingUsage(true);
                      await syncNativeAppUsage();
                      setSyncingUsage(false);
                    }}
                    className="min-h-[34px] px-3 rounded-lg bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingUsage ? 'animate-spin' : ''}`} />
                    <span>{isBn ? 'ফোনের স্ক্রিন টাইম সিঙ্ক করুন' : 'Sync Phone Usage'}</span>
                  </button>
                  {!nativeCaps.usageAccessGranted && (
                    <button
                      type="button"
                      onClick={() => openUsageAccessSettings()}
                      className="min-h-[34px] px-2.5 rounded-lg border border-amber-500 text-amber-600 dark:text-amber-400 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{isBn ? 'Usage Access চালু করুন' : 'Enable Usage Access'}</span>
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  {isBn ? 'অ্যান্ড্রয়েড অ্যাপ অনুমতি ও সেটিংস' : 'Android Permissions & Settings'}
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await apiFetch('/api/usage', { method: 'DELETE' });
                    if (!res.ok) throw new Error('Delete failed');
                    bumpDataVersion();
                    showActionFeedback(isBn ? 'অ্যাপ ব্যবহার ইতিহাস মুছে ফেলা হয়েছে।' : 'App usage history cleared.', 'info');
                  } catch {
                    showActionFeedback(isBn ? 'ইতিহাস মুছে ফেলা যায়নি।' : 'Could not clear usage history.', 'error');
                  }
                }}
                className="text-xs text-rose-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isBn ? 'ইতিহাস মুছুন' : 'Clear'}</span>
              </button>
            </div>
          </div>

          {/* Daily / Weekly / Monthly Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs">
              {([
                ['daily', isBn ? 'আজ (Daily)' : 'Today'],
                ['weekly', isBn ? 'সাপ্তাহিক (৭ দিন)' : 'Weekly (7d)'],
                ['monthly', isBn ? 'মাসিক (৩০ দিন)' : 'Monthly (30d)'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setUsageRange(key)}
                  className={`min-h-[32px] px-3 rounded-lg font-medium cursor-pointer transition-colors ${
                    usageRange === key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-400 font-mono">
              {usageRange === 'daily'
                ? isBn ? 'আজকের ডেটা' : 'Today only'
                : usageRange === 'weekly'
                ? isBn ? 'গত ৭ দিন' : 'Last 7 days'
                : isBn ? 'গত ৩০ দিন' : 'Last 30 days'}
            </span>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            {nativeCaps.isNativeAndroid
              ? isBn
                ? 'অ্যান্ড্রয়েড UsageStatsManager থেকে দৈনিক, সাপ্তাহিক ও মাসিক স্ক্রিন টাইম সরাসরি সিঙ্ক হচ্ছে। চাইলে স্টপওয়াচ ও CSV/JSON ব্যবহার করতে পারেন।'
                : 'Showing Daily, Weekly & Monthly screen time directly from Android UsageStatsManager, plus live stopwatch and CSV/JSON.'
              : isBn
              ? 'অ্যান্ড্রয়েড APK ইনস্টল করলে ফোনের আসল UsageStatsManager স্ক্রিন টাইম অটো-সিঙ্ক হবে। ওয়েবে CSV/JSON ইমপোর্ট ও লাইভ স্টপওয়াচ ব্যবহার করুন।'
              : 'Install the Android APK for automatic UsageStatsManager screen time sync, or use CSV/JSON import & the live stopwatch on web.'}
          </p>

          {/* Usage Totals */}
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950">
              <span className="text-slate-400 block">{isBn ? 'মোট স্ক্রিন টাইম' : 'Total Tracked'}</span>
              <span className="font-mono tabular-nums font-bold text-sm">{usageData.totals?.total_minutes || 0}m</span>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950">
              <span className="text-slate-400 block">{isBn ? 'বিনোদন/সোশ্যাল' : 'Distracting'}</span>
              <span className="font-mono tabular-nums font-bold text-sm text-amber-600 dark:text-amber-400">
                {usageData.totals?.distracting_minutes || 0}m
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950">
              <span className="text-slate-400 block">{isBn ? 'ফোকাস চলাকালীন' : 'During Focus'}</span>
              <span className="font-mono tabular-nums font-bold text-sm text-rose-600 dark:text-rose-400">
                {usageData.totals?.focus_minutes || 0}m
              </span>
            </div>
          </div>

          {/* Live App Timer + CSV/JSON Import */}
          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {isBn ? 'লাইভ অ্যাপ স্টপওয়াচ' : 'Live App Stopwatch'}
              </span>
              <label className="text-teal-600 dark:text-teal-400 font-medium inline-flex items-center gap-1 cursor-pointer hover:underline">
                <Upload className="w-3.5 h-3.5" />
                <span>{isBn ? 'CSV/JSON ইমপোর্ট' : 'Import CSV/JSON'}</span>
                <input type="file" accept=".csv,.json,text/csv,application/json" className="hidden" onChange={handleUsageFileImport} />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <input
                value={timerAppName}
                onChange={(e) => setTimerAppName(e.target.value)}
                disabled={timerRunning}
                placeholder="YouTube"
                className="flex-1 min-w-[110px] max-w-full min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <select
                value={timerCategory}
                onChange={(e) => setTimerCategory(e.target.value)}
                disabled={timerRunning}
                className="min-h-[38px] min-w-0 max-w-full truncate px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="Study">Study</option>
                <option value="Entertainment">Entertainment</option>
                <option value="Social Media">Social Media</option>
                <option value="Communication">Communication</option>
                <option value="Gaming">Gaming</option>
                <option value="Other">Other</option>
              </select>
              {!timerRunning ? (
                <button
                  type="button"
                  onClick={() => {
                    setTimerSeconds(0);
                    setTimerRunning(true);
                  }}
                  className="min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{isBn ? 'শুরু' : 'Start'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopAndLogTimer}
                  className="min-h-[38px] px-3 rounded-lg bg-rose-600 text-white text-xs font-mono tabular-nums font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>{Math.floor(timerSeconds / 60)}:{String(timerSeconds % 60).padStart(2, '0')} · {isBn ? 'সেভ' : 'Save'}</span>
                </button>
              )}
            </div>
            {importMsg && <p className="text-xs text-teal-600 dark:text-teal-400 font-medium">{importMsg}</p>}
          </div>

          {/* Manual Quick Log */}
          <form onSubmit={logAppUsage} className="grid grid-cols-2 sm:grid-cols-4 gap-2 min-w-0">
            <input
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
              placeholder="YouTube / Physics"
              className="col-span-2 sm:col-span-1 min-w-0 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <select
              value={appCat}
              onChange={(e) => setAppCat(e.target.value)}
              className="min-w-0 max-w-full truncate min-h-[40px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="Study">Study</option>
              <option value="Entertainment">Entertainment</option>
              <option value="Social Media">Social Media</option>
              <option value="Communication">Communication</option>
              <option value="Gaming">Gaming</option>
              <option value="Utility">Utility</option>
              <option value="Other">Other</option>
            </select>
            <input
              type="number"
              min={1}
              value={appMins}
              onChange={(e) => setAppMins(Math.max(1, Number(e.target.value) || 1))}
              className="min-w-0 min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono tabular-nums"
            />
            <button type="submit" className="min-h-[40px] min-w-0 rounded-xl bg-teal-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer">
              <Plus className="w-3.5 h-3.5" />
              <span>{t('add')}</span>
            </button>
          </form>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input type="checkbox" checked={duringFocus} onChange={(e) => setDuringFocus(e.target.checked)} className="accent-teal-600" />
            <span>{isBn ? 'ফোকাস চলাকালীন ব্যবহৃত হয়েছে' : 'Used during scheduled focus period'}</span>
          </label>

          {/* Per-App Breakdown */}
          {usageData.byApp && usageData.byApp.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {usageRange === 'daily'
                  ? isBn ? 'অ্যাপ অনুযায়ী সময় (আজ)' : 'Top Apps Used (Today)'
                  : usageRange === 'weekly'
                  ? isBn ? 'অ্যাপ অনুযায়ী সময় (গত ৭ দিন)' : 'Top Apps Used (Last 7 Days)'
                  : isBn ? 'অ্যাপ অনুযায়ী সময় (গত ৩০ দিন)' : 'Top Apps Used (Last 30 Days)'}
              </p>
              <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                {usageData.byApp.map((app) => {
                  const pct = Math.min(100, Math.round((app.total_minutes / maxAppMins) * 100));
                  return (
                    <div key={app.app_name} className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="font-medium leading-snug break-words min-w-0 flex-1">
                          {app.app_name}
                          <span className="text-slate-400 font-normal"> · {app.category} · {app.source}</span>
                        </span>
                        <span className="font-mono tabular-nums shrink-0">
                          {app.total_minutes}m{app.focus_minutes > 0 ? ` (${app.focus_minutes}m focus)` : ''}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full rounded-full bg-teal-600" style={{ width: `${Math.max(4, pct)}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Category Summary */}
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {usageData.byCategory.map((c) => (
              <div key={c.category} className="py-2 flex justify-between font-mono tabular-nums">
                <span>{c.category}</span>
                <span>{c.total_minutes}m ({c.focus_minutes}m focus distraction)</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Clock className="w-4 h-4 text-teal-600" />
            <span>{isBn ? 'সাম্প্রতিক ফোকাস সেশন ইতিহাস' : 'Recent Focus Sessions'}</span>
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto text-xs">
            {focusHistory.length === 0 ? (
              <p className="text-slate-500 py-6 text-center">{t('noData')}</p>
            ) : (
              focusHistory.map((fs) => (
                <div key={Number(fs.id)} className="py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium leading-snug break-words">{String(fs.task_title || fs.subject_name || 'Focus Session')}</p>
                    <p className="text-slate-400 font-mono tabular-nums mt-0.5">
                      {String(fs.started_at).slice(0, 16).replace('T', ' ')} · {String(fs.outcome)}
                    </p>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <p className="font-semibold text-teal-600 dark:text-teal-400">{Math.round(Number(fs.actual_seconds) / 60)}m</p>
                    {Number(fs.distraction_count) > 0 && <p className="text-amber-500">{Number(fs.distraction_count)} switch</p>}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
