import { db } from './db.ts';

export interface TopicRow {
  id: number;
  chapter_id: number;
  subject_id: number;
  subject_name: string;
  chapter_name: string;
  name: string;
  estimated_minutes: number;
  actual_minutes: number;
  difficulty: string;
  importance: string;
  status: string;
  completion_percent: number;
  mastery_level: number;
  last_studied_at: string | null;
  last_revised_at: string | null;
}

export function computeSyllabusOverview() {
  const topics = db.prepare(`
    SELECT t.*, c.name as chapter_name, c.subject_id, s.name as subject_name, s.color as subject_color
    FROM topics t
    JOIN chapters c ON t.chapter_id = c.id
    JOIN subjects s ON c.subject_id = s.id
    ORDER BY s.sort_order, c.sort_order, t.sort_order
  `).all() as Array<TopicRow & { subject_color: string }>;

  const totalTopics = topics.length;
  const completedTopics = topics.filter((t) => t.status === 'completed').length;
  const inProgressTopics = topics.filter((t) => t.status === 'in_progress').length;
  const needsRevisionTopics = topics.filter((t) => t.status === 'needs_revision').length;
  const remainingTopics = totalTopics - completedTopics;

  const avgCompletion = totalTopics > 0
    ? Math.round(topics.reduce((acc, t) => acc + Number(t.completion_percent || 0), 0) / totalTopics)
    : 0;
  const avgMastery = totalTopics > 0
    ? Math.round(topics.reduce((acc, t) => acc + Number(t.mastery_level || 0), 0) / totalTopics)
    : 0;

  const remainingEstimatedMinutes = topics
    .filter((t) => t.status !== 'completed')
    .reduce((acc, t) => acc + Math.max(0, Math.round(t.estimated_minutes * (1 - (t.completion_percent || 0) / 100))), 0);

  const fourteenDaysAgo = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
  const staleTopics = topics.filter((t) => {
    if (t.status === 'not_started') return false;
    const lastRev = t.last_revised_at || t.last_studied_at;
    return !lastRev || lastRev.slice(0, 10) < fourteenDaysAgo;
  });

  const subjectMap = new Map<number, {
    subjectId: number;
    subjectName: string;
    color: string;
    totalTopics: number;
    completedTopics: number;
    avgCompletion: number;
    avgMastery: number;
    remainingMinutes: number;
    actualMinutes: number;
  }>();

  for (const t of topics) {
    const entry = subjectMap.get(t.subject_id) ?? {
      subjectId: t.subject_id,
      subjectName: t.subject_name,
      color: t.subject_color,
      totalTopics: 0,
      completedTopics: 0,
      avgCompletion: 0,
      avgMastery: 0,
      remainingMinutes: 0,
      actualMinutes: 0,
    };
    entry.totalTopics += 1;
    if (t.status === 'completed') entry.completedTopics += 1;
    entry.avgCompletion += t.completion_percent || 0;
    entry.avgMastery += t.mastery_level || 0;
    entry.actualMinutes += t.actual_minutes || 0;
    if (t.status !== 'completed') {
      entry.remainingMinutes += Math.max(0, Math.round(t.estimated_minutes * (1 - (t.completion_percent || 0) / 100)));
    }
    subjectMap.set(t.subject_id, entry);
  }

  const bySubject = Array.from(subjectMap.values()).map((s) => ({
    ...s,
    avgCompletion: s.totalTopics ? Math.round(s.avgCompletion / s.totalTopics) : 0,
    avgMastery: s.totalTopics ? Math.round(s.avgMastery / s.totalTopics) : 0,
  }));

  return {
    totalTopics,
    completedTopics,
    inProgressTopics,
    needsRevisionTopics,
    remainingTopics,
    overallCompletionPercent: avgCompletion,
    overallMasteryPercent: avgMastery,
    remainingEstimatedMinutes,
    staleRevisionTopicCount: staleTopics.length,
    bySubject,
  };
}

