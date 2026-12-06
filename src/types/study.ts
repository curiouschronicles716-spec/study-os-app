export type AppLanguage = 'bn' | 'en';
export type AppTheme = 'light' | 'dark' | 'system';
export type NavTab = 'home' | 'planner' | 'academics' | 'revision' | 'analytics' | 'assistant' | 'settings';

export interface UserSettings {
  id: number;
  language: AppLanguage;
  theme: AppTheme;
  date_format: string;
  time_format: string;
  default_focus_mins: number;
  default_break_mins: number;
  long_break_mins: number;
  focus_enforcement_level: number;
  allowed_apps_json: string;
  default_revision_intervals_json: string;
  nightly_plan_reminder_time: string;
  ai_model: string;
  ai_daily_limit: number;
  ai_share_syllabus: number;
  ai_share_timeline: number;
  ai_share_plans: number;
  ai_share_revisions: number;
  ai_share_mistakes: number;
  ai_share_analytics: number;
  wellbeing_breaks_enabled: number;
  wellbeing_interval_mins: number;
  blocked_apps_json: string;
  strict_focus_lock: number;
  unlock_during_breaks: number;
  notification_sound_enabled: number;
}

export interface SubtopicItem {
  id: number;
  topic_id: number;
  name: string;
  is_completed: number;
  sort_order: number;
}

export interface TopicItem {
  id: number;
  chapter_id: number;
  name: string;
  description: string;
  estimated_minutes: number;
  actual_minutes: number;
  difficulty: string;
  importance: string;
  status: 'not_started' | 'in_progress' | 'completed' | 'needs_revision';
  completion_percent: number;
  mastery_level: number;
  last_studied_at: string | null;
  last_revised_at: string | null;
  notes: string;
  sort_order: number;
  subtopics?: SubtopicItem[];
  examinations?: Array<{ exam_id: number; exam_name: string }>;
}

export interface ChapterItem {
  id: number;
  subject_id: number;
  name: string;
  sort_order: number;
  description: string;
  size_level?: 'small' | 'medium' | 'large';
  difficulty?: 'easy' | 'medium' | 'hard';
  prog_class?: number;
  prog_note?: number;
  prog_book_1?: number;
  prog_book_2?: number;
  prog_practice?: number;
  prog_rev_count?: number;
  topics: TopicItem[];
}

export interface SubjectItem {
  id: number;
  name: string;
  code: string;
  color: string;
  sort_order: number;
  description: string;
  chapters: ChapterItem[];
}

export interface StudyTaskItem {
  id: number;
  plan_id: number | null;
  task_date: string;
  time_block: 'morning' | 'afternoon' | 'evening' | 'night';
  title: string;
  subject_id: number | null;
  chapter_id: number | null;
  topic_id: number | null;
  examination_id: number | null;
  subject_name?: string;
  subject_color?: string;
  topic_name?: string;
  exam_name?: string;
  start_time: string;
  end_time: string;
  estimated_minutes: number;
  actual_minutes: number;
  priority: 'low' | 'medium' | 'high' | 'critical';
  task_type: 'study' | 'revision' | 'practice' | 'rest';
  status: 'pending' | 'in_progress' | 'partial' | 'completed' | 'unfinished' | 'deprioritized';
  subtasks_json: string;
  notes: string;
  unfinished_reason: string;
  is_debt: number;
}

export interface AcademicJourneyItem {
  id: number;
  name: string;
  start_date: string;
  expected_end_date: string;
  goals: string;
  is_active: number;
}

export interface AcademicPhaseItem {
  id: number;
  journey_id: number;
  name: string;
  start_date: string;
  end_date: string;
  sort_order: number;
  description: string;
  is_admission: number;
}

export interface ExamItem {
  id: number;
  phase_id: number | null;
  name: string;
  category: string;
  exam_date: string;
  exam_end_date: string | null;
  prep_start_date: string | null;
  syllabus_deadline: string | null;
  revision_deadline: string | null;
  priority: string;
  status: string;
  notes: string;
  is_frozen: number;
  syllabus_snapshot_at: string | null;
  needs_sync_review: number;
}

export interface AuditReportSummary {
  overallAssessment: string;
  whatLooksGood: string[];
  problemsDetected: string[];
  workloadAnalysis: string;
  deadlineFeasibility: string;
  riskLevel: 'Good' | 'Needs Attention' | 'High Risk' | string;
  recommendedChanges: string[];
  expectedResultIfNoChanges: string;
  proposedActions: Array<{
    actionType: string;
    title: string;
    reason: string;
    targetTaskId?: number;
    suggestedMinutes?: number;
  }>;
}

export interface ActiveFocusState {
  sessionId: number;
  taskId: number | null;
  subjectId: number | null;
  topicId: number | null;
  taskTitle: string;
  subjectName: string;
  topicName: string;
  plannedSeconds: number;
  elapsedSeconds: number;
  pausedSeconds: number;
  isRunning: boolean;
  isBreak: boolean;
  breakRemainingSeconds: number;
  distractionCount: number;
  enforcementLevel: number;
  startedAtMs: number;
  classMode?: boolean;
  accumulatedElapsedMs?: number;
  segmentStartedAtMs?: number | null;
  accumulatedPausedMs?: number;
  pausedAtMs?: number | null;
  breakEndsAtMs?: number | null;
}

export interface NotificationItem {
  id: number;
  category: string;
  title: string;
  body: string;
  action_tab: NavTab;
  dedup_key: string | null;
  is_read: number;
  created_at: string;
}

export interface CustomTargetPlanItem {
  id: number;
  name: string;
  target_date: string;
  duration_label: string;
  selected_chapter_ids_json: string;
  notes: string;
  created_at: string;
}

export type TrashItemType =
  | 'subject'
  | 'chapter'
  | 'topic'
  | 'subtopic'
  | 'phase'
  | 'examination'
  | 'customTargetPlan'
  | 'studyPlan'
  | 'studyTask'
  | 'revisionItem'
  | 'flashcard'
  | 'mistakeRecord'
  | 'resource'
  | 'aiConversation';

export interface TrashItemRecord {
  id: number;
  item_type: TrashItemType;
  source_collection: string;
  original_id: number;
  title: string;
  subtitle: string;
  related_count: number;
  deleted_at_ms: number;
  expires_at_ms: number;
  remaining_ms: number;
}

