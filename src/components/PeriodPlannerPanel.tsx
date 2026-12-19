import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  History,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AssistiveInput, AssistiveTextarea } from './AssistiveInput';
import type { ExamItem, StudyTaskItem, SubjectItem } from '../types/study';
import { apiFetch } from '../utils/apiClient';
import { safeFetch } from '../utils/safeFetch';
import { computeChapterProgress } from '../utils/examPlanEngine';
import {
  addDaysIso,
  computeOverloadAnalysis,
  computeSmartChapterSuggestions,
  diffDaysInclusive,
  estimateChapterHours,
  findExamsInOrNearRange,
  formatRangeKey,
  formatShortDateLabel,
  getCurrentCalendarRange,
  getDefaultRollingRange,
  makeTargetId,
  parsePeriodGoals,
  parsePeriodRangeKey,
  serializePeriodGoals,
  type PeriodPlanType,
  type PeriodTargetItem,
} from '../utils/periodPlanHelpers';

interface SavedPeriodPlanSummary {
  id: number;
  plan_type: string;
  period_key: string;
  title: string;
  goals_json: string;
  target_hours: number;
  notes: string;
  is_confirmed: number;
  current_version: number;
  updated_at?: string;
}

interface PeriodPlannerPanelProps {
  planType: PeriodPlanType;
  isBn: boolean;
  subjects: SubjectItem[];
  exams: Array<{
    exam: ExamItem;
    avgExamReadiness: number;
    items?: Array<{ topic_id: number }>;
  }>;
  dataVersion: number;
  bumpDataVersion: () => void;
  showActionFeedback: (msg: string, tone?: 'success' | 'info' | 'error') => void;
  auditing: boolean;
  onRunAudit: (type: PeriodPlanType, periodKey: string) => void;
  onOpenDailyDate: (dateIso: string) => void;
}