export function computeExamMetrics(examId: number) {
  const exam = db.prepare('SELECT * FROM examinations WHERE id = ?').get(examId) as Record<string, unknown> | undefined;
  if (!exam) return null;

  const items = db.prepare(`
    SELECT esi.*, t.name as current_topic_name, t.status as global_status,
           t.completion_percent as global_completion, t.mastery_level,
           t.estimated_minutes, t.actual_minutes,
           c.name as chapter_name, s.name as subject_name, s.color as subject_color
    FROM examination_syllabus_items esi
    JOIN topics t ON esi.topic_id = t.id
    JOIN chapters c ON t.chapter_id = c.id
    JOIN subjects s ON c.subject_id = s.id
    WHERE esi.examination_id = ?
    ORDER BY s.sort_order, c.sort_order, t.sort_order
  `).all(examId) as Array<Record<string, unknown>>;

  const totalItems = items.length;
  const globalCompletedCount = items.filter((i) => i.global_status === 'completed').length;
  const examPreparedCount = items.filter((i) => Number(i.is_prepared) === 1).length;
  const avgExamReadiness = totalItems > 0
    ? Math.round(items.reduce((acc, i) => acc + Number(i.exam_readiness_percent || 0), 0) / totalItems)
    : 0;

  const remainingWorkloadMinutes = items
    .filter((i) => i.global_status !== 'completed')
    .reduce((acc, i) => {
      const est = Number(i.estimated_minutes || 60);
      const comp = Number(i.global_completion || 0);
      return acc + Math.max(0, Math.round(est * (1 - comp / 100)));
    }, 0);

  const todayMs = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const examMs = new Date(String(exam.exam_date)).getTime();
  const remainingDays = Math.ceil((examMs - todayMs) / 86400000);

  const deadlineStr = String(exam.syllabus_deadline || exam.exam_date);
  const deadlineDays = Math.max(1, Math.ceil((new Date(deadlineStr).getTime() - todayMs) / 86400000));
  const requiredDailyHours = Number(((remainingWorkloadMinutes / 60) / deadlineDays).toFixed(2));

  const revisionPendingForExam = db.prepare(`
    SELECT COUNT(*) as c FROM revision_items r
    JOIN examination_syllabus_items esi ON r.topic_id = esi.topic_id
    WHERE esi.examination_id = ? AND r.status = 'pending'
  `).get(examId) as { c: number };

  const snapshotDriftCount = items.filter(
    (i) => i.snapshot_topic_name && i.snapshot_topic_name !== i.current_topic_name
  ).length;

  return {
    exam,
    totalItems,
    globalCompletedCount,
    examPreparedCount,
    avgExamReadiness,
    remainingWorkloadMinutes,
    remainingDays,
    requiredDailyHours,
    revisionPendingCount: revisionPendingForExam.c,
    snapshotDriftCount,
    items,
  };
}

export function computeDailyMetrics(dateStr: string) {
  const tasks = db.prepare(`
    SELECT st.*, s.name as subject_name, t.name as topic_name, e.name as exam_name
    FROM study_tasks st
    LEFT JOIN subjects s ON st.subject_id = s.id
    LEFT JOIN topics t ON st.topic_id = t.id
    LEFT JOIN examinations e ON st.examination_id = e.id
    WHERE st.task_date = ?
    ORDER BY st.sort_order, st.start_time, st.id
  `).all(dateStr) as Array<Record<string, unknown>>;

  const focusSessions = db.prepare(`
    SELECT * FROM focus_sessions
    WHERE substr(started_at, 1, 10) = ?
  `).all(dateStr) as Array<Record<string, unknown>>;

  const revisionsDue = db.prepare(`
    SELECT COUNT(*) as c FROM revision_items WHERE scheduled_date <= ? AND status = 'pending'
  `).get(dateStr) as { c: number };

  const revisionsDoneToday = db.prepare(`
    SELECT COUNT(*) as c FROM revision_items WHERE substr(completed_at, 1, 10) = ? AND status = 'completed'
  `).get(dateStr) as { c: number };

  const usageRows = db.prepare(`
    SELECT category, SUM(duration_minutes) as total_mins, SUM(CASE WHEN during_focus = 1 THEN duration_minutes ELSE 0 END) as focus_distraction_mins
    FROM app_usage_records WHERE record_date = ?
    GROUP BY category
  `).all(dateStr) as Array<{ category: string; total_mins: number; focus_distraction_mins: number }>;

  const plannedMinutes = tasks.reduce((acc, t) => acc + Number(t.estimated_minutes || 0), 0);
  const actualFocusSeconds = focusSessions.reduce((acc, f) => acc + Number(f.actual_seconds || 0), 0);
  const totalDistractions = focusSessions.reduce((acc, f) => acc + Number(f.distraction_count || 0), 0);
  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const partialCount = tasks.filter((t) => t.status === 'partial').length;
  const unfinishedCount = tasks.filter(
    (t) => t.status === 'unfinished' || (String(t.task_date) < new Date().toISOString().slice(0, 10) && t.status === 'pending')
  ).length;
  const restTaskCount = tasks.filter((t) => t.task_type === 'rest').length;

  const subjectDistribution: Record<string, number> = {};
  for (const t of tasks) {
    const key = String(t.subject_name || 'General');
    subjectDistribution[key] = (subjectDistribution[key] || 0) + Number(t.estimated_minutes || 0);
  }

  return {
    date: dateStr,
    taskCount: tasks.length,
    completedCount,
    partialCount,
    unfinishedCount,
    restTaskCount,
    plannedMinutes,
    actualFocusMinutes: Math.round(actualFocusSeconds / 60),
    focusSessionCount: focusSessions.length,
    totalDistractions,
    revisionsDueCount: revisionsDue.c,
    revisionsDoneToday: revisionsDoneToday.c,
    subjectDistribution,
    usageSummary: usageRows,
    tasks,
  };
}

