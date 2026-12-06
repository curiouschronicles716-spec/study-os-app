import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  History,
  Layers,
  Moon,
  Pencil,
  Play,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type {
  AcademicJourneyItem,
  AcademicPhaseItem,
  AuditReportSummary,
  ExamItem,
  StudyTaskItem,
  SubjectItem,
} from '../types/study';
import { apiFetch } from '../utils/apiClient';
import { safeFetch, safeReadJson } from '../utils/safeFetch';
import { AssistiveInput, AssistiveTextarea } from '../components/AssistiveInput';

interface ExamDetailBundle {
  exam: ExamItem;
  totalItems: number;
  globalCompletedCount: number;
  examPreparedCount: number;
  avgExamReadiness: number;
  remainingWorkloadMinutes: number;
  remainingDays: number;
  requiredDailyHours: number;
  revisionPendingCount: number;
  snapshotDriftCount: number;
  items: Array<{
    id: number;
    topic_id: number;
    current_topic_name: string;
    subject_name: string;
    chapter_name: string;
    global_status: string;
    global_completion?: number;
    exam_readiness_percent: number;
    is_prepared: number;
  }>;
}

export const PlannerView: React.FC = () => {
  const { language, t, startFocusSession, dataVersion, bumpDataVersion, showActionFeedback } = useApp();
  const isBn = language === 'bn';

  const [subTab, setSubTab] = useState<'daily' | 'weekly' | 'monthly' | 'timeline' | 'recovery'>('daily');
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [nightlyMode, setNightlyMode] = useState(false);

  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [exams, setExams] = useState<ExamDetailBundle[]>([]);
  const [journeys, setJourneys] = useState<AcademicJourneyItem[]>([]);
  const [phases, setPhases] = useState<AcademicPhaseItem[]>([]);

  // Daily / Weekly / Monthly plan state
  const [tasks, setTasks] = useState<StudyTaskItem[]>([]);
  const [planMeta, setPlanMeta] = useState<{
    id: number;
    title: string;
    goals_json: string;
    target_hours: number;
    notes: string;
    is_confirmed: number;
    current_version: number;
  } | null>(null);
  const [versions, setVersions] = useState<Array<{ id: number; version_number: number; change_reason: string; created_at: string }>>([]);
  const [showVersions, setShowVersions] = useState(false);

  // Add Task Form
  const [taskTitle, setTaskTitle] = useState('');
  const [taskBlock, setTaskBlock] = useState<'morning' | 'afternoon' | 'evening' | 'night'>('morning');
  const [taskType, setTaskType] = useState<'study' | 'revision' | 'practice' | 'rest'>('study');
  const [taskMins, setTaskMins] = useState(60);
  const [taskSubjectId, setTaskSubjectId] = useState('');
  const [taskTopicId, setTaskTopicId] = useState('');
  const [taskExamId, setTaskExamId] = useState('');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [taskSubtasks, setTaskSubtasks] = useState('');

  // Monthly Goal Form
  const [monthKey, setMonthKey] = useState(new Date().toISOString().slice(0, 7));
  const [monthGoalText, setMonthGoalText] = useState('');
  const [monthTargetHours, setMonthTargetHours] = useState(140);
  const [monthGoals, setMonthGoals] = useState<string[]>([]);

  // Timeline / Journey / Phase / Exam Forms
  const [newJourneyName, setNewJourneyName] = useState('');
  const [newJourneyStart, setNewJourneyStart] = useState('2025-07-01');
  const [newJourneyEnd, setNewJourneyEnd] = useState('2027-11-30');
  const [newPhaseName, setNewPhaseName] = useState('');
  const [newPhaseStart, setNewPhaseStart] = useState('');
  const [newPhaseEnd, setNewPhaseEnd] = useState('');
  const [newPhaseAdmission, setNewPhaseAdmission] = useState(false);
  const [newExamName, setNewExamName] = useState('');
  const [newExamCat, setNewExamCat] = useState('Model Test');
  const [newExamDate, setNewExamDate] = useState('');
  const [newExamDeadline, setNewExamDeadline] = useState('');
  const [selectedExamDetailId, setSelectedExamDetailId] = useState<number | null>(null);
  const [readinessDrafts, setReadinessDrafts] = useState<Record<number, string>>({});
  const selectedExamDetail = exams.find((b) => b.exam.id === selectedExamDetailId) ?? null;

  // Recovery Study Debt
  const [debtItems, setDebtItems] = useState<Array<StudyTaskItem & { remainingMinutes: number; todayWorkload: { projectedMinutes: number; overloadWarning: boolean } }>>([]);

  // Edit Task Modal State
  const [editingTask, setEditingTask] = useState<StudyTaskItem | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState('');
  const [editTaskDate, setEditTaskDate] = useState('');
  const [editTaskBlock, setEditTaskBlock] = useState<'morning' | 'afternoon' | 'evening' | 'night'>('morning');
  const [editTaskType, setEditTaskType] = useState<'study' | 'revision' | 'practice' | 'rest'>('study');
  const [editTaskMins, setEditTaskMins] = useState(60);
  const [editTaskPriority, setEditTaskPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [editTaskSubjectId, setEditTaskSubjectId] = useState('');
  const [editTaskTopicId, setEditTaskTopicId] = useState('');
  const [editTaskExamId, setEditTaskExamId] = useState('');
  const [editTaskSubtasks, setEditTaskSubtasks] = useState('');
  const [editTaskNotes, setEditTaskNotes] = useState('');

  // Edit Monthly Goal / Phase / Exam State
  const [editingGoalIndex, setEditingGoalIndex] = useState<number | null>(null);
  const [editingGoalText, setEditingGoalText] = useState('');
  const [editingPhase, setEditingPhase] = useState<AcademicPhaseItem | null>(null);
  const [editPhaseName, setEditPhaseName] = useState('');
  const [editPhaseStart, setEditPhaseStart] = useState('');
  const [editPhaseEnd, setEditPhaseEnd] = useState('');
  const [editPhaseAdmission, setEditPhaseAdmission] = useState(false);
  const [editingExam, setEditingExam] = useState<ExamItem | null>(null);
  const [editExamName, setEditExamName] = useState('');
  const [editExamCat, setEditExamCat] = useState('Model Test');
  const [editExamDate, setEditExamDate] = useState('');
  const [editExamDeadline, setEditExamDeadline] = useState('');

  // AI Auditor State
  const [auditing, setAuditing] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [auditResult, setAuditResult] = useState<{
    reportType: string;
    riskLevel: string;
    summary: AuditReportSummary;
  } | null>(null);
  const [dismissedActions, setDismissedActions] = useState<Set<number>>(new Set());

  const loadReferenceData = useCallback(async () => {
    try {
      const [sylRes, tlRes] = await Promise.all([safeFetch('/api/syllabus'), safeFetch('/api/timeline')]);
      if (sylRes?.ok) {
        const s = await sylRes.json();
        setSubjects(s.tree || []);
      }
      if (tlRes?.ok) {
        const tl = await tlRes.json();
        setJourneys(tl.journeys || []);
        setPhases(tl.phases || []);
        setExams(tl.exams || []);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  const loadPlanData = useCallback(async () => {
    try {
      if (subTab === 'daily') {
        const res = await safeFetch(`/api/plans?type=daily&periodKey=${selectedDate}`);
        if (res?.ok) {
          const d = await res.json();
          setPlanMeta(d.plan);
          setVersions(d.versions || []);
          setTasks(d.tasks || []);
        }
      } else if (subTab === 'weekly') {
        const res = await safeFetch(`/api/plans?type=weekly&periodKey=${selectedDate}`);
        if (res?.ok) {
          const d = await res.json();
          setTasks(d.tasks || []);
        }
      } else if (subTab === 'monthly') {
        const res = await safeFetch(`/api/plans?type=monthly&periodKey=${monthKey}`);
        if (res?.ok) {
          const d = await res.json();
          setPlanMeta(d.plan);
          setVersions(d.versions || []);
          if (d.plan) {
            setMonthTargetHours(d.plan.target_hours || 140);
            try {
              setMonthGoals(JSON.parse(d.plan.goals_json || '[]'));
            } catch {
              setMonthGoals([]);
            }
          } else {
            setMonthGoals([]);
          }
        }
      } else if (subTab === 'recovery') {
        const res = await safeFetch(`/api/recovery/debt?date=${new Date().toISOString().slice(0, 10)}`);
        if (res?.ok) {
          const d = await res.json();
          setDebtItems(d.items || []);
        }
      }
    } catch {
      // ignore transient network errors
    }
  }, [subTab, selectedDate, monthKey]);

  useEffect(() => {
    loadReferenceData();
  }, [loadReferenceData, dataVersion]);

  useEffect(() => {
    loadPlanData();
  }, [loadPlanData, dataVersion]);

  const toggleNightlyMode = () => {
    if (!nightlyMode) {
      const tmr = new Date();
      tmr.setDate(tmr.getDate() + 1);
      setSelectedDate(tmr.toISOString().slice(0, 10));
      setSubTab('daily');
      setNightlyMode(true);
    } else {
      setSelectedDate(new Date().toISOString().slice(0, 10));
      setNightlyMode(false);
    }
  };

  const addTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) {
      showActionFeedback(isBn ? 'টাস্কের শিরোনাম লিখুন।' : 'Enter a task title.', 'error');
      return;
    }
    const subtasks = taskSubtasks
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => ({ title: s, done: false }));

    const title = taskTitle.trim();
    const res = await apiFetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task_date: selectedDate,
        time_block: taskBlock,
        title,
        subject_id: taskSubjectId ? Number(taskSubjectId) : null,
        topic_id: taskTopicId ? Number(taskTopicId) : null,
        examination_id: taskExamId ? Number(taskExamId) : null,
        estimated_minutes: taskMins,
        priority: taskPriority,
        task_type: taskType,
        subtasks,
      }),
    });
    if (res.ok) {
      setTaskTitle('');
      setTaskSubtasks('');
      bumpDataVersion();
      showActionFeedback(isBn ? `নতুন টাস্ক যোগ হয়েছে: ${title}` : `Task added: ${title}`);
    } else {
      showActionFeedback(isBn ? 'টাস্ক যোগ করা যায়নি।' : 'Could not add task.', 'error');
    }
  };

  const openTaskEditor = (task: StudyTaskItem) => {
    setEditingTask(task);
    setEditTaskTitle(task.title);
    setEditTaskDate(task.task_date);
    setEditTaskBlock(task.time_block);
    setEditTaskType(task.task_type);
    setEditTaskMins(task.estimated_minutes);
    setEditTaskPriority(task.priority);
    setEditTaskSubjectId(task.subject_id ? String(task.subject_id) : '');
    setEditTaskTopicId(task.topic_id ? String(task.topic_id) : '');
    setEditTaskExamId(task.examination_id ? String(task.examination_id) : '');
    setEditTaskNotes(task.notes || '');
    try {
      const parsed = JSON.parse(task.subtasks_json || '[]');
      setEditTaskSubtasks(
        Array.isArray(parsed)
          ? parsed.map((s: { title?: string }) => String(s?.title || '')).filter(Boolean).join(', ')
          : ''
      );
    } catch {
      setEditTaskSubtasks('');
    }
  };

  const saveEditedTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;
    if (!editTaskTitle.trim()) {
      showActionFeedback(isBn ? 'টাস্কের শিরোনাম লিখুন।' : 'Enter a task title.', 'error');
      return;
    }
    const subtasks = editTaskSubtasks
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => ({ title: s, done: false }));

    const res = await apiFetch(`/api/tasks/${editingTask.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: editTaskTitle.trim(),
        task_date: editTaskDate || editingTask.task_date,
        time_block: editTaskBlock,
        task_type: editTaskType,
        estimated_minutes: Math.max(5, Number(editTaskMins) || 30),
        priority: editTaskPriority,
        subject_id: editTaskSubjectId ? Number(editTaskSubjectId) : null,
        topic_id: editTaskTopicId ? Number(editTaskTopicId) : null,
        examination_id: editTaskExamId ? Number(editTaskExamId) : null,
        subtasks,
        notes: editTaskNotes,
      }),
    });
    if (res.ok) {
      setEditingTask(null);
      bumpDataVersion();
      showActionFeedback(isBn ? 'টাস্ক সফলভাবে আপডেট হয়েছে।' : 'Task updated successfully.');
    } else {
      showActionFeedback(isBn ? 'টাস্ক আপডেট করা যায়নি।' : 'Failed to update task.', 'error');
    }
  };

  const saveEditedPhase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPhase || !editPhaseName.trim() || !editPhaseStart || !editPhaseEnd) return;
    const res = await apiFetch(`/api/phases/${editingPhase.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: editPhaseName.trim(),
        start_date: editPhaseStart,
        end_date: editPhaseEnd,
        is_admission: editPhaseAdmission,
      }),
    });
    if (res.ok) {
      setEditingPhase(null);
      bumpDataVersion();
      showActionFeedback(isBn ? 'একাডেমিক ধাপ আপডেট হয়েছে।' : 'Academic phase updated.');
    } else {
      showActionFeedback(isBn ? 'ধাপ আপডেট করা যায়নি।' : 'Failed to update phase.', 'error');
    }
  };

  const saveEditedExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExam || !editExamName.trim() || !editExamDate) return;
    const res = await apiFetch(`/api/examinations/${editingExam.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: editExamName.trim(),
        category: editExamCat,
        exam_date: editExamDate,
        syllabus_deadline: editExamDeadline || editExamDate,
      }),
    });
    if (res.ok) {
      setEditingExam(null);
      bumpDataVersion();
      showActionFeedback(isBn ? 'পরীক্ষার তথ্য আপডেট হয়েছে।' : 'Examination updated.');
    } else {
      showActionFeedback(isBn ? 'পরীক্ষা আপডেট করা যায়নি।' : 'Failed to update examination.', 'error');
    }
  };

  const confirmDailyPlan = async () => {
    const res = await apiFetch('/api/plans/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan_type: 'daily',
        period_key: selectedDate,
        title: `Daily Plan ${selectedDate}`,
        target_hours: Number((tasks.reduce((a, x) => a + x.estimated_minutes, 0) / 60).toFixed(1)),
        is_confirmed: true,
        change_reason: nightlyMode ? 'Nightly planning ritual confirmed' : 'Confirmed by student',
      }),
    });
    if (res.ok) {
      bumpDataVersion();
      showActionFeedback(isBn ? `দৈনিক প্ল্যান নিশ্চিত করা হয়েছে (${selectedDate})।` : `Daily plan confirmed (${selectedDate}).`);
    }
  };

  const saveMonthlyPlan = async (goalsList: string[]) => {
    const res = await apiFetch('/api/plans/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan_type: 'monthly',
        period_key: monthKey,
        title: `Monthly Plan ${monthKey}`,
        goals: goalsList,
        target_hours: monthTargetHours,
        is_confirmed: true,
        change_reason: 'Updated monthly targets',
      }),
    });
    if (res.ok) {
      bumpDataVersion();
      showActionFeedback(isBn ? `মাসিক প্ল্যান সংরক্ষিত হয়েছে (${monthKey})।` : `Monthly plan saved (${monthKey}).`);
    }
  };

  const runAudit = async (type: 'daily' | 'weekly' | 'monthly' | 'timeline', key: string) => {
    setAuditing(true);
    setAuditError('');
    setDismissedActions(new Set());
    try {
      const res = await apiFetch('/api/ai/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auditType: type, targetKey: key }),
      });
      const data = await safeReadJson<{
        reportType: string;
        riskLevel: string;
        summary: AuditReportSummary;
        error?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Audit failed');
      setAuditResult(data);
      showActionFeedback(isBn ? 'AI প্ল্যান অডিট রিপোর্ট তৈরি হয়েছে।' : 'AI Plan Audit report ready.');
    } catch (err) {
      const msg = (err as Error).message;
      setAuditError(msg);
      showActionFeedback(msg, 'error');
    } finally {
      setAuditing(false);
    }
  };

  const approveAuditAction = async (idx: number, action: AuditReportSummary['proposedActions'][number]) => {
    const res = await apiFetch('/api/ai/apply-audit-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action),
    });
    if (res.ok) {
      setDismissedActions((p) => new Set(p).add(idx));
      bumpDataVersion();
      showActionFeedback(isBn ? `পরিবর্তন প্রয়োগ হয়েছে: ${action.title}` : `Applied: ${action.title}`);
    } else {
      showActionFeedback(isBn ? 'পরিবর্তন প্রয়োগ করা যায়নি।' : 'Could not apply action.', 'error');
    }
  };

  const applyRecovery = async (taskId: number, action: string) => {
    const today = new Date().toISOString().slice(0, 10);
    const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const res = await apiFetch('/api/recovery/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId,
        action,
        targetDate: action === 'move_week' ? nextWeek : today,
      }),
    });
    if (res.ok) {
      bumpDataVersion();
      showActionFeedback(isBn ? 'স্টাডি ডেট রিকভারি সম্পন্ন হয়েছে।' : 'Recovery action applied.');
    }
  };

  const topicsForSelectedSubject = subjects.find((s) => s.id === Number(taskSubjectId))?.chapters.flatMap((c) => c.topics) ?? [];
  const topicsForEditSubject = subjects.find((s) => s.id === Number(editTaskSubjectId))?.chapters.flatMap((c) => c.topics) ?? [];
  const plannedTotalMins = tasks.reduce((a, x) => a + x.estimated_minutes, 0);
  const actualTotalMins = tasks.reduce((a, x) => a + x.actual_minutes, 0);

  return (
    <div className="space-y-6">
      {/* Header & Sub-Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">{t('navPlanner')}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isBn
              ? 'পরিকল্পনা আপনি করবেন; AI কেবল আপনার প্ল্যান বিশ্লেষণ ও অডিট করবে।'
              : 'You author all plans; Gemini acts strictly as an evidence-based auditor.'}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 overflow-x-auto">
          {(['daily', 'weekly', 'monthly', 'timeline', 'recovery'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSubTab(tab)}
              className={`min-h-[40px] px-3 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                subTab === tab
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {tab === 'daily'
                ? t('tabDaily')
                : tab === 'weekly'
                ? t('tabWeekly')
                : tab === 'monthly'
                ? t('tabMonthly')
                : tab === 'timeline'
                ? t('tabTimeline')
                : t('tabRecovery')}
            </button>
          ))}
        </div>
      </div>

      {/* Audit Error Banner */}
      {auditError && (
        <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between">
          <span>{auditError}</span>
          <button type="button" onClick={() => setAuditError('')} className="cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* AI AUDIT REPORT DRAWER / PANEL */}
      {auditResult && (
        <section className="rounded-2xl border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div>
              <span className="text-xs font-medium text-teal-600 dark:text-teal-400">
                {auditResult.reportType.toUpperCase()} · {auditResult.summary.riskLevel}
              </span>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {isBn ? 'AI প্ল্যান অডিট রিপোর্ট' : 'AI Plan Audit Report'}
              </h2>
            </div>
            <button type="button" onClick={() => setAuditResult(null)} className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs cursor-pointer">
              {isBn ? 'বন্ধ করুন' : 'Close'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <div className="space-y-1">
              <h3 className="text-xs font-semibold text-slate-500">1. {isBn ? 'সার্বিক মূল্যায়ন' : 'Overall Assessment'}</h3>
              <p className="text-slate-800 dark:text-slate-200 leading-relaxed">{auditResult.summary.overallAssessment}</p>
            </div>
            <div className="space-y-1">
              <h3 className="text-xs font-semibold text-slate-500">4 & 5. {isBn ? 'কাজের চাপ ও ডেডলাইন বিশ্লেষণ' : 'Workload & Deadline Feasibility'}</h3>
              <p className="text-slate-700 dark:text-slate-300 text-xs leading-relaxed">
                {auditResult.summary.workloadAnalysis} — {auditResult.summary.deadlineFeasibility}
              </p>
            </div>
            <div className="space-y-1">
              <h3 className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">2. {isBn ? 'যা ভালো হয়েছে' : 'What Looks Good'}</h3>
              <ul className="list-disc pl-4 text-xs space-y-1 text-slate-700 dark:text-slate-300">
                {auditResult.summary.whatLooksGood?.map((item, i) => <li key={i}>{item}</li>)}
              </ul>
            </div>
            <div className="space-y-1">
              <h3 className="text-xs font-semibold text-amber-600 dark:text-amber-400">3. {isBn ? 'চিহ্নিত সমস্যা' : 'Problems Detected'}</h3>
              <ul className="list-disc pl-4 text-xs space-y-1 text-slate-700 dark:text-slate-300">
                {auditResult.summary.problemsDetected?.map((item, i) => <li key={i}>{item}</li>)}
              </ul>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-300">
            <strong>{isBn ? 'পরিবর্তন না করলে সম্ভাব্য ফলাফল:' : 'Expected Result If Unchanged:'}</strong>{' '}
            {auditResult.summary.expectedResultIfNoChanges}
          </div>

          {auditResult.summary.proposedActions?.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                7. {isBn ? 'অনুমোদন-ভিত্তিক প্রস্তাবিত পরিবর্তন (আপনার সম্মতি ছাড়া পরিবর্তন হবে না)' : 'Approval-Gated Proposed Changes'}
              </h3>
              <div className="space-y-2">
                {auditResult.summary.proposedActions.map((act, idx) => {
                  if (dismissedActions.has(idx)) return null;
                  return (
                    <div key={idx} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{act.title}</p>
                        <p className="text-slate-500 dark:text-slate-400">{act.reason}</p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => approveAuditAction(idx, act)}
                          className="min-h-[36px] px-3 rounded-lg bg-teal-600 text-white text-xs font-medium cursor-pointer"
                        >
                          {t('approve')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDismissedActions((p) => new Set(p).add(idx))}
                          className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                        >
                          {t('dismiss')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* SUBTAB 1: DAILY PLANNER */}
      {subTab === 'daily' && (
        <div className="space-y-5">
          {/* Controls Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums"
              />
              <button
                type="button"
                onClick={toggleNightlyMode}
                className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  nightlyMode
                    ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                }`}
              >
                <Moon className="w-4 h-4" />
                <span>{t('nightlyRitual')}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowVersions((v) => !v)}
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <History className="w-4 h-4" />
                <span>{t('versionHistory')} ({versions.length})</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={auditing}
                onClick={() => runAudit('daily', selectedDate)}
                className="min-h-[44px] px-4 rounded-xl border border-teal-600 text-teal-700 dark:text-teal-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4" />
                <span>{auditing ? t('loading') : t('auditPlan')}</span>
              </button>
              <button
                type="button"
                onClick={confirmDailyPlan}
                className="min-h-[44px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>{planMeta?.is_confirmed ? t('planConfirmed') : t('confirmPlan')}</span>
              </button>
            </div>
          </div>

          {showVersions && versions.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs space-y-2">
              <h3 className="font-semibold">{t('versionHistory')}</h3>
              {versions.map((v) => (
                <div key={v.id} className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>v{v.version_number} · {v.change_reason}</span>
                  <span className="font-mono tabular-nums text-slate-400">{v.created_at}</span>
                </div>
              ))}
            </div>
          )}

          {/* Plan vs Actual Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <span className="text-xs text-slate-500">{isBn ? 'পরিকল্পিত সময়' : 'Planned Duration'}</span>
              <p className="text-lg font-bold font-mono tabular-nums mt-0.5">{plannedTotalMins} {t('mins')}</p>
            </div>
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <span className="text-xs text-slate-500">{isBn ? 'প্রকৃত ফোকাস' : 'Actual Focus'}</span>
              <p className="text-lg font-bold font-mono tabular-nums text-teal-600 dark:text-teal-400 mt-0.5">{actualTotalMins} {t('mins')}</p>
            </div>
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <span className="text-xs text-slate-500">{t('completedTasks')}</span>
              <p className="text-lg font-bold font-mono tabular-nums mt-0.5">
                {tasks.filter((x) => x.status === 'completed').length}/{tasks.length}
              </p>
            </div>
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <span className="text-xs text-slate-500">{isBn ? 'অবস্থা' : 'Plan Status'}</span>
              <p className="text-sm font-semibold mt-1">
                {planMeta?.is_confirmed ? (isBn ? 'নিশ্চিতকৃত' : 'Confirmed') : (isBn ? 'খসড়া' : 'Draft')}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 min-w-0">
            {/* Manual Task Authoring Form */}
            <form onSubmit={addTask} className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 h-fit">
              <h2 className="text-base font-semibold">{isBn ? 'নতুন টাস্ক যোগ করুন' : 'Create Study Task'}</h2>
              <AssistiveInput
                value={taskTitle}
                onValueChange={setTaskTitle}
                placeholder={isBn ? 'কাজের শিরোনাম...' : 'Task title...'}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
              <div className="grid grid-cols-2 gap-2 min-w-0">
                <select
                  value={taskBlock}
                  onChange={(e) => setTaskBlock(e.target.value as StudyTaskItem['time_block'])}
                  className="w-full min-w-0 min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                >
                  <option value="morning">{t('morning')}</option>
                  <option value="afternoon">{t('afternoon')}</option>
                  <option value="evening">{t('evening')}</option>
                  <option value="night">{t('night')}</option>
                </select>
                <select
                  value={taskType}
                  onChange={(e) => setTaskType(e.target.value as StudyTaskItem['task_type'])}
                  className="w-full min-w-0 min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                >
                  <option value="study">{isBn ? 'পড়াশোনা (Study)' : 'Study'}</option>
                  <option value="revision">{isBn ? 'রিভিশন (Revision)' : 'Revision'}</option>
                  <option value="practice">{isBn ? 'অনুশীলন (Practice)' : 'Practice'}</option>
                  <option value="rest">{isBn ? 'বিশ্রাম (Rest)' : 'Rest Break'}</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2 min-w-0">
                <input
                  type="number"
                  min={10}
                  value={taskMins}
                  onChange={(e) => setTaskMins(Number(e.target.value))}
                  className="w-full min-w-0 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono tabular-nums"
                />
                <select
                  value={taskPriority}
                  onChange={(e) => setTaskPriority(e.target.value as StudyTaskItem['priority'])}
                  className="w-full min-w-0 min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <select
                value={taskSubjectId}
                onChange={(e) => {
                  setTaskSubjectId(e.target.value);
                  setTaskTopicId('');
                }}
                className="w-full min-w-0 max-w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
              >
                <option value="">{isBn ? 'বিষয় (ঐচ্ছিক)' : 'Subject (Optional)'}</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {topicsForSelectedSubject.length > 0 && (
                <select
                  value={taskTopicId}
                  onChange={(e) => setTaskTopicId(e.target.value)}
                  className="w-full min-w-0 max-w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                >
                  <option value="">{isBn ? 'টপিক (ঐচ্ছিক)' : 'Topic (Optional)'}</option>
                  {topicsForSelectedSubject.map((tp) => <option key={tp.id} value={tp.id}>{tp.name}</option>)}
                </select>
              )}
              <select
                value={taskExamId}
                onChange={(e) => setTaskExamId(e.target.value)}
                className="w-full min-w-0 max-w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
              >
                <option value="">{isBn ? 'সংশ্লিষ্ট পরীক্ষা (ঐচ্ছিক)' : 'Examination (Optional)'}</option>
                {exams.map((ex) => <option key={ex.exam.id} value={ex.exam.id}>{ex.exam.name}</option>)}
              </select>
              <AssistiveInput
                value={taskSubtasks}
                onValueChange={setTaskSubtasks}
                placeholder={isBn ? 'সাব-টাস্ক (কমা দিয়ে আলাদা করুন)' : 'Subtasks (comma separated)'}
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <button type="submit" className="w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer">
                <Plus className="w-4 h-4" />
                <span>{t('add')}</span>
              </button>
            </form>

            {/* Time-Block Task List */}
            <div className="lg:col-span-2 min-w-0 space-y-4">
              {(['morning', 'afternoon', 'evening', 'night'] as const).map((block) => {
                const blockTasks = tasks.filter((x) => x.time_block === block);
                return (
                  <div key={block} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t(block)}</h3>
                      <span className="text-xs font-mono tabular-nums text-slate-400">
                        {blockTasks.reduce((a, x) => a + x.estimated_minutes, 0)} {t('mins')}
                      </span>
                    </div>
                    {blockTasks.length === 0 ? (
                      <p className="text-xs text-slate-400 py-2">{isBn ? 'কোনো কাজ নেই' : 'No tasks in this block'}</p>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {blockTasks.map((task) => {
                          const done = task.status === 'completed';
                          return (
                            <div key={task.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  const nextStatus = done ? 'pending' : 'completed';
                                  await apiFetch(`/api/tasks/${task.id}`, {
                                    method: 'PUT',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ status: nextStatus }),
                                  });
                                  bumpDataVersion();
                                  showActionFeedback(
                                    nextStatus === 'completed'
                                      ? isBn ? `সম্পন্ন: ${task.title}` : `Completed: ${task.title}`
                                      : isBn ? `পেন্ডিং করা হয়েছে: ${task.title}` : `Marked pending: ${task.title}`,
                                    nextStatus === 'completed' ? 'success' : 'info'
                                  );
                                }}
                                className="flex items-start gap-3 min-w-0 flex-1 text-left cursor-pointer"
                              >
                                {done ? <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" /> : <Circle className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />}
                                <div className="min-w-0 flex-1">
                                  <p className={`text-sm font-medium leading-snug break-words ${done ? 'line-through text-slate-400' : ''}`}>{task.title}</p>
                                  <p className="text-xs text-slate-500 font-mono tabular-nums leading-snug break-words mt-0.5">
                                    {[task.subject_name, task.topic_name, task.exam_name, `${task.estimated_minutes}m`, task.task_type].filter(Boolean).join(' · ')}
                                  </p>
                                </div>
                              </button>
                              <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 pl-8 sm:pl-0">
                                {!done && task.task_type !== 'rest' && (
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
                                    className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-teal-600 flex items-center justify-center cursor-pointer"
                                  >
                                    <Play className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openTaskEditor(task)}
                                  title={t('edit')}
                                  className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-center cursor-pointer"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiFetch(`/api/tasks/${task.id}`, {
                                      method: 'PUT',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ status: 'unfinished' }),
                                    });
                                    bumpDataVersion();
                                    showActionFeedback(isBn ? 'টাস্কটি রিকভারি তালিকা (Study Debt)-এ পাঠানো হয়েছে।' : 'Task moved to Study Debt recovery.', 'info');
                                  }}
                                  title={isBn ? 'অসমাপ্ত হিসেবে ডেট-এ পাঠান' : 'Move to Study Debt'}
                                  className="min-h-[36px] px-2.5 rounded-lg border border-amber-200/80 dark:border-amber-900/60 text-xs text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950 cursor-pointer"
                                >
                                  {isBn ? 'অসমাপ্ত' : 'Debt'}
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiFetch(`/api/tasks/${task.id}`, { method: 'DELETE' });
                                    bumpDataVersion();
                                    showActionFeedback(isBn ? 'টাস্কটি মুছে ফেলা হয়েছে।' : 'Task deleted.', 'info');
                                  }}
                                  aria-label={t('delete')}
                                  className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: WEEKLY PLANNER */}
      {subTab === 'weekly' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">{isBn ? 'সপ্তাহ শুরুর তারিখ:' : 'Week Starting:'}</span>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums"
              />
            </div>
            <button
              type="button"
              disabled={auditing}
              onClick={() => runAudit('weekly', selectedDate)}
              className="min-h-[44px] px-4 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              <span>{auditing ? t('loading') : isBn ? 'সাপ্তাহিক AI অডিট' : 'Audit Weekly Plan'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 7 }).map((_, idx) => {
              const dt = new Date(selectedDate);
              dt.setDate(dt.getDate() + idx);
              const dayStr = dt.toISOString().slice(0, 10);
              const dayTasks = tasks.filter((x) => x.task_date === dayStr);
              return (
                <div key={dayStr} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <p className="text-xs font-mono tabular-nums text-slate-400">{dayStr}</p>
                      <h3 className="text-sm font-semibold">
                        {dt.toLocaleDateString(isBn ? 'bn-BD' : 'en-US', { weekday: 'short' })}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDate(dayStr);
                        setSubTab('daily');
                      }}
                      className="text-xs text-teal-600 dark:text-teal-400 font-medium cursor-pointer"
                    >
                      + {t('edit')}
                    </button>
                  </div>
                  {dayTasks.length === 0 ? (
                    <p className="text-xs text-slate-400 py-3">{t('noData')}</p>
                  ) : (
                    <div className="space-y-1.5">
                      {dayTasks.map((tk) => (
                        <div key={tk.id} className="text-xs p-2 rounded-lg bg-slate-50 dark:bg-slate-950 flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium leading-snug break-words">{tk.title}</p>
                            <p className="text-slate-500 font-mono tabular-nums break-words mt-0.5">{tk.subject_name || tk.task_type} · {tk.estimated_minutes}m</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => openTaskEditor(tk)}
                            title={t('edit')}
                            className="text-slate-400 hover:text-teal-600 p-1 shrink-0 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUBTAB 3: MONTHLY PLANNER */}
      {subTab === 'monthly' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-teal-600" />
                <input
                  type="month"
                  value={monthKey}
                  onChange={(e) => setMonthKey(e.target.value)}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono tabular-nums"
                />
              </div>
              <button
                type="button"
                disabled={auditing}
                onClick={() => runAudit('monthly', monthKey)}
                className="min-h-[40px] px-4 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>{auditing ? t('loading') : isBn ? 'মাসিক AI অডিট' : 'Audit Monthly Plan'}</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <AssistiveInput
                wrapperClassName="flex-1 min-w-[180px]"
                value={monthGoalText}
                onValueChange={setMonthGoalText}
                placeholder={isBn ? 'মাসিক সিলেবাস বা পরীক্ষার লক্ষ্য লিখুন...' : 'Add a monthly academic goal...'}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
              <button
                type="button"
                onClick={() => {
                  if (!monthGoalText.trim()) return;
                  const next = [...monthGoals, monthGoalText.trim()];
                  setMonthGoals(next);
                  setMonthGoalText('');
                  saveMonthlyPlan(next);
                }}
                className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium cursor-pointer"
              >
                {t('add')}
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {monthGoals.length === 0 ? (
                <p className="text-sm text-slate-400 py-4">{t('noData')}</p>
              ) : (
                monthGoals.map((g, i) => (
                  <div key={i} className="py-2.5 flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 text-sm">
                    {editingGoalIndex === i ? (
                      <div className="flex-1 flex items-center gap-2 min-w-0">
                        <AssistiveInput
                          wrapperClassName="flex-1 min-w-0"
                          value={editingGoalText}
                          onValueChange={setEditingGoalText}
                          className="w-full min-h-[36px] px-2.5 rounded-lg border border-teal-500 bg-slate-50 dark:bg-slate-950 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const val = editingGoalText.trim();
                            if (!val) return;
                            const next = monthGoals.map((item, idx) => (idx === i ? val : item));
                            setMonthGoals(next);
                            setEditingGoalIndex(null);
                            saveMonthlyPlan(next);
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg bg-teal-600 text-white text-xs font-medium cursor-pointer shrink-0"
                        >
                          {t('save')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingGoalIndex(null)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer shrink-0"
                        >
                          {t('cancel')}
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="flex-1 min-w-0 leading-snug break-words">{g}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGoalIndex(i);
                              setEditingGoalText(g);
                            }}
                            title={t('edit')}
                            className="text-slate-400 hover:text-teal-600 cursor-pointer p-1"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const next = monthGoals.filter((_, idx) => idx !== i);
                              setMonthGoals(next);
                              saveMonthlyPlan(next);
                            }}
                            className="text-slate-400 hover:text-rose-600 cursor-pointer p-1"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 h-fit">
            <h3 className="text-base font-semibold">{isBn ? 'মাসিক ঘণ্টা লক্ষ্য' : 'Monthly Study Target'}</h3>
            <label className="block text-xs text-slate-500">
              {isBn ? 'টার্গেট স্টাডি আওয়ার:' : 'Target Hours:'}
              <input
                type="number"
                value={monthTargetHours}
                onChange={(e) => setMonthTargetHours(Number(e.target.value))}
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono tabular-nums"
              />
            </label>
            <button
              type="button"
              onClick={() => saveMonthlyPlan(monthGoals)}
              className="w-full min-h-[44px] rounded-xl bg-teal-600 text-white text-sm font-medium cursor-pointer"
            >
              {t('save')}
            </button>
          </div>
        </div>
      )}

      {/* SUBTAB 4: MULTI-YEAR ACADEMIC TIMELINE & EXAMS */}
      {subTab === 'timeline' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Layers className="w-5 h-5 text-teal-600" />
                <span>{journeys[0]?.name || (isBn ? 'একাডেমিক জার্নি ও টাইমলাইন' : 'Multi-Year Academic Journey')}</span>
              </h2>
              {journeys[0] && (
                <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                  {journeys[0].start_date} → {journeys[0].expected_end_date} · {journeys[0].goals}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={auditing}
              onClick={() => runAudit('timeline', 'journey')}
              className="min-h-[44px] px-4 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>{auditing ? t('loading') : isBn ? 'সম্পূর্ণ টাইমলাইন অডিট' : 'Audit Entire Timeline'}</span>
            </button>
          </div>

          {/* Horizontal Phases Gantt Strip */}
          {phases.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 overflow-x-auto">
              <h3 className="text-sm font-semibold mb-3">{isBn ? 'একাডেমিক ধাপসমূহ (Phases)' : 'Academic Phases Timeline'}</h3>
              <div className="flex gap-3 min-w-[600px]">
                {phases.map((p) => (
                  <div
                    key={p.id}
                    className={`flex-1 p-3.5 rounded-xl border ${
                      p.is_admission ? 'border-indigo-300 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-bold text-slate-900 dark:text-slate-100">{p.name}</p>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPhase(p);
                            setEditPhaseName(p.name);
                            setEditPhaseStart(p.start_date);
                            setEditPhaseEnd(p.end_date);
                            setEditPhaseAdmission(Boolean(p.is_admission));
                          }}
                          title={t('edit')}
                          className="text-slate-400 hover:text-teal-600 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/phases/${p.id}`, { method: 'DELETE' });
                            bumpDataVersion();
                            showActionFeedback(isBn ? 'একাডেমিক ধাপ মুছে ফেলা হয়েছে।' : 'Phase deleted.', 'info');
                          }}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                      {p.start_date} → {p.end_date}
                    </p>
                    {p.description && <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{p.description}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Create Journey / Phase / Exam Forms */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h3 className="text-sm font-semibold">
                {journeys.length === 0 ? (isBn ? 'নতুন একাডেমিক জার্নি তৈরি' : 'Create Academic Journey') : (isBn ? 'নতুন ধাপ (Phase / Admission) যোগ করুন' : 'Add Academic Phase (e.g. Admission Prep)')}
              </h3>
              {journeys.length === 0 ? (
                <div className="space-y-2.5">
                  <AssistiveInput
                    value={newJourneyName}
                    onValueChange={setNewJourneyName}
                    placeholder="e.g. HSC + University Admission (2025-2027)"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input type="date" value={newJourneyStart} onChange={(e) => setNewJourneyStart(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
                    <input type="date" value={newJourneyEnd} onChange={(e) => setNewJourneyEnd(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newJourneyName.trim()) return;
                      const name = newJourneyName.trim();
                      await apiFetch('/api/journeys', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ name, start_date: newJourneyStart, expected_end_date: newJourneyEnd }),
                      });
                      setNewJourneyName('');
                      bumpDataVersion();
                      showActionFeedback(isBn ? `একাডেমিক জার্নি তৈরি হয়েছে: ${name}` : `Journey created: ${name}`);
                    }}
                    className="min-h-[40px] px-4 rounded-xl bg-teal-600 text-white text-xs font-medium cursor-pointer"
                  >
                    {t('save')}
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <AssistiveInput
                    value={newPhaseName}
                    onValueChange={setNewPhaseName}
                    placeholder={isBn ? 'ধাপের নাম (যেমন: Admission Preparation)' : 'Phase name (e.g. Admission Preparation)'}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input type="date" value={newPhaseStart} onChange={(e) => setNewPhaseStart(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
                    <input type="date" value={newPhaseEnd} onChange={(e) => setNewPhaseEnd(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
                  </div>
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={newPhaseAdmission} onChange={(e) => setNewPhaseAdmission(e.target.checked)} className="accent-teal-600" />
                    <span>{isBn ? 'এটি অ্যাডমিশন প্রস্তুতি ধাপ' : 'Mark as Admission Preparation Phase'}</span>
                  </label>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newPhaseName.trim() || !newPhaseStart || !newPhaseEnd) {
                        showActionFeedback(isBn ? 'ধাপের নাম এবং শুরুর ও শেষের তারিখ দিন।' : 'Enter phase name and dates.', 'error');
                        return;
                      }
                      const name = newPhaseName.trim();
                      await apiFetch('/api/phases', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          journey_id: journeys[0].id,
                          name,
                          start_date: newPhaseStart,
                          end_date: newPhaseEnd,
                          is_admission: newPhaseAdmission,
                        }),
                      });
                      setNewPhaseName('');
                      bumpDataVersion();
                      showActionFeedback(isBn ? `নতুন ধাপ যোগ হয়েছে: ${name}` : `Phase added: ${name}`);
                    }}
                    className="min-h-[40px] px-4 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium cursor-pointer"
                  >
                    {isBn ? 'ধাপ যোগ করুন' : 'Add Phase'}
                  </button>
                </div>
              )}
            </div>

            {/* Add Exam Milestone */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h3 className="text-sm font-semibold">{isBn ? 'নতুন পরীক্ষা মাইলস্টোন যোগ করুন' : 'Add Examination Milestone'}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
                <AssistiveInput
                  wrapperClassName="w-full min-w-0"
                  value={newExamName}
                  onValueChange={setNewExamName}
                  placeholder={isBn ? 'পরীক্ষার নাম (যেমন: Model Test)' : 'Exam Name'}
                  className="w-full min-w-0 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
                <select
                  value={newExamCat}
                  onChange={(e) => setNewExamCat(e.target.value)}
                  className="w-full min-w-0 min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                >
                  <option value="Half-Yearly">Half-Yearly</option>
                  <option value="Yearly">Yearly</option>
                  <option value="Model Test">Model Test</option>
                  <option value="Pre-Test">Pre-Test</option>
                  <option value="Board Exam">HSC Board Exam</option>
                  <option value="Admission">University Admission</option>
                  <option value="Custom">Custom</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label>
                  {isBn ? 'পরীক্ষার তারিখ' : 'Exam Date'}
                  <input type="date" value={newExamDate} onChange={(e) => setNewExamDate(e.target.value)} className="mt-1 w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                </label>
                <label>
                  {isBn ? 'সিলেবাস শেষের তারিখ' : 'Syllabus Deadline'}
                  <input type="date" value={newExamDeadline} onChange={(e) => setNewExamDeadline(e.target.value)} className="mt-1 w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                </label>
              </div>
              <button
                type="button"
                onClick={async () => {
                  if (!newExamName.trim() || !newExamDate) {
                    showActionFeedback(isBn ? 'পরীক্ষার নাম এবং তারিখ দিন।' : 'Enter exam name and date.', 'error');
                    return;
                  }
                  const name = newExamName.trim();
                  await apiFetch('/api/examinations', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      phase_id: phases[0]?.id ?? null,
                      name,
                      category: newExamCat,
                      exam_date: newExamDate,
                      syllabus_deadline: newExamDeadline || newExamDate,
                    }),
                  });
                  setNewExamName('');
                  bumpDataVersion();
                  showActionFeedback(isBn ? `পরীক্ষা যোগ হয়েছে: ${name}` : `Examination created: ${name}`);
                }}
                className="min-h-[40px] px-4 rounded-xl bg-teal-600 text-white text-xs font-medium cursor-pointer"
              >
                {isBn ? 'পরীক্ষা যোগ করুন' : 'Create Examination'}
              </button>
            </div>
          </div>

          {/* Exam Cards + Preparation Dashboard */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {exams.map((bundle) => (
              <div key={bundle.exam.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs text-slate-500 font-mono tabular-nums">
                      {bundle.exam.category} · {bundle.exam.exam_date}
                    </p>
                    <h3 className="text-base font-bold mt-0.5">{bundle.exam.name}</h3>
                  </div>
                  <span className="text-xs font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                    {bundle.remainingDays} {t('daysLeft')}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-slate-100 dark:border-slate-800 font-mono tabular-nums">
                  <div>
                    <span className="text-slate-400 block">{isBn ? 'অধ্যায়/টপিক' : 'Chapters/Topics'}</span>
                    <strong>{bundle.globalCompletedCount}/{bundle.totalItems}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">{isBn ? 'প্রস্তুতি' : 'Readiness'}</span>
                    <strong className="text-teal-600 dark:text-teal-400">{bundle.avgExamReadiness}%</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">{isBn ? 'প্রয়োজনীয়/দিন' : 'Req/day'}</span>
                    <strong>{bundle.requiredDailyHours}h</strong>
                  </div>
                </div>
                <div className="flex justify-between items-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedExamDetailId(bundle.exam.id);
                      setReadinessDrafts({});
                    }}
                    className="text-xs font-semibold text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                  >
                    {isBn ? 'প্রস্তুতি ড্যাশবোর্ড খুলুন' : 'Open Exam Preparation Dashboard'}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingExam(bundle.exam);
                        setEditExamName(bundle.exam.name);
                        setEditExamCat(bundle.exam.category);
                        setEditExamDate(bundle.exam.exam_date);
                        setEditExamDeadline(bundle.exam.syllabus_deadline || bundle.exam.exam_date);
                      }}
                      title={t('edit')}
                      className="text-slate-400 hover:text-teal-600 cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/examinations/${bundle.exam.id}`, { method: 'DELETE' });
                        if (selectedExamDetailId === bundle.exam.id) setSelectedExamDetailId(null);
                        bumpDataVersion();
                        showActionFeedback(isBn ? `পরীক্ষা মুছে ফেলা হয়েছে: ${bundle.exam.name}` : `Deleted exam: ${bundle.exam.name}`, 'info');
                      }}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {selectedExamDetail && (
            <div className="rounded-2xl border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold">{selectedExamDetail.exam.name} — {isBn ? 'প্রস্তুতি ড্যাশবোর্ড' : 'Preparation Dashboard'}</h3>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {selectedExamDetail.globalCompletedCount}/{selectedExamDetail.totalItems} {isBn ? 'সম্পূর্ণ' : 'done'} ·{' '}
                    {selectedExamDetail.avgExamReadiness}% {isBn ? 'প্রস্তুতি' : 'readiness'} ·{' '}
                    {Math.round(selectedExamDetail.remainingWorkloadMinutes / 60)}h remaining
                  </p>
                </div>
                <button type="button" onClick={() => setSelectedExamDetailId(null)} className="text-xs text-slate-500 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
                {selectedExamDetail.items.map((item) => {
                  const draftVal = readinessDrafts[item.id] ?? String(item.exam_readiness_percent);
                  const commitReadiness = async (valStr: string) => {
                    const num = Math.max(0, Math.min(100, Math.round(Number(valStr) || 0)));
                    await apiFetch(`/api/examinations/${selectedExamDetail.exam.id}/items/${item.id}`, {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ exam_readiness_percent: num }),
                    });
                    setReadinessDrafts((p) => {
                      const next = { ...p };
                      delete next[item.id];
                      return next;
                    });
                    bumpDataVersion();
                    showActionFeedback(isBn ? 'প্রস্তুতি শতাংশ আপডেট হয়েছে।' : 'Exam readiness updated.');
                  };
                  const dirty = readinessDrafts[item.id] !== undefined && readinessDrafts[item.id] !== String(item.exam_readiness_percent);

                  return (
                    <div key={item.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium leading-snug break-words">{item.current_topic_name}</p>
                        <p className="text-slate-500 break-words mt-0.5">
                          {item.subject_name} · {item.chapter_name} · Global: {item.global_completion ?? 0}% ({item.global_status})
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={draftVal}
                          onChange={(e) => setReadinessDrafts((p) => ({ ...p, [item.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitReadiness(draftVal);
                            }
                          }}
                          onBlur={() => {
                            if (dirty) commitReadiness(draftVal);
                          }}
                          className="w-14 min-h-[32px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums"
                        />
                        <span>%</span>
                        {dirty && (
                          <button
                            type="button"
                            onClick={() => commitReadiness(draftVal)}
                            aria-label={t('save')}
                            className="min-h-[32px] min-w-[32px] rounded-lg bg-teal-600 text-white flex items-center justify-center cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 5: STUDY DEBT RECOVERY ENGINE */}
      {subTab === 'recovery' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-amber-500" />
              <span>{t('tabRecovery')}</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isBn
                ? 'অতিরিক্ত চাপ না বাড়িয়ে অসমাপ্ত কাজগুলো বুঝেশুনে রিসিডিউল বা ভাগ করুন।'
                : 'Recover unfinished tasks safely without overloading today’s capacity.'}
            </p>
          </div>

          {debtItems.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              {isBn ? 'কোনো বকেয়া বা অসমাপ্ত কাজ নেই।' : 'Zero study debt — all planned work is clear.'}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {debtItems.map((item) => (
                <div key={item.id} className="py-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">{item.title}</h3>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        {item.task_date} · {item.subject_name || 'General'} · {item.remainingMinutes}m left
                      </p>
                    </div>
                    {item.todayWorkload.overloadWarning && (
                      <span className="text-xs font-medium text-amber-600 dark:text-amber-400 inline-flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5" />
                        <span>{isBn ? 'আজ যোগ করলে চাপ বাড়বে (>৮ ঘণ্টা)' : 'Adding today exceeds 8h limit'}</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => applyRecovery(item.id, 'reschedule')} className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer">
                      {isBn ? 'আজ রিসিডিউল' : 'Reschedule Today'}
                    </button>
                    <button type="button" onClick={() => applyRecovery(item.id, 'divide_task')} className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer">
                      {isBn ? '২ ভাগে ভাগ করুন' : 'Divide into 2 Parts'}
                    </button>
                    <button type="button" onClick={() => applyRecovery(item.id, 'reduce_scope')} className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer">
                      {isBn ? 'পরিধি কমান (৫০%)' : 'Reduce Scope (50%)'}
                    </button>
                    <button type="button" onClick={() => applyRecovery(item.id, 'move_week')} className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer">
                      {isBn ? 'পরের সপ্তাহে নিন' : 'Move Next Week'}
                    </button>
                    <button type="button" onClick={() => applyRecovery(item.id, 'deprioritize')} className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-500 cursor-pointer">
                      {isBn ? 'অগ্রাধিকার কমান' : 'Deprioritize'}
                    </button>
                    <button type="button" onClick={() => applyRecovery(item.id, 'remove')} className="min-h-[36px] px-3 rounded-lg text-xs text-rose-600 cursor-pointer">
                      {t('delete')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Edit Task Modal */}
      {editingTask && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={saveEditedTask}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 max-h-[90vh] overflow-y-auto shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <h3 className="text-base font-bold">{isBn ? 'টাস্ক এডিট করুন' : 'Edit Study Task'}</h3>
              <button type="button" onClick={() => setEditingTask(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <AssistiveInput
              value={editTaskTitle}
              onValueChange={setEditTaskTitle}
              placeholder={isBn ? 'টাস্কের শিরোনাম...' : 'Task title...'}
              className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={editTaskDate}
                onChange={(e) => setEditTaskDate(e.target.value)}
                className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
              />
              <select
                value={editTaskBlock}
                onChange={(e) => setEditTaskBlock(e.target.value as StudyTaskItem['time_block'])}
                className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="morning">{t('morning')}</option>
                <option value="afternoon">{t('afternoon')}</option>
                <option value="evening">{t('evening')}</option>
                <option value="night">{t('night')}</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select
                value={editTaskType}
                onChange={(e) => setEditTaskType(e.target.value as StudyTaskItem['task_type'])}
                className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="study">{isBn ? 'পড়াশোনা' : 'Study'}</option>
                <option value="revision">{isBn ? 'রিভিশন' : 'Revision'}</option>
                <option value="practice">{isBn ? 'অনুশীলন' : 'Practice'}</option>
                <option value="rest">{isBn ? 'বিশ্রাম' : 'Rest'}</option>
              </select>
              <input
                type="number"
                min={5}
                value={editTaskMins}
                onChange={(e) => setEditTaskMins(Number(e.target.value))}
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
              />
              <select
                value={editTaskPriority}
                onChange={(e) => setEditTaskPriority(e.target.value as StudyTaskItem['priority'])}
                className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
            <select
              value={editTaskSubjectId}
              onChange={(e) => {
                setEditTaskSubjectId(e.target.value);
                setEditTaskTopicId('');
              }}
              className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="">{isBn ? 'বিষয় (ঐচ্ছিক)' : 'Subject (Optional)'}</option>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {topicsForEditSubject.length > 0 && (
              <select
                value={editTaskTopicId}
                onChange={(e) => setEditTaskTopicId(e.target.value)}
                className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="">{isBn ? 'টপিক (ঐচ্ছিক)' : 'Topic (Optional)'}</option>
                {topicsForEditSubject.map((tp) => <option key={tp.id} value={tp.id}>{tp.name}</option>)}
              </select>
            )}
            <select
              value={editTaskExamId}
              onChange={(e) => setEditTaskExamId(e.target.value)}
              className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="">{isBn ? 'সংশ্লিষ্ট পরীক্ষা (ঐচ্ছিক)' : 'Examination (Optional)'}</option>
              {exams.map((ex) => <option key={ex.exam.id} value={ex.exam.id}>{ex.exam.name}</option>)}
            </select>
            <AssistiveInput
              value={editTaskSubtasks}
              onValueChange={setEditTaskSubtasks}
              placeholder={isBn ? 'সাব-টাস্ক (কমা দিয়ে আলাদা করুন)' : 'Subtasks (comma separated)'}
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <AssistiveTextarea
              rows={2}
              value={editTaskNotes}
              onValueChange={setEditTaskNotes}
              placeholder={isBn ? 'নোট (ঐচ্ছিক)...' : 'Notes (optional)...'}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingTask(null)} className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer">
                {t('cancel')}
              </button>
              <button type="submit" className="min-h-[40px] px-5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer">
                {t('save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Phase Modal */}
      {editingPhase && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={saveEditedPhase}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <h3 className="text-base font-bold">{isBn ? 'একাডেমিক ধাপ এডিট করুন' : 'Edit Academic Phase'}</h3>
              <button type="button" onClick={() => setEditingPhase(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <AssistiveInput
              value={editPhaseName}
              onValueChange={setEditPhaseName}
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input type="date" value={editPhaseStart} onChange={(e) => setEditPhaseStart(e.target.value)} className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
              <input type="date" value={editPhaseEnd} onChange={(e) => setEditPhaseEnd(e.target.value)} className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={editPhaseAdmission} onChange={(e) => setEditPhaseAdmission(e.target.checked)} className="accent-teal-600" />
              <span>{isBn ? 'এটি অ্যাডমিশন প্রস্তুতি ধাপ' : 'Admission Preparation Phase'}</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingPhase(null)} className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer">
                {t('cancel')}
              </button>
              <button type="submit" className="min-h-[40px] px-5 rounded-xl bg-teal-600 text-white text-xs font-semibold cursor-pointer">
                {t('save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Exam Modal */}
      {editingExam && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={saveEditedExam}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <h3 className="text-base font-bold">{isBn ? 'পরীক্ষার তথ্য এডিট করুন' : 'Edit Examination'}</h3>
              <button type="button" onClick={() => setEditingExam(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <AssistiveInput
              value={editExamName}
              onValueChange={setEditExamName}
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <select
              value={editExamCat}
              onChange={(e) => setEditExamCat(e.target.value)}
              className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="Half-Yearly">Half-Yearly</option>
              <option value="Yearly">Yearly</option>
              <option value="Model Test">Model Test</option>
              <option value="Pre-Test">Pre-Test</option>
              <option value="Board Exam">HSC Board Exam</option>
              <option value="Admission">University Admission</option>
              <option value="Custom">Custom</option>
            </select>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label>
                {isBn ? 'পরীক্ষার তারিখ' : 'Exam Date'}
                <input type="date" value={editExamDate} onChange={(e) => setEditExamDate(e.target.value)} className="mt-1 w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
              </label>
              <label>
                {isBn ? 'সিলেবাস ডেডলাইন' : 'Syllabus Deadline'}
                <input type="date" value={editExamDeadline} onChange={(e) => setEditExamDeadline(e.target.value)} className="mt-1 w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingExam(null)} className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer">
                {t('cancel')}
              </button>
              <button type="submit" className="min-h-[40px] px-5 rounded-xl bg-teal-600 text-white text-xs font-semibold cursor-pointer">
                {t('save')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
