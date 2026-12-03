import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { awardMotivation, db, seedHscStarterTemplate, UPLOADS_DIR } from './db.ts';
import {
  checkWorkloadForRecovery,
  computeDailyMetrics,
  computeExamMetrics,
  computeMotivationStats,
  computeRangeMetrics,
  computeSyllabusOverview,
  computeTimelineFeasibility,
} from './metrics.ts';
import {
  analyzePerformanceWithGemini,
  assistantChatWithContext,
  auditPlanWithGemini,
  evaluateBrainDumpOrTeachBack,
  extractSyllabusWithGemini,
  runTopicRecallTurn,
  suggestFlashcardsWithGemini,
  suggestMistakeCategoryWithGemini,
  testAiConnection,
  transcribeAudioWithGemini,
} from './ai.ts';

const ALLOWED_UPLOAD_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/mpeg',
]);

const ALLOWED_UPLOAD_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.pdf',
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.webm',
  '.m4a',
  '.ogg',
  '.wav',
  '.mp3',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
    const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`;
    cb(null, safeName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const baseMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
    if (ALLOWED_UPLOAD_MIMES.has(baseMime) || baseMime.startsWith('audio/') || ALLOWED_UPLOAD_EXTS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Allowed: PNG, JPG, WEBP, GIF, PDF, JSON, TXT, Audio.'));
    }
  },
});

function parseClientSettings(raw: unknown) {
  if (!raw) return undefined;
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function isInsideQuietHours(hhmm: string, quietStart: string, quietEnd: string): boolean {
  if (!hhmm || !quietStart || !quietEnd) return false;
  if (quietStart === quietEnd) return false;
  if (quietStart < quietEnd) {
    return hhmm >= quietStart && hhmm < quietEnd;
  }
  return hhmm >= quietStart || hhmm < quietEnd;
}

function upsertUsageRecord(entry: {
  record_date: string;
  app_name: string;
  package_name?: string;
  category?: string;
  duration_minutes: number;
  during_focus?: boolean;
  open_count?: number;
  source?: string;
}) {
  const existing = db
    .prepare(
      `SELECT id FROM app_usage_records WHERE record_date = ? AND LOWER(app_name) = LOWER(?) AND during_focus = ? AND source = ? LIMIT 1`
    )
    .get(
      entry.record_date,
      entry.app_name,
      entry.during_focus ? 1 : 0,
      entry.source || 'manual'
    ) as { id: number } | undefined;

  if (existing && (entry.source === 'android_native' || entry.source === 'import')) {
    db.prepare(
      `UPDATE app_usage_records SET duration_minutes = ?, open_count = ?, category = ?, package_name = ?, last_synced_at = datetime('now') WHERE id = ?`
    ).run(
      Math.max(0, Math.round(entry.duration_minutes)),
      Math.max(1, Math.round(entry.open_count || 1)),
      entry.category || 'Other',
      entry.package_name || '',
      existing.id
    );
    return existing.id;
  }

  const r = db
    .prepare(
      `INSERT INTO app_usage_records (record_date, app_name, package_name, category, duration_minutes, during_focus, open_count, source, last_synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    )
    .run(
      entry.record_date,
      entry.app_name,
      entry.package_name || '',
      entry.category || 'Other',
      Math.max(0, Math.round(entry.duration_minutes)),
      entry.during_focus ? 1 : 0,
      Math.max(1, Math.round(entry.open_count || 1)),
      entry.source || 'manual'
    );
  return Number(r.lastInsertRowid);
}

function resolveAcademicHierarchy(
  rawSubjectId: unknown,
  rawChapterId: unknown,
  rawTopicId: unknown
): { subject_id: number | null; chapter_id: number | null; topic_id: number | null } {
  let subjectId = rawSubjectId ? Number(rawSubjectId) : null;
  let chapterId = rawChapterId ? Number(rawChapterId) : null;
  const topicId = rawTopicId ? Number(rawTopicId) : null;

  if (topicId && !Number.isNaN(topicId)) {
    const tRow = db
      .prepare(
        `SELECT t.chapter_id, c.subject_id
         FROM topics t
         LEFT JOIN chapters c ON t.chapter_id = c.id
         WHERE t.id = ?`
      )
      .get(topicId) as { chapter_id: number | null; subject_id: number | null } | undefined;
    if (tRow) {
      if (!chapterId && tRow.chapter_id) chapterId = tRow.chapter_id;
      if (!subjectId && tRow.subject_id) subjectId = tRow.subject_id;
    }
  }

  if (chapterId && !Number.isNaN(chapterId) && !subjectId) {
    const cRow = db.prepare('SELECT subject_id FROM chapters WHERE id = ?').get(chapterId) as
      | { subject_id: number | null }
      | undefined;
    if (cRow?.subject_id) subjectId = cRow.subject_id;
  }

  return {
    subject_id: subjectId && !Number.isNaN(subjectId) ? subjectId : null,
    chapter_id: chapterId && !Number.isNaN(chapterId) ? chapterId : null,
    topic_id: topicId && !Number.isNaN(topicId) ? topicId : null,
  };
}