export function computeRangeMetrics(startDate: string, endDate: string) {
  const tasks = db.prepare(`
    SELECT st.*, s.name as subject_name
    FROM study_tasks st
    LEFT JOIN subjects s ON st.subject_id = s.id
    WHERE st.task_date BETWEEN ? AND ?
  `).all(startDate, endDate) as Array<Record<string, unknown>>;

  const focus = db.prepare(`
    SELECT fs.*, s.name as subject_name
    FROM focus_sessions fs
    LEFT JOIN subjects s ON fs.subject_id = s.id
    WHERE substr(fs.started_at, 1, 10) BETWEEN ? AND ?
  `).all(startDate, endDate) as Array<Record<string, unknown>>;

  const revisions = db.prepare(`
    SELECT * FROM revision_items
    WHERE scheduled_date BETWEEN ? AND ?
  `).all(startDate, endDate) as Array<Record<string, unknown>>;

  const mistakes = db.prepare(`
    SELECT * FROM mistake_records
    WHERE mistake_date BETWEEN ? AND ?
  `).all(startDate, endDate) as Array<Record<string, unknown>>;

  const plannedMinutes = tasks.reduce((a, t) => a + Number(t.estimated_minutes || 0), 0);
  const actualFocusMinutes = Math.round(focus.reduce((a, f) => a + Number(f.actual_seconds || 0), 0) / 60);
  const completedTasks = tasks.filter((t) => t.status === 'completed').length;
  const unfinishedTasks = tasks.filter((t) => t.status === 'unfinished' || t.status === 'pending').length;

  const subjectFocusMinutes: Record<string, number> = {};
  const subjectPlannedMinutes: Record<string, number> = {};

  for (const t of tasks) {
    const s = String(t.subject_name || 'General');
    subjectPlannedMinutes[s] = (subjectPlannedMinutes[s] || 0) + Number(t.estimated_minutes || 0);
  }
  for (const f of focus) {
    const s = String(f.subject_name || 'General');
    subjectFocusMinutes[s] = (subjectFocusMinutes[s] || 0) + Math.round(Number(f.actual_seconds || 0) / 60);
  }

  return {
    startDate,
    endDate,
    totalTasks: tasks.length,
    completedTasks,
    unfinishedTasks,
    plannedMinutes,
    actualFocusMinutes,
    adherencePercent: plannedMinutes > 0 ? Math.min(100, Math.round((actualFocusMinutes / plannedMinutes) * 100)) : 0,
    focusSessionsCount: focus.length,
    totalDistractions: focus.reduce((a, f) => a + Number(f.distraction_count || 0), 0),
    revisionsTotal: revisions.length,
    revisionsCompleted: revisions.filter((r) => r.status === 'completed').length,
    mistakesLogged: mistakes.length,
    subjectPlannedMinutes,
    subjectFocusMinutes,
  };
}

