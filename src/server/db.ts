import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_PATH = path.resolve(DATA_DIR, 'study-os.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      language TEXT NOT NULL DEFAULT 'bn',
      theme TEXT NOT NULL DEFAULT 'system',
      date_format TEXT NOT NULL DEFAULT 'DD/MM/YYYY',
      time_format TEXT NOT NULL DEFAULT '12h',
      default_focus_mins INTEGER NOT NULL DEFAULT 50,
      default_break_mins INTEGER NOT NULL DEFAULT 10,
      long_break_mins INTEGER NOT NULL DEFAULT 25,
      focus_enforcement_level INTEGER NOT NULL DEFAULT 2,
      allowed_apps_json TEXT NOT NULL DEFAULT '["Phone","Clock","Calculator","Dictionary"]',
      default_revision_intervals_json TEXT NOT NULL DEFAULT '[3,7,30]',
      nightly_plan_reminder_time TEXT NOT NULL DEFAULT '21:30',
      ai_model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
      ai_daily_limit INTEGER NOT NULL DEFAULT 60,
      ai_share_syllabus INTEGER NOT NULL DEFAULT 1,
      ai_share_timeline INTEGER NOT NULL DEFAULT 1,
      ai_share_plans INTEGER NOT NULL DEFAULT 1,
      ai_share_revisions INTEGER NOT NULL DEFAULT 1,
      ai_share_mistakes INTEGER NOT NULL DEFAULT 1,
      ai_share_analytics INTEGER NOT NULL DEFAULT 1,
      wellbeing_breaks_enabled INTEGER NOT NULL DEFAULT 1,
      wellbeing_interval_mins INTEGER NOT NULL DEFAULT 60,
      blocked_apps_json TEXT NOT NULL DEFAULT '["YouTube","Facebook","Instagram","TikTok","Games"]',
      strict_focus_lock INTEGER NOT NULL DEFAULT 1,
      unlock_during_breaks INTEGER NOT NULL DEFAULT 1,
      notification_sound_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS academic_journeys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      start_date TEXT NOT NULL,
      expected_end_date TEXT NOT NULL,
      goals TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS academic_phases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      journey_id INTEGER NOT NULL REFERENCES academic_journeys(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      is_admission INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      code TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#0D9488',
      sort_order INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chapters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      size_level TEXT NOT NULL DEFAULT 'medium',
      difficulty TEXT NOT NULL DEFAULT 'medium',
      prog_class INTEGER NOT NULL DEFAULT 0,
      prog_note INTEGER NOT NULL DEFAULT 0,
      prog_book_1 INTEGER NOT NULL DEFAULT 0,
      prog_book_2 INTEGER NOT NULL DEFAULT 0,
      prog_practice INTEGER NOT NULL DEFAULT 0,
      prog_rev_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      estimated_minutes INTEGER NOT NULL DEFAULT 90,
      actual_minutes INTEGER NOT NULL DEFAULT 0,
      difficulty TEXT NOT NULL DEFAULT 'medium',
      importance TEXT NOT NULL DEFAULT 'high',
      status TEXT NOT NULL DEFAULT 'not_started',
      completion_percent INTEGER NOT NULL DEFAULT 0,
      mastery_level INTEGER NOT NULL DEFAULT 0,
      last_studied_at TEXT,
      last_revised_at TEXT,
      notes TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS subtopics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      is_completed INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS examinations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phase_id INTEGER REFERENCES academic_phases(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Internal',
      exam_date TEXT NOT NULL,
      exam_end_date TEXT,
      prep_start_date TEXT,
      syllabus_deadline TEXT,
      revision_deadline TEXT,
      priority TEXT NOT NULL DEFAULT 'high',
      status TEXT NOT NULL DEFAULT 'upcoming',
      notes TEXT NOT NULL DEFAULT '',
      is_frozen INTEGER NOT NULL DEFAULT 0,
      syllabus_snapshot_at TEXT,
      needs_sync_review INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS examination_syllabus_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      subtopic_id INTEGER REFERENCES subtopics(id) ON DELETE CASCADE,
      exam_readiness_percent INTEGER NOT NULL DEFAULT 0,
      is_prepared INTEGER NOT NULL DEFAULT 0,
      snapshot_topic_name TEXT NOT NULL DEFAULT '',
      UNIQUE(examination_id, topic_id)
    );

    CREATE TABLE IF NOT EXISTS study_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_type TEXT NOT NULL CHECK (plan_type IN ('daily', 'weekly', 'monthly')),
      period_key TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      goals_json TEXT NOT NULL DEFAULT '[]',
      target_hours REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      is_confirmed INTEGER NOT NULL DEFAULT 0,
      current_version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(plan_type, period_key)
    );

    CREATE TABLE IF NOT EXISTS plan_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id INTEGER NOT NULL REFERENCES study_plans(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      change_reason TEXT NOT NULL DEFAULT '',
      changed_by TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS study_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id INTEGER REFERENCES study_plans(id) ON DELETE SET NULL,
      task_date TEXT NOT NULL,
      time_block TEXT NOT NULL DEFAULT 'morning',
      title TEXT NOT NULL,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      chapter_id INTEGER REFERENCES chapters(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
      examination_id INTEGER REFERENCES examinations(id) ON DELETE SET NULL,
      start_time TEXT NOT NULL DEFAULT '',
      end_time TEXT NOT NULL DEFAULT '',
      estimated_minutes INTEGER NOT NULL DEFAULT 60,
      actual_minutes INTEGER NOT NULL DEFAULT 0,
      priority TEXT NOT NULL DEFAULT 'medium',
      task_type TEXT NOT NULL DEFAULT 'study',
      status TEXT NOT NULL DEFAULT 'pending',
      subtasks_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      unfinished_reason TEXT NOT NULL DEFAULT '',
      is_debt INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS focus_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      study_task_id INTEGER REFERENCES study_tasks(id) ON DELETE SET NULL,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
      planned_seconds INTEGER NOT NULL DEFAULT 3000,
      actual_seconds INTEGER NOT NULL DEFAULT 0,
      paused_seconds INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      distraction_count INTEGER NOT NULL DEFAULT 0,
      enforcement_level INTEGER NOT NULL DEFAULT 1,
      outcome TEXT NOT NULL DEFAULT 'completed',
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS app_usage_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      record_date TEXT NOT NULL,
      app_name TEXT NOT NULL,
      package_name TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Other',
      duration_minutes INTEGER NOT NULL DEFAULT 0,
      during_focus INTEGER NOT NULL DEFAULT 0,
      open_count INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'manual',
      last_synced_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS revision_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      scheduled_date TEXT NOT NULL,
      interval_days INTEGER NOT NULL DEFAULT 3,
      status TEXT NOT NULL DEFAULT 'pending',
      recall_rating TEXT,
      completed_at TEXT,
      notes TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL DEFAULT 'syllabus',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS flashcards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      chapter_id INTEGER REFERENCES chapters(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      difficulty TEXT NOT NULL DEFAULT 'medium',
      notes TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      review_count INTEGER NOT NULL DEFAULT 0,
      last_reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recall_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
      mode TEXT NOT NULL,
      prompt_or_notes TEXT NOT NULL DEFAULT '',
      user_response TEXT NOT NULL DEFAULT '',
      ai_feedback_json TEXT NOT NULL DEFAULT '{}',
      score_notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS mistake_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      chapter_id INTEGER REFERENCES chapters(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
      question_text TEXT NOT NULL,
      image_path TEXT,
      attempted_solution TEXT NOT NULL DEFAULT '',
      correct_solution TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'conceptual',
      personal_explanation TEXT NOT NULL DEFAULT '',
      mistake_date TEXT NOT NULL,
      repractice_scheduled_date TEXT,
      is_corrected INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      resource_type TEXT NOT NULL DEFAULT 'link',
      url_or_path TEXT NOT NULL DEFAULT '',
      content_text TEXT NOT NULL DEFAULT '',
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      chapter_id INTEGER REFERENCES chapters(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
      examination_id INTEGER REFERENCES examinations(id) ON DELETE SET NULL,
      mistake_id INTEGER REFERENCES mistake_records(id) ON DELETE SET NULL,
      revision_id INTEGER REFERENCES revision_items(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_preferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL UNIQUE,
      enabled INTEGER NOT NULL DEFAULT 1,
      custom_time TEXT NOT NULL DEFAULT '21:30',
      priority TEXT NOT NULL DEFAULT 'normal',
      quiet_start TEXT NOT NULL DEFAULT '23:30',
      quiet_end TEXT NOT NULL DEFAULT '06:00',
      frequency TEXT NOT NULL DEFAULT 'daily'
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      context_scopes_json TEXT NOT NULL DEFAULT '["syllabus","timeline","plans","revisions","mistakes"]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      proposed_actions_json TEXT NOT NULL DEFAULT '[]',
      tokens_used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_analysis_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_type TEXT NOT NULL,
      target_key TEXT NOT NULL,
      risk_level TEXT NOT NULL DEFAULT 'good',
      summary_json TEXT NOT NULL,
      metrics_json TEXT NOT NULL DEFAULT '{}',
      applied_changes_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_request_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_date TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      model TEXT NOT NULL,
      status TEXT NOT NULL,
      tokens_estimate INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS motivation_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      xp INTEGER NOT NULL DEFAULT 10,
      title TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      event_date TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS companion_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_name TEXT NOT NULL DEFAULT 'My Android Phone',
      token_hash TEXT NOT NULL UNIQUE,
      permissions_status_json TEXT NOT NULL DEFAULT '{"usageAccess":false,"accessibility":false,"overlay":false,"notifications":false}',
      last_seen_at TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS focus_lock_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      is_locked INTEGER NOT NULL DEFAULT 0,
      active_session_id INTEGER REFERENCES focus_sessions(id) ON DELETE SET NULL,
      task_title TEXT NOT NULL DEFAULT '',
      started_at TEXT,
      planned_end_at TEXT,
      is_paused INTEGER NOT NULL DEFAULT 0,
      is_break INTEGER NOT NULL DEFAULT 0,
      strict_mode INTEGER NOT NULL DEFAULT 1,
      unlock_during_breaks INTEGER NOT NULL DEFAULT 1,
      blocked_apps_json TEXT NOT NULL DEFAULT '[]',
      allowed_apps_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      action_tab TEXT NOT NULL DEFAULT 'home',
      dedup_key TEXT UNIQUE,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS custom_target_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      target_date TEXT NOT NULL,
      duration_label TEXT NOT NULL DEFAULT '',
      selected_chapter_ids_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_chapters_subject ON chapters(subject_id);
    CREATE INDEX IF NOT EXISTS idx_topics_chapter ON topics(chapter_id);
    CREATE INDEX IF NOT EXISTS idx_exam_items_exam ON examination_syllabus_items(examination_id);
    CREATE INDEX IF NOT EXISTS idx_exam_items_topic ON examination_syllabus_items(topic_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_date ON study_tasks(task_date);
    CREATE INDEX IF NOT EXISTS idx_focus_started ON focus_sessions(started_at);
    CREATE INDEX IF NOT EXISTS idx_revisions_date ON revision_items(scheduled_date, status);
    CREATE INDEX IF NOT EXISTS idx_mistakes_topic ON mistake_records(topic_id);
    CREATE INDEX IF NOT EXISTS idx_usage_date_app ON app_usage_records(record_date, app_name);
    CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(is_read, created_at DESC);
  `);

  // Safe migrations for pre-existing databases
  const ensureColumns = (table: string, cols: Array<[string, string]>) => {
    const existing = new Set(
      (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
    );
    for (const [col, def] of cols) {
      if (!existing.has(col)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
      }
    }
  };

  ensureColumns('user_settings', [
    ['blocked_apps_json', `TEXT NOT NULL DEFAULT '["YouTube","Facebook","Instagram","TikTok","Games"]'`],
    ['strict_focus_lock', 'INTEGER NOT NULL DEFAULT 1'],
    ['unlock_during_breaks', 'INTEGER NOT NULL DEFAULT 1'],
    ['notification_sound_enabled', 'INTEGER NOT NULL DEFAULT 1'],
  ]);

  ensureColumns('app_usage_records', [
    ['package_name', `TEXT NOT NULL DEFAULT ''`],
    ['source', `TEXT NOT NULL DEFAULT 'manual'`],
    ['last_synced_at', 'TEXT'],
  ]);

  ensureColumns('chapters', [
    ['size_level', `TEXT NOT NULL DEFAULT 'medium'`],
    ['difficulty', `TEXT NOT NULL DEFAULT 'medium'`],
    ['prog_class', 'INTEGER NOT NULL DEFAULT 0'],
    ['prog_note', 'INTEGER NOT NULL DEFAULT 0'],
    ['prog_book_1', 'INTEGER NOT NULL DEFAULT 0'],
    ['prog_book_2', 'INTEGER NOT NULL DEFAULT 0'],
    ['prog_practice', 'INTEGER NOT NULL DEFAULT 0'],
    ['prog_rev_count', 'INTEGER NOT NULL DEFAULT 0'],
  ]);

  // Ensure singleton settings and focus lock state rows exist
  db.prepare(`INSERT OR IGNORE INTO user_settings (id) VALUES (1)`).run();
  db.prepare(`INSERT OR IGNORE INTO focus_lock_state (id) VALUES (1)`).run();

  // Ensure default notification categories exist
  const notifCategories = [
    ['focus_session', 1, '09:00', 'high', '23:30', '06:00', 'per_session'],
    ['upcoming_task', 1, '08:00', 'normal', '23:30', '06:00', 'daily'],
    ['revision_due', 1, '16:00', 'high', '23:30', '06:00', 'daily'],
    ['exam_deadline', 1, '10:00', 'high', '23:30', '06:00', 'daily'],
    ['nightly_plan', 1, '21:30', 'normal', '23:30', '06:00', 'daily'],
    ['reports_ready', 1, '22:00', 'low', '23:30', '06:00', 'weekly'],
    ['wellbeing_break', 1, '00:00', 'normal', '23:30', '06:00', 'hourly']
  ];
  const insertNotif = db.prepare(`
    INSERT OR IGNORE INTO notification_preferences
    (category, enabled, custom_time, priority, quiet_start, quiet_end, frequency)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of notifCategories) {
    insertNotif.run(...row);
  }
}

export function awardMotivation(eventType: string, xp: number, title: string, detail = ''): void {
  const today = new Date().toISOString().slice(0, 10);
  db.prepare(`
    INSERT INTO motivation_events (event_type, xp, title, detail, event_date)
    VALUES (?, ?, ?, ?, ?)
  `).run(eventType, xp, title, detail, today);
}

export function seedHscStarterTemplate(): { journeyId: number; subjectCount: number; topicCount: number } {
  const existingSubjects = db.prepare('SELECT COUNT(*) as c FROM subjects').get() as { c: number };
  if (existingSubjects.c > 0) {
    throw new Error('Master Syllabus already contains subjects. Clear data first or add items manually.');
  }

  const tx = db.transaction(() => {
    const journeyRes = db.prepare(`
      INSERT INTO academic_journeys (name, start_date, expected_end_date, goals, is_active)
      VALUES (?, ?, ?, ?, 1)
    `).run(
      'HSC Science & University Admission Journey',
      '2025-07-01',
      '2027-11-30',
      'Complete canonical HSC Science Master Syllabus with high conceptual mastery, excel in college internals & HSC board exam, and prepare systematically for University Admission.'
    );
    const journeyId = Number(journeyRes.lastInsertRowid);

    const phases = [
      { name: 'Year 1 (HSC 1st Paper Foundation)', start: '2025-07-01', end: '2026-06-30', order: 1, adm: 0, desc: 'Core foundational concepts and Half-Yearly / Year-End internals' },
      { name: 'Year 2 (HSC 2nd Paper & Pre-Test)', start: '2026-07-01', end: '2027-02-28', order: 2, adm: 0, desc: 'Complete 2nd paper, Pre-Test and Model Test cycles' },
      { name: 'HSC Final Revision & Board Exam', start: '2027-03-01', end: '2027-06-30', order: 3, adm: 0, desc: 'Full Master Syllabus consolidation and final revision' },
      { name: 'Admission Preparation Phase', start: '2027-07-15', end: '2027-11-30', order: 4, adm: 1, desc: 'Post-HSC intensive conceptual speed & accuracy preparation' },
    ];
    const phaseIds: number[] = [];
    for (const p of phases) {
      const r = db.prepare(`
        INSERT INTO academic_phases (journey_id, name, start_date, end_date, sort_order, description, is_admission)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(journeyId, p.name, p.start, p.end, p.order, p.desc, p.adm);
      phaseIds.push(Number(r.lastInsertRowid));
    }

    const curriculum = [
      {
        name: 'Physics (পদার্থবিজ্ঞান)',
        code: 'PHY',
        color: '#0D9488',
        chapters: [
          {
            name: 'Vector (ভেক্টর)',
            topics: [
              { name: 'Vector Resolution & Dot/Cross Product', mins: 120, diff: 'medium', imp: 'high' },
              { name: 'River-Boat & Rain-Umbrella Relative Velocity', mins: 90, diff: 'hard', imp: 'high' },
              { name: 'Gradient, Divergence & Curl Basics', mins: 75, diff: 'medium', imp: 'medium' },
            ],
          },
          {
            name: 'Newtonian Mechanics (নিউটনিয়ান বলবিদ্যা)',
            topics: [
              { name: 'Conservation of Momentum & Collisions', mins: 110, diff: 'medium', imp: 'high' },
              { name: 'Rotational Dynamics & Moment of Inertia', mins: 140, diff: 'hard', imp: 'high' },
              { name: 'Banking of Roads & Centripetal Force', mins: 80, diff: 'medium', imp: 'high' },
            ],
          },
          {
            name: 'Thermodynamics (তাপগতিবিদ্যা)',
            topics: [
              { name: 'First Law of Thermodynamics & Processes', mins: 100, diff: 'medium', imp: 'high' },
              { name: 'Carnot Engine, Efficiency & Entropy', mins: 120, diff: 'hard', imp: 'high' },
            ],
          },
        ],
      },
      {
        name: 'Chemistry (রসায়ন)',
        code: 'CHEM',
        color: '#2563EB',
        chapters: [
          {
            name: 'Qualitative Chemistry (গুণগত রসায়ন)',
            topics: [
              { name: 'Quantum Numbers & Orbital Electronic Config', mins: 90, diff: 'easy', imp: 'high' },
              { name: 'Solubility Product (Ksp) & Precipitation', mins: 120, diff: 'hard', imp: 'high' },
            ],
          },
          {
            name: 'Organic Chemistry (জৈব রসায়ন)',
            topics: [
              { name: 'IUPAC Nomenclature & Isomerism', mins: 110, diff: 'medium', imp: 'high' },
              { name: 'SN1, SN2, E1 & E2 Reaction Mechanisms', mins: 150, diff: 'hard', imp: 'high' },
              { name: 'Aromaticity & Benzene Substitution', mins: 130, diff: 'hard', imp: 'high' },
            ],
          },
        ],
      },
      {
        name: 'Higher Math (উচ্চতর গণিত)',
        code: 'MATH',
        color: '#7C3AED',
        chapters: [
          {
            name: 'Differentiation (অন্তরীকরণ)',
            topics: [
              { name: 'Limits, Continuity & First Principles', mins: 100, diff: 'medium', imp: 'high' },
              { name: 'Chain Rule, Implicit & Maxima/Minima', mins: 140, diff: 'hard', imp: 'high' },
            ],
          },
          {
            name: 'Integration (যোগজীকরণ)',
            topics: [
              { name: 'Substitution & Integration by Parts', mins: 150, diff: 'hard', imp: 'high' },
              { name: 'Definite Integrals & Area Under Curves', mins: 120, diff: 'medium', imp: 'high' },
            ],
          },
        ],
      },
      {
        name: 'Biology (জীববিজ্ঞান)',
        code: 'BIO',
        color: '#16A34A',
        chapters: [
          {
            name: 'Cell & Its Structure (কোষ ও এর গঠন)',
            topics: [
              { name: 'Fluid Mosaic Model & Organelles', mins: 90, diff: 'easy', imp: 'high' },
              { name: 'DNA Replication, Transcription & Translation', mins: 130, diff: 'hard', imp: 'high' },
            ],
          },
          {
            name: 'Plant Physiology (উদ্ভিদ শারীরতত্ত্ব)',
            topics: [
              { name: 'C3, C4 Cycle & Photophosphorylation', mins: 120, diff: 'hard', imp: 'high' },
            ],
          },
        ],
      },
    ];

    const allTopics: Array<{ id: number; subjectId: number; chapterId: number; name: string; subjCode: string }> = [];
    let topicCount = 0;

    curriculum.forEach((subj, sIdx) => {
      const sRes = db.prepare(`INSERT INTO subjects (name, code, color, sort_order) VALUES (?, ?, ?, ?)`).run(
        subj.name,
        subj.code,
        subj.color,
        sIdx + 1
      );
      const subjectId = Number(sRes.lastInsertRowid);

      subj.chapters.forEach((chap, cIdx) => {
        const cRes = db.prepare(`INSERT INTO chapters (subject_id, name, sort_order) VALUES (?, ?, ?)`).run(
          subjectId,
          chap.name,
          cIdx + 1
        );
        const chapterId = Number(cRes.lastInsertRowid);

        chap.topics.forEach((top, tIdx) => {
          const tRes = db.prepare(`
            INSERT INTO topics (chapter_id, name, estimated_minutes, difficulty, importance, sort_order)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(chapterId, top.name, top.mins, top.diff, top.imp, tIdx + 1);
          const topicId = Number(tRes.lastInsertRowid);
          topicCount += 1;
          allTopics.push({ id: topicId, subjectId, chapterId, name: top.name, subjCode: subj.code });
        });
      });
    });

    // Create sample exams referencing canonical Master Syllabus topics (no duplication!)
    const today = new Date();
    const plusDays = (d: number) => {
      const dt = new Date(today);
      dt.setDate(dt.getDate() + d);
      return dt.toISOString().slice(0, 10);
    };

    const halfYearly = db.prepare(`
      INSERT INTO examinations (phase_id, name, category, exam_date, prep_start_date, syllabus_deadline, revision_deadline, priority, status, notes, syllabus_snapshot_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(
      phaseIds[1],
      'Yearly / Pre-Test Exam',
      'Model Test',
      plusDays(42),
      plusDays(-10),
      plusDays(28),
      plusDays(38),
      'high',
      'active',
      'Selected core mechanics, organic chemistry, calculus, and cell biology topics from Master Syllabus.'
    );
    const halfYearlyId = Number(halfYearly.lastInsertRowid);

    const hscExam = db.prepare(`
      INSERT INTO examinations (phase_id, name, category, exam_date, prep_start_date, syllabus_deadline, revision_deadline, priority, status, notes, syllabus_snapshot_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(
      phaseIds[2],
      'HSC Final Examination',
      'Board Exam',
      plusDays(160),
      plusDays(45),
      plusDays(120),
      plusDays(150),
      'critical',
      'upcoming',
      'Full canonical Master Syllabus mapped without topic duplication.'
    );
    const hscExamId = Number(hscExam.lastInsertRowid);

    const insertExamItem = db.prepare(`
      INSERT OR IGNORE INTO examination_syllabus_items (examination_id, subject_id, chapter_id, topic_id, snapshot_topic_name)
      VALUES (?, ?, ?, ?, ?)
    `);

    allTopics.forEach((t, idx) => {
      // Half-yearly gets subset (~60%)
      if (idx % 2 === 0 || idx < 6) {
        insertExamItem.run(halfYearlyId, t.subjectId, t.chapterId, t.id, t.name);
      }
      // HSC gets 100% of Master Syllabus
      insertExamItem.run(hscExamId, t.subjectId, t.chapterId, t.id, t.name);
    });

    return { journeyId, subjectCount: curriculum.length, topicCount };
  });

  return tx();
}