export function createApiRouter() {
  const router = express.Router();

  // Health
  router.get('/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // Settings & Notifications
  router.get('/settings', (_req, res) => {
    const settings = db.prepare('SELECT * FROM user_settings WHERE id = 1').get();
    const notifications = db.prepare('SELECT * FROM notification_preferences ORDER BY id').all();
    res.json({ settings, notifications });
  });

  router.put('/settings', (req, res) => {
    const b = req.body ?? {};
    const current = db.prepare('SELECT * FROM user_settings WHERE id = 1').get() as Record<string, unknown>;
    const allowedModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
    const nextModel = allowedModels.includes(String(b.ai_model)) ? String(b.ai_model) : String(current.ai_model);

    db.prepare(`
      UPDATE user_settings SET
        language = ?,
        theme = ?,
        date_format = ?,
        time_format = ?,
        default_focus_mins = ?,
        default_break_mins = ?,
        long_break_mins = ?,
        focus_enforcement_level = ?,
        allowed_apps_json = ?,
        default_revision_intervals_json = ?,
        nightly_plan_reminder_time = ?,
        ai_model = ?,
        ai_daily_limit = ?,
        ai_share_syllabus = ?,
        ai_share_timeline = ?,
        ai_share_plans = ?,
        ai_share_revisions = ?,
        ai_share_mistakes = ?,
        ai_share_analytics = ?,
        wellbeing_breaks_enabled = ?,
        wellbeing_interval_mins = ?,
        blocked_apps_json = ?,
        strict_focus_lock = ?,
        unlock_during_breaks = ?,
        notification_sound_enabled = ?,
        updated_at = datetime('now')
      WHERE id = 1
    `).run(
      b.language ?? current.language,
      b.theme ?? current.theme,
      b.date_format ?? current.date_format,
      b.time_format ?? current.time_format,
      Number(b.default_focus_mins ?? current.default_focus_mins),
      Number(b.default_break_mins ?? current.default_break_mins),
      Number(b.long_break_mins ?? current.long_break_mins),
      Number(b.focus_enforcement_level ?? current.focus_enforcement_level),
      typeof b.allowed_apps_json === 'string' ? b.allowed_apps_json : JSON.stringify(b.allowed_apps ?? JSON.parse(String(current.allowed_apps_json))),
      typeof b.default_revision_intervals_json === 'string'
        ? b.default_revision_intervals_json
        : JSON.stringify(b.default_revision_intervals ?? JSON.parse(String(current.default_revision_intervals_json))),
      b.nightly_plan_reminder_time ?? current.nightly_plan_reminder_time,
      nextModel,
      Number(b.ai_daily_limit ?? current.ai_daily_limit),
      b.ai_share_syllabus !== undefined ? (b.ai_share_syllabus ? 1 : 0) : current.ai_share_syllabus,
      b.ai_share_timeline !== undefined ? (b.ai_share_timeline ? 1 : 0) : current.ai_share_timeline,
      b.ai_share_plans !== undefined ? (b.ai_share_plans ? 1 : 0) : current.ai_share_plans,
      b.ai_share_revisions !== undefined ? (b.ai_share_revisions ? 1 : 0) : current.ai_share_revisions,
      b.ai_share_mistakes !== undefined ? (b.ai_share_mistakes ? 1 : 0) : current.ai_share_mistakes,
      b.ai_share_analytics !== undefined ? (b.ai_share_analytics ? 1 : 0) : current.ai_share_analytics,
      b.wellbeing_breaks_enabled !== undefined ? (b.wellbeing_breaks_enabled ? 1 : 0) : current.wellbeing_breaks_enabled,
      Number(b.wellbeing_interval_mins ?? current.wellbeing_interval_mins),
      typeof b.blocked_apps_json === 'string'
        ? b.blocked_apps_json
        : JSON.stringify(b.blocked_apps ?? JSON.parse(String(current.blocked_apps_json || '[]'))),
      b.strict_focus_lock !== undefined ? (b.strict_focus_lock ? 1 : 0) : current.strict_focus_lock,
      b.unlock_during_breaks !== undefined ? (b.unlock_during_breaks ? 1 : 0) : current.unlock_during_breaks,
      b.notification_sound_enabled !== undefined ? (b.notification_sound_enabled ? 1 : 0) : current.notification_sound_enabled
    );
    const updated = db.prepare('SELECT * FROM user_settings WHERE id = 1').get() as Record<string, unknown>;
    res.json({ settings: updated });
  });

  router.put('/notifications', (req, res) => {
    const items = Array.isArray(req.body?.notifications) ? req.body.notifications : [];
    const stmt = db.prepare(`
      UPDATE notification_preferences SET enabled = ?, custom_time = ?, priority = ?, quiet_start = ?, quiet_end = ?, frequency = ?
      WHERE id = ?
    `);
    const tx = db.transaction(() => {
      for (const item of items) {
        stmt.run(
          item.enabled ? 1 : 0,
          String(item.custom_time || '21:30'),
          String(item.priority || 'normal'),
          String(item.quiet_start || '23:30'),
          String(item.quiet_end || '06:00'),
          String(item.frequency || 'daily'),
          Number(item.id)
        );
      }
    });
    tx();
    res.json({ notifications: db.prepare('SELECT * FROM notification_preferences ORDER BY id').all() });
  });

  // In-App & PWA Notification Feed + Rule Evaluator
  router.get('/notifications/feed', (_req, res) => {
    const notifications = db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT 40').all();
    const unreadCount = (db.prepare('SELECT COUNT(*) as c FROM notifications WHERE is_read = 0').get() as { c: number }).c;
    res.json({ notifications, unreadCount });
  });

  router.post('/notifications/evaluate', (req, res) => {
    const now = new Date();
    const today = String(req.body?.localDate || now.toISOString().slice(0, 10)).slice(0, 10);
    const hhmm = String(req.body?.localTime || now.toTimeString().slice(0, 5)).slice(0, 5);
    const settings = db.prepare('SELECT language, nightly_plan_reminder_time FROM user_settings WHERE id = 1').get() as {
      language: string;
      nightly_plan_reminder_time: string;
    };
    const isBn = settings.language === 'bn';
    const prefs = db.prepare('SELECT * FROM notification_preferences').all() as Array<Record<string, unknown>>;
    const prefMap = new Map<string, Record<string, unknown>>(prefs.map((p) => [String(p.category), p]));

    const ins = db.prepare(`
      INSERT OR IGNORE INTO notifications (category, title, body, action_tab, dedup_key)
      VALUES (?, ?, ?, ?, ?)
    `);
    const newlyCreated: Array<Record<string, unknown>> = [];

    const tryQueue = (category: string, title: string, body: string, actionTab: string, dedupKey: string) => {
      const pref = prefMap.get(category);
      if (pref && Number(pref.enabled) !== 1) return;
      if (pref && isInsideQuietHours(hhmm, String(pref.quiet_start || '23:30'), String(pref.quiet_end || '06:00'))) {
        return;
      }
      const r = ins.run(category, title, body, actionTab, dedupKey);
      if (r.changes > 0) {
        const created = db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(r.lastInsertRowid)) as Record<string, unknown>;
        if (created) newlyCreated.push(created);
      }
    };

    // 1. Revisions due or overdue
    const revCounts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN scheduled_date = ? THEN 1 ELSE 0 END) as dueToday,
           SUM(CASE WHEN scheduled_date < ? THEN 1 ELSE 0 END) as overdue
         FROM revision_items WHERE status = 'pending'`
      )
      .get(today, today) as { dueToday: number | null; overdue: number | null };
    const dueRev = Number(revCounts.dueToday || 0);
    const overRev = Number(revCounts.overdue || 0);
    if (dueRev + overRev > 0) {
      tryQueue(
        'revision_due',
        isBn ? 'আজকের রিভিশন অপেক্ষমাণ' : 'Revisions Due Today',
        isBn
          ? `আজ ${dueRev}টি এবং বকেয়া ${overRev}টি রিভিশন রয়েছে। এখনই ঝালাই করুন।`
          : `You have ${dueRev} due and ${overRev} overdue revision items.`,
        'revision',
        `rev-due-${today}`
      );
    }

    // 2. Upcoming scheduled tasks today (approaching or pending)
    const pendingTasks = db
      .prepare(`SELECT id, title, start_time FROM study_tasks WHERE task_date = ? AND status IN ('pending','in_progress')`)
      .all(today) as Array<{ id: number; title: string; start_time: string }>;
    for (const tk of pendingTasks) {
      if (tk.start_time && tk.start_time <= hhmm) {
        tryQueue(
          'upcoming_task',
          isBn ? `পড়ার সময় হয়েছে: ${tk.title}` : `Study Task Due: ${tk.title}`,
          isBn ? `নির্ধারিত সময় (${tk.start_time}) — ফোকাস মোড শুরু করতে পারেন।` : `Scheduled at ${tk.start_time} — tap to start Focus Mode.`,
          'planner',
          `task-${tk.id}-${today}`
        );
      }
    }

    // 3. Approaching exam deadlines (within 7 days)
    const exams = db
      .prepare(`SELECT id, name, exam_date FROM examinations WHERE status != 'completed' AND exam_date >= ?`)
      .all(today) as Array<{ id: number; name: string; exam_date: string }>;
    for (const ex of exams) {
      const daysLeft = Math.round((new Date(ex.exam_date).getTime() - new Date(today).getTime()) / 86400000);
      if (daysLeft <= 7 && daysLeft >= 0) {
        tryQueue(
          'exam_deadline',
          isBn ? `পরীক্ষার কাউন্টডাউন: ${ex.name}` : `Exam Approaching: ${ex.name}`,
          isBn
            ? `${ex.name} পরীক্ষার আর মাত্র ${daysLeft} দিন বাকি (${ex.exam_date})।`
            : `${ex.name} is in ${daysLeft} day(s) (${ex.exam_date}).`,
          'academics',
          `exam-${ex.id}-${today}`
        );
      }
    }

    // 4. Nightly plan reminder
    const nightlyPref = prefMap.get('nightly_plan');
    const nightlyTime = String(nightlyPref?.custom_time || settings.nightly_plan_reminder_time || '21:30');
    if (hhmm >= nightlyTime) {
      tryQueue(
        'nightly_plan',
        isBn ? 'আগামীকালের প্ল্যানিং রিমাইন্ডার' : 'Nightly Planning Reminder',
        isBn ? 'আজকের কাজ রিভিউ করে আগামীকালের রুটিন সেট করুন।' : 'Review unfinished tasks and finalize tomorrow’s plan.',
        'planner',
        `nightly-${today}`
      );
    }

    const notifications = db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT 40').all();
    const unreadCount = (db.prepare('SELECT COUNT(*) as c FROM notifications WHERE is_read = 0').get() as { c: number }).c;
    res.json({ newlyCreated, notifications, unreadCount });
  });

  router.post('/notifications/custom', (req, res) => {
    const b = req.body ?? {};
    const category = String(b.category || 'focus_session');
    const title = String(b.title || 'Study OS Reminder');
    const body = String(b.body || '');
    const actionTab = String(b.actionTab || 'home');
    const bypassQuiet = Boolean(b.bypassQuiet);

    if (!bypassQuiet) {
      const pref = db.prepare('SELECT * FROM notification_preferences WHERE category = ?').get(category) as
        | Record<string, unknown>
        | undefined;
      if (pref && Number(pref.enabled) !== 1) {
        return res.json({ created: null, skipped: 'category_disabled' });
      }
      const hhmm = String(b.localTime || new Date().toTimeString().slice(0, 5)).slice(0, 5);
      if (pref && isInsideQuietHours(hhmm, String(pref.quiet_start || '23:30'), String(pref.quiet_end || '06:00'))) {
        return res.json({ created: null, skipped: 'quiet_hours' });
      }
    }

    const r = db
      .prepare(`INSERT INTO notifications (category, title, body, action_tab) VALUES (?, ?, ?, ?)`)
      .run(category, title, body, actionTab);
    const created = db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(r.lastInsertRowid));
    const unreadCount = (db.prepare('SELECT COUNT(*) as c FROM notifications WHERE is_read = 0').get() as { c: number }).c;
    res.json({ created, unreadCount });
  });

  router.put('/notifications/read-all', (_req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE is_read = 0').run();
    res.json({ ok: true, unreadCount: 0 });
  });

  router.put('/notifications/:id/read', (req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(Number(req.params.id));
    const unreadCount = (db.prepare('SELECT COUNT(*) as c FROM notifications WHERE is_read = 0').get() as { c: number }).c;
    res.json({ ok: true, unreadCount });
  });

  router.delete('/notifications/:id', (req, res) => {
    db.prepare('DELETE FROM notifications WHERE id = ?').run(Number(req.params.id));
    const unreadCount = (db.prepare('SELECT COUNT(*) as c FROM notifications WHERE is_read = 0').get() as { c: number }).c;
    res.json({ ok: true, unreadCount });
  });

  // Optional starter template
  router.post('/onboarding/seed-hsc', (_req, res) => {
    try {
      const result = seedHscStarterTemplate();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Home Dashboard Aggregator
  router.get('/home', (req, res) => {
    const today = String(req.query.date || new Date().toISOString().slice(0, 10));
    const daily = computeDailyMetrics(today);
    const syllabus = computeSyllabusOverview();
    const motivation = computeMotivationStats();

    const revisionsDue = db.prepare(`
      SELECT r.*, t.name as topic_name, s.name as subject_name, s.color as subject_color
      FROM revision_items r
      JOIN topics t ON r.topic_id = t.id
      JOIN chapters c ON t.chapter_id = c.id
      JOIN subjects s ON c.subject_id = s.id
      WHERE r.status = 'pending' AND r.scheduled_date <= ?
      ORDER BY r.scheduled_date ASC LIMIT 5
    `).all(today);

    const upcomingExams = db.prepare(`
      SELECT * FROM examinations WHERE exam_date >= ? ORDER BY exam_date ASC LIMIT 3
    `).all(today) as Array<Record<string, unknown>>;

    const examsWithMetrics = upcomingExams.map((e) => {
      const m = computeExamMetrics(Number(e.id));
      return {
        ...e,
        remainingDays: m?.remainingDays ?? 0,
        totalTopics: m?.totalItems ?? 0,
        completedTopics: m?.globalCompletedCount ?? 0,
        readinessPercent: m?.avgExamReadiness ?? 0,
      };
    });

    const latestReport = db.prepare(`
      SELECT * FROM ai_analysis_reports ORDER BY id DESC LIMIT 1
    `).get() as Record<string, unknown> | undefined;

    const unfinishedCount = (db.prepare(`
      SELECT COUNT(*) as c FROM study_tasks
      WHERE (status = 'unfinished' OR (status IN ('pending','in_progress') AND task_date < ?))
        AND is_debt = 1 OR (status IN ('pending','in_progress') AND task_date < ?)
    `).get(today, today) as { c: number }).c;

    res.json({
      today,
      daily,
      syllabus,
      revisionsDue,
      upcomingExams: examsWithMetrics,
      motivation,
      unfinishedDebtCount: unfinishedCount,
      latestReport: latestReport
        ? {
            id: latestReport.id,
            reportType: latestReport.report_type,
            riskLevel: latestReport.risk_level,
            createdAt: latestReport.created_at,
            summary: JSON.parse(String(latestReport.summary_json || '{}')),
          }
        : null,
    });
  });

  // Master Syllabus CRUD
  router.get('/syllabus', (_req, res) => {
    const subjects = db.prepare('SELECT * FROM subjects ORDER BY sort_order, id').all() as Array<Record<string, unknown>>;
    const chapters = db.prepare('SELECT * FROM chapters ORDER BY sort_order, id').all() as Array<Record<string, unknown>>;
    const topics = db.prepare('SELECT * FROM topics ORDER BY sort_order, id').all() as Array<Record<string, unknown>>;
    const subtopics = db.prepare('SELECT * FROM subtopics ORDER BY sort_order, id').all() as Array<Record<string, unknown>>;
    const examLinks = db.prepare(`
      SELECT esi.topic_id, e.id as exam_id, e.name as exam_name
      FROM examination_syllabus_items esi
      JOIN examinations e ON esi.examination_id = e.id
    `).all() as Array<{ topic_id: number; exam_id: number; exam_name: string }>;

    const examsByTopic = new Map<number, Array<{ exam_id: number; exam_name: string }>>();
    for (const link of examLinks) {
      const list = examsByTopic.get(link.topic_id) ?? [];
      list.push({ exam_id: link.exam_id, exam_name: link.exam_name });
      examsByTopic.set(link.topic_id, list);
    }

    const subtopicsByTopic = new Map<number, Array<Record<string, unknown>>>();
    for (const st of subtopics) {
      const tid = Number(st.topic_id);
      const list = subtopicsByTopic.get(tid) ?? [];
      list.push(st);
      subtopicsByTopic.set(tid, list);
    }

    const topicsByChapter = new Map<number, Array<Record<string, unknown>>>();
    for (const t of topics) {
      const cid = Number(t.chapter_id);
      const tid = Number(t.id);
      const list = topicsByChapter.get(cid) ?? [];
      list.push({
        ...t,
        subtopics: subtopicsByTopic.get(tid) ?? [],
        examinations: examsByTopic.get(tid) ?? [],
      });
      topicsByChapter.set(cid, list);
    }

    const chaptersBySubject = new Map<number, Array<Record<string, unknown>>>();
    for (const c of chapters) {
      const sid = Number(c.subject_id);
      const cid = Number(c.id);
      const list = chaptersBySubject.get(sid) ?? [];
      list.push({
        ...c,
        topics: topicsByChapter.get(cid) ?? [],
      });
      chaptersBySubject.set(sid, list);
    }

    const tree = subjects.map((s) => ({
      ...s,
      chapters: chaptersBySubject.get(Number(s.id)) ?? [],
    }));

    res.json({
      tree,
      overview: computeSyllabusOverview(),
    });
  });

  router.post('/subjects', (req, res) => {
    const { name, code = '', color = '#0D9488', description = '' } = req.body ?? {};
    if (!name || String(name).trim() === '') return res.status(400).json({ error: 'Subject name is required' });
    const maxOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM subjects').get() as { m: number }).m;
    const info = db.prepare('INSERT INTO subjects (name, code, color, sort_order, description) VALUES (?, ?, ?, ?, ?)').run(
      String(name).trim(),
      String(code).trim(),
      String(color),
      maxOrder + 1,
      String(description)
    );
    res.json({ id: Number(info.lastInsertRowid) });
  });

  router.put('/subjects/:id', (req, res) => {
    const id = Number(req.params.id);
    const { name, code, color, sort_order, description } = req.body ?? {};
    const cur = db.prepare('SELECT * FROM subjects WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Subject not found' });
    db.prepare('UPDATE subjects SET name = ?, code = ?, color = ?, sort_order = ?, description = ? WHERE id = ?').run(
      name ?? cur.name,
      code ?? cur.code,
      color ?? cur.color,
      sort_order ?? cur.sort_order,
      description ?? cur.description,
      id
    );
    res.json({ ok: true });
  });

  router.delete('/subjects/:id', (req, res) => {
    db.prepare('DELETE FROM subjects WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.post('/subjects/reorder', (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const stmt = db.prepare('UPDATE subjects SET sort_order = ? WHERE id = ?');
    const tx = db.transaction(() => {
      ids.forEach((id: number, idx: number) => stmt.run(idx + 1, Number(id)));
    });
    tx();
    res.json({ ok: true });
  });

  const normalizeChapterSize = (v: unknown): 'small' | 'medium' | 'large' => {
    const s = String(v || 'medium').toLowerCase();
    return s === 'small' || s === 'large' ? s : 'medium';
  };
  const normalizeChapterDifficulty = (v: unknown): 'easy' | 'medium' | 'hard' => {
    const s = String(v || 'medium').toLowerCase();
    return s === 'easy' || s === 'hard' ? s : 'medium';
  };

  router.post('/chapters', (req, res) => {
    const { subject_id, name, description = '', size_level, difficulty } = req.body ?? {};
    if (!subject_id || !name) return res.status(400).json({ error: 'subject_id and name required' });
    const maxOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM chapters WHERE subject_id = ?').get(Number(subject_id)) as { m: number }).m;
    const info = db
      .prepare('INSERT INTO chapters (subject_id, name, sort_order, description, size_level, difficulty) VALUES (?, ?, ?, ?, ?, ?)')
      .run(
        Number(subject_id),
        String(name).trim(),
        maxOrder + 1,
        String(description),
        normalizeChapterSize(size_level),
        normalizeChapterDifficulty(difficulty)
      );
    res.json({ id: Number(info.lastInsertRowid) });
  });

  router.put('/chapters/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM chapters WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Chapter not found' });
    const { name, sort_order, description, size_level, difficulty } = req.body ?? {};
    db.prepare('UPDATE chapters SET name = ?, sort_order = ?, description = ?, size_level = ?, difficulty = ? WHERE id = ?').run(
      name ?? cur.name,
      sort_order ?? cur.sort_order,
      description ?? cur.description,
      size_level !== undefined ? normalizeChapterSize(size_level) : cur.size_level,
      difficulty !== undefined ? normalizeChapterDifficulty(difficulty) : cur.difficulty,
      id
    );
    res.json({ ok: true });
  });

  router.put('/chapters/:id/progression', (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM chapters WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Chapter not found' });
    const b = req.body ?? {};
    const nextClass = b.prog_class !== undefined ? (b.prog_class ? 1 : 0) : Number(cur.prog_class || 0);
    const nextNote = b.prog_note !== undefined ? (b.prog_note ? 1 : 0) : Number(cur.prog_note || 0);
    const nextBook1 = b.prog_book_1 !== undefined ? (b.prog_book_1 ? 1 : 0) : Number(cur.prog_book_1 || 0);
    const nextBook2 = b.prog_book_2 !== undefined ? (b.prog_book_2 ? 1 : 0) : Number(cur.prog_book_2 || 0);
    const nextPractice = b.prog_practice !== undefined ? (b.prog_practice ? 1 : 0) : Number(cur.prog_practice || 0);
    const nextRevCount =
      b.prog_rev_count !== undefined
        ? Math.max(0, Math.min(10, Math.round(Number(b.prog_rev_count))))
        : Number(cur.prog_rev_count || 0);

    db.prepare(
      `UPDATE chapters
       SET prog_class = ?, prog_note = ?, prog_book_1 = ?, prog_book_2 = ?, prog_practice = ?, prog_rev_count = ?
       WHERE id = ?`
    ).run(nextClass, nextNote, nextBook1, nextBook2, nextPractice, nextRevCount, id);

    const updated = db.prepare('SELECT * FROM chapters WHERE id = ?').get(id);
    res.json({ ok: true, chapter: updated });
  });

  router.delete('/chapters/:id', (req, res) => {
    db.prepare('DELETE FROM chapters WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.post('/topics', (req, res) => {
    const b = req.body ?? {};
    if (!b.chapter_id || !b.name) return res.status(400).json({ error: 'chapter_id and name required' });
    const maxOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM topics WHERE chapter_id = ?').get(Number(b.chapter_id)) as { m: number }).m;
    const info = db.prepare(`
      INSERT INTO topics (chapter_id, name, description, estimated_minutes, difficulty, importance, status, completion_percent, mastery_level, notes, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      Number(b.chapter_id),
      String(b.name).trim(),
      String(b.description || ''),
      Number(b.estimated_minutes || 90),
      String(b.difficulty || 'medium'),
      String(b.importance || 'high'),
      String(b.status || 'not_started'),
      Number(b.completion_percent || 0),
      Number(b.mastery_level || 0),
      String(b.notes || ''),
      maxOrder + 1
    );
    res.json({ id: Number(info.lastInsertRowid) });
  });

  router.put('/topics/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM topics WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Topic not found' });
    const b = req.body ?? {};
    const nextStatus = String(b.status ?? cur.status);
    let nextComp = b.completion_percent !== undefined ? Number(b.completion_percent) : Number(cur.completion_percent);
    if (b.status === 'completed' && b.completion_percent === undefined) nextComp = 100;
    if (b.status === 'not_started' && b.completion_percent === undefined) nextComp = 0;

    const nowDate = new Date().toISOString().slice(0, 10);
    const studiedAt = nextStatus === 'completed' || nextStatus === 'in_progress' ? nowDate : cur.last_studied_at;

    db.prepare(`
      UPDATE topics SET
        name = ?, description = ?, estimated_minutes = ?, actual_minutes = ?,
        difficulty = ?, importance = ?, status = ?, completion_percent = ?,
        mastery_level = ?, last_studied_at = ?, notes = ?
      WHERE id = ?
    `).run(
      b.name ?? cur.name,
      b.description ?? cur.description,
      Number(b.estimated_minutes ?? cur.estimated_minutes),
      Number(b.actual_minutes ?? cur.actual_minutes),
      b.difficulty ?? cur.difficulty,
      b.importance ?? cur.importance,
      nextStatus,
      nextComp,
      Number(b.mastery_level ?? cur.mastery_level),
      b.last_studied_at ?? studiedAt,
      b.notes ?? cur.notes,
      id
    );

    // If topic name changed, flag linked non-frozen exams for manual review instead of silent overwrite
    if (b.name && b.name !== cur.name) {
      db.prepare(`
        UPDATE examinations SET needs_sync_review = 1
        WHERE id IN (SELECT examination_id FROM examination_syllabus_items WHERE topic_id = ?)
          AND syllabus_snapshot_at IS NOT NULL
      `).run(id);
    }

    if (nextStatus === 'completed' && cur.status !== 'completed') {
      awardMotivation('topic_completed', 20, `Completed topic: ${b.name ?? cur.name}`);
    }
    res.json({ ok: true });
  });

  router.delete('/topics/:id', (req, res) => {
    db.prepare('DELETE FROM topics WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.post('/subtopics', (req, res) => {
    const { topic_id, name } = req.body ?? {};
    if (!topic_id || !name) return res.status(400).json({ error: 'topic_id and name required' });
    const info = db.prepare('INSERT INTO subtopics (topic_id, name) VALUES (?, ?)').run(Number(topic_id), String(name).trim());
    res.json({ id: Number(info.lastInsertRowid) });
  });

  router.put('/subtopics/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM subtopics WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Subtopic not found' });
    const { name, is_completed } = req.body ?? {};
    db.prepare('UPDATE subtopics SET name = ?, is_completed = ? WHERE id = ?').run(
      name ?? cur.name,
      is_completed !== undefined ? (is_completed ? 1 : 0) : cur.is_completed,
      id
    );
    res.json({ ok: true });
  });

  router.delete('/subtopics/:id', (req, res) => {
    db.prepare('DELETE FROM subtopics WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.post('/syllabus/bulk-import', (req, res) => {
    const subjects = Array.isArray(req.body?.subjects) ? req.body.subjects : [];
    if (subjects.length === 0) return res.status(400).json({ error: 'No subjects provided' });

    const palette = ['#0D9488', '#2563EB', '#7C3AED', '#D97706', '#16A34A', '#DC2626'];
    let addedTopics = 0;

    const tx = db.transaction(() => {
      for (const s of subjects) {
        if (!s?.name) continue;
        let existingSubj = db.prepare('SELECT id FROM subjects WHERE LOWER(name) = LOWER(?)').get(String(s.name).trim()) as { id: number } | undefined;
        let subjectId: number;
        if (existingSubj) {
          subjectId = existingSubj.id;
        } else {
          const maxS = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM subjects').get() as { m: number }).m;
          const color = palette[maxS % palette.length];
          const r = db.prepare('INSERT INTO subjects (name, code, color, sort_order) VALUES (?, ?, ?, ?)').run(
            String(s.name).trim(),
            String(s.code || '').slice(0, 8),
            color,
            maxS + 1
          );
          subjectId = Number(r.lastInsertRowid);
        }

        const chapters = Array.isArray(s.chapters) ? s.chapters : [];
        for (const c of chapters) {
          if (!c?.name) continue;
          let existingChap = db
            .prepare('SELECT id FROM chapters WHERE subject_id = ? AND LOWER(name) = LOWER(?)')
            .get(subjectId, String(c.name).trim()) as { id: number } | undefined;
          let chapterId: number;
          if (existingChap) {
            chapterId = existingChap.id;
          } else {
            const maxC = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM chapters WHERE subject_id = ?').get(subjectId) as { m: number }).m;
            const r = db
              .prepare('INSERT INTO chapters (subject_id, name, sort_order, size_level, difficulty) VALUES (?, ?, ?, ?, ?)')
              .run(
                subjectId,
                String(c.name).trim(),
                maxC + 1,
                normalizeChapterSize(c.size_level ?? c.sizeLevel),
                normalizeChapterDifficulty(c.difficulty)
              );
            chapterId = Number(r.lastInsertRowid);
          }

          const topics = Array.isArray(c.topics) ? c.topics : [];
          for (const t of topics) {
            if (!t?.name) continue;
            const maxT = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM topics WHERE chapter_id = ?').get(chapterId) as { m: number }).m;
            db.prepare(`
              INSERT INTO topics (chapter_id, name, estimated_minutes, difficulty, importance, sort_order)
              VALUES (?, ?, ?, ?, ?, ?)
            `).run(
              chapterId,
              String(t.name).trim(),
              Number(t.estimatedMinutes || t.estimated_minutes || 90),
              String(t.difficulty || 'medium'),
              String(t.importance || 'high'),
              maxT + 1
            );
            addedTopics += 1;
          }
        }
      }
    });
    tx();
    res.json({ ok: true, addedTopics });
  });

  // Timeline & Examinations
  router.get('/timeline', (_req, res) => {
    const journeys = db.prepare('SELECT * FROM academic_journeys ORDER BY is_active DESC, id DESC').all();
    const phases = db.prepare('SELECT * FROM academic_phases ORDER BY sort_order, start_date').all();
    const exams = db.prepare('SELECT * FROM examinations ORDER BY exam_date ASC').all() as Array<Record<string, unknown>>;
    const detailedExams = exams.map((e) => computeExamMetrics(Number(e.id)));
    res.json({ journeys, phases, exams: detailedExams });
  });

  router.post('/journeys', (req, res) => {
    const { name, start_date, expected_end_date, goals = '' } = req.body ?? {};
    if (!name || !start_date || !expected_end_date) return res.status(400).json({ error: 'Name and dates required' });
    db.prepare('UPDATE academic_journeys SET is_active = 0').run();
    const r = db.prepare('INSERT INTO academic_journeys (name, start_date, expected_end_date, goals, is_active) VALUES (?, ?, ?, ?, 1)').run(
      String(name),
      String(start_date),
      String(expected_end_date),
      String(goals)
    );
    res.json({ id: Number(r.lastInsertRowid) });
  });

  router.put('/journeys/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM academic_journeys WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Journey not found' });
    const { name, start_date, expected_end_date, goals } = req.body ?? {};
    db.prepare('UPDATE academic_journeys SET name = ?, start_date = ?, expected_end_date = ?, goals = ? WHERE id = ?').run(
      name ?? cur.name,
      start_date ?? cur.start_date,
      expected_end_date ?? cur.expected_end_date,
      goals ?? cur.goals,
      id
    );
    res.json({ ok: true });
  });

  router.post('/phases', (req, res) => {
    const { journey_id, name, start_date, end_date, description = '', is_admission = false } = req.body ?? {};
    if (!journey_id || !name || !start_date || !end_date) return res.status(400).json({ error: 'Missing required phase fields' });
    const maxO = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM academic_phases WHERE journey_id = ?').get(Number(journey_id)) as { m: number }).m;
    const r = db.prepare(`
      INSERT INTO academic_phases (journey_id, name, start_date, end_date, sort_order, description, is_admission)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(Number(journey_id), String(name), String(start_date), String(end_date), maxO + 1, String(description), is_admission ? 1 : 0);
    res.json({ id: Number(r.lastInsertRowid) });
  });

  router.put('/phases/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM academic_phases WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Phase not found' });
    const b = req.body ?? {};
    db.prepare(`
      UPDATE academic_phases SET name = ?, start_date = ?, end_date = ?, sort_order = ?, description = ?, is_admission = ? WHERE id = ?
    `).run(
      b.name ?? cur.name,
      b.start_date ?? cur.start_date,
      b.end_date ?? cur.end_date,
      b.sort_order ?? cur.sort_order,
      b.description ?? cur.description,
      b.is_admission !== undefined ? (b.is_admission ? 1 : 0) : cur.is_admission,
      id
    );
    res.json({ ok: true });
  });

  router.delete('/phases/:id', (req, res) => {
    db.prepare('DELETE FROM academic_phases WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.post('/examinations', (req, res) => {
    const b = req.body ?? {};
    if (!b.name || !b.exam_date) return res.status(400).json({ error: 'Exam name and exam_date required' });
    const r = db.prepare(`
      INSERT INTO examinations (phase_id, name, category, exam_date, exam_end_date, prep_start_date, syllabus_deadline, revision_deadline, priority, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      b.phase_id ? Number(b.phase_id) : null,
      String(b.name),
      String(b.category || 'Internal'),
      String(b.exam_date),
      b.exam_end_date || null,
      b.prep_start_date || null,
      b.syllabus_deadline || null,
      b.revision_deadline || null,
      String(b.priority || 'high'),
      String(b.status || 'upcoming'),
      String(b.notes || '')
    );
    res.json({ id: Number(r.lastInsertRowid) });
  });

  router.put('/examinations/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM examinations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Exam not found' });
    const b = req.body ?? {};
    db.prepare(`
      UPDATE examinations SET
        phase_id = ?, name = ?, category = ?, exam_date = ?, exam_end_date = ?,
        prep_start_date = ?, syllabus_deadline = ?, revision_deadline = ?,
        priority = ?, status = ?, notes = ?, is_frozen = ?, needs_sync_review = ?
      WHERE id = ?
    `).run(
      b.phase_id !== undefined ? (b.phase_id ? Number(b.phase_id) : null) : cur.phase_id,
      b.name ?? cur.name,
      b.category ?? cur.category,
      b.exam_date ?? cur.exam_date,
      b.exam_end_date !== undefined ? b.exam_end_date : cur.exam_end_date,
      b.prep_start_date !== undefined ? b.prep_start_date : cur.prep_start_date,
      b.syllabus_deadline !== undefined ? b.syllabus_deadline : cur.syllabus_deadline,
      b.revision_deadline !== undefined ? b.revision_deadline : cur.revision_deadline,
      b.priority ?? cur.priority,
      b.status ?? cur.status,
      b.notes ?? cur.notes,
      b.is_frozen !== undefined ? (b.is_frozen ? 1 : 0) : cur.is_frozen,
      b.needs_sync_review !== undefined ? (b.needs_sync_review ? 1 : 0) : cur.needs_sync_review,
      id
    );
    res.json({ ok: true });
  });

  router.delete('/examinations/:id', (req, res) => {
    db.prepare('DELETE FROM examinations WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.get('/examinations/:id', (req, res) => {
    const metrics = computeExamMetrics(Number(req.params.id));
    if (!metrics) return res.status(404).json({ error: 'Exam not found' });
    res.json(metrics);
  });

  router.put('/examinations/:id/syllabus', (req, res) => {
    const examId = Number(req.params.id);
    const exam = db.prepare('SELECT * FROM examinations WHERE id = ?').get(examId) as Record<string, unknown> | undefined;
    if (!exam) return res.status(404).json({ error: 'Exam not found' });
    if (Number(exam.is_frozen) === 1 && !req.body?.forceUnfreeze) {
      return res.status(400).json({ error: 'Examination syllabus is frozen. Unfreeze first to modify scope.' });
    }

    const selectAll = Boolean(req.body?.selectAll);
    const topicIds: number[] = selectAll
      ? (db.prepare('SELECT id FROM topics').all() as Array<{ id: number }>).map((t) => t.id)
      : (Array.isArray(req.body?.topicIds) ? req.body.topicIds.map(Number) : []);

    const existing = db.prepare('SELECT topic_id, exam_readiness_percent, is_prepared FROM examination_syllabus_items WHERE examination_id = ?').all(examId) as Array<{
      topic_id: number;
      exam_readiness_percent: number;
      is_prepared: number;
    }>;
    const prevMap = new Map(existing.map((e) => [e.topic_id, e]));

    const tx = db.transaction(() => {
      db.prepare('DELETE FROM examination_syllabus_items WHERE examination_id = ?').run(examId);
      const getMeta = db.prepare(`
        SELECT t.id as topic_id, t.name as topic_name, t.chapter_id, c.subject_id
        FROM topics t JOIN chapters c ON t.chapter_id = c.id WHERE t.id = ?
      `);
      const ins = db.prepare(`
        INSERT INTO examination_syllabus_items
        (examination_id, subject_id, chapter_id, topic_id, exam_readiness_percent, is_prepared, snapshot_topic_name)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const tid of topicIds) {
        const meta = getMeta.get(tid) as { topic_id: number; topic_name: string; chapter_id: number; subject_id: number } | undefined;
        if (!meta) continue;
        const prev = prevMap.get(tid);
        ins.run(
          examId,
          meta.subject_id,
          meta.chapter_id,
          tid,
          prev?.exam_readiness_percent ?? 0,
          prev?.is_prepared ?? 0,
          meta.topic_name
        );
      }
      db.prepare(`UPDATE examinations SET syllabus_snapshot_at = datetime('now'), needs_sync_review = 0 WHERE id = ?`).run(examId);
    });
    tx();
    res.json(computeExamMetrics(examId));
  });

  router.put('/examinations/:examId/items/:itemId', (req, res) => {
    const itemId = Number(req.params.itemId);
    const { exam_readiness_percent, is_prepared } = req.body ?? {};
    const cur = db.prepare('SELECT * FROM examination_syllabus_items WHERE id = ?').get(itemId) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Exam syllabus item not found' });
    const nextReady = exam_readiness_percent !== undefined ? Number(exam_readiness_percent) : Number(cur.exam_readiness_percent);
    const nextPrep = is_prepared !== undefined ? (is_prepared ? 1 : 0) : Number(cur.is_prepared);
    db.prepare('UPDATE examination_syllabus_items SET exam_readiness_percent = ?, is_prepared = ? WHERE id = ?').run(
      nextReady,
      nextPrep,
      itemId
    );
    res.json({ ok: true });
  });

  // Custom Target Plans (e.g., 1-year full syllabus or custom subject/chapter target)
  router.get('/custom-plans', (_req, res) => {
    const plans = db.prepare('SELECT * FROM custom_target_plans ORDER BY target_date ASC, created_at DESC').all();
    res.json({ plans });
  });

  router.post('/custom-plans', (req, res) => {
    const b = req.body ?? {};
    const name = String(b.name || '').trim();
    const targetDate = String(b.target_date || '').trim();
    if (!name || !targetDate) {
      return res.status(400).json({ error: 'name and target_date are required' });
    }
    const chapterIds = Array.isArray(b.selected_chapter_ids)
      ? Array.from(new Set(b.selected_chapter_ids.map(Number).filter((n: number) => Number.isFinite(n) && n > 0)))
      : [];
    const durationLabel = String(b.duration_label || '').trim().slice(0, 60);
    const notes = String(b.notes || '').trim();

    const info = db
      .prepare(
        'INSERT INTO custom_target_plans (name, target_date, duration_label, selected_chapter_ids_json, notes) VALUES (?, ?, ?, ?, ?)'
      )
      .run(name, targetDate, durationLabel, JSON.stringify(chapterIds), notes);

    const plan = db.prepare('SELECT * FROM custom_target_plans WHERE id = ?').get(Number(info.lastInsertRowid));
    res.json({ id: Number(info.lastInsertRowid), plan });
  });

  router.put('/custom-plans/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM custom_target_plans WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Custom plan not found' });
    const b = req.body ?? {};
    const name = b.name !== undefined ? String(b.name).trim() || String(cur.name) : String(cur.name);
    const targetDate = b.target_date !== undefined ? String(b.target_date).trim() || String(cur.target_date) : String(cur.target_date);
    const durationLabel = b.duration_label !== undefined ? String(b.duration_label).trim().slice(0, 60) : String(cur.duration_label || '');
    const notes = b.notes !== undefined ? String(b.notes).trim() : String(cur.notes || '');
    const chapterIdsJson = Array.isArray(b.selected_chapter_ids)
      ? JSON.stringify(Array.from(new Set(b.selected_chapter_ids.map(Number).filter((n: number) => Number.isFinite(n) && n > 0))))
      : String(cur.selected_chapter_ids_json || '[]');

    db.prepare(
      'UPDATE custom_target_plans SET name = ?, target_date = ?, duration_label = ?, selected_chapter_ids_json = ?, notes = ? WHERE id = ?'
    ).run(name, targetDate, durationLabel, chapterIdsJson, notes, id);

    const plan = db.prepare('SELECT * FROM custom_target_plans WHERE id = ?').get(id);
    res.json({ ok: true, plan });
  });

  router.delete('/custom-plans/:id', (req, res) => {
    db.prepare('DELETE FROM custom_target_plans WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // Personal Planner & Version History
  router.get('/plans', (req, res) => {
    const planType = String(req.query.type || 'daily');
    const periodKey = String(req.query.periodKey || new Date().toISOString().slice(0, 10));
    const plan = db.prepare('SELECT * FROM study_plans WHERE plan_type = ? AND period_key = ?').get(planType, periodKey) as Record<string, unknown> | undefined;
    const versions = plan
      ? db.prepare('SELECT * FROM plan_versions WHERE plan_id = ? ORDER BY version_number DESC').all(plan.id)
      : [];

    let tasks: Array<Record<string, unknown>> = [];
    if (planType === 'daily') {
      tasks = computeDailyMetrics(periodKey).tasks;
    } else if (planType === 'weekly') {
      const start = new Date(periodKey);
      const end = new Date(start);
      end.setDate(end.getDate() + 6);
      tasks = db.prepare(`
        SELECT st.*, s.name as subject_name, s.color as subject_color, t.name as topic_name, e.name as exam_name
        FROM study_tasks st
        LEFT JOIN subjects s ON st.subject_id = s.id
        LEFT JOIN topics t ON st.topic_id = t.id
        LEFT JOIN examinations e ON st.examination_id = e.id
        WHERE st.task_date BETWEEN ? AND ?
        ORDER BY st.task_date, st.sort_order, st.start_time
      `).all(periodKey, end.toISOString().slice(0, 10)) as Array<Record<string, unknown>>;
    }

    res.json({
      plan: plan ?? null,
      versions,
      tasks,
      dailyMetrics: planType === 'daily' ? computeDailyMetrics(periodKey) : null,
    });
  });

  router.post('/plans/save', (req, res) => {
    const { plan_type = 'daily', period_key, title = '', goals = [], target_hours = 0, notes = '', is_confirmed = false, change_reason = 'User saved plan' } = req.body ?? {};
    if (!period_key) return res.status(400).json({ error: 'period_key is required' });

    const existing = db.prepare('SELECT * FROM study_plans WHERE plan_type = ? AND period_key = ?').get(plan_type, period_key) as Record<string, unknown> | undefined;
    const tasksSnapshot = plan_type === 'daily'
      ? db.prepare('SELECT id, title, time_block, estimated_minutes, status FROM study_tasks WHERE task_date = ?').all(period_key)
      : [];

    let planId: number;
    let nextVer = 1;
    if (existing) {
      planId = Number(existing.id);
      nextVer = Number(existing.current_version) + 1;
      db.prepare(`
        UPDATE study_plans SET title = ?, goals_json = ?, target_hours = ?, notes = ?, is_confirmed = ?, current_version = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(title, JSON.stringify(goals), Number(target_hours), notes, is_confirmed ? 1 : 0, nextVer, planId);
    } else {
      const r = db.prepare(`
        INSERT INTO study_plans (plan_type, period_key, title, goals_json, target_hours, notes, is_confirmed, current_version)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1)
      `).run(plan_type, period_key, title, JSON.stringify(goals), Number(target_hours), notes, is_confirmed ? 1 : 0);
      planId = Number(r.lastInsertRowid);
    }

    db.prepare(`
      INSERT INTO plan_versions (plan_id, version_number, snapshot_json, change_reason, changed_by)
      VALUES (?, ?, ?, ?, 'user')
    `).run(planId, nextVer, JSON.stringify({ title, goals, target_hours, notes, is_confirmed, tasks: tasksSnapshot }), String(change_reason));

    if (is_confirmed) {
      awardMotivation('plan_confirmed', 15, `Confirmed ${plan_type} plan (${period_key})`);
    }
    res.json({ planId, version: nextVer });
  });

  router.post('/tasks', (req, res) => {
    const b = req.body ?? {};
    if (!b.title || !b.task_date) return res.status(400).json({ error: 'title and task_date required' });
    const r = db.prepare(`
      INSERT INTO study_tasks (
        plan_id, task_date, time_block, title, subject_id, chapter_id, topic_id, examination_id,
        start_time, end_time, estimated_minutes, priority, task_type, status, subtasks_json, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      b.plan_id ? Number(b.plan_id) : null,
      String(b.task_date),
      String(b.time_block || 'morning'),
      String(b.title).trim(),
      b.subject_id ? Number(b.subject_id) : null,
      b.chapter_id ? Number(b.chapter_id) : null,
      b.topic_id ? Number(b.topic_id) : null,
      b.examination_id ? Number(b.examination_id) : null,
      String(b.start_time || ''),
      String(b.end_time || ''),
      Number(b.estimated_minutes || 60),
      String(b.priority || 'medium'),
      String(b.task_type || 'study'),
      String(b.status || 'pending'),
      JSON.stringify(b.subtasks || []),
      String(b.notes || '')
    );
    res.json({ id: Number(r.lastInsertRowid) });
  });

  router.put('/tasks/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM study_tasks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Task not found' });
    const b = req.body ?? {};
    const nextStatus = String(b.status ?? cur.status);
    db.prepare(`
      UPDATE study_tasks SET
        task_date = ?, time_block = ?, title = ?, subject_id = ?, chapter_id = ?, topic_id = ?, examination_id = ?,
        start_time = ?, end_time = ?, estimated_minutes = ?, actual_minutes = ?, priority = ?, task_type = ?,
        status = ?, subtasks_json = ?, notes = ?, unfinished_reason = ?, is_debt = ?
      WHERE id = ?
    `).run(
      b.task_date ?? cur.task_date,
      b.time_block ?? cur.time_block,
      b.title ?? cur.title,
      b.subject_id !== undefined ? (b.subject_id ? Number(b.subject_id) : null) : cur.subject_id,
      b.chapter_id !== undefined ? (b.chapter_id ? Number(b.chapter_id) : null) : cur.chapter_id,
      b.topic_id !== undefined ? (b.topic_id ? Number(b.topic_id) : null) : cur.topic_id,
      b.examination_id !== undefined ? (b.examination_id ? Number(b.examination_id) : null) : cur.examination_id,
      b.start_time ?? cur.start_time,
      b.end_time ?? cur.end_time,
      Number(b.estimated_minutes ?? cur.estimated_minutes),
      Number(b.actual_minutes ?? cur.actual_minutes),
      b.priority ?? cur.priority,
      b.task_type ?? cur.task_type,
      nextStatus,
      b.subtasks ? JSON.stringify(b.subtasks) : cur.subtasks_json,
      b.notes ?? cur.notes,
      b.unfinished_reason ?? cur.unfinished_reason,
      nextStatus === 'unfinished' ? 1 : (b.is_debt !== undefined ? (b.is_debt ? 1 : 0) : cur.is_debt),
      id
    );
    if (nextStatus === 'completed' && cur.status !== 'completed') {
      awardMotivation('task_completed', 15, `Completed task: ${b.title ?? cur.title}`);
    }
    res.json({ ok: true });
  });

  router.delete('/tasks/:id', (req, res) => {
    db.prepare('DELETE FROM study_tasks WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // Study Debt & Recovery Engine
  router.get('/recovery/debt', (req, res) => {
    const today = String(req.query.date || new Date().toISOString().slice(0, 10));
    const items = db.prepare(`
      SELECT st.*, s.name as subject_name, t.name as topic_name, e.name as exam_name
      FROM study_tasks st
      LEFT JOIN subjects s ON st.subject_id = s.id
      LEFT JOIN topics t ON st.topic_id = t.id
      LEFT JOIN examinations e ON st.examination_id = e.id
      WHERE st.status IN ('unfinished', 'partial')
         OR (st.status = 'pending' AND st.task_date < ?)
      ORDER BY st.task_date DESC, st.priority DESC
    `).all(today) as Array<Record<string, unknown>>;

    const withWorkloadCheck = items.map((item) => {
      const rem = Math.max(15, Number(item.estimated_minutes || 60) - Number(item.actual_minutes || 0));
      return {
        ...item,
        remainingMinutes: rem,
        todayWorkload: checkWorkloadForRecovery(today, rem),
      };
    });
    res.json({ items: withWorkloadCheck });
  });

  router.post('/recovery/apply', (req, res) => {
    const { taskId, action, targetDate, newMinutes, reason = '' } = req.body ?? {};
    const task = db.prepare('SELECT * FROM study_tasks WHERE id = ?').get(Number(taskId)) as Record<string, unknown> | undefined;
    if (!task) return res.status(404).json({ error: 'Task not found' });

    const today = new Date().toISOString().slice(0, 10);
    if (action === 'reschedule' || action === 'move_week') {
      const nextDate = targetDate || today;
      db.prepare("UPDATE study_tasks SET task_date = ?, status = 'pending', is_debt = 0, unfinished_reason = ? WHERE id = ?").run(
        nextDate,
        reason,
        task.id
      );
    } else if (action === 'reduce_scope') {
      const mins = Math.max(15, Number(newMinutes || Math.round(Number(task.estimated_minutes) / 2)));
      db.prepare("UPDATE study_tasks SET task_date = ?, estimated_minutes = ?, status = 'pending', is_debt = 0, unfinished_reason = ? WHERE id = ?").run(
        targetDate || today,
        mins,
        reason,
        task.id
      );
    } else if (action === 'divide_task') {
      const half = Math.max(20, Math.round(Number(task.estimated_minutes) / 2));
      const d1 = targetDate || today;
      const d2Obj = new Date(d1);
      d2Obj.setDate(d2Obj.getDate() + 1);
      const d2 = d2Obj.toISOString().slice(0, 10);

      db.prepare("UPDATE study_tasks SET task_date = ?, title = ?, estimated_minutes = ?, status = 'pending', is_debt = 0 WHERE id = ?").run(
        d1,
        `${task.title} (Part 1)`,
        half,
        task.id
      );
      db.prepare(`
        INSERT INTO study_tasks (task_date, time_block, title, subject_id, chapter_id, topic_id, examination_id, estimated_minutes, priority, task_type, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
      `).run(
        d2,
        task.time_block,
        `${task.title} (Part 2)`,
        task.subject_id,
        task.chapter_id,
        task.topic_id,
        task.examination_id,
        half,
        task.priority,
        task.task_type
      );
    } else if (action === 'deprioritize') {
      db.prepare("UPDATE study_tasks SET status = 'deprioritized', priority = 'low', is_debt = 0, unfinished_reason = ? WHERE id = ?").run(reason, task.id);
    } else if (action === 'remove') {
      db.prepare('DELETE FROM study_tasks WHERE id = ?').run(task.id);
    }

    awardMotivation('recovery_action', 10, `Recovered task cleanly (${action})`);
    res.json({ ok: true });
  });

  // Focus Sessions & Digital Usage
  router.post('/focus/start', (req, res) => {
    const b = req.body ?? {};
    const plannedSeconds = Number(b.planned_seconds || 3000);
    const startedAt = new Date().toISOString();
    const info = db.prepare(`
      INSERT INTO focus_sessions (study_task_id, subject_id, topic_id, planned_seconds, started_at, enforcement_level, outcome)
      VALUES (?, ?, ?, ?, ?, ?, 'in_progress')
    `).run(
      b.study_task_id ? Number(b.study_task_id) : null,
      b.subject_id ? Number(b.subject_id) : null,
      b.topic_id ? Number(b.topic_id) : null,
      plannedSeconds,
      startedAt,
      Number(b.enforcement_level || 1)
    );
    const sessionId = Number(info.lastInsertRowid);
    if (b.study_task_id) {
      db.prepare("UPDATE study_tasks SET status = 'in_progress' WHERE id = ? AND status = 'pending'").run(Number(b.study_task_id));
    }
    res.json({ id: sessionId });
  });

  router.put('/focus/:id/state', (_req, res) => {
    res.json({ ok: true });
  });

  router.put('/focus/:id/finish', (req, res) => {
    const id = Number(req.params.id);
    const session = db.prepare('SELECT * FROM focus_sessions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!session) return res.status(404).json({ error: 'Focus session not found' });
    const b = req.body ?? {};
    const actualSec = Number(b.actual_seconds || 0);
    const actualMins = Math.round(actualSec / 60);
    const outcome = String(b.outcome || 'completed');

    db.prepare(`
      UPDATE focus_sessions SET
        actual_seconds = ?, paused_seconds = ?, ended_at = ?, distraction_count = ?, outcome = ?, notes = ?
      WHERE id = ?
    `).run(actualSec, Number(b.paused_seconds || 0), new Date().toISOString(), Number(b.distraction_count || 0), outcome, String(b.notes || ''), id);

    if (session.study_task_id) {
      const taskStatus = b.markTaskCompleted ? 'completed' : b.markTaskPartial ? 'partial' : undefined;
      db.prepare('UPDATE study_tasks SET actual_minutes = actual_minutes + ? WHERE id = ?').run(actualMins, session.study_task_id);
      if (taskStatus) {
        db.prepare('UPDATE study_tasks SET status = ? WHERE id = ?').run(taskStatus, session.study_task_id);
      }
    }
    if (session.topic_id && actualMins > 0) {
      db.prepare(`UPDATE topics SET actual_minutes = actual_minutes + ?, last_studied_at = ? WHERE id = ?`).run(
        actualMins,
        new Date().toISOString().slice(0, 10),
        session.topic_id
      );
    }

    if (outcome === 'completed' && actualMins >= 10) {
      awardMotivation('focus_session', 20, `Completed ${actualMins}m focus session`);
    }
    res.json({ ok: true });
  });

  router.get('/focus/history', (_req, res) => {
    const sessions = db.prepare(`
      SELECT fs.*, s.name as subject_name, t.name as topic_name, st.title as task_title
      FROM focus_sessions fs
      LEFT JOIN subjects s ON fs.subject_id = s.id
      LEFT JOIN topics t ON fs.topic_id = t.id
      LEFT JOIN study_tasks st ON fs.study_task_id = st.id
      ORDER BY fs.started_at DESC LIMIT 60
    `).all();
    res.json({ sessions });
  });

  router.get('/usage', (req, res) => {
    const days = Number(req.query.days || 14);
    const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const records = db.prepare('SELECT * FROM app_usage_records WHERE record_date >= ? ORDER BY record_date DESC, duration_minutes DESC').all(since);
    const byCategory = db.prepare(`
      SELECT category, SUM(duration_minutes) as total_minutes, SUM(CASE WHEN during_focus = 1 THEN duration_minutes ELSE 0 END) as focus_minutes
      FROM app_usage_records WHERE record_date >= ?
      GROUP BY category ORDER BY total_minutes DESC
    `).all(since);
    const byApp = db.prepare(`
      SELECT app_name, MAX(package_name) as package_name, MAX(category) as category, MAX(source) as source,
             SUM(duration_minutes) as total_minutes,
             SUM(CASE WHEN during_focus = 1 THEN duration_minutes ELSE 0 END) as focus_minutes,
             SUM(open_count) as open_count
      FROM app_usage_records WHERE record_date >= ?
      GROUP BY LOWER(app_name) ORDER BY total_minutes DESC LIMIT 30
    `).all(since);
    const totals = db.prepare(`
      SELECT COALESCE(SUM(duration_minutes), 0) as total_minutes,
             COALESCE(SUM(CASE WHEN during_focus = 1 THEN duration_minutes ELSE 0 END), 0) as focus_minutes,
             COALESCE(SUM(CASE WHEN category IN ('Entertainment','Social Media','Gaming') THEN duration_minutes ELSE 0 END), 0) as distracting_minutes
      FROM app_usage_records WHERE record_date >= ?
    `).get(since);
    res.json({ records, byCategory, byApp, totals });
  });

  router.post('/usage', (req, res) => {
    const { record_date, app_name, package_name = '', category = 'Other', duration_minutes = 15, during_focus = false, open_count = 1, source = 'manual' } = req.body ?? {};
    if (!app_name) return res.status(400).json({ error: 'app_name required' });
    const id = upsertUsageRecord({
      record_date: String(record_date || new Date().toISOString().slice(0, 10)).slice(0, 10),
      app_name: String(app_name).trim(),
      package_name: String(package_name),
      category: String(category),
      duration_minutes: Number(duration_minutes),
      during_focus: Boolean(during_focus),
      open_count: Number(open_count),
      source: String(source),
    });
    res.json({ id });
  });

  router.post('/usage/import', (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (items.length === 0) return res.status(400).json({ error: 'items array required' });
    const today = new Date().toISOString().slice(0, 10);
    let imported = 0;
    const tx = db.transaction(() => {
      for (const item of items) {
        const appName = String(item.app_name || item.appName || '').trim();
        const mins = Number(item.duration_minutes ?? item.durationMinutes ?? 0);
        if (!appName || !Number.isFinite(mins) || mins < 0) continue;
        upsertUsageRecord({
          record_date: String(item.record_date || item.recordDate || today).slice(0, 10),
          app_name: appName,
          package_name: String(item.package_name || item.packageName || ''),
          category: String(item.category || 'Other'),
          duration_minutes: mins,
          during_focus: Boolean(item.during_focus ?? item.duringFocus),
          open_count: Number(item.open_count ?? item.openCount ?? 1),
          source: 'import',
        });
        imported++;
      }
    });
    tx();
    res.json({ ok: true, imported });
  });

  router.delete('/usage', (_req, res) => {
    db.prepare('DELETE FROM app_usage_records').run();
    res.json({ ok: true });
  });



  // Smart Revision System
  router.get('/revisions', (_req, res) => {
    const items = db.prepare(`
      SELECT r.*, t.name as topic_name, t.mastery_level, c.name as chapter_name, s.name as subject_name, s.color as subject_color
      FROM revision_items r
      JOIN topics t ON r.topic_id = t.id
      JOIN chapters c ON t.chapter_id = c.id
      JOIN subjects s ON c.subject_id = s.id
      ORDER BY r.scheduled_date ASC, r.id DESC
    `).all();
    res.json({ items });
  });

  router.post('/revisions', (req, res) => {
    const { topic_id, scheduled_date, interval_days, notes = '', source_type = 'syllabus' } = req.body ?? {};
    if (!topic_id) return res.status(400).json({ error: 'topic_id required' });
    const todayStr = new Date().toISOString().slice(0, 10);
    const defaultDays = interval_days !== undefined ? Number(interval_days) : 3;
    const dt = new Date();
    dt.setDate(dt.getDate() + defaultDays);
    const dateStr = scheduled_date ? String(scheduled_date).slice(0, 10) : dt.toISOString().slice(0, 10);
    const computedInterval =
      interval_days !== undefined
        ? Number(interval_days)
        : Math.max(0, Math.round((new Date(dateStr).getTime() - new Date(todayStr).getTime()) / 86400000));
    const r = db.prepare(`
      INSERT INTO revision_items (topic_id, scheduled_date, interval_days, status, notes, source_type)
      VALUES (?, ?, ?, 'pending', ?, ?)
    `).run(Number(topic_id), dateStr, computedInterval, String(notes), String(source_type));
    res.json({ id: Number(r.lastInsertRowid), scheduled_date: dateStr });
  });

  router.put('/revisions/:id/complete', (req, res) => {
    const id = Number(req.params.id);
    const item = db.prepare('SELECT * FROM revision_items WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!item) return res.status(404).json({ error: 'Revision item not found' });

    const { recall_rating = 'moderate', override_next_date, schedule_next = true, notes = '' } = req.body ?? {};
    const nowIso = new Date().toISOString();
    db.prepare(`UPDATE revision_items SET status = 'completed', recall_rating = ?, completed_at = ?, notes = ? WHERE id = ?`).run(
      String(recall_rating),
      nowIso,
      String(notes || item.notes),
      id
    );

    const masteryDeltaMap: Record<string, number> = {
      very_easy: 15,
      easy: 10,
      moderate: 5,
      difficult: -2,
      could_not_recall: -8,
    };
    const nextIntervalMap: Record<string, number> = {
      very_easy: Math.min(45, Math.max(14, Number(item.interval_days) * 2 + 7)),
      easy: Math.min(30, Math.max(7, Number(item.interval_days) * 2)),
      moderate: 7,
      difficult: 3,
      could_not_recall: 1,
    };

    const topic = db.prepare('SELECT mastery_level FROM topics WHERE id = ?').get(item.topic_id) as { mastery_level: number } | undefined;
    if (topic) {
      const delta = masteryDeltaMap[String(recall_rating)] ?? 5;
      const nextMastery = Math.max(0, Math.min(100, topic.mastery_level + delta));
      db.prepare('UPDATE topics SET mastery_level = ?, last_revised_at = ?, status = ? WHERE id = ?').run(
        nextMastery,
        nowIso.slice(0, 10),
        recall_rating === 'could_not_recall' ? 'needs_revision' : 'completed',
        item.topic_id
      );
    }

    let nextRevisionId: number | null = null;
    const recommendedDays = nextIntervalMap[String(recall_rating)] ?? 7;
    if (schedule_next) {
      const nextDt = new Date();
      nextDt.setDate(nextDt.getDate() + recommendedDays);
      const nextDateStr = override_next_date || nextDt.toISOString().slice(0, 10);
      const ins = db.prepare(`
        INSERT INTO revision_items (topic_id, scheduled_date, interval_days, status, source_type)
        VALUES (?, ?, ?, 'pending', ?)
      `).run(item.topic_id, nextDateStr, recommendedDays, item.source_type);
      nextRevisionId = Number(ins.lastInsertRowid);
    }

    awardMotivation('revision_completed', 20, `Completed spaced revision (${recall_rating})`);
    res.json({ ok: true, recommendedDays, nextRevisionId });
  });

  router.delete('/revisions/:id', (req, res) => {
    db.prepare('DELETE FROM revision_items WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // Active Recall: Flashcards & Sessions
  router.get('/flashcards', (_req, res) => {
    const cards = db.prepare(`
      SELECT f.*,
        COALESCE(f.subject_id, c.subject_id) as subject_id,
        COALESCE(f.chapter_id, t.chapter_id) as chapter_id,
        s.name as subject_name,
        c.name as chapter_name,
        t.name as topic_name
      FROM flashcards f
      LEFT JOIN topics t ON f.topic_id = t.id
      LEFT JOIN chapters c ON COALESCE(f.chapter_id, t.chapter_id) = c.id
      LEFT JOIN subjects s ON COALESCE(f.subject_id, c.subject_id) = s.id
      ORDER BY f.id DESC
    `).all();
    res.json({ cards });
  });

  router.post('/flashcards', (req, res) => {
    const b = req.body ?? {};
    if (!b.question || !b.answer) return res.status(400).json({ error: 'question and answer required' });
    const h = resolveAcademicHierarchy(b.subject_id, b.chapter_id, b.topic_id);
    const r = db.prepare(`
      INSERT INTO flashcards (subject_id, chapter_id, topic_id, question, answer, difficulty, notes, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      h.subject_id,
      h.chapter_id,
      h.topic_id,
      String(b.question),
      String(b.answer),
      String(b.difficulty || 'medium'),
      String(b.notes || ''),
      String(b.source || 'manual')
    );
    res.json({ id: Number(r.lastInsertRowid) });
  });

  router.post('/flashcards/batch', (req, res) => {
    const cards = Array.isArray(req.body?.cards) ? req.body.cards : [];
    const ins = db.prepare(`
      INSERT INTO flashcards (subject_id, chapter_id, topic_id, question, answer, difficulty, source)
      VALUES (?, ?, ?, ?, ?, ?, 'ai_approved')
    `);
    const tx = db.transaction(() => {
      for (const c of cards) {
        if (c.question && c.answer) {
          const h = resolveAcademicHierarchy(c.subject_id, c.chapter_id, c.topic_id);
          ins.run(h.subject_id, h.chapter_id, h.topic_id, String(c.question), String(c.answer), String(c.difficulty || 'medium'));
        }
      }
    });
    tx();
    res.json({ ok: true });
  });

  router.put('/flashcards/:id/review', (req, res) => {
    db.prepare(`UPDATE flashcards SET review_count = review_count + 1, last_reviewed_at = datetime('now') WHERE id = ?`).run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.delete('/flashcards/:id', (req, res) => {
    db.prepare('DELETE FROM flashcards WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.get('/recall/sessions', (_req, res) => {
    const sessions = db.prepare(`
      SELECT rs.*, t.name as topic_name
      FROM recall_sessions rs
      LEFT JOIN topics t ON rs.topic_id = t.id
      ORDER BY rs.id DESC LIMIT 30
    `).all();
    res.json({ sessions });
  });

  router.post('/recall/sessions', (req, res) => {
    const b = req.body ?? {};
    const r = db.prepare(`
      INSERT INTO recall_sessions (topic_id, mode, prompt_or_notes, user_response, ai_feedback_json, score_notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      b.topic_id ? Number(b.topic_id) : null,
      String(b.mode || 'concept_map'),
      String(b.prompt_or_notes || ''),
      String(b.user_response || ''),
      JSON.stringify(b.ai_feedback || {}),
      String(b.score_notes || '')
    );
    awardMotivation('active_recall', 15, `Completed ${b.mode || 'active recall'} session`);
    res.json({ id: Number(r.lastInsertRowid) });
  });

  // Mistake Intelligence Notebook
  router.get('/mistakes', (_req, res) => {
    const mistakes = db.prepare(`
      SELECT m.*,
        COALESCE(m.subject_id, c.subject_id) as subject_id,
        COALESCE(m.chapter_id, t.chapter_id) as chapter_id,
        s.name as subject_name,
        c.name as chapter_name,
        t.name as topic_name
      FROM mistake_records m
      LEFT JOIN topics t ON m.topic_id = t.id
      LEFT JOIN chapters c ON COALESCE(m.chapter_id, t.chapter_id) = c.id
      LEFT JOIN subjects s ON COALESCE(m.subject_id, c.subject_id) = s.id
      ORDER BY m.mistake_date DESC, m.id DESC
    `).all();
    const byCategory = db.prepare('SELECT category, COUNT(*) as count FROM mistake_records GROUP BY category ORDER BY count DESC').all();
    const problematicTopics = db.prepare(`
      SELECT t.id as topic_id, t.name as topic_name, COUNT(*) as mistake_count
      FROM mistake_records m JOIN topics t ON m.topic_id = t.id
      GROUP BY m.topic_id ORDER BY mistake_count DESC LIMIT 5
    `).all();
    res.json({ mistakes, byCategory, problematicTopics });
  });

  router.post('/mistakes', (req, res) => {
    const b = req.body ?? {};
    if (!b.question_text) return res.status(400).json({ error: 'question_text required' });
    const h = resolveAcademicHierarchy(b.subject_id, b.chapter_id, b.topic_id);
    const r = db.prepare(`
      INSERT INTO mistake_records (
        subject_id, chapter_id, topic_id, question_text, image_path,
        attempted_solution, correct_solution, category, personal_explanation, mistake_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      h.subject_id,
      h.chapter_id,
      h.topic_id,
      String(b.question_text),
      b.image_path || null,
      String(b.attempted_solution || ''),
      String(b.correct_solution || ''),
      String(b.category || 'conceptual'),
      String(b.personal_explanation || ''),
      String(b.mistake_date || new Date().toISOString().slice(0, 10))
    );
    res.json({ id: Number(r.lastInsertRowid) });
  });

  router.put('/mistakes/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM mistake_records WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cur) return res.status(404).json({ error: 'Mistake not found' });
    const b = req.body ?? {};
    db.prepare(`
      UPDATE mistake_records SET
        category = ?, personal_explanation = ?, correct_solution = ?,
        repractice_scheduled_date = ?, is_corrected = ?
      WHERE id = ?
    `).run(
      b.category ?? cur.category,
      b.personal_explanation ?? cur.personal_explanation,
      b.correct_solution ?? cur.correct_solution,
      b.repractice_scheduled_date !== undefined ? b.repractice_scheduled_date : cur.repractice_scheduled_date,
      b.is_corrected !== undefined ? (b.is_corrected ? 1 : 0) : cur.is_corrected,
      id
    );

    if (b.scheduleRevision && cur.topic_id) {
      const dateStr = b.repractice_scheduled_date || new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
      db.prepare(`
        INSERT INTO revision_items (topic_id, scheduled_date, interval_days, status, notes, source_type)
        VALUES (?, ?, 2, 'pending', ?, 'mistake')
      `).run(cur.topic_id, dateStr, `Mistake re-practice: ${String(cur.question_text).slice(0, 80)}`);
    }
    if (b.is_corrected && !cur.is_corrected) {
      awardMotivation('mistake_corrected', 20, 'Corrected recorded mistake');
    }
    res.json({ ok: true });
  });

  router.delete('/mistakes/:id', (req, res) => {
    db.prepare('DELETE FROM mistake_records WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // Resource Vault & File Upload
  router.get('/resources', (_req, res) => {
    const resources = db.prepare(`
      SELECT r.*,
        COALESCE(r.subject_id, c.subject_id) as subject_id,
        COALESCE(r.chapter_id, t.chapter_id) as chapter_id,
        s.name as subject_name,
        s.color as subject_color,
        c.name as chapter_name,
        t.name as topic_name,
        e.name as exam_name
      FROM resources r
      LEFT JOIN topics t ON r.topic_id = t.id
      LEFT JOIN chapters c ON COALESCE(r.chapter_id, t.chapter_id) = c.id
      LEFT JOIN subjects s ON COALESCE(r.subject_id, c.subject_id) = s.id
      LEFT JOIN examinations e ON r.examination_id = e.id
      ORDER BY r.id DESC
    `).all();
    res.json({ resources });
  });

  router.post('/resources', (req, res) => {
    const b = req.body ?? {};
    if (!b.title) return res.status(400).json({ error: 'title required' });
    const urlStr = String(b.url_or_path || '');
    if (urlStr && (b.resource_type === 'youtube' || b.resource_type === 'link')) {
      try {
        const parsed = new URL(urlStr);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return res.status(400).json({ error: 'Only http/https links are permitted' });
        }
      } catch {
        return res.status(400).json({ error: 'Invalid URL format' });
      }
    }
    const h = resolveAcademicHierarchy(b.subject_id, b.chapter_id, b.topic_id);
    const r = db.prepare(`
      INSERT INTO resources (title, resource_type, url_or_path, content_text, subject_id, chapter_id, topic_id, examination_id, mistake_id, revision_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(b.title),
      String(b.resource_type || 'link'),
      urlStr,
      String(b.content_text || ''),
      h.subject_id,
      h.chapter_id,
      h.topic_id,
      b.examination_id ? Number(b.examination_id) : null,
      b.mistake_id ? Number(b.mistake_id) : null,
      b.revision_id ? Number(b.revision_id) : null
    );
    res.json({ id: Number(r.lastInsertRowid) });
  });

  router.delete('/resources/:id', (req, res) => {
    db.prepare('DELETE FROM resources WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.post('/upload', upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    res.json({
      filename: req.file.filename,
      url: `/api/uploads/${req.file.filename}`,
      mimeType: req.file.mimetype,
      size: req.file.size,
    });
  });

  router.post('/upload/batch', upload.array('files', 20), (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) || [];
    if (files.length === 0) return res.status(400).json({ error: 'No files uploaded' });
    res.json({
      files: files.map((f) => ({
        filename: f.originalname || f.filename,
        url: `/api/uploads/${f.filename}`,
        mimeType: f.mimetype,
        size: f.size,
      })),
    });
  });

  router.get('/uploads/:filename', (req, res) => {
    const safeFile = path.basename(String(req.params.filename || ''));
    const resolved = path.resolve(UPLOADS_DIR, safeFile);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      return res.status(404).json({ error: 'File not found' });
    }
    res.sendFile(resolved);
  });

  // Analytics & Motivation
  router.get('/analytics/overview', (req, res) => {
    const days = req.query.range === '30d' ? 30 : 7;
    const today = new Date().toISOString().slice(0, 10);
    const start = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
    const rangeMetrics = computeRangeMetrics(start, today);
    const syllabus = computeSyllabusOverview();
    const motivation = computeMotivationStats();

    // Daily trend series for chart
    const dailySeries: Array<{ date: string; focusMinutes: number; plannedMinutes: number }> = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      const dm = computeDailyMetrics(d);
      dailySeries.push({
        date: d,
        focusMinutes: dm.actualFocusMinutes,
        plannedMinutes: dm.plannedMinutes,
      });
    }

    const reports = db.prepare('SELECT * FROM ai_analysis_reports ORDER BY id DESC LIMIT 12').all() as Array<Record<string, unknown>>;
    res.json({
      rangeMetrics,
      syllabus,
      motivation,
      dailySeries,
      reports: reports.map((r) => ({
        ...r,
        summary: JSON.parse(String(r.summary_json || '{}')),
      })),
    });
  });

  // AI Endpoints
  router.get('/ai/status', (_req, res) => {
    const settings = db.prepare('SELECT ai_model, ai_daily_limit FROM user_settings WHERE id = 1').get() as {
      ai_model: string;
      ai_daily_limit: number;
    };
    const today = new Date().toISOString().slice(0, 10);
    const usedToday = (db.prepare("SELECT COUNT(*) as c FROM ai_request_logs WHERE request_date = ? AND status = 'success'").get(today) as { c: number }).c;
    const logs = db.prepare('SELECT id, request_date, endpoint, model, status, tokens_estimate, created_at FROM ai_request_logs ORDER BY id DESC LIMIT 20').all();
    const keyConfigured = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
    res.json({
      keyConfigured,
      model: settings.ai_model,
      dailyLimit: settings.ai_daily_limit,
      usedToday,
      logs,
    });
  });

  router.post('/ai/test', async (req, res) => {
    try {
      const clientSettings = parseClientSettings(req.body?.clientSettings);
      const result = await testAiConnection(clientSettings);
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  router.post('/ai/extract-syllabus', upload.single('file'), async (req, res) => {
    try {
      let fileBase64: string | undefined;
      let mimeType: string | undefined;
      let combinedText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';

      if (req.file) {
        const ext = path.extname(req.file.originalname || '').toLowerCase();
        const isTextOrJson =
          req.file.mimetype === 'application/json' ||
          req.file.mimetype.startsWith('text/') ||
          ext === '.json' ||
          ext === '.txt' ||
          ext === '.md' ||
          ext === '.csv';

        if (isTextOrJson) {
          const fileContent = fs.readFileSync(req.file.path, 'utf8');
          combinedText = [combinedText, `Uploaded file (${req.file.originalname}):\n${fileContent}`]
            .filter(Boolean)
            .join('\n\n');
        } else {
          fileBase64 = fs.readFileSync(req.file.path).toString('base64');
          mimeType = req.file.mimetype || (ext === '.pdf' ? 'application/pdf' : 'image/png');
        }
      }

      const extracted = await extractSyllabusWithGemini({
        text: combinedText || undefined,
        fileBase64,
        mimeType,
        clientSettings: parseClientSettings(req.body?.clientSettings),
      });
      res.json(extracted);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    } finally {
      if (req.file?.path && fs.existsSync(req.file.path)) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  });

  router.post('/ai/audit', async (req, res) => {
    try {
      const auditType = (req.body?.auditType || 'daily') as 'daily' | 'weekly' | 'monthly' | 'timeline';
      const targetKey = String(req.body?.targetKey || new Date().toISOString().slice(0, 10));
      const clientContext =
        req.body?.clientContext && typeof req.body.clientContext === 'object'
          ? (req.body.clientContext as Record<string, unknown>)
          : undefined;
      const clientSettings = parseClientSettings(req.body?.clientSettings);
      const report = await auditPlanWithGemini(auditType, targetKey, clientContext, clientSettings);
      res.json(report);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  router.post('/ai/apply-audit-action', (req, res) => {
    const { actionType, title, targetTaskId, suggestedMinutes, topicId, daysOffset } = req.body ?? {};
    const today = new Date().toISOString().slice(0, 10);

    if (actionType === 'reduce_scope' && targetTaskId) {
      const mins = Math.max(20, Number(suggestedMinutes || 45));
      db.prepare('UPDATE study_tasks SET estimated_minutes = ? WHERE id = ?').run(mins, Number(targetTaskId));
    } else if (actionType === 'reschedule_task' && targetTaskId) {
      const dt = new Date();
      dt.setDate(dt.getDate() + Number(daysOffset || 1));
      db.prepare('UPDATE study_tasks SET task_date = ? WHERE id = ?').run(dt.toISOString().slice(0, 10), Number(targetTaskId));
    } else if (actionType === 'add_break') {
      db.prepare(`
        INSERT INTO study_tasks (task_date, time_block, title, estimated_minutes, priority, task_type, status)
        VALUES (?, 'afternoon', ?, ?, 'medium', 'rest', 'pending')
      `).run(today, String(title || 'Well-being & Eye Rest Break'), Number(suggestedMinutes || 20));
    } else if (actionType === 'add_revision' || actionType === 'schedule_revision') {
      if (topicId) {
        const dt = new Date();
        dt.setDate(dt.getDate() + Number(daysOffset || 1));
        db.prepare(`
          INSERT INTO revision_items (topic_id, scheduled_date, interval_days, status, notes, source_type)
          VALUES (?, ?, 3, 'pending', ?, 'syllabus')
        `).run(Number(topicId), dt.toISOString().slice(0, 10), String(title || 'AI-suggested revision'));
      } else {
        db.prepare(`
          INSERT INTO study_tasks (task_date, time_block, title, estimated_minutes, priority, task_type, status)
          VALUES (?, 'evening', ?, ?, 'high', 'revision', 'pending')
        `).run(today, String(title || 'Scheduled Revision Block'), Number(suggestedMinutes || 45));
      }
    }
    res.json({ ok: true });
  });

  router.post('/ai/performance', async (req, res) => {
    try {
      const periodType = (req.body?.periodType || 'daily') as 'daily' | 'weekly' | 'monthly';
      const targetKey = String(req.body?.targetKey || new Date().toISOString().slice(0, 10));
      const clientContext =
        req.body?.clientContext && typeof req.body.clientContext === 'object'
          ? (req.body.clientContext as Record<string, unknown>)
          : undefined;
      const clientSettings = parseClientSettings(req.body?.clientSettings);
      const report = await analyzePerformanceWithGemini(periodType, targetKey, clientContext, clientSettings);
      res.json(report);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  router.post('/ai/topic-recall', upload.array('images', 4), async (req, res) => {
    const uploadedFiles = (req.files as Express.Multer.File[] | undefined) || [];
    try {
      const noteImages = uploadedFiles
        .filter((f) => f.mimetype.startsWith('image/') && fs.existsSync(f.path))
        .map((f) => ({
          base64: fs.readFileSync(f.path).toString('base64'),
          mimeType: f.mimetype || 'image/jpeg',
        }));

      const b = req.body ?? {};
      const result = await runTopicRecallTurn({
        chapterName: typeof b.chapterName === 'string' ? b.chapterName : undefined,
        topicName: String(b.topicName || ''),
        subjectName: String(b.subjectName || ''),
        questionType: typeof b.questionType === 'string' ? b.questionType : undefined,
        notes: typeof b.notes === 'string' ? b.notes : undefined,
        previousQuestion: typeof b.previousQuestion === 'string' && b.previousQuestion ? b.previousQuestion : undefined,
        userAnswer: typeof b.userAnswer === 'string' && b.userAnswer ? b.userAnswer : undefined,
        noteImages: noteImages.length > 0 ? noteImages : Array.isArray(b.noteImages) ? b.noteImages : undefined,
        clientSettings: parseClientSettings(b.clientSettings),
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    } finally {
      for (const f of uploadedFiles) {
        if (f?.path && fs.existsSync(f.path)) {
          try {
            fs.unlinkSync(f.path);
          } catch {
            // ignore cleanup failure
          }
        }
      }
    }
  });

  router.post('/ai/evaluate-recall', upload.array('images', 4), async (req, res) => {
    const uploadedFiles = (req.files as Express.Multer.File[] | undefined) || [];
    try {
      const noteImages = uploadedFiles
        .filter((f) => f.mimetype.startsWith('image/') && fs.existsSync(f.path))
        .map((f) => ({
          base64: fs.readFileSync(f.path).toString('base64'),
          mimeType: f.mimetype || 'image/jpeg',
        }));

      const b = req.body ?? {};
      const result = await evaluateBrainDumpOrTeachBack({
        mode: b.mode === 'teach_back' ? 'teach_back' : 'brain_dump',
        subjectName: typeof b.subjectName === 'string' ? b.subjectName : undefined,
        chapterName: typeof b.chapterName === 'string' ? b.chapterName : undefined,
        topicName: String(b.topicName || ''),
        referenceNotes: String(b.referenceNotes || ''),
        userText: String(b.userText || ''),
        noteImages: noteImages.length > 0 ? noteImages : Array.isArray(b.noteImages) ? b.noteImages : undefined,
        clientSettings: parseClientSettings(b.clientSettings),
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    } finally {
      for (const f of uploadedFiles) {
        if (f?.path && fs.existsSync(f.path)) {
          try {
            fs.unlinkSync(f.path);
          } catch {
            // ignore cleanup failure
          }
        }
      }
    }
  });

  router.post('/ai/suggest-flashcards', upload.array('images', 4), async (req, res) => {
    const uploadedFiles = (req.files as Express.Multer.File[] | undefined) || [];
    try {
      const noteImages = uploadedFiles
        .filter((f) => f.mimetype.startsWith('image/') && fs.existsSync(f.path))
        .map((f) => ({
          base64: fs.readFileSync(f.path).toString('base64'),
          mimeType: f.mimetype || 'image/jpeg',
        }));

      const b = req.body ?? {};
      const count = b.count !== undefined ? Number(b.count) : undefined;
      const result = await suggestFlashcardsWithGemini(
        String(b.topicName || ''),
        String(b.material || ''),
        parseClientSettings(b.clientSettings),
        count,
        noteImages.length > 0 ? noteImages : Array.isArray(b.noteImages) ? b.noteImages : undefined
      );
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    } finally {
      for (const f of uploadedFiles) {
        if (f?.path && fs.existsSync(f.path)) {
          try {
            fs.unlinkSync(f.path);
          } catch {
            // ignore cleanup failure
          }
        }
      }
    }
  });

  router.post('/ai/suggest-mistake-category', async (req, res) => {
    try {
      const result = await suggestMistakeCategoryWithGemini(
        String(req.body?.questionText || ''),
        String(req.body?.attempted || ''),
        String(req.body?.correct || ''),
        parseClientSettings(req.body?.clientSettings)
      );
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  // Scoped AI Assistant Conversations
  router.get('/ai/conversations', (_req, res) => {
    const conversations = db.prepare('SELECT * FROM ai_conversations ORDER BY updated_at DESC').all();
    res.json({ conversations });
  });

  router.post('/ai/conversations', (req, res) => {
    const { title = 'Study Consultation', scopes = ['syllabus', 'timeline', 'plans', 'revisions', 'mistakes'] } = req.body ?? {};
    const r = db.prepare('INSERT INTO ai_conversations (title, context_scopes_json) VALUES (?, ?)').run(
      String(title),
      JSON.stringify(scopes)
    );
    res.json({ id: Number(r.lastInsertRowid) });
  });

  router.get('/ai/conversations/:id/messages', (req, res) => {
    const messages = db.prepare('SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY id ASC').all(Number(req.params.id));
    res.json({ messages });
  });

  router.delete('/ai/conversations/:id', (req, res) => {
    db.prepare('DELETE FROM ai_conversations WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.post('/ai/chat', async (req, res) => {
    try {
      const { conversationId, message, selectedScopes = ['syllabus', 'timeline', 'plans'], clientContext, history, clientSettings } = req.body ?? {};
      if (!conversationId || !message) return res.status(400).json({ error: 'conversationId and message required' });
      const result = await assistantChatWithContext({
        conversationId: Number(conversationId),
        message: String(message),
        selectedScopes: Array.isArray(selectedScopes) ? selectedScopes.map(String) : [],
        clientContext: clientContext && typeof clientContext === 'object' ? (clientContext as Record<string, unknown>) : undefined,
        history: Array.isArray(history) ? history : undefined,
        clientSettings: parseClientSettings(clientSettings),
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  router.post('/ai/transcribe', upload.single('audio'), async (req, res) => {
    try {
      let audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
      let mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'audio/webm';
      if (req.file?.path && fs.existsSync(req.file.path)) {
        audioBase64 = fs.readFileSync(req.file.path).toString('base64');
        mimeType = req.file.mimetype || 'audio/webm';
      }
      if (!audioBase64) return res.status(400).json({ error: 'Audio is required' });
      const result = await transcribeAudioWithGemini({
        audioBase64,
        mimeType,
        clientSettings: parseClientSettings(req.body?.clientSettings),
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    } finally {
      if (req.file?.path && fs.existsSync(req.file.path)) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  });

  // Backup Export & Validated Restore (NEVER includes API keys)
  router.get('/backup/export', (_req, res) => {
    const tables = [
      'user_settings',
      'notification_preferences',
      'academic_journeys',
      'academic_phases',
      'subjects',
      'chapters',
      'topics',
      'subtopics',
      'examinations',
      'examination_syllabus_items',
      'study_plans',
      'plan_versions',
      'study_tasks',
      'focus_sessions',
      'app_usage_records',
      'revision_items',
      'flashcards',
      'recall_sessions',
      'mistake_records',
      'resources',
      'ai_analysis_reports',
      'motivation_events',
      'notifications',
    ];
    const data: Record<string, unknown[]> = {};
    for (const tbl of tables) {
      data[tbl] = db.prepare(`SELECT * FROM ${tbl}`).all();
    }
    const payload = {
      app: 'Study OS',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      data,
    };
    res.setHeader('Content-Disposition', `attachment; filename="study-os-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(payload);
  });

  router.post('/backup/import', (req, res) => {
    const body = req.body;
    if (!body || body.app !== 'Study OS' || !body.data || typeof body.data !== 'object') {
      return res.status(400).json({ error: 'Invalid Study OS backup file format' });
    }
    const d = body.data as Record<string, Array<Record<string, unknown>>>;
    const orderedClear = [
      'motivation_events',
      'resources',
      'mistake_records',
      'recall_sessions',
      'flashcards',
      'revision_items',
      'app_usage_records',
      'focus_sessions',
      'study_tasks',
      'plan_versions',
      'study_plans',
      'examination_syllabus_items',
      'examinations',
      'subtopics',
      'topics',
      'chapters',
      'subjects',
      'academic_phases',
      'academic_journeys',
      'ai_analysis_reports',
      'notifications',
    ];
    const orderedInsert = [...orderedClear].reverse();

    const tx = db.transaction(() => {
      db.pragma('foreign_keys = OFF');
      for (const tbl of orderedClear) {
        db.prepare(`DELETE FROM ${tbl}`).run();
      }
      for (const tbl of orderedInsert) {
        const rows = Array.isArray(d[tbl]) ? d[tbl] : [];
        if (rows.length === 0) continue;
        const validCols = (db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name);
        const cols = Object.keys(rows[0]).filter((k) => validCols.includes(k));
        if (cols.length === 0) continue;
        const placeholders = cols.map(() => '?').join(', ');
        const stmt = db.prepare(`INSERT INTO ${tbl} (${cols.join(', ')}) VALUES (${placeholders})`);
        for (const row of rows) {
          stmt.run(...cols.map((c) => row[c] ?? null));
        }
      }
      db.pragma('foreign_keys = ON');
    });

    try {
      tx();
      res.json({ ok: true });
    } catch (err) {
      db.pragma('foreign_keys = ON');
      res.status(400).json({ error: `Backup restore failed: ${(err as Error).message}` });
    }
  });

  router.post('/data/clear', (req, res) => {
    const scope = String(req.body?.scope || 'all');
    const tx = db.transaction(() => {
      if (scope === 'usage') {
        db.prepare('DELETE FROM app_usage_records').run();
      } else if (scope === 'plans') {
        db.prepare('DELETE FROM study_tasks').run();
        db.prepare('DELETE FROM plan_versions').run();
        db.prepare('DELETE FROM study_plans').run();
      } else if (scope === 'all') {
        const all = [
          'motivation_events',
          'resources',
          'mistake_records',
          'recall_sessions',
          'flashcards',
          'revision_items',
          'app_usage_records',
          'focus_sessions',
          'study_tasks',
          'plan_versions',
          'study_plans',
          'examination_syllabus_items',
          'examinations',
          'subtopics',
          'topics',
          'chapters',
          'subjects',
          'academic_phases',
          'academic_journeys',
          'ai_analysis_reports',
          'ai_messages',
          'ai_conversations',
          'notifications',
        ];
        for (const tbl of all) db.prepare(`DELETE FROM ${tbl}`).run();
      }
    });
    tx();
    res.json({ ok: true });
  });

  router.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = (err as Error)?.message || 'Server error';
    if (!res.headersSent) {
      res.status(400).json({ error: message });
    }
  });

  return router;
}