export function computeTimelineFeasibility() {
  const journey = db.prepare('SELECT * FROM academic_journeys WHERE is_active = 1 ORDER BY id DESC LIMIT 1').get() as Record<string, unknown> | undefined;
  const phases = journey
    ? db.prepare('SELECT * FROM academic_phases WHERE journey_id = ? ORDER BY sort_order, start_date').all(journey.id) as Array<Record<string, unknown>>
    : [];
  const exams = db.prepare('SELECT * FROM examinations ORDER BY exam_date ASC').all() as Array<Record<string, unknown>>;

  const examSummaries = exams.map((e) => {
    const m = computeExamMetrics(Number(e.id));
    return {
      id: e.id,
      name: e.name,
      category: e.category,
      exam_date: e.exam_date,
      syllabus_deadline: e.syllabus_deadline,
      remainingDays: m?.remainingDays ?? 0,
      totalTopics: m?.totalItems ?? 0,
      completedTopics: m?.globalCompletedCount ?? 0,
      remainingHours: Math.round(((m?.remainingWorkloadMinutes ?? 0) / 60) * 10) / 10,
      requiredDailyHours: m?.requiredDailyHours ?? 0,
      priority: e.priority,
    };
  });

  const syllabus = computeSyllabusOverview();
  return {
    journey: journey ?? null,
    phases,
    exams: examSummaries,
    syllabus,
  };
}

export function computeMotivationStats() {
  const rows = db.prepare('SELECT * FROM motivation_events ORDER BY event_date DESC, id DESC').all() as Array<{
    id: number;
    event_type: string;
    xp: number;
    title: string;
    detail: string;
    event_date: string;
  }>;

  const totalXp = rows.reduce((a, r) => a + r.xp, 0);
  const uniqueDates = Array.from(new Set(rows.map((r) => r.event_date))).sort().reverse();

  // Compute gentle active streak (today or yesterday counts as active without harsh shaming)
  let streak = 0;
  const today = new Date();
  for (let i = 0; i < 90; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    if (uniqueDates.includes(key)) {
      streak += 1;
    } else if (i === 0) {
      continue; // Today not yet logged doesn't break yesterday's streak
    } else {
      break;
    }
  }

  const focusCompleted = (db.prepare("SELECT COUNT(*) as c FROM focus_sessions WHERE outcome = 'completed'").get() as { c: number }).c;
  const revisionsDone = (db.prepare("SELECT COUNT(*) as c FROM revision_items WHERE status = 'completed'").get() as { c: number }).c;
  const mistakesFixed = (db.prepare("SELECT COUNT(*) as c FROM mistake_records WHERE is_corrected = 1").get() as { c: number }).c;
  const plansConfirmed = (db.prepare("SELECT COUNT(*) as c FROM study_plans WHERE is_confirmed = 1").get() as { c: number }).c;

  const badges = [
    { id: 'consistent_planner', earned: plansConfirmed >= 3, progress: plansConfirmed, target: 3 },
    { id: 'focus_builder', earned: focusCompleted >= 5, progress: focusCompleted, target: 5 },
    { id: 'memory_keeper', earned: revisionsDone >= 5, progress: revisionsDone, target: 5 },
    { id: 'error_solver', earned: mistakesFixed >= 3, progress: mistakesFixed, target: 3 },
    { id: 'steady_streak', earned: streak >= 5, progress: streak, target: 5 },
  ];

  return {
    totalXp,
    level: Math.floor(totalXp / 200) + 1,
    streakDays: streak,
    activeDaysTotal: uniqueDates.length,
    focusCompleted,
    revisionsDone,
    mistakesFixed,
    plansConfirmed,
    badges,
    recentEvents: rows.slice(0, 10),
  };
}

export function checkWorkloadForRecovery(targetDate: string, additionalMinutes: number) {
  const daily = computeDailyMetrics(targetDate);
  const projectedMinutes = daily.plannedMinutes + additionalMinutes;
  const todayStr = new Date().toISOString().slice(0, 10);
  const upcomingExams = db.prepare(`
    SELECT name, exam_date FROM examinations
    WHERE exam_date >= ? ORDER BY exam_date ASC LIMIT 2
  `).all(todayStr) as Array<{ name: string; exam_date: string }>;

  return {
    targetDate,
    existingPlannedMinutes: daily.plannedMinutes,
    projectedMinutes,
    revisionsDueCount: daily.revisionsDueCount,
    overloadWarning: projectedMinutes > 480,
    upcomingExams,
  };
}