export const PeriodPlannerPanel: React.FC<PeriodPlannerPanelProps> = ({
  planType,
  isBn,
  subjects,
  exams,
  dataVersion,
  bumpDataVersion,
  showActionFeedback,
  auditing,
  onRunAudit,
  onOpenDailyDate,
}) => {
  const defaultRange = useMemo(() => getDefaultRollingRange(planType), [planType]);
  const [startDate, setStartDate] = useState(defaultRange.startDate);
  const [endDate, setEndDate] = useState(defaultRange.endDate);
  const [overridePeriodKey, setOverridePeriodKey] = useState<string | null>(null);

  // Reset range to default rolling window when switching between weekly <-> monthly
  useEffect(() => {
    const def = getDefaultRollingRange(planType);
    setStartDate(def.startDate);
    setEndDate(def.endDate);
    setOverridePeriodKey(null);
  }, [planType]);

  const activePeriodKey = useMemo(
    () => overridePeriodKey || formatRangeKey(startDate, endDate),
    [overridePeriodKey, startDate, endDate]
  );

  const daysCount = useMemo(
    () => diffDaysInclusive(startDate, endDate < startDate ? startDate : endDate),
    [startDate, endDate]
  );

  // Loaded plan state
  const [planId, setPlanId] = useState<number | null>(null);
  const [planTitle, setPlanTitle] = useState('');
  const [items, setItems] = useState<PeriodTargetItem[]>([]);
  const [targetHours, setTargetHours] = useState<number>(planType === 'weekly' ? 35 : 140);
  const [notes, setNotes] = useState('');
  const [versions, setVersions] = useState<
    Array<{ id: number; version_number: number; change_reason: string; created_at: string }>
  >([]);
  const [savedPlans, setSavedPlans] = useState<SavedPeriodPlanSummary[]>([]);
  const [rangeDailyTasks, setRangeDailyTasks] = useState<StudyTaskItem[]>([]);
  const [showVersions, setShowVersions] = useState(false);
  const [showDailySummary, setShowDailySummary] = useState(false);
  const [saving, setSaving] = useState(false);

  // Composer state
  const [composerMode, setComposerMode] = useState<'syllabus' | 'custom'>('syllabus');
  const [pickerSubjectId, setPickerSubjectId] = useState<string>('');
  const [pickerSearch, setPickerSearch] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [customSubjectId, setCustomSubjectId] = useState<string>('');
  const [customHours, setCustomHours] = useState<number>(2);

  // Inline item edit state
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemTitle, setEditItemTitle] = useState('');
  const [editItemHours, setEditItemHours] = useState<number>(2);

  // Ensure default subject selected when subjects load
  useEffect(() => {
    if (!pickerSubjectId && subjects.length > 0) {
      setPickerSubjectId(String(subjects[0].id));
    }
  }, [subjects, pickerSubjectId]);

  const defaultPlanTitle = useMemo(() => {
    const label = planType === 'weekly' ? (isBn ? 'সাপ্তাহিক প্ল্যান' : 'Weekly Plan') : isBn ? 'মাসিক প্ল্যান' : 'Monthly Plan';
    return `${label} (${formatShortDateLabel(startDate, isBn)} – ${formatShortDateLabel(endDate, isBn)})`;
  }, [planType, startDate, endDate, isBn]);

  const loadPeriodData = useCallback(async () => {
    try {
      const res = await safeFetch(`/api/plans?type=${planType}&periodKey=${encodeURIComponent(activePeriodKey)}`);
      if (!res?.ok) return;
      const d = await res.json();
      setSavedPlans(Array.isArray(d.savedPlans) ? d.savedPlans : []);
      setRangeDailyTasks(Array.isArray(d.tasks) ? d.tasks : []);
      setVersions(Array.isArray(d.versions) ? d.versions : []);

      if (d.plan) {
        setPlanId(Number(d.plan.id));
        setPlanTitle(String(d.plan.title || ''));
        setItems(parsePeriodGoals(d.plan.goals_json || '[]'));
        setTargetHours(
          Number(d.plan.target_hours) > 0
            ? Number(d.plan.target_hours)
            : planType === 'weekly'
            ? 35
            : 140
        );
        setNotes(String(d.plan.notes || ''));
      } else {
        setPlanId(null);
        setPlanTitle('');
        setItems([]);
        setTargetHours(Math.round(daysCount * 4.5));
        setNotes('');
      }
    } catch {
      // ignore transient network errors
    }
  }, [planType, activePeriodKey, daysCount]);

  useEffect(() => {
    loadPeriodData();
  }, [loadPeriodData, dataVersion]);

  const persistPlan = async (
    nextItems: PeriodTargetItem[],
    reason: string,
    opts?: { silent?: boolean; nextHours?: number; nextNotes?: string; nextTitle?: string }
  ) => {
    setSaving(true);
    try {
      const serialized = serializePeriodGoals(nextItems);
      const effectiveTitle = (opts?.nextTitle ?? planTitle).trim() || defaultPlanTitle;
      const effectiveHours = Math.max(0, Number(opts?.nextHours ?? targetHours) || 0);
      const effectiveNotes = opts?.nextNotes ?? notes;

      const res = await apiFetch('/api/plans/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan_type: planType,
          period_key: activePeriodKey,
          title: effectiveTitle,
          goals: serialized,
          target_hours: effectiveHours,
          notes: effectiveNotes,
          is_confirmed: true,
          change_reason: reason,
        }),
      });
      if (res.ok) {
        bumpDataVersion();
        if (!opts?.silent) {
          showActionFeedback(
            isBn
              ? `${planType === 'weekly' ? 'সাপ্তাহিক' : 'মাসিক'} প্ল্যান সংরক্ষিত হয়েছে।`
              : `${planType === 'weekly' ? 'Weekly' : 'Monthly'} plan saved.`
          );
        }
      } else {
        showActionFeedback(isBn ? 'প্ল্যান সংরক্ষণ করা যায়নি।' : 'Could not save plan.', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  // Lookups for subjects & chapters
  const subjectById = useMemo(() => {
    const map = new Map<number, SubjectItem>();
    for (const s of subjects) map.set(s.id, s);
    return map;
  }, [subjects]);

  const chapterProgressById = useMemo(() => {
    const map = new Map<number, number>();
    for (const s of subjects) {
      for (const ch of s.chapters || []) {
        map.set(ch.id, computeChapterProgress(ch, s, 'full').progressPercent);
      }
    }
    return map;
  }, [subjects]);

  const addedChapterIds = useMemo(
    () => new Set(items.map((it) => it.chapterId).filter((id): id is number => typeof id === 'number')),
    [items]
  );

  // Derived metrics
  const completedCount = items.filter((it) => it.done).length;
  const progressPercent = items.length > 0 ? Math.round((completedCount / items.length) * 100) : 0;
  const totalChecklistHours = Number(items.reduce((sum, it) => sum + (Number(it.estHours) || 0), 0).toFixed(1));

  const overload = useMemo(
    () => computeOverloadAnalysis({ items, targetHours, daysCount, subjects }),
    [items, targetHours, daysCount, subjects]
  );

  const examAlerts = useMemo(
    () => findExamsInOrNearRange({ exams, startDate, endDate }),
    [exams, startDate, endDate]
  );

  const smartSuggestions = useMemo(
    () =>
      computeSmartChapterSuggestions({
        subjects,
        exams,
        currentItems: items,
        startDate,
        endDate,
        limit: planType === 'weekly' ? 5 : 8,
      }),
    [subjects, exams, items, startDate, endDate, planType]
  );

  // Handlers
  const handleStartDateChange = (val: string) => {
    if (!val) return;
    setOverridePeriodKey(null);
    setStartDate(val);
    if (val > endDate) {
      setEndDate(addDaysIso(val, planType === 'weekly' ? 6 : 29));
    }
  };

  const handleEndDateChange = (val: string) => {
    if (!val) return;
    setOverridePeriodKey(null);
    if (val < startDate) {
      setEndDate(startDate);
    } else {
      setEndDate(val);
    }
  };

  const applyPresetRange = (mode: 'rolling' | 'calendar') => {
    setOverridePeriodKey(null);
    const range = mode === 'rolling' ? getDefaultRollingRange(planType) : getCurrentCalendarRange(planType);
    setStartDate(range.startDate);
    setEndDate(range.endDate);
  };

  const selectSavedPlan = (sp: SavedPeriodPlanSummary) => {
    const parsed = parsePeriodRangeKey(sp.period_key, planType);
    setStartDate(parsed.startDate);
    setEndDate(parsed.endDate);
    setOverridePeriodKey(sp.period_key);
  };

  const deleteSavedPlan = async (sp: SavedPeriodPlanSummary) => {
    const res = await apiFetch(`/api/plans/${sp.id}`, { method: 'DELETE' });
    if (res.ok) {
      if (sp.period_key === activePeriodKey) {
        setOverridePeriodKey(null);
        setPlanId(null);
        setItems([]);
        setNotes('');
      }
      bumpDataVersion();
      showActionFeedback(
        isBn ? 'প্ল্যানটি ২৪ ঘণ্টার রিসাইকেল বিনে পাঠানো হয়েছে।' : 'Plan moved to 24-hour Recycle Bin.',
        'info'
      );
    } else {
      showActionFeedback(isBn ? 'প্ল্যান মুছে ফেলা যায়নি।' : 'Could not delete plan.', 'error');
    }
  };

  const toggleChapterInPlan = async (subj: SubjectItem, chapId: number, chapName: string, estHrs: number) => {
    if (addedChapterIds.has(chapId)) {
      const next = items.filter((it) => it.chapterId !== chapId);
      setItems(next);
      await persistPlan(next, `Removed chapter: ${chapName}`, { silent: true });
      showActionFeedback(isBn ? `সরিয়ে দেওয়া হয়েছে: ${chapName}` : `Removed: ${chapName}`, 'info');
      return;
    }
    if (items.length >= 40) {
      showActionFeedback(isBn ? 'একটি প্ল্যানে সর্বোচ্চ ৪০টি টার্গেট রাখা যায়।' : 'Maximum 40 targets per plan.', 'error');
      return;
    }
    const newItem: PeriodTargetItem = {
      id: makeTargetId(),
      kind: 'chapter',
      subjectId: subj.id,
      chapterId: chapId,
      title: chapName,
      done: false,
      estHours: estHrs,
    };
    const next = [...items, newItem];
    setItems(next);
    await persistPlan(next, `Added chapter: ${chapName}`, { silent: true });
    showActionFeedback(isBn ? `যুক্ত হয়েছে: ${chapName}` : `Added: ${chapName}`);
  };

  const addCustomTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customTitle.trim();
    if (!trimmed) {
      showActionFeedback(isBn ? 'টার্গেটের নাম লিখুন।' : 'Enter a target title.', 'error');
      return;
    }
    if (items.length >= 40) {
      showActionFeedback(isBn ? 'একটি প্ল্যানে সর্বোচ্চ ৪০টি টার্গেট রাখা যায়।' : 'Maximum 40 targets per plan.', 'error');
      return;
    }
    const newItem: PeriodTargetItem = {
      id: makeTargetId(),
      kind: 'custom',
      subjectId: customSubjectId ? Number(customSubjectId) : null,
      chapterId: null,
      title: trimmed,
      done: false,
      estHours: Math.max(0, Number(customHours) || 0),
    };
    const next = [...items, newItem];
    setItems(next);
    setCustomTitle('');
    await persistPlan(next, `Added custom target: ${trimmed}`, { silent: true });
    showActionFeedback(isBn ? `নতুন টার্গেট যোগ হয়েছে: ${trimmed}` : `Target added: ${trimmed}`);
  };

  const toggleItemDone = async (id: string) => {
    const next = items.map((it) => (it.id === id ? { ...it, done: !it.done } : it));
    setItems(next);
    await persistPlan(next, 'Toggled target completion', { silent: true });
  };

  const saveEditedItem = async (id: string) => {
    const trimmed = editItemTitle.trim();
    if (!trimmed) return;
    const next = items.map((it) =>
      it.id === id ? { ...it, title: trimmed, estHours: Math.max(0, Number(editItemHours) || 0) } : it
    );
    setItems(next);
    setEditingItemId(null);
    await persistPlan(next, `Edited target: ${trimmed}`, { silent: true });
    showActionFeedback(isBn ? 'টার্গেট আপডেট হয়েছে।' : 'Target updated.');
  };

  const removeItem = async (id: string) => {
    const next = items.filter((it) => it.id !== id);
    setItems(next);
    await persistPlan(next, 'Removed target from plan', { silent: true });
    showActionFeedback(isBn ? 'টার্গেট মুছে ফেলা হয়েছে।' : 'Target removed.', 'info');
  };

  const addAllSuggestions = async () => {
    if (smartSuggestions.length === 0) return;
    const slotsLeft = Math.max(0, 40 - items.length);
    const toAdd = smartSuggestions.slice(0, slotsLeft);
    if (toAdd.length === 0) {
      showActionFeedback(isBn ? 'প্ল্যানে ৪০টি টার্গেট পূর্ণ হয়ে গেছে।' : 'Plan limit of 40 targets reached.', 'error');
      return;
    }
    const newItems: PeriodTargetItem[] = toAdd.map((s) => ({
      id: makeTargetId(),
      kind: 'chapter',
      subjectId: s.subjectId,
      chapterId: s.chapterId,
      title: s.chapterName,
      done: false,
      estHours: s.estHours,
    }));
    const next = [...items, ...newItems];
    setItems(next);
    await persistPlan(next, `Added ${newItems.length} smart suggested chapters`, { silent: true });
    showActionFeedback(
      isBn ? `${newItems.length}টি প্রস্তাবিত অধ্যায় যোগ হয়েছে।` : `Added ${newItems.length} suggested chapters.`
    );
  };

  const selectedPickerSubject = subjects.find((s) => String(s.id) === pickerSubjectId) ?? subjects[0] ?? null;
  const filteredPickerChapters = useMemo(() => {
    if (!selectedPickerSubject) return [];
    const q = pickerSearch.trim().toLowerCase();
    return (selectedPickerSubject.chapters || []).filter((ch) =>
      q ? ch.name.toLowerCase().includes(q) : true
    );
  }, [selectedPickerSubject, pickerSearch]);

  // Group range daily tasks by date for optional collapsible summary
  const dailyTasksByDate = useMemo(() => {
    const map = new Map<string, StudyTaskItem[]>();
    for (const tk of rangeDailyTasks) {
      const arr = map.get(tk.task_date) ?? [];
      arr.push(tk);
      map.set(tk.task_date, arr);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [rangeDailyTasks]);

  return (
    <div className="space-y-5">
      {/* 1. Date Range Bar + Presets + Saved Range Switcher */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              <span className="block mb-1 font-medium">{isBn ? 'শুরুর তারিখ' : 'Start Date'}</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => handleStartDateChange(e.target.value)}
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </label>
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              <span className="block mb-1 font-medium">{isBn ? 'শেষ তারিখ' : 'End Date'}</span>
              <input
                type="date"
                value={endDate}
                min={startDate}
                onChange={(e) => handleEndDateChange(e.target.value)}
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyPresetRange('rolling')}
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:border-teal-500 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
              >
                {planType === 'weekly'
                  ? isBn ? 'আজ থেকে ৭ দিন' : 'Next 7 Days'
                  : isBn ? 'আজ থেকে ৩০ দিন' : 'Next 30 Days'}
              </button>
              <button
                type="button"
                onClick={() => applyPresetRange('calendar')}
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:border-teal-500 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
              >
                {planType === 'weekly'
                  ? isBn ? 'চলতি সপ্তাহ' : 'This Week'
                  : isBn ? 'চলতি মাস' : 'This Month'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {daysCount} {isBn ? 'দিন' : 'days'} · {formatShortDateLabel(startDate, isBn)} – {formatShortDateLabel(endDate, isBn)}
            </span>
            <button
              type="button"
              disabled={auditing}
              onClick={() => onRunAudit(planType, activePeriodKey)}
              className="min-h-[44px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>
                {auditing
                  ? isBn ? 'বিশ্লেষণ হচ্ছে...' : 'Auditing...'
                  : planType === 'weekly'
                  ? isBn ? 'সাপ্তাহিক AI অডিট' : 'Audit Weekly Plan'
                  : isBn ? 'মাসিক AI অডিট' : 'Audit Monthly Plan'}
              </span>
            </button>
          </div>
        </div>

        {/* Saved Plans Switcher */}
        {savedPlans.length > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {isBn ? 'সংরক্ষিত প্ল্যানসমূহ (সুইচ বা মুছুন):' : 'Saved Plans:'}
            </p>
            <div className="flex flex-wrap gap-2">
              {savedPlans.map((sp) => {
                const parsed = parsePeriodRangeKey(sp.period_key, planType);
                const spGoals = parsePeriodGoals(sp.goals_json);
                const spDone = spGoals.filter((g) => g.done).length;
                const isActive = sp.period_key === activePeriodKey || (planId !== null && sp.id === planId);
                return (
                  <div
                    key={sp.id}
                    className={`inline-flex items-center rounded-xl border text-xs ${
                      isActive
                        ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => selectSavedPlan(sp)}
                      className="min-h-[40px] px-3 text-left font-medium inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Calendar className="w-3.5 h-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
                      <span className="font-mono tabular-nums">
                        {formatShortDateLabel(parsed.startDate, isBn)}–{formatShortDateLabel(parsed.endDate, isBn)}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono tabular-nums">
                        {spDone}/{spGoals.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteSavedPlan(sp)}
                      title={isBn ? 'প্ল্যান মুছুন' : 'Delete plan'}
                      aria-label={isBn ? 'প্ল্যান মুছুন' : 'Delete plan'}
                      className="min-h-[40px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-600 cursor-pointer border-l border-slate-200 dark:border-slate-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 2. Exam Reminders & Overload Alerts */}
      {examAlerts.length > 0 && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/20 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {isBn
                ? `এই সময়সীমায় বা কাছাকাছি ${examAlerts.length}টি পরীক্ষা রয়েছে — অধ্যায় বাছাইয়ে এগুলো অগ্রাধিকার দিন`
                : `${examAlerts.length} exam(s) inside or near this period — prioritize mapped chapters`}
            </span>
          </div>
          <div className="divide-y divide-amber-200/60 dark:divide-amber-900/40">
            {examAlerts.map((ex) => (
              <div key={ex.id} className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                <span className="font-medium">{ex.name}</span>
                <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
                  {ex.examDate} · {ex.inRange ? (isBn ? 'এই রেঞ্জের ভেতর' : 'Inside range') : `${ex.daysUntil} ${isBn ? 'দিন বাকি' : 'days left'}`} · {isBn ? 'প্রস্তুতি' : 'Readiness'} {ex.avgReadiness}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {overload.severity !== 'ok' && (
        <div
          className={`rounded-2xl border p-4 flex items-start gap-3 text-xs ${
            overload.severity === 'danger'
              ? 'border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
              : 'border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">
              {overload.severity === 'danger'
                ? isBn ? 'উচ্চ ওভারলোড সতর্কতা' : 'High Overload Alert'
                : isBn ? 'সতর্কতা: চাপ কিছুটা বেশি' : 'Workload Warning'}
            </p>
            <p className="leading-relaxed">{isBn ? overload.messageBn : overload.messageEn}</p>
          </div>
        </div>
      )}

      {/* 3. Main 2-Column Planning Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* Left/Primary 2 Columns: Checklist + Dual Target Composer + Notes */}
        <div className="lg:col-span-2 space-y-5 min-w-0">
          {/* Plan Title, Progress Bar & Target List */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <AssistiveInput
                  wrapperClassName="flex-1 min-w-0"
                  value={planTitle}
                  onValueChange={setPlanTitle}
                  placeholder={defaultPlanTitle}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-semibold text-slate-900 dark:text-slate-100"
                />
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {completedCount}/{items.length} {isBn ? 'সম্পন্ন' : 'done'} · {progressPercent}% · {totalChecklistHours}{' '}
                  {isBn ? 'ঘ.' : 'h'}
                </span>
              </div>

              <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-teal-600 transition-all duration-200"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>

            {/* Dual Target Composer */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setComposerMode('syllabus')}
                  className={`min-h-[40px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                    composerMode === 'syllabus'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isBn ? 'সিলেবাস থেকে অধ্যায় যোগ' : 'Pick Syllabus Chapters'}
                </button>
                <button
                  type="button"
                  onClick={() => setComposerMode('custom')}
                  className={`min-h-[40px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                    composerMode === 'custom'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isBn ? 'কাস্টম টার্গেট লিখুন' : 'Custom Text Target'}
                </button>
              </div>

              {composerMode === 'syllabus' ? (
                subjects.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">
                    {isBn
                      ? 'সিলেবাসে এখনো কোনো বিষয় নেই। একাডেমিক্স ট্যাব থেকে বিষয় ও অধ্যায় যোগ করুন বা কাস্টম টার্গেট ব্যবহার করুন।'
                      : 'No subjects in Syllabus yet. Add subjects in Academics or write a custom target.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select
                        value={pickerSubjectId}
                        onChange={(e) => setPickerSubjectId(e.target.value)}
                        className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                      >
                        {subjects.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.chapters?.length || 0})
                          </option>
                        ))}
                      </select>
                      <AssistiveInput
                        value={pickerSearch}
                        onValueChange={setPickerSearch}
                        placeholder={isBn ? 'অধ্যায় খুঁজুন...' : 'Filter chapters...'}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                      />
                    </div>

                    <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-950/50">
                      {filteredPickerChapters.length === 0 ? (
                        <p className="text-xs text-slate-400 p-3">
                          {isBn ? 'কোনো অধ্যায় পাওয়া যায়নি।' : 'No matching chapters found.'}
                        </p>
                      ) : (
                        filteredPickerChapters.map((ch) => {
                          const summary = computeChapterProgress(ch, selectedPickerSubject!, 'full');
                          const estHrs = estimateChapterHours(ch, selectedPickerSubject!);
                          const isAdded = addedChapterIds.has(ch.id);
                          return (
                            <div
                              key={ch.id}
                              className="px-3 py-2.5 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug break-words">
                                  {ch.name}
                                </p>
                                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                                  {summary.progressPercent}% {isBn ? 'সম্পন্ন' : 'done'} · {estHrs} {isBn ? 'ঘ.' : 'h'}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  toggleChapterInPlan(selectedPickerSubject!, ch.id, ch.name, estHrs)
                                }
                                className={`min-h-[40px] px-3 rounded-xl text-xs font-medium whitespace-nowrap cursor-pointer shrink-0 ${
                                  isAdded
                                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                    : 'bg-slate-900 dark:bg-teal-600 text-white'
                                }`}
                              >
                                {isAdded ? (isBn ? 'যুক্ত আছে ✓' : 'Added ✓') : isBn ? '+ যোগ' : '+ Add'}
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )
              ) : (
                <form onSubmit={addCustomTarget} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <AssistiveInput
                    wrapperClassName="sm:col-span-6"
                    value={customTitle}
                    onValueChange={setCustomTitle}
                    placeholder={
                      isBn
                        ? 'যেমন: ভেক্টর অধ্যায়ের টেস্ট পেপার সলভ...'
                        : 'e.g., Solve Physics Ch.2 past papers...'
                    }
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                  <select
                    value={customSubjectId}
                    onChange={(e) => setCustomSubjectId(e.target.value)}
                    className="sm:col-span-3 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="">{isBn ? 'বিষয় (ঐচ্ছিক)' : 'Subject (opt)'}</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0}
                    max={80}
                    step={0.5}
                    value={customHours}
                    onChange={(e) => setCustomHours(Number(e.target.value))}
                    aria-label={isBn ? 'আনুমানিক ঘণ্টা' : 'Estimated hours'}
                    className="sm:col-span-1 min-h-[44px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono tabular-nums text-center"
                  />
                  <button
                    type="submit"
                    className="sm:col-span-2 min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>{isBn ? 'যোগ' : 'Add'}</span>
                  </button>
                </form>
              )}
            </div>

            {/* Target Checklist */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
              {items.length === 0 ? (
                <div className="py-8 px-4 text-center space-y-2 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50/50 dark:bg-slate-950/40">
                  <BookOpen className="w-6 h-6 text-slate-400 mx-auto" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    {isBn
                      ? 'এই সময়সীমার জন্য এখনো কোনো অধ্যায় বা টার্গেট যুক্ত করা হয়নি'
                      : 'No chapters or targets added for this period yet'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isBn
                      ? 'উপরের তালিকা থেকে অধ্যায় বেছে নিন, কাস্টম টার্গেট লিখুন অথবা পাশের স্মার্ট সাজেশন থেকে যোগ করুন।'
                      : 'Pick chapters above, write a custom target, or import from Smart Suggestions.'}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {items.map((item) => {
                    const subj = item.subjectId ? subjectById.get(item.subjectId) : undefined;
                    const chapProg =
                      item.chapterId !== null && chapterProgressById.has(item.chapterId)
                        ? chapterProgressById.get(item.chapterId)!
                        : null;
                    const isEditing = editingItemId === item.id;

                    return (
                      <div key={item.id} className="py-3 flex items-start justify-between gap-2.5">
                        {isEditing ? (
                          <div className="flex-1 flex flex-wrap items-center gap-2 min-w-0">
                            <AssistiveInput
                              wrapperClassName="flex-1 min-w-[180px]"
                              value={editItemTitle}
                              onValueChange={setEditItemTitle}
                              className="w-full min-h-[40px] px-3 rounded-xl border border-teal-500 bg-slate-50 dark:bg-slate-950 text-sm"
                            />
                            <input
                              type="number"
                              min={0}
                              max={80}
                              step={0.5}
                              value={editItemHours}
                              onChange={(e) => setEditItemHours(Number(e.target.value))}
                              className="w-20 min-h-[40px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono tabular-nums"
                            />
                            <button
                              type="button"
                              onClick={() => saveEditedItem(item.id)}
                              className="min-h-[40px] px-3 rounded-xl bg-teal-600 text-white text-xs font-medium cursor-pointer"
                            >
                              {isBn ? 'সংরক্ষণ' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingItemId(null)}
                              className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                            >
                              {isBn ? 'বাতিল' : 'Cancel'}
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => toggleItemDone(item.id)}
                              className="flex items-start gap-3 flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <span className="min-w-[24px] min-h-[24px] mt-0.5 flex items-center justify-center shrink-0">
                                {item.done ? (
                                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                                ) : (
                                  <Circle className="w-5 h-5 text-slate-400" />
                                )}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p
                                  className={`text-sm font-medium leading-snug break-words ${
                                    item.done
                                      ? 'line-through text-slate-400 dark:text-slate-500'
                                      : 'text-slate-900 dark:text-slate-100'
                                  }`}
                                >
                                  {item.title}
                                </p>
                                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5 break-words">
                                  {[
                                    subj?.name || (item.kind === 'chapter' ? (isBn ? 'অধ্যায়' : 'Chapter') : isBn ? 'কাস্টম টার্গেট' : 'Custom'),
                                    item.estHours > 0 ? `${item.estHours} ${isBn ? 'ঘ.' : 'h'}` : null,
                                    chapProg !== null ? `${isBn ? 'সিলেবাস' : 'Syllabus'} ${chapProg}%` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              </div>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingItemId(item.id);
                                  setEditItemTitle(item.title);
                                  setEditItemHours(item.estHours);
                                }}
                                aria-label={isBn ? 'এডিট' : 'Edit'}
                                className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-center cursor-pointer"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeItem(item.id)}
                                aria-label={isBn ? 'মুছুন' : 'Delete'}
                                className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Notes, Save & Version History */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <AssistiveTextarea
                value={notes}
                onValueChange={setNotes}
                rows={2}
                placeholder={
                  isBn
                    ? 'এই সপ্তাহ/মাসের কৌশল বা বিশেষ নোট লিখুন...'
                    : 'Strategy notes or reminders for this period...'
                }
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowVersions((p) => !p)}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>
                    {isBn ? 'ভার্সন ইতিহাস' : 'Versions'} ({versions.length})
                  </span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => persistPlan(items, 'Updated plan details & notes')}
                  className="min-h-[44px] px-5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {saving ? (isBn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : isBn ? 'প্ল্যান সংরক্ষণ করুন' : 'Save Plan'}
                </button>
              </div>

              {showVersions && versions.length > 0 && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
                  {versions.slice(0, 6).map((v) => (
                    <div key={v.id} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        v{v.version_number} · {v.change_reason}
                      </span>
                      <span className="font-mono tabular-nums text-slate-400">
                        {v.created_at.slice(0, 16).replace('T', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Optional Collapsible Daily Tasks Inside Selected Date Range */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <button
              type="button"
              onClick={() => setShowDailySummary((p) => !p)}
              className="w-full min-h-[40px] flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {isBn ? 'নির্বাচিত তারিখের ভেতরের ডেইলি টাস্ক সারসংক্ষেপ' : 'Daily Tasks Scheduled in This Range'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                  {rangeDailyTasks.length} {isBn ? 'টি ডেইলি টাস্ক পাওয়া গেছে' : 'daily task(s) in range'}
                </p>
              </div>
              {showDailySummary ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
            </button>

            {showDailySummary && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                {dailyTasksByDate.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2">
                    {isBn ? 'এই তারিখ রেঞ্জে কোনো ডেইলি টাস্ক নেই।' : 'No daily tasks scheduled in this date range.'}
                  </p>
                ) : (
                  dailyTasksByDate.map(([dKey, dTasks]) => (
                    <div key={dKey} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                          {dKey} ({formatShortDateLabel(dKey, isBn)})
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenDailyDate(dKey)}
                          className="text-xs text-teal-600 dark:text-teal-400 font-medium cursor-pointer"
                        >
                          {isBn ? 'ডেইলিতে খুলুন →' : 'Open Daily →'}
                        </button>
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 pl-2">
                        {dTasks.map((tk) => (
                          <div key={tk.id} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                            <span className={tk.status === 'completed' ? 'line-through text-slate-400' : 'text-slate-700 dark:text-slate-300'}>
                              {tk.title}
                            </span>
                            <span className="font-mono tabular-nums text-slate-400 shrink-0">
                              {tk.estimated_minutes}m
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Target Hours Pace + Smart Chapter Suggestions */}
        <div className="space-y-5 min-w-0">
          {/* Study Hours Target & Pace */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {planType === 'weekly'
                ? isBn ? 'সাপ্তাহিক ঘণ্টা লক্ষ্য' : 'Weekly Hours Target'
                : isBn ? 'মাসিক ঘণ্টা লক্ষ্য' : 'Monthly Hours Target'}
            </h3>
            <label className="block text-xs text-slate-500 dark:text-slate-400">
              <span>{isBn ? 'মোট টার্গেট স্টাডি ঘণ্টা:' : 'Target Study Hours:'}</span>
              <input
                type="number"
                min={1}
                max={400}
                value={targetHours}
                onChange={(e) => setTargetHours(Number(e.target.value))}
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </label>

            {totalChecklistHours > 0 && Math.abs(totalChecklistHours - targetHours) >= 0.5 && (
              <button
                type="button"
                onClick={() => setTargetHours(Math.ceil(totalChecklistHours))}
                className="text-xs text-teal-600 dark:text-teal-400 hover:underline cursor-pointer text-left"
              >
                {isBn
                  ? `চেকলিস্টের মোট সময় (${totalChecklistHours} ঘ.) অনুযায়ী সেট করুন`
                  : `Sync with checklist total (${totalChecklistHours}h)`}
              </button>
            )}

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
              <div className="flex justify-between">
                <span>{isBn ? 'দৈনিক গড় পড়া:' : 'Daily Avg Pace:'}</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {overload.dailyAverageHours} {isBn ? 'ঘণ্টা/দিন' : 'h/day'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>{isBn ? 'ভারী অধ্যায় বাকি:' : 'Heavy Chapters Left:'}</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {overload.heavyChapterCount}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() => persistPlan(items, 'Updated period target hours')}
              className="w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium cursor-pointer disabled:opacity-50"
            >
              {isBn ? 'টার্গেট সেভ করুন' : 'Save Target'}
            </button>
          </section>

          {/* Smart Chapter Suggestions */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {isBn ? 'স্মার্ট অধ্যায় সাজেশন' : 'Smart Suggestions'}
              </h3>
              {smartSuggestions.length > 0 && (
                <button
                  type="button"
                  onClick={addAllSuggestions}
                  className="min-h-[36px] px-2.5 rounded-lg bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  {isBn ? 'সব যোগ করুন' : 'Add All'}
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isBn
                ? 'আসন্ন পরীক্ষা ও বাকি সিলেবাস অনুযায়ী ব্যালেন্সড প্রস্তাবনা:'
                : 'Balanced picks from pending syllabus & upcoming exams:'}
            </p>

            {smartSuggestions.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                {isBn
                  ? 'এই মুহূর্তে নতুন কোনো অধ্যায়ের সাজেশন বাকি নেই।'
                  : 'No remaining chapter suggestions right now.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {smartSuggestions.map((s) => {
                  const subj = subjectById.get(s.subjectId);
                  return (
                    <div key={s.chapterId} className="py-2.5 flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug break-words">
                          {s.chapterName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                          {s.subjectName} · {isBn ? s.reasonBn : s.reasonEn}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!subj) return;
                          toggleChapterInPlan(subj, s.chapterId, s.chapterName, s.estHours);
                        }}
                        className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-teal-500 text-xs font-medium text-teal-700 dark:text-teal-300 shrink-0 cursor-pointer"
                      >
                        + {isBn ? 'যোগ' : 'Add'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
