import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { TrashItemType, UserSettings } from '../types/study';
import {
  deleteMediaBlobsFromRaw,
  MAX_MEDIA_FILE_BYTES,
  parseMediaAttachments,
  saveFileToLocalStore,
  serializeMediaAttachments,
} from '../utils/localBlobStore';
import { parsePeriodGoals, parsePeriodRangeKey } from '../utils/periodPlanHelpers';

const ALLOWED_AI_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

const DEFAULT_NOTIF_PREFS = [
  { id: 1, category: 'focus_session', enabled: true, customTime: '09:00', priority: 'high', quietStart: '23:30', quietEnd: '06:00', frequency: 'per_session' },
  { id: 2, category: 'upcoming_task', enabled: true, customTime: '08:00', priority: 'normal', quietStart: '23:30', quietEnd: '06:00', frequency: 'daily' },
  { id: 3, category: 'revision_due', enabled: true, customTime: '16:00', priority: 'high', quietStart: '23:30', quietEnd: '06:00', frequency: 'daily' },
  { id: 4, category: 'exam_deadline', enabled: true, customTime: '10:00', priority: 'high', quietStart: '23:30', quietEnd: '06:00', frequency: 'daily' },
  { id: 5, category: 'nightly_plan', enabled: true, customTime: '21:30', priority: 'normal', quietStart: '23:30', quietEnd: '06:00', frequency: 'daily' },
  { id: 6, category: 'reports_ready', enabled: true, customTime: '22:00', priority: 'low', quietStart: '23:30', quietEnd: '06:00', frequency: 'weekly' },
  { id: 7, category: 'wellbeing_break', enabled: true, customTime: '00:00', priority: 'normal', quietStart: '23:30', quietEnd: '06:00', frequency: 'hourly' },
];

const DEFAULT_SETTINGS_DOC = {
  id: 1,
  language: 'bn' as 'bn' | 'en',
  theme: 'system' as 'light' | 'dark' | 'system',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h' as '12h' | '24h',
  defaultFocusMins: 50,
  defaultBreakMins: 10,
  longBreakMins: 25,
  focusEnforcementLevel: 2,
  allowedApps: ['Phone', 'Clock', 'Calculator', 'Dictionary'],
  blockedApps: ['YouTube', 'Facebook', 'Instagram', 'TikTok', 'Games', 'Netflix'],
  defaultRevisionIntervals: [3, 7, 30],
  nightlyPlanReminderTime: '21:30',
  aiModel: 'gemini-4-hydrogen',
  aiDailyLimit: 60,
  aiShareSyllabus: true,
  aiShareTimeline: true,
  aiSharePlans: true,
  aiShareRevisions: true,
  aiShareMistakes: true,
  aiShareAnalytics: true,
  wellbeingBreaksEnabled: true,
  wellbeingIntervalMins: 60,
  strictFocusLock: true,
  unlockDuringBreaks: true,
  notificationSoundEnabled: true,
};

type AnyDoc = Record<string, any>;

function tsToIso(v: unknown): string {
  if (!v) return new Date().toISOString();
  if (typeof v === 'string') return v;
  if (typeof (v as Timestamp).toDate === 'function') {
    return (v as Timestamp).toDate().toISOString();
  }
  return new Date().toISOString();
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function parseJsonArr<T>(raw: unknown, fallback: T[]): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string') {
    try {
      const p = JSON.parse(raw);
      return Array.isArray(p) ? (p as T[]) : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function isInsideQuietHours(hhmm: string, quietStart: string, quietEnd: string): boolean {
  if (!hhmm || !quietStart || !quietEnd || quietStart === quietEnd) return false;
  if (quietStart < quietEnd) return hhmm >= quietStart && hhmm < quietEnd;
  return hhmm >= quietStart || hhmm < quietEnd;
}

export class FirestoreStore {
  public readonly uid: string;
  private readonly user: User;
  private lastId = 0;

  private settings: AnyDoc = { ...DEFAULT_SETTINGS_DOC };
  private notificationPrefs: AnyDoc[] = [];
  private notifications: AnyDoc[] = [];
  private subjects: AnyDoc[] = [];
  private chapters: AnyDoc[] = [];
  private topics: AnyDoc[] = [];
  private subtopics: AnyDoc[] = [];
  private journeys: AnyDoc[] = [];
  private phases: AnyDoc[] = [];
  private examinations: AnyDoc[] = [];
  private examSyllabusItems: AnyDoc[] = [];
  private studyPlans: AnyDoc[] = [];
  private studyTasks: AnyDoc[] = [];
  private customTargetPlans: AnyDoc[] = [];
  private focusSessions: AnyDoc[] = [];
  private appUsageRecords: AnyDoc[] = [];
  private revisionItems: AnyDoc[] = [];
  private flashcards: AnyDoc[] = [];
  private recallSessions: AnyDoc[] = [];
  private mistakeRecords: AnyDoc[] = [];
  private resources: AnyDoc[] = [];
  private aiConversations: AnyDoc[] = [];
  private aiMessages: AnyDoc[] = [];
  private aiReports: AnyDoc[] = [];
  private motivationEvents: AnyDoc[] = [];
  private trashItems: AnyDoc[] = [];
  private static readonly TRASH_RETENTION_MS = 24 * 60 * 60 * 1000;

  private initPromise: Promise<void> | null = null;

  constructor(user: User) {
    this.user = user;
    this.uid = user.uid;
  }

  private genId(): number {
    const now = Date.now();
    this.lastId = now > this.lastId ? now : this.lastId + 1;
    return this.lastId;
  }

  private userPath(sub?: string, id?: string | number): string {
    if (!sub) return `users/${this.uid}`;
    if (id === undefined) return `users/${this.uid}/${sub}`;
    return `users/${this.uid}/${sub}/${String(id)}`;
  }

  private async listCol(colName: string): Promise<AnyDoc[]> {
    const path = this.userPath(colName);
    try {
      const q = query(collection(db, 'users', this.uid, colName), where('ownerId', '==', this.uid));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as AnyDoc);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  }

  private async putDoc(colName: string, id: string | number, payload: AnyDoc): Promise<void> {
    const path = this.userPath(colName, id);
    try {
      await setDoc(doc(db, 'users', this.uid, colName, String(id)), {
        ...payload,
        ownerId: this.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  private async patchDoc(colName: string, id: string | number, patch: AnyDoc): Promise<void> {
    const path = this.userPath(colName, id);
    try {
      await updateDoc(doc(db, 'users', this.uid, colName, String(id)), {
        ...patch,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  private async removeDoc(colName: string, id: string | number): Promise<void> {
    const path = this.userPath(colName, id);
    try {
      await deleteDoc(doc(db, 'users', this.uid, colName, String(id)));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }

  public async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.bootstrap();
    return this.initPromise;
  }

  private async bootstrap(): Promise<void> {
    const profileRef = doc(db, 'users', this.uid);
    const displayName = (this.user.displayName || this.user.email?.split('@')[0] || 'Student').slice(0, 120);
    const email = (this.user.email || '').slice(0, 254);

    try {
      const snap = await getDoc(profileRef);
      if (!snap.exists()) {
        await setDoc(profileRef, {
          uid: this.uid,
          email,
          displayName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, this.userPath());
    }

    const [
      settingsList,
      notifPrefsList,
      notificationsList,
      subjectsList,
      chaptersList,
      topicsList,
      subtopicsList,
      journeysList,
      phasesList,
      examsList,
      examItemsList,
      plansList,
      tasksList,
      customPlansList,
      focusList,
      usageList,
      revisionsList,
      flashcardsList,
      recallList,
      mistakesList,
      resourcesList,
      aiConvList,
      aiMsgList,
      aiReportsList,
      motivationList,
      trashList,
    ] = await Promise.all([
      this.listCol('settings'),
      this.listCol('notificationPrefs'),
      this.listCol('notifications'),
      this.listCol('subjects'),
      this.listCol('chapters'),
      this.listCol('topics'),
      this.listCol('subtopics'),
      this.listCol('journeys'),
      this.listCol('phases'),
      this.listCol('examinations'),
      this.listCol('examSyllabusItems'),
      this.listCol('studyPlans'),
      this.listCol('studyTasks'),
      this.listCol('customTargetPlans'),
      this.listCol('focusSessions'),
      this.listCol('appUsageRecords'),
      this.listCol('revisionItems'),
      this.listCol('flashcards'),
      this.listCol('recallSessions'),
      this.listCol('mistakeRecords'),
      this.listCol('resources'),
      this.listCol('aiConversations'),
      this.listCol('aiMessages'),
      this.listCol('aiReports'),
      this.listCol('motivationEvents'),
      this.listCol('trashItems'),
    ]);

    if (settingsList.length > 0) {
      this.settings = { ...DEFAULT_SETTINGS_DOC, ...settingsList[0] };
    } else {
      await this.putDoc('settings', 1, DEFAULT_SETTINGS_DOC);
      this.settings = { ...DEFAULT_SETTINGS_DOC };
    }

    if (notifPrefsList.length > 0) {
      this.notificationPrefs = notifPrefsList.sort((a, b) => Number(a.id) - Number(b.id));
    } else {
      this.notificationPrefs = [];
      for (const np of DEFAULT_NOTIF_PREFS) {
        await this.putDoc('notificationPrefs', np.id, np);
        this.notificationPrefs.push({ ...np });
      }
    }

    this.notifications = notificationsList;
    this.subjects = subjectsList;
    this.chapters = chaptersList;
    this.topics = topicsList;
    this.subtopics = subtopicsList;
    this.journeys = journeysList;
    this.phases = phasesList;
    this.examinations = examsList;
    this.examSyllabusItems = examItemsList;
    this.studyPlans = plansList;
    this.studyTasks = tasksList;
    this.customTargetPlans = customPlansList;
    this.focusSessions = focusList;
    this.appUsageRecords = usageList;
    this.revisionItems = revisionsList;
    this.flashcards = flashcardsList;
    this.recallSessions = recallList;
    this.mistakeRecords = mistakesList;
    this.resources = resourcesList;
    this.aiConversations = aiConvList;
    this.aiMessages = aiMsgList;
    this.aiReports = aiReportsList;
    this.motivationEvents = motivationList;
    this.trashItems = trashList;
    await this.purgeExpiredTrash();
  }

  private stripFirestoreMeta(raw: AnyDoc): AnyDoc {
    const clean: AnyDoc = {};
    for (const [k, v] of Object.entries(raw || {})) {
      if (k === 'ownerId' || k === 'createdAt' || k === 'updatedAt') continue;
      clean[k] = v;
    }
    return clean;
  }

  private emitTrashUpdated(): void {
    if (typeof window === 'undefined') return;
    const now = Date.now();
    const count = this.trashItems.filter((t) => Number(t.expiresAtMs || 0) > now).length;
    window.dispatchEvent(new CustomEvent('studyos-trash-updated', { detail: { count } }));
  }

  private getCollectionArray(colName: string): AnyDoc[] | null {
    switch (colName) {
      case 'subjects': return this.subjects;
      case 'chapters': return this.chapters;
      case 'topics': return this.topics;
      case 'subtopics': return this.subtopics;
      case 'phases': return this.phases;
      case 'examinations': return this.examinations;
      case 'examSyllabusItems': return this.examSyllabusItems;
      case 'customTargetPlans': return this.customTargetPlans;
      case 'studyPlans': return this.studyPlans;
      case 'studyTasks': return this.studyTasks;
      case 'revisionItems': return this.revisionItems;
      case 'flashcards': return this.flashcards;
      case 'mistakeRecords': return this.mistakeRecords;
      case 'resources': return this.resources;
      case 'aiConversations': return this.aiConversations;
      case 'aiMessages': return this.aiMessages;
      default: return null;
    }
  }

  private async purgeTrashDocMediaAndRemove(trashDoc: AnyDoc): Promise<void> {
    if (trashDoc.itemType === 'mistakeRecord' && trashDoc.payload?.imageDataUrl) {
      await deleteMediaBlobsFromRaw(String(trashDoc.payload.imageDataUrl));
    }
    if (trashDoc.itemType === 'resource' && trashDoc.payload?.urlOrPath) {
      await deleteMediaBlobsFromRaw(String(trashDoc.payload.urlOrPath));
    }
    await this.removeDoc('trashItems', trashDoc.id);
  }

  public async purgeExpiredTrash(): Promise<number> {
    const now = Date.now();
    const expired = this.trashItems.filter((t) => Number(t.expiresAtMs || 0) <= now);
    if (expired.length === 0) return 0;
    const expiredIds = new Set(expired.map((t) => Number(t.id)));
    this.trashItems = this.trashItems.filter((t) => !expiredIds.has(Number(t.id)));
    await Promise.all(expired.map((t) => this.purgeTrashDocMediaAndRemove(t)));
    this.emitTrashUpdated();
    return expired.length;
  }

  public getActiveTrashCount(): number {
    const now = Date.now();
    return this.trashItems.filter((t) => Number(t.expiresAtMs || 0) > now).length;
  }

  private async moveToTrash(params: {
    itemType: TrashItemType;
    sourceCollection: string;
    originalDoc: AnyDoc;
    title: string;
    subtitle?: string;
    relatedItems?: Array<{ collection: string; id: number; data: AnyDoc }>;
  }): Promise<void> {
    const now = Date.now();
    const trashId = this.genId();
    const cleanTitle = (String(params.title || '').trim() || 'Deleted Item').slice(0, 280);
    const cleanSubtitle = String(params.subtitle || '').trim().slice(0, 400);
    const cleanPayload = this.stripFirestoreMeta(params.originalDoc);
    const cleanRelated = (params.relatedItems || []).slice(0, 500).map((ri) => ({
      collection: String(ri.collection),
      id: Number(ri.id),
      data: this.stripFirestoreMeta(ri.data),
    }));
    const trashDoc = {
      id: trashId,
      itemType: params.itemType,
      sourceCollection: params.sourceCollection,
      originalId: Number(params.originalDoc.id),
      title: cleanTitle,
      subtitle: cleanSubtitle,
      payload: cleanPayload,
      relatedItems: cleanRelated,
      deletedAtMs: now,
      expiresAtMs: now + FirestoreStore.TRASH_RETENTION_MS,
    };
    this.trashItems.unshift(trashDoc);
    await this.putDoc('trashItems', trashId, trashDoc);
    this.emitTrashUpdated();
  }

  private async ensureRestoredParentExists(itemType: string, payload: AnyDoc): Promise<void> {
    if (itemType === 'chapter') {
      const sid = Number(payload.subjectId);
      if (!this.subjects.some((s) => Number(s.id) === sid)) {
        const trashedSubj = this.trashItems.find((t) => t.itemType === 'subject' && Number(t.originalId) === sid);
        const subjDoc = trashedSubj?.payload
          ? { ...this.stripFirestoreMeta(trashedSubj.payload), id: sid }
          : {
              id: sid,
              name: this.settings.language === 'bn' ? 'পুনরুদ্ধারকৃত বিষয়' : 'Restored Subject',
              code: '',
              color: '#0D9488',
              sortOrder: this.subjects.length + 1,
              description: '',
            };
        this.subjects.push(subjDoc);
        await this.putDoc('subjects', sid, subjDoc);
      }
    } else if (itemType === 'topic') {
      const cid = Number(payload.chapterId);
      if (!this.chapters.some((c) => Number(c.id) === cid)) {
        let chapPayload: AnyDoc | null = null;
        const trashedChap = this.trashItems.find((t) => t.itemType === 'chapter' && Number(t.originalId) === cid);
        if (trashedChap?.payload) {
          chapPayload = this.stripFirestoreMeta(trashedChap.payload);
        } else {
          for (const t of this.trashItems) {
            if (Array.isArray(t.relatedItems)) {
              const found = t.relatedItems.find((ri: AnyDoc) => ri.collection === 'chapters' && Number(ri.id) === cid);
              if (found?.data) {
                chapPayload = this.stripFirestoreMeta(found.data);
                break;
              }
            }
          }
        }
        const fallbackSid = Number(chapPayload?.subjectId || this.subjects[0]?.id || this.genId());
        await this.ensureRestoredParentExists('chapter', { subjectId: fallbackSid });
        const chapDoc = chapPayload
          ? { ...chapPayload, id: cid, subjectId: fallbackSid }
          : {
              id: cid,
              subjectId: fallbackSid,
              name: this.settings.language === 'bn' ? 'পুনরুদ্ধারকৃত অধ্যায়' : 'Restored Chapter',
              sortOrder: this.chapters.length + 1,
              description: '',
              sizeLevel: 'medium',
              difficulty: 'medium',
              progClass: false,
              progNote: false,
              progBook1: false,
              progBook2: false,
              progPractice: false,
              progRevCount: 0,
            };
        this.chapters.push(chapDoc);
        await this.putDoc('chapters', cid, chapDoc);
      }
    } else if (itemType === 'phase') {
      const jid = Number(payload.journeyId);
      if (!this.journeys.some((j) => Number(j.id) === jid) && this.journeys.length > 0) {
        payload.journeyId = Number(this.journeys[0].id);
      }
    }
  }

  private async restoreTrashItem(trashId: number): Promise<{ status: number; body: AnyDoc }> {
    await this.purgeExpiredTrash();
    const trashDoc = this.trashItems.find((t) => Number(t.id) === trashId);
    if (!trashDoc) {
      return {
        status: 404,
        body: {
          error:
            this.settings.language === 'bn'
              ? 'আইটেমটি ২৪ ঘণ্টা পার হওয়ায় চিরতরে মুছে গেছে বা পাওয়া যায়নি।'
              : 'Item has expired after 24 hours or was not found.',
        },
      };
    }

    const sourceCol = String(trashDoc.sourceCollection);
    const colArr = this.getCollectionArray(sourceCol);
    if (!colArr) {
      return { status: 400, body: { error: `Unsupported trash collection: ${sourceCol}` } };
    }

    const restoredDoc = this.stripFirestoreMeta(trashDoc.payload || {});
    const origId = Number(trashDoc.originalId || restoredDoc.id);
    restoredDoc.id = origId;

    await this.ensureRestoredParentExists(String(trashDoc.itemType), restoredDoc);

    if (!colArr.some((x) => Number(x.id) === origId)) {
      colArr.push(restoredDoc);
    }
    await this.putDoc(sourceCol, origId, restoredDoc);

    const colOrder: Record<string, number> = {
      subjects: 1,
      chapters: 2,
      topics: 3,
      subtopics: 4,
      examSyllabusItems: 5,
      aiMessages: 6,
    };
    const related = Array.isArray(trashDoc.relatedItems)
      ? [...trashDoc.relatedItems].sort(
          (a: AnyDoc, b: AnyDoc) => (colOrder[String(a.collection)] ?? 99) - (colOrder[String(b.collection)] ?? 99)
        )
      : [];

    for (const ri of related) {
      const rCol = String(ri.collection || '');
      const rArr = this.getCollectionArray(rCol);
      if (!rArr || !ri.data) continue;
      const rData = this.stripFirestoreMeta(ri.data);
      const rId = Number(ri.id || rData.id);
      rData.id = rId;
      if (rCol === 'examSyllabusItems') {
        const examExists = this.examinations.some((e) => Number(e.id) === Number(rData.examinationId));
        if (!examExists) continue;
      }
      if (!rArr.some((x) => Number(x.id) === rId)) {
        rArr.push(rData);
      }
      await this.putDoc(rCol, rId, rData);
    }

    this.trashItems = this.trashItems.filter((t) => Number(t.id) !== trashId);
    await this.removeDoc('trashItems', trashId);
    this.emitTrashUpdated();

    return { status: 200, body: { ok: true, itemType: trashDoc.itemType, title: trashDoc.title } };
  }

  // Serializers (Firestore camelCase -> Frontend snake_case DTOs)
  public getSettingsDto(): UserSettings {
    const s = this.settings;
    return {
      id: 1,
      language: s.language === 'en' ? 'en' : 'bn',
      theme: s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system',
      date_format: String(s.dateFormat || 'DD/MM/YYYY'),
      time_format: s.timeFormat === '24h' ? '24h' : '12h',
      default_focus_mins: Number(s.defaultFocusMins ?? 50),
      default_break_mins: Number(s.defaultBreakMins ?? 10),
      long_break_mins: Number(s.longBreakMins ?? 25),
      focus_enforcement_level: Number(s.focusEnforcementLevel ?? 2),
      allowed_apps_json: JSON.stringify(Array.isArray(s.allowedApps) ? s.allowedApps : DEFAULT_SETTINGS_DOC.allowedApps),
      blocked_apps_json: JSON.stringify(Array.isArray(s.blockedApps) ? s.blockedApps : DEFAULT_SETTINGS_DOC.blockedApps),
      default_revision_intervals_json: JSON.stringify(
        Array.isArray(s.defaultRevisionIntervals) ? s.defaultRevisionIntervals : [3, 7, 30]
      ),
      nightly_plan_reminder_time: String(s.nightlyPlanReminderTime || '21:30'),
      ai_model: String(s.aiModel || 'gemini-4-hydrogen'),
      ai_daily_limit: Number(s.aiDailyLimit ?? 60),
      ai_share_syllabus: s.aiShareSyllabus ? 1 : 0,
      ai_share_timeline: s.aiShareTimeline ? 1 : 0,
      ai_share_plans: s.aiSharePlans ? 1 : 0,
      ai_share_revisions: s.aiShareRevisions ? 1 : 0,
      ai_share_mistakes: s.aiShareMistakes ? 1 : 0,
      ai_share_analytics: s.aiShareAnalytics ? 1 : 0,
      wellbeing_breaks_enabled: s.wellbeingBreaksEnabled ? 1 : 0,
      wellbeing_interval_mins: Number(s.wellbeingIntervalMins ?? 60),
      strict_focus_lock: s.strictFocusLock ? 1 : 0,
      unlock_during_breaks: s.unlockDuringBreaks ? 1 : 0,
      notification_sound_enabled: s.notificationSoundEnabled ? 1 : 0,
    };
  }

  public getAiClientSettings() {
    const s = this.getSettingsDto();
    return {
      model: s.ai_model,
      language: s.language,
      dailyLimit: s.ai_daily_limit,
      shareSyllabus: s.ai_share_syllabus === 1,
      shareTimeline: s.ai_share_timeline === 1,
      sharePlans: s.ai_share_plans === 1,
      shareRevisions: s.ai_share_revisions === 1,
      shareMistakes: s.ai_share_mistakes === 1,
      shareAnalytics: s.ai_share_analytics === 1,
    };
  }

  private mapNotifPref(p: AnyDoc) {
    return {
      id: Number(p.id),
      category: String(p.category),
      enabled: p.enabled ? 1 : 0,
      custom_time: String(p.customTime || '09:00'),
      priority: String(p.priority || 'normal'),
      quiet_start: String(p.quietStart || '23:30'),
      quiet_end: String(p.quietEnd || '06:00'),
      frequency: String(p.frequency || 'daily'),
    };
  }

  private mapNotification(n: AnyDoc) {
    return {
      id: Number(n.id),
      category: String(n.category),
      title: String(n.title),
      body: String(n.body),
      action_tab: String(n.actionTab || 'home'),
      dedup_key: n.dedupKey ?? null,
      is_read: n.isRead ? 1 : 0,
      created_at: tsToIso(n.createdAt),
    };
  }

  private mapTopic(t: AnyDoc) {
    return {
      id: Number(t.id),
      chapter_id: Number(t.chapterId),
      name: String(t.name),
      description: String(t.description || ''),
      estimated_minutes: Number(t.estimatedMinutes ?? 90),
      actual_minutes: Number(t.actualMinutes ?? 0),
      difficulty: String(t.difficulty || 'medium'),
      importance: String(t.importance || 'high'),
      status: String(t.status || 'not_started'),
      completion_percent: Number(t.completionPercent ?? 0),
      mastery_level: Number(t.masteryLevel ?? 0),
      last_studied_at: t.lastStudiedAt ?? null,
      last_revised_at: t.lastRevisedAt ?? null,
      notes: String(t.notes || ''),
      sort_order: Number(t.sortOrder ?? 1),
    };
  }

  private mapChapter(c: AnyDoc) {
    return {
      id: Number(c.id),
      subject_id: Number(c.subjectId),
      name: String(c.name),
      sort_order: Number(c.sortOrder ?? 1),
      description: String(c.description || ''),
      size_level: (c.sizeLevel || 'medium') as 'small' | 'medium' | 'large',
      difficulty: (c.difficulty || 'medium') as 'easy' | 'medium' | 'hard',
      prog_class: c.progClass ? 1 : 0,
      prog_note: c.progNote ? 1 : 0,
      prog_book_1: c.progBook1 ? 1 : 0,
      prog_book_2: c.progBook2 ? 1 : 0,
      prog_practice: c.progPractice ? 1 : 0,
      prog_rev_count: Number(c.progRevCount ?? 0),
    };
  }

  private mapSubject(s: AnyDoc) {
    return {
      id: Number(s.id),
      name: String(s.name),
      code: String(s.code || ''),
      color: String(s.color || '#0D9488'),
      sort_order: Number(s.sortOrder ?? 1),
      description: String(s.description || ''),
    };
  }

  private mapTask(st: AnyDoc) {
    const subj = this.subjects.find((s) => Number(s.id) === Number(st.subjectId));
    const top = this.topics.find((t) => Number(t.id) === Number(st.topicId));
    const exam = this.examinations.find((e) => Number(e.id) === Number(st.examinationId));
    return {
      id: Number(st.id),
      plan_id: st.planId ?? null,
      task_date: String(st.taskDate),
      time_block: String(st.timeBlock || 'morning'),
      title: String(st.title),
      subject_id: st.subjectId ?? null,
      chapter_id: st.chapterId ?? null,
      topic_id: st.topicId ?? null,
      examination_id: st.examinationId ?? null,
      subject_name: subj ? String(subj.name) : undefined,
      subject_color: subj ? String(subj.color) : undefined,
      topic_name: top ? String(top.name) : undefined,
      exam_name: exam ? String(exam.name) : undefined,
      start_time: String(st.startTime || ''),
      end_time: String(st.endTime || ''),
      estimated_minutes: Number(st.estimatedMinutes ?? 60),
      actual_minutes: Number(st.actualMinutes ?? 0),
      priority: String(st.priority || 'medium'),
      task_type: String(st.taskType || 'study'),
      status: String(st.status || 'pending'),
      subtasks_json: JSON.stringify(Array.isArray(st.subtasks) ? st.subtasks : []),
      notes: String(st.notes || ''),
      unfinished_reason: String(st.unfinishedReason || ''),
      is_debt: st.isDebt ? 1 : 0,
      sort_order: Number(st.sortOrder ?? 1),
    };
  }

  private mapExam(e: AnyDoc) {
    return {
      id: Number(e.id),
      phase_id: e.phaseId ?? null,
      name: String(e.name),
      category: String(e.category || 'Internal'),
      exam_date: String(e.examDate),
      exam_end_date: e.examEndDate ?? null,
      prep_start_date: e.prepStartDate ?? null,
      syllabus_deadline: e.syllabusDeadline ?? null,
      revision_deadline: e.revisionDeadline ?? null,
      priority: String(e.priority || 'high'),
      status: String(e.status || 'upcoming'),
      notes: String(e.notes || ''),
      is_frozen: e.isFrozen ? 1 : 0,
      syllabus_snapshot_at: e.syllabusSnapshotAt ?? null,
      needs_sync_review: e.needsSyncReview ? 1 : 0,
    };
  }

  private async awardMotivation(eventType: string, xp: number, title: string, detail = ''): Promise<void> {
    const id = this.genId();
    const today = new Date().toISOString().slice(0, 10);
    const docData = {
      id,
      eventType: eventType.slice(0, 48),
      xp,
      title: title.slice(0, 240),
      detail: detail.slice(0, 600),
      eventDate: today,
    };
    this.motivationEvents.unshift({ ...docData, createdAt: new Date().toISOString() });
    await this.putDoc('motivationEvents', id, docData);
  }

  // Metric Computations (mirroring src/server/metrics.ts)
  private computeChapterStagePercent(c: AnyDoc): number {
    const bookScore = (c.progBook1 ? 0.5 : 0) + (c.progBook2 ? 0.5 : 0);
    const revScore = Math.min(1, Math.max(0, Number(c.progRevCount ?? 0)) / 3);
    const stageScore =
      (c.progClass ? 1 : 0) +
      (c.progNote ? 1 : 0) +
      bookScore +
      (c.progPractice ? 1 : 0) +
      revScore;
    return Math.round((stageScore / 5) * 100);
  }

  public computeSyllabusOverview() {
    const subjMap = new Map(this.subjects.map((s) => [Number(s.id), s]));
    const chapMap = new Map(this.chapters.map((c) => [Number(c.id), c]));

    const enrichedTopics = this.topics
      .map((t): AnyDoc | null => {
        const c = chapMap.get(Number(t.chapterId));
        const s = c ? subjMap.get(Number(c.subjectId)) : undefined;
        if (!c || !s) return null;
        return {
          ...t,
          subjectId: Number(s.id),
          subjectName: String(s.name),
          subjectColor: String(s.color || '#0D9488'),
          subjectOrder: Number(s.sortOrder ?? 1),
          chapterOrder: Number(c.sortOrder ?? 1),
        };
      })
      .filter((x): x is AnyDoc => Boolean(x))
      .sort((a, b) => a.subjectOrder - b.subjectOrder || a.chapterOrder - b.chapterOrder || Number(a.sortOrder) - Number(b.sortOrder));

    const topicsByChapter = new Map<number, AnyDoc[]>();
    for (const t of enrichedTopics) {
      const cid = Number(t.chapterId);
      const arr = topicsByChapter.get(cid) ?? [];
      arr.push(t);
      topicsByChapter.set(cid, arr);
    }

    const totalTopics = enrichedTopics.length;
    const completedTopics = enrichedTopics.filter((t) => t.status === 'completed').length;
    const inProgressTopics = enrichedTopics.filter((t) => t.status === 'in_progress').length;
    const needsRevisionTopics = enrichedTopics.filter((t) => t.status === 'needs_revision').length;
    const remainingTopics = totalTopics - completedTopics;

    const totalChapters = this.chapters.length;
    let completedChapters = 0;
    let totalChapterCompSum = 0;
    let totalRemainingMinutes = 0;

    const sortedSubjects = [...this.subjects].sort((a, b) => Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1));
    const bySubject = sortedSubjects.map((s) => {
      const sid = Number(s.id);
      const sChapters = this.chapters.filter((c) => Number(c.subjectId) === sid);
      const sTopics = enrichedTopics.filter((t) => t.subjectId === sid);

      let sCompSum = 0;
      let sCompletedChaps = 0;
      let sRemMins = 0;

      for (const c of sChapters) {
        const cTopics = topicsByChapter.get(Number(c.id)) ?? [];
        const stagePct = this.computeChapterStagePercent(c);
        const topicAvg =
          cTopics.length > 0
            ? Math.round(cTopics.reduce((acc, tp) => acc + Number(tp.completionPercent || 0), 0) / cTopics.length)
            : 0;
        const effectivePct = cTopics.length > 0 && topicAvg > 0 ? Math.max(topicAvg, stagePct) : stagePct;
        const isDone =
          effectivePct >= 100 || (cTopics.length > 0 && cTopics.every((tp) => tp.status === 'completed'));

        sCompSum += effectivePct;
        totalChapterCompSum += effectivePct;
        if (isDone) {
          sCompletedChaps += 1;
          completedChapters += 1;
        }

        if (cTopics.length > 0) {
          const cRemFromTopics = cTopics
            .filter((tp) => tp.status !== 'completed')
            .reduce(
              (acc, tp) =>
                acc +
                Math.max(0, Math.round(Number(tp.estimatedMinutes || 90) * (1 - Number(tp.completionPercent || 0) / 100))),
              0
            );
          const baseMins = c.sizeLevel === 'small' ? 120 : c.sizeLevel === 'large' ? 300 : 210;
          const diffMul = c.difficulty === 'easy' ? 0.85 : c.difficulty === 'hard' ? 1.25 : 1;
          const cRemFromStage = Math.max(0, Math.round(baseMins * diffMul * (1 - effectivePct / 100)));
          const cRem = effectivePct > topicAvg ? cRemFromStage : cRemFromTopics;
          sRemMins += cRem;
          totalRemainingMinutes += cRem;
        } else {
          const baseMins = c.sizeLevel === 'small' ? 120 : c.sizeLevel === 'large' ? 300 : 210;
          const diffMul = c.difficulty === 'easy' ? 0.85 : c.difficulty === 'hard' ? 1.25 : 1;
          const estMins = Math.round(baseMins * diffMul);
          const cRem = Math.max(0, Math.round(estMins * (1 - effectivePct / 100)));
          sRemMins += cRem;
          totalRemainingMinutes += cRem;
        }
      }

      const topicAvgComp = sTopics.length
        ? Math.round(sTopics.reduce((acc, tp) => acc + Number(tp.completionPercent || 0), 0) / sTopics.length)
        : 0;
      const avgCompletion = sChapters.length
        ? Math.round(sCompSum / sChapters.length)
        : topicAvgComp;
      const avgMastery = sTopics.length
        ? Math.max(
            avgCompletion,
            Math.round(sTopics.reduce((acc, tp) => acc + Number(tp.masteryLevel || 0), 0) / sTopics.length)
          )
        : avgCompletion;

      return {
        subjectId: sid,
        subjectName: String(s.name),
        color: String(s.color || '#0D9488'),
        totalChapters: sChapters.length,
        completedChapters: sCompletedChaps,
        totalTopics: sTopics.length,
        completedTopics: sTopics.filter((tp) => tp.status === 'completed').length,
        avgCompletion,
        avgMastery,
        remainingMinutes: sRemMins,
        actualMinutes: sTopics.reduce((acc, tp) => acc + Number(tp.actualMinutes || 0), 0),
      };
    });

    const avgTopicCompletion = totalTopics > 0
      ? Math.round(enrichedTopics.reduce((acc, t) => acc + Number(t.completionPercent || 0), 0) / totalTopics)
      : 0;
    const avgChapterCompletion = totalChapters > 0
      ? Math.round(totalChapterCompSum / totalChapters)
      : avgTopicCompletion;

    const avgMastery = bySubject.length > 0
      ? Math.round(bySubject.reduce((acc, s) => acc + s.avgMastery, 0) / bySubject.length)
      : totalTopics > 0
      ? Math.round(enrichedTopics.reduce((acc, t) => acc + Number(t.masteryLevel || 0), 0) / totalTopics)
      : 0;

    const fourteenDaysAgo = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
    const staleTopics = enrichedTopics.filter((t) => {
      if (t.status === 'not_started') return false;
      const lastRev = t.lastRevisedAt || t.lastStudiedAt;
      return !lastRev || String(lastRev).slice(0, 10) < fourteenDaysAgo;
    });

    return {
      totalChapters,
      completedChapters,
      totalTopics,
      completedTopics,
      inProgressTopics,
      needsRevisionTopics,
      remainingTopics,
      overallCompletionPercent: avgChapterCompletion,
      overallMasteryPercent: avgMastery,
      remainingEstimatedMinutes: totalRemainingMinutes,
      staleRevisionTopicCount: staleTopics.length,
      bySubject,
    };
  }

  public computeExamMetrics(examId: number) {
    const rawExam = this.examinations.find((e) => Number(e.id) === examId);
    if (!rawExam) return null;

    const topicMap = new Map(this.topics.map((t) => [Number(t.id), t]));
    const chapMap = new Map(this.chapters.map((c) => [Number(c.id), c]));
    const subjMap = new Map(this.subjects.map((s) => [Number(s.id), s]));

    const items = this.examSyllabusItems
      .filter((esi) => Number(esi.examinationId) === examId)
      .map((esi) => {
        const tid = Number(esi.topicId || 0);
        if (tid > 0) {
          const t = topicMap.get(tid);
          if (!t) return null;
          const c = chapMap.get(Number(t.chapterId));
          const s = c ? subjMap.get(Number(c.subjectId)) : undefined;
          if (!c || !s) return null;
          const chapStagePct = this.computeChapterStagePercent(c);
          const topicComp = Number(t.completionPercent ?? 0);
          const inferredTopicComp =
            topicComp > 0
              ? topicComp
              : t.status === 'completed'
              ? 100
              : t.status === 'in_progress' || t.status === 'needs_revision'
              ? Math.max(50, chapStagePct)
              : chapStagePct;
          const storedReadiness = esi.examReadinessPercent;
          const effectiveReadiness =
            storedReadiness === undefined ||
            storedReadiness === null ||
            (Number(storedReadiness) === 0 && !esi.isPrepared && inferredTopicComp > 0)
              ? inferredTopicComp
              : Number(storedReadiness);
          const isPrepared = Boolean(esi.isPrepared) || effectiveReadiness >= 100 || t.status === 'completed';

          return {
            id: Number(esi.id),
            examination_id: Number(esi.examinationId),
            subject_id: Number(s.id),
            chapter_id: Number(c.id),
            topic_id: Number(t.id),
            is_chapter_only: 0,
            exam_readiness_percent: effectiveReadiness,
            is_prepared: isPrepared ? 1 : 0,
            snapshot_topic_name: String(esi.snapshotTopicName || t.name),
            current_topic_name: String(t.name),
            global_status: String(t.status || 'not_started'),
            global_completion: inferredTopicComp,
            mastery_level: Number(t.masteryLevel ?? 0),
            estimated_minutes: Number(t.estimatedMinutes ?? 90),
            actual_minutes: Number(t.actualMinutes ?? 0),
            chapter_name: String(c.name),
            subject_name: String(s.name),
            subject_color: String(s.color || '#0D9488'),
            _sOrder: Number(s.sortOrder ?? 1),
            _cOrder: Number(c.sortOrder ?? 1),
            _tOrder: Number(t.sortOrder ?? 1),
          };
        }

        // Chapter-level mapping (topicId === 0)
        const c = chapMap.get(Number(esi.chapterId));
        const s = c ? subjMap.get(Number(c.subjectId)) : undefined;
        if (!c || !s) return null;
        const chapCompletion = this.computeChapterStagePercent(c);
        const chapStatus = chapCompletion >= 100 ? 'completed' : chapCompletion > 0 ? 'in_progress' : 'not_started';
        const baseMins = c.sizeLevel === 'small' ? 120 : c.sizeLevel === 'large' ? 300 : 210;
        const diffMul = c.difficulty === 'easy' ? 0.85 : c.difficulty === 'hard' ? 1.25 : 1;
        const estMins = Math.round(baseMins * diffMul);
        const storedReadiness = esi.examReadinessPercent;
        const effectiveReadiness =
          storedReadiness === undefined ||
          storedReadiness === null ||
          (Number(storedReadiness) === 0 && !esi.isPrepared && chapCompletion > 0)
            ? chapCompletion
            : Number(storedReadiness);
        const isPrepared = Boolean(esi.isPrepared) || effectiveReadiness >= 100 || chapCompletion >= 100;

        return {
          id: Number(esi.id),
          examination_id: Number(esi.examinationId),
          subject_id: Number(s.id),
          chapter_id: Number(c.id),
          topic_id: 0,
          is_chapter_only: 1,
          exam_readiness_percent: effectiveReadiness,
          is_prepared: isPrepared ? 1 : 0,
          snapshot_topic_name: String(esi.snapshotTopicName || c.name),
          current_topic_name: String(c.name),
          global_status: chapStatus,
          global_completion: chapCompletion,
          mastery_level: chapCompletion,
          estimated_minutes: estMins,
          actual_minutes: Math.round((estMins * chapCompletion) / 100),
          chapter_name: String(c.name),
          subject_name: String(s.name),
          subject_color: String(s.color || '#0D9488'),
          _sOrder: Number(s.sortOrder ?? 1),
          _cOrder: Number(c.sortOrder ?? 1),
          _tOrder: 0,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => a._sOrder - b._sOrder || a._cOrder - b._cOrder || a._tOrder - b._tOrder);

    const totalItems = items.length;
    const globalCompletedCount = items.filter((i) => i.global_status === 'completed' || i.global_completion >= 100).length;
    const examPreparedCount = items.filter((i) => i.is_prepared === 1).length;
    const avgExamReadiness = totalItems > 0
      ? Math.round(items.reduce((acc, i) => acc + i.exam_readiness_percent, 0) / totalItems)
      : 0;

    const remainingWorkloadMinutes = items
      .filter((i) => i.global_status !== 'completed' && i.global_completion < 100)
      .reduce((acc, i) => acc + Math.max(0, Math.round(i.estimated_minutes * (1 - i.global_completion / 100))), 0);

    const todayMs = new Date(new Date().toISOString().slice(0, 10)).getTime();
    const examMs = new Date(String(rawExam.examDate)).getTime();
    const remainingDays = Math.ceil((examMs - todayMs) / 86400000);

    const deadlineStr = String(rawExam.syllabusDeadline || rawExam.examDate);
    const deadlineDays = Math.max(1, Math.ceil((new Date(deadlineStr).getTime() - todayMs) / 86400000));
    const requiredDailyHours = Number(((remainingWorkloadMinutes / 60) / deadlineDays).toFixed(2));

    const topicIdSet = new Set(items.filter((i) => i.topic_id > 0).map((i) => i.topic_id));
    const revisionPendingCount = this.revisionItems.filter(
      (r) => r.status === 'pending' && topicIdSet.has(Number(r.topicId))
    ).length;

    const snapshotDriftCount = items.filter(
      (i) => i.snapshot_topic_name && i.snapshot_topic_name !== i.current_topic_name
    ).length;

    return {
      exam: this.mapExam(rawExam),
      totalItems,
      globalCompletedCount,
      examPreparedCount,
      avgExamReadiness,
      remainingWorkloadMinutes,
      remainingDays,
      requiredDailyHours,
      revisionPendingCount,
      snapshotDriftCount,
      items,
    };
  }

  public computeDailyMetrics(dateStr: string) {
    const tasks = this.studyTasks
      .filter((st) => String(st.taskDate) === dateStr)
      .sort((a, b) => Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1) || String(a.startTime || '').localeCompare(String(b.startTime || '')) || Number(a.id) - Number(b.id))
      .map((st) => this.mapTask(st));

    const focusSessions = this.focusSessions.filter((f) => String(f.startedAt || '').slice(0, 10) === dateStr);
    const revisionsDueCount = this.revisionItems.filter((r) => String(r.scheduledDate) <= dateStr && r.status === 'pending').length;
    const revisionsDoneToday = this.revisionItems.filter((r) => String(r.completedAt || '').slice(0, 10) === dateStr && r.status === 'completed').length;

    const usageMap = new Map<string, { category: string; total_mins: number; focus_distraction_mins: number }>();
    for (const u of this.appUsageRecords) {
      if (String(u.recordDate) !== dateStr) continue;
      const cat = String(u.category || 'Other');
      const cur = usageMap.get(cat) ?? { category: cat, total_mins: 0, focus_distraction_mins: 0 };
      cur.total_mins += Number(u.durationMinutes || 0);
      if (u.duringFocus) cur.focus_distraction_mins += Number(u.durationMinutes || 0);
      usageMap.set(cat, cur);
    }

    const plannedMinutes = tasks.reduce((acc, t) => acc + Number(t.estimated_minutes || 0), 0);
    const actualFocusSeconds = focusSessions.reduce((acc, f) => acc + Number(f.actualSeconds || 0), 0);
    const totalDistractions = focusSessions.reduce((acc, f) => acc + Number(f.distractionCount || 0), 0);
    const completedCount = tasks.filter((t) => t.status === 'completed').length;
    const partialCount = tasks.filter((t) => t.status === 'partial').length;
    const todayIso = new Date().toISOString().slice(0, 10);
    const unfinishedCount = tasks.filter(
      (t) => t.status === 'unfinished' || (String(t.task_date) < todayIso && t.status === 'pending')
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
      revisionsDueCount,
      revisionsDoneToday,
      subjectDistribution,
      usageSummary: Array.from(usageMap.values()),
      tasks,
    };
  }

  public computeRangeMetrics(startDate: string, endDate: string) {
    const subjMap = new Map(this.subjects.map((s) => [Number(s.id), String(s.name)]));
    const tasks = this.studyTasks.filter((t) => String(t.taskDate) >= startDate && String(t.taskDate) <= endDate);
    const focus = this.focusSessions.filter((f) => {
      const d = String(f.startedAt || '').slice(0, 10);
      return d >= startDate && d <= endDate;
    });
    const revisions = this.revisionItems.filter((r) => String(r.scheduledDate) >= startDate && String(r.scheduledDate) <= endDate);
    const mistakes = this.mistakeRecords.filter((m) => String(m.mistakeDate) >= startDate && String(m.mistakeDate) <= endDate);

    const plannedMinutes = tasks.reduce((a, t) => a + Number(t.estimatedMinutes || 0), 0);
    const actualFocusMinutes = Math.round(focus.reduce((a, f) => a + Number(f.actualSeconds || 0), 0) / 60);
    const completedTasks = tasks.filter((t) => t.status === 'completed').length;
    const unfinishedTasks = tasks.filter((t) => t.status === 'unfinished' || t.status === 'pending').length;

    const subjectFocusMinutes: Record<string, number> = {};
    const subjectPlannedMinutes: Record<string, number> = {};

    for (const t of tasks) {
      const s = (t.subjectId ? subjMap.get(Number(t.subjectId)) : null) || 'General';
      subjectPlannedMinutes[s] = (subjectPlannedMinutes[s] || 0) + Number(t.estimatedMinutes || 0);
    }
    for (const f of focus) {
      const s = (f.subjectId ? subjMap.get(Number(f.subjectId)) : null) || 'General';
      subjectFocusMinutes[s] = (subjectFocusMinutes[s] || 0) + Math.round(Number(f.actualSeconds || 0) / 60);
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
      totalDistractions: focus.reduce((a, f) => a + Number(f.distractionCount || 0), 0),
      revisionsTotal: revisions.length,
      revisionsCompleted: revisions.filter((r) => r.status === 'completed').length,
      mistakesLogged: mistakes.length,
      subjectPlannedMinutes,
      subjectFocusMinutes,
    };
  }

  public computeTimelineFeasibility() {
    const activeJourney = [...this.journeys]
      .sort((a, b) => (b.isActive ? 1 : 0) - (a.isActive ? 1 : 0) || Number(b.id) - Number(a.id))
      .find((j) => j.isActive);
    const phases = activeJourney
      ? this.phases
          .filter((p) => Number(p.journeyId) === Number(activeJourney.id))
          .sort((a, b) => Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1) || String(a.startDate).localeCompare(String(b.startDate)))
          .map((p) => ({
            id: Number(p.id),
            journey_id: Number(p.journeyId),
            name: String(p.name),
            start_date: String(p.startDate),
            end_date: String(p.endDate),
            sort_order: Number(p.sortOrder ?? 1),
            description: String(p.description || ''),
            is_admission: p.isAdmission ? 1 : 0,
          }))
      : [];

    const exams = [...this.examinations].sort((a, b) => String(a.examDate).localeCompare(String(b.examDate)));
    const examSummaries = exams.map((e) => {
      const m = this.computeExamMetrics(Number(e.id));
      return {
        id: Number(e.id),
        name: String(e.name),
        category: String(e.category),
        exam_date: String(e.examDate),
        syllabus_deadline: e.syllabusDeadline ?? null,
        remainingDays: m?.remainingDays ?? 0,
        totalTopics: m?.totalItems ?? 0,
        completedTopics: m?.globalCompletedCount ?? 0,
        remainingHours: Math.round(((m?.remainingWorkloadMinutes ?? 0) / 60) * 10) / 10,
        requiredDailyHours: m?.requiredDailyHours ?? 0,
        priority: String(e.priority),
      };
    });

    return {
      journey: activeJourney
        ? {
            id: Number(activeJourney.id),
            name: String(activeJourney.name),
            start_date: String(activeJourney.startDate),
            expected_end_date: String(activeJourney.expectedEndDate),
            goals: String(activeJourney.goals || ''),
            is_active: activeJourney.isActive ? 1 : 0,
          }
        : null,
      phases,
      exams: examSummaries,
      syllabus: this.computeSyllabusOverview(),
    };
  }

  public computeMotivationStats() {
    const rows = [...this.motivationEvents].sort(
      (a, b) => String(b.eventDate).localeCompare(String(a.eventDate)) || Number(b.id) - Number(a.id)
    );
    const totalXp = rows.reduce((a, r) => a + Number(r.xp || 0), 0);
    const uniqueDates = Array.from(new Set(rows.map((r) => String(r.eventDate)))).sort().reverse();

    let streak = 0;
    const today = new Date();
    for (let i = 0; i < 90; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      if (uniqueDates.includes(key)) {
        streak += 1;
      } else if (i === 0) {
        continue;
      } else {
        break;
      }
    }

    const focusCompleted = this.focusSessions.filter((f) => f.outcome === 'completed').length;
    const revisionsDone = this.revisionItems.filter((r) => r.status === 'completed').length;
    const mistakesFixed = this.mistakeRecords.filter((m) => m.isCorrected).length;
    const plansConfirmed = this.studyPlans.filter((p) => p.isConfirmed).length;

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
      recentEvents: rows.slice(0, 10).map((r) => ({
        id: Number(r.id),
        event_type: r.eventType,
        xp: r.xp,
        title: r.title,
        detail: r.detail,
        event_date: r.eventDate,
      })),
    };
  }

  public computeFocusGoalStats(referenceDate?: string) {
    const todayStr = (referenceDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const goalDoc = this.studyPlans.find((p) => p.planType === 'weekly' && p.periodKey === 'focus_goal_weekly');
    const weeklyTargetHours = clamp(Number(goalDoc?.targetHours || 15), 1, 140);
    let dailyTargetMinutes = 60;
    if (goalDoc?.notes) {
      try {
        const parsed = JSON.parse(String(goalDoc.notes));
        if (parsed && Number.isFinite(Number(parsed.dailyTargetMinutes))) {
          dailyTargetMinutes = clamp(Number(parsed.dailyTargetMinutes), 10, 600);
        }
      } catch {
        const n = Number(goalDoc.notes);
        if (Number.isFinite(n) && n >= 10) dailyTargetMinutes = clamp(n, 10, 600);
      }
    }

    const pomodoroUnitMins = Math.max(15, Number(this.settings.defaultFocusMins || 25));
    const dayTotals = new Map<string, { focusMinutes: number; sessionsCount: number; pomodoros: number }>();

    for (const fs of this.focusSessions) {
      const dateKey = String(fs.startedAt || '').slice(0, 10);
      if (!dateKey) continue;
      const secs = Math.max(0, Number(fs.actualSeconds || 0));
      if (secs < 60) continue;
      const mins = Math.round(secs / 60);
      const entry = dayTotals.get(dateKey) ?? { focusMinutes: 0, sessionsCount: 0, pomodoros: 0 };
      entry.focusMinutes += mins;
      entry.sessionsCount += 1;
      entry.pomodoros += Math.max(1, Math.round(mins / pomodoroUnitMins));
      dayTotals.set(dateKey, entry);
    }

    const baseDate = new Date(`${todayStr}T12:00:00Z`);
    const dateKeyOffset = (offsetDays: number): string => {
      const d = new Date(baseDate.getTime() - offsetDays * 86400000);
      return d.toISOString().slice(0, 10);
    };

    // Current consecutive focus streak (ending today or yesterday)
    let focusStreakDays = 0;
    for (let i = 0; i < 180; i++) {
      const key = dateKeyOffset(i);
      const entry = dayTotals.get(key);
      if (entry && entry.focusMinutes >= 5) {
        focusStreakDays += 1;
      } else if (i === 0) {
        continue;
      } else {
        break;
      }
    }

    // Longest focus streak across all recorded dates
    const sortedActiveDates = Array.from(dayTotals.entries())
      .filter(([, v]) => v.focusMinutes >= 5)
      .map(([k]) => k)
      .sort();
    let longestFocusStreak = 0;
    let run = 0;
    let prevTime = 0;
    for (const dStr of sortedActiveDates) {
      const t = new Date(`${dStr}T12:00:00Z`).getTime();
      if (prevTime && Math.round((t - prevTime) / 86400000) === 1) {
        run += 1;
      } else {
        run = 1;
      }
      if (run > longestFocusStreak) longestFocusStreak = run;
      prevTime = t;
    }

    // Rolling 7-day window ending today
    const weeklyDays: Array<{
      date: string;
      focusMinutes: number;
      sessionsCount: number;
      pomodoros: number;
      metDailyGoal: boolean;
    }> = [];
    let weeklyFocusMinutes = 0;
    let weeklyPomodoros = 0;
    let weeklySessionsCount = 0;

    for (let i = 6; i >= 0; i--) {
      const key = dateKeyOffset(i);
      const entry = dayTotals.get(key) ?? { focusMinutes: 0, sessionsCount: 0, pomodoros: 0 };
      weeklyFocusMinutes += entry.focusMinutes;
      weeklyPomodoros += entry.pomodoros;
      weeklySessionsCount += entry.sessionsCount;
      weeklyDays.push({
        date: key,
        focusMinutes: entry.focusMinutes,
        sessionsCount: entry.sessionsCount,
        pomodoros: entry.pomodoros,
        metDailyGoal: entry.focusMinutes >= dailyTargetMinutes,
      });
    }

    const todayEntry = dayTotals.get(todayStr) ?? { focusMinutes: 0, sessionsCount: 0, pomodoros: 0 };
    const weeklyTargetMinutes = weeklyTargetHours * 60;
    const weeklyProgressPercent =
      weeklyTargetMinutes > 0 ? Math.min(100, Math.round((weeklyFocusMinutes / weeklyTargetMinutes) * 100)) : 0;

    return {
      focusStreakDays,
      longestFocusStreak,
      todayFocusMinutes: todayEntry.focusMinutes,
      todayPomodoros: todayEntry.pomodoros,
      todaySessionsCount: todayEntry.sessionsCount,
      weeklyFocusMinutes,
      weeklyPomodoros,
      weeklySessionsCount,
      weeklyTargetHours,
      weeklyTargetMinutes,
      dailyTargetMinutes,
      weeklyProgressPercent,
      pomodoroUnitMins,
      weeklyDays,
    };
  }

  private resolveHierarchy(rawSubjectId: unknown, rawChapterId: unknown, rawTopicId: unknown) {
    let subjectId = rawSubjectId ? Number(rawSubjectId) : null;
    let chapterId = rawChapterId ? Number(rawChapterId) : null;
    const topicId = rawTopicId ? Number(rawTopicId) : null;

    if (topicId && !Number.isNaN(topicId)) {
      const t = this.topics.find((x) => Number(x.id) === topicId);
      if (t) {
        if (!chapterId) chapterId = Number(t.chapterId);
      }
    }
    if (chapterId && !Number.isNaN(chapterId) && !subjectId) {
      const c = this.chapters.find((x) => Number(x.id) === chapterId);
      if (c) subjectId = Number(c.subjectId);
    }
    return {
      subjectId: subjectId && !Number.isNaN(subjectId) ? subjectId : null,
      chapterId: chapterId && !Number.isNaN(chapterId) ? chapterId : null,
      topicId: topicId && !Number.isNaN(topicId) ? topicId : null,
    };
  }

  public buildAiContextForEndpoint(path: string, body: AnyDoc): { clientContext?: AnyDoc; history?: Array<{ role: string; content: string }> } {
    if (path === '/api/ai/audit') {
      const auditType = String(body.auditType || 'daily');
      const targetKey = String(body.targetKey || new Date().toISOString().slice(0, 10));
      if (auditType === 'daily') {
        return { clientContext: this.computeDailyMetrics(targetKey) };
      }
      if (auditType === 'weekly' || auditType === 'monthly') {
        const parsedRange = parsePeriodRangeKey(targetKey, auditType);
        const rawPlan =
          this.studyPlans.find((p) => p.planType === auditType && p.periodKey === targetKey) ||
          (auditType === 'monthly'
            ? this.studyPlans.find(
                (p) =>
                  p.planType === 'monthly' &&
                  String(p.periodKey || '').length === 7 &&
                  parsePeriodRangeKey(String(p.periodKey), 'monthly').startDate === parsedRange.startDate &&
                  parsePeriodRangeKey(String(p.periodKey), 'monthly').endDate === parsedRange.endDate
              )
            : undefined);
        return {
          clientContext: {
            periodPlan: rawPlan
              ? {
                  planType: rawPlan.planType,
                  periodKey: rawPlan.periodKey,
                  title: rawPlan.title,
                  targetHours: rawPlan.targetHours,
                  notes: rawPlan.notes,
                  goals: parsePeriodGoals(rawPlan.goals || []),
                }
              : null,
            range: this.computeRangeMetrics(parsedRange.startDate, parsedRange.endDate),
            upcomingExams: this.computeTimelineFeasibility().exams,
            ...(auditType === 'monthly' ? { timeline: this.computeTimelineFeasibility() } : {}),
          },
        };
      }
      return { clientContext: this.computeTimelineFeasibility() };
    }

    if (path === '/api/ai/performance') {
      const periodType = String(body.periodType || 'daily');
      const targetKey = String(body.targetKey || new Date().toISOString().slice(0, 10));
      if (periodType === 'daily') {
        return { clientContext: this.computeDailyMetrics(targetKey) };
      }
      if (periodType === 'weekly') {
        const d = new Date(targetKey);
        const end = new Date(d);
        end.setDate(end.getDate() + 6);
        return {
          clientContext: {
            range: this.computeRangeMetrics(targetKey, end.toISOString().slice(0, 10)),
            syllabus: this.computeSyllabusOverview(),
          },
        };
      }
      const start = `${targetKey}-01`;
      const dt = new Date(start);
      dt.setMonth(dt.getMonth() + 1);
      dt.setDate(0);
      return {
        clientContext: {
          range: this.computeRangeMetrics(start, dt.toISOString().slice(0, 10)),
          timeline: this.computeTimelineFeasibility(),
        },
      };
    }

    if (path === '/api/ai/chat') {
      const scopes = Array.isArray(body.selectedScopes) ? body.selectedScopes.map(String) : [];
      const convId = Number(body.conversationId);
      const today = new Date().toISOString().slice(0, 10);
      const ctx: AnyDoc = {};
      const aiSettings = this.getAiClientSettings();

      if (scopes.includes('syllabus') && aiSettings.shareSyllabus) {
        ctx.syllabusOverview = this.computeSyllabusOverview();
        const sortedSubjects = [...this.subjects].sort((a, b) => Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1));
        const topicsByChap = new Map<number, AnyDoc[]>();
        for (const t of this.topics) {
          const cid = Number(t.chapterId);
          const arr = topicsByChap.get(cid) ?? [];
          arr.push(t);
          topicsByChap.set(cid, arr);
        }

        ctx.masterSyllabus = sortedSubjects.map((s) => {
          const sid = Number(s.id);
          const chaps = this.chapters
            .filter((c) => Number(c.subjectId) === sid)
            .sort((a, b) => Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1));
          const chapItems = chaps.map((c) => {
            const pct = this.computeChapterStagePercent(c);
            const cTopics = topicsByChap.get(Number(c.id)) ?? [];
            return {
              id: Number(c.id),
              name: String(c.name),
              size: String(c.sizeLevel || 'medium'),
              difficulty: String(c.difficulty || 'medium'),
              progressPercent: pct,
              completed: pct >= 100,
              stages: {
                class: Boolean(c.progClass),
                note: Boolean(c.progNote),
                book1: Boolean(c.progBook1),
                book2: Boolean(c.progBook2),
                practice: Boolean(c.progPractice),
                revCount: Number(c.progRevCount ?? 0),
              },
              ...(cTopics.length > 0
                ? {
                    topics: cTopics.map((tp) => ({
                      id: Number(tp.id),
                      name: String(tp.name),
                      status: String(tp.status),
                      completionPercent: Number(tp.completionPercent ?? 0),
                    })),
                  }
                : {}),
            };
          });
          const subjAvg = chapItems.length
            ? Math.round(chapItems.reduce((a, ch) => a + ch.progressPercent, 0) / chapItems.length)
            : 0;
          return {
            id: sid,
            name: String(s.name),
            code: String(s.code || ''),
            totalChapters: chapItems.length,
            completedChapters: chapItems.filter((ch) => ch.completed).length,
            completionPercent: subjAvg,
            chapters: chapItems,
          };
        });

        const chapMap = new Map(this.chapters.map((c) => [Number(c.id), c]));
        const subjMap = new Map(this.subjects.map((s) => [Number(s.id), s]));
        ctx.incompleteChapters = this.chapters
          .filter((c) => this.computeChapterStagePercent(c) < 100)
          .slice(0, 60)
          .map((c) => {
            const s = subjMap.get(Number(c.subjectId));
            return {
              id: Number(c.id),
              name: String(c.name),
              subject_name: String(s?.name || ''),
              progress_percent: this.computeChapterStagePercent(c),
              size: String(c.sizeLevel || 'medium'),
              difficulty: String(c.difficulty || 'medium'),
            };
          });
        ctx.incompleteTopicsSample = this.topics
          .filter((t) => t.status !== 'completed')
          .slice(0, 30)
          .map((t) => {
            const c = chapMap.get(Number(t.chapterId));
            const s = c ? subjMap.get(Number(c.subjectId)) : undefined;
            return {
              id: t.id,
              name: t.name,
              status: t.status,
              completion_percent: t.completionPercent,
              mastery_level: t.masteryLevel,
              subject_name: s?.name || '',
              chapter_name: c?.name || '',
            };
          });
      }
      if (scopes.includes('timeline') && aiSettings.shareTimeline) {
        ctx.timeline = this.computeTimelineFeasibility();
      }
      if (scopes.includes('plans') && aiSettings.sharePlans) {
        ctx.todayPlan = this.computeDailyMetrics(today);
        ctx.unfinishedTasks = this.studyTasks
          .filter((t) => (t.status === 'unfinished' || t.status === 'pending') && String(t.taskDate) <= today)
          .sort((a, b) => String(b.taskDate).localeCompare(String(a.taskDate)))
          .slice(0, 15)
          .map((t) => ({
            id: t.id,
            task_date: t.taskDate,
            title: t.title,
            estimated_minutes: t.estimatedMinutes,
            priority: t.priority,
          }));
      }
      if (scopes.includes('revisions') && aiSettings.shareRevisions) {
        const topicMap = new Map(this.topics.map((t) => [Number(t.id), t]));
        const chapMap = new Map(this.chapters.map((c) => [Number(c.id), c]));
        const subjMap = new Map(this.subjects.map((s) => [Number(s.id), s]));
        ctx.dueRevisions = this.revisionItems
          .filter((r) => r.status === 'pending')
          .sort((a, b) => String(a.scheduledDate).localeCompare(String(b.scheduledDate)))
          .slice(0, 20)
          .map((r) => {
            const t = topicMap.get(Number(r.topicId));
            const c = t ? chapMap.get(Number(t.chapterId)) : undefined;
            const s = c ? subjMap.get(Number(c.subjectId)) : undefined;
            return {
              id: r.id,
              scheduled_date: r.scheduledDate,
              interval_days: r.intervalDays,
              topic_name: t?.name || '',
              subject_name: s?.name || '',
            };
          });
      }
      if (scopes.includes('mistakes') && aiSettings.shareMistakes) {
        const topicMap = new Map(this.topics.map((t) => [Number(t.id), t]));
        const subjMap = new Map(this.subjects.map((s) => [Number(s.id), s]));
        ctx.recentMistakes = [...this.mistakeRecords]
          .sort((a, b) => String(b.mistakeDate).localeCompare(String(a.mistakeDate)))
          .slice(0, 20)
          .map((m) => ({
            id: m.id,
            category: m.category,
            mistake_date: m.mistakeDate,
            is_corrected: m.isCorrected ? 1 : 0,
            topic_name: m.topicId ? topicMap.get(Number(m.topicId))?.name || '' : '',
            subject_name: m.subjectId ? subjMap.get(Number(m.subjectId))?.name || '' : '',
          }));
      }
      if (scopes.includes('analytics') && aiSettings.shareAnalytics) {
        const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
        ctx.last7Days = this.computeRangeMetrics(weekAgo, today);
      }

      const history = this.aiMessages
        .filter((m) => Number(m.conversationId) === convId)
        .sort((a, b) => Number(a.id) - Number(b.id))
        .slice(-8)
        .map((m) => ({ role: String(m.role), content: String(m.content) }));

      return { clientContext: ctx, history };
    }

    return {};
  }

  public async persistAiResult(path: string, requestBody: AnyDoc, responseData: AnyDoc): Promise<void> {
    if ((path === '/api/ai/audit' || path === '/api/ai/performance') && responseData?.summary) {
      const id = this.genId();
      const docData = {
        id,
        reportType: String(responseData.reportType || (path.includes('audit') ? 'audit_daily' : 'perf_daily')).slice(0, 48),
        targetKey: String(responseData.targetKey || new Date().toISOString().slice(0, 10)).slice(0, 48),
        riskLevel: String(responseData.riskLevel || 'info').slice(0, 32),
        summary: responseData.summary && typeof responseData.summary === 'object' ? responseData.summary : {},
        metrics: responseData.metrics && typeof responseData.metrics === 'object' ? responseData.metrics : {},
      };
      this.aiReports.unshift({ ...docData, createdAt: new Date().toISOString() });
      await this.putDoc('aiReports', id, docData);
    } else if (path === '/api/ai/chat' && requestBody?.conversationId) {
      const convId = Number(requestBody.conversationId);
      const userMsgId = this.genId();
      const userDoc = {
        id: userMsgId,
        conversationId: convId,
        role: 'user',
        content: String(requestBody.message || '').slice(0, 20000),
        proposedActions: [],
        tokensUsed: 0,
      };
      this.aiMessages.push({ ...userDoc, createdAt: new Date().toISOString() });
      await this.putDoc('aiMessages', userMsgId, userDoc);

      const asstId = this.genId();
      const asstDoc = {
        id: asstId,
        conversationId: convId,
        role: 'assistant',
        content: String(responseData.reply || '').slice(0, 20000),
        proposedActions: Array.isArray(responseData.proposedActions) ? responseData.proposedActions.slice(0, 20) : [],
        tokensUsed: Number(responseData.tokensUsed || 0),
      };
      this.aiMessages.push({ ...asstDoc, createdAt: new Date().toISOString() });
      await this.putDoc('aiMessages', asstId, asstDoc);

      const conv = this.aiConversations.find((c) => Number(c.id) === convId);
      if (conv) {
        conv.updatedAt = new Date().toISOString();
        await this.patchDoc('aiConversations', convId, { title: conv.title });
      }
    }
  }

  public async handleUpload(formData: FormData): Promise<{ filename: string; url: string; mimeType: string; size: number }> {
    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new Error('No file uploaded');
    }

    if (file.size > MAX_MEDIA_FILE_BYTES) {
      throw new Error(
        this.settings.language === 'bn'
          ? 'ফাইলটি ৫০০ MB সীমার বেশি — অনুগ্রহ করে ৫০০ MB-এর মধ্যে ফাইল দিন।'
          : 'File exceeds the 500 MB upload limit.'
      );
    }

    const mime = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');

    const rawBudget = formData.get('maxInlineChars');
    const maxInlineChars =
      rawBudget !== null && rawBudget !== '' && Number.isFinite(Number(rawBudget))
        ? Math.max(0, Number(rawBudget))
        : 200000;

    // Compress image attachments (including large mobile camera/screenshots) to fit within the Firestore field budget
    // so they sync across devices/browsers; fall back to IndexedDB for oversized files or PDFs.
    if (maxInlineChars >= 25000 && mime.startsWith('image/')) {
      try {
        const compressedDataUrl = await this.compressImageToDataUrl(file, maxInlineChars);
        if (compressedDataUrl && compressedDataUrl.length <= maxInlineChars) {
          return {
            filename: file.name,
            url: compressedDataUrl,
            mimeType: 'image/jpeg',
            size: file.size,
          };
        }
      } catch {
        // Fall back to IndexedDB below
      }
    }

    const idbUri = await saveFileToLocalStore(file, file.name, mime);
    return {
      filename: file.name,
      url: idbUri,
      mimeType: mime,
      size: file.size,
    };
  }

  private async compressImageToDataUrl(file: File, targetMaxChars = 340000): Promise<string> {
    const budget = Math.max(20000, Math.min(380000, targetMaxChars));
    const steps: Array<[number, number]> = [
      [1400, 0.82],
      [1150, 0.72],
      [960, 0.64],
      [800, 0.54],
      [640, 0.45],
      [520, 0.36],
      [420, 0.28],
    ];

    const encodeBitmap = (source: ImageBitmap | HTMLImageElement, srcW: number, srcH: number): string => {
      for (const [maxDim, quality] of steps) {
        const scale = Math.min(1, maxDim / Math.max(1, srcW, srcH));
        const w = Math.max(1, Math.round(srcW * scale));
        const h = Math.max(1, Math.round(srcH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) break;
        ctx.drawImage(source, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        if (dataUrl.length <= budget) {
          return dataUrl;
        }
      }
      return '';
    };

    try {
      const bitmap = await createImageBitmap(file);
      try {
        const out = encodeBitmap(bitmap, bitmap.width, bitmap.height);
        if (out) return out;
      } finally {
        bitmap.close();
      }
    } catch {
      // Fallback to HTMLImageElement below
    }

    try {
      const objUrl = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image load failed'));
          el.src = objUrl;
        });
        const out = encodeBitmap(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
        if (out) return out;
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    } catch {
      // Fallback to raw DataURL if very small
    }

    if (file.size <= 250 * 1024) {
      const raw = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Image compression failed'));
        reader.readAsDataURL(file);
      });
      if (raw.length <= budget) return raw;
    }

    return '';
  }

  private dataUrlToBlob(dataUrl: string, fallbackMime = 'image/jpeg'): Blob {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) {
      return new Blob([dataUrl], { type: fallbackMime });
    }
    const header = dataUrl.slice(5, commaIdx);
    const mimeMatch = header.match(/^([^;]+)/);
    const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
    const isBase64 = header.includes(';base64');
    const body = dataUrl.slice(commaIdx + 1);
    if (!isBase64) {
      return new Blob([decodeURIComponent(body)], { type: mime });
    }
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  private async ensureMediaFitsFirestore(raw: string, maxChars = 360000): Promise<string> {
    if (!raw || raw.length <= maxChars) return raw;
    if (raw.startsWith('data:')) {
      const blob = this.dataUrlToBlob(raw);
      return saveFileToLocalStore(blob, 'attachment', blob.type);
    }
    const items = parseMediaAttachments(raw);
    if (items.length === 0) return raw;

    const dataIndices = items
      .map((item, idx) => ({ idx, len: item.url.length, isData: item.url.startsWith('data:') }))
      .filter((x) => x.isData)
      .sort((a, b) => b.len - a.len);

    for (const entry of dataIndices) {
      const item = items[entry.idx];
      const blob = this.dataUrlToBlob(item.url, item.mimeType || 'image/jpeg');
      const idbUri = await saveFileToLocalStore(blob, item.name, item.mimeType || blob.type);
      items[entry.idx] = { ...item, url: idbUri };
      const nextSerialized = serializeMediaAttachments(items);
      if (nextSerialized.length <= maxChars) {
        return nextSerialized;
      }
    }
    return serializeMediaAttachments(items);
  }

  // Main Local API Router
  public async routeApiRequest(urlStr: string, init?: RequestInit): Promise<{ status: number; body: AnyDoc }> {
    await this.init();
    const u = new URL(urlStr, 'https://studyos.local');
    const pathname = u.pathname.replace(/^\/api/, '');
    const method = (init?.method || 'GET').toUpperCase();
    const parseBody = (): AnyDoc => {
      if (!init?.body || typeof init.body !== 'string') return {};
      try {
        return JSON.parse(init.body) as AnyDoc;
      } catch {
        return {};
      }
    };

    // 1. Settings & Notifications
    if (pathname === '/settings' && method === 'GET') {
      return {
        status: 200,
        body: {
          settings: this.getSettingsDto(),
          notifications: this.notificationPrefs.map((p) => this.mapNotifPref(p)),
        },
      };
    }

    if (pathname === '/settings' && method === 'PUT') {
      const b = parseBody();
      const cur = this.settings;
      const modelRaw = String(b.ai_model ?? cur.aiModel);
      const nextModel = (ALLOWED_AI_MODELS as readonly string[]).includes(modelRaw) ? modelRaw : cur.aiModel;

      const nextAllowed =
        b.allowed_apps_json !== undefined
          ? parseJsonArr<string>(b.allowed_apps_json, cur.allowedApps)
          : Array.isArray(b.allowed_apps)
          ? b.allowed_apps.map(String)
          : cur.allowedApps;
      const nextBlocked =
        b.blocked_apps_json !== undefined
          ? parseJsonArr<string>(b.blocked_apps_json, cur.blockedApps)
          : Array.isArray(b.blocked_apps)
          ? b.blocked_apps.map(String)
          : cur.blockedApps;
      const nextIntervals =
        b.default_revision_intervals_json !== undefined
          ? parseJsonArr<number>(b.default_revision_intervals_json, cur.defaultRevisionIntervals).map(Number)
          : Array.isArray(b.default_revision_intervals)
          ? b.default_revision_intervals.map(Number)
          : cur.defaultRevisionIntervals;

      const patch: AnyDoc = {
        language: b.language === 'en' ? 'en' : b.language === 'bn' ? 'bn' : cur.language,
        theme: b.theme === 'light' || b.theme === 'dark' || b.theme === 'system' ? b.theme : cur.theme,
        dateFormat: String(b.date_format ?? cur.dateFormat).slice(0, 24),
        timeFormat: b.time_format === '24h' ? '24h' : b.time_format === '12h' ? '12h' : cur.timeFormat,
        defaultFocusMins: clamp(Number(b.default_focus_mins ?? cur.defaultFocusMins), 5, 300),
        defaultBreakMins: clamp(Number(b.default_break_mins ?? cur.defaultBreakMins), 1, 60),
        longBreakMins: clamp(Number(b.long_break_mins ?? cur.longBreakMins), 5, 120),
        focusEnforcementLevel: clamp(Number(b.focus_enforcement_level ?? cur.focusEnforcementLevel), 1, 3),
        allowedApps: nextAllowed.slice(0, 40).map((x: unknown) => String(x).slice(0, 120)),
        blockedApps: nextBlocked.slice(0, 60).map((x: unknown) => String(x).slice(0, 120)),
        defaultRevisionIntervals: nextIntervals.slice(0, 10).map((x: unknown) => Number(x) || 3),
        nightlyPlanReminderTime: String(b.nightly_plan_reminder_time ?? cur.nightlyPlanReminderTime).slice(0, 10),
        aiModel: nextModel,
        aiDailyLimit: clamp(Number(b.ai_daily_limit ?? cur.aiDailyLimit), 1, 500),
        aiShareSyllabus: b.ai_share_syllabus !== undefined ? Boolean(Number(b.ai_share_syllabus)) : cur.aiShareSyllabus,
        aiShareTimeline: b.ai_share_timeline !== undefined ? Boolean(Number(b.ai_share_timeline)) : cur.aiShareTimeline,
        aiSharePlans: b.ai_share_plans !== undefined ? Boolean(Number(b.ai_share_plans)) : cur.aiSharePlans,
        aiShareRevisions: b.ai_share_revisions !== undefined ? Boolean(Number(b.ai_share_revisions)) : cur.aiShareRevisions,
        aiShareMistakes: b.ai_share_mistakes !== undefined ? Boolean(Number(b.ai_share_mistakes)) : cur.aiShareMistakes,
        aiShareAnalytics: b.ai_share_analytics !== undefined ? Boolean(Number(b.ai_share_analytics)) : cur.aiShareAnalytics,
        wellbeingBreaksEnabled:
          b.wellbeing_breaks_enabled !== undefined ? Boolean(Number(b.wellbeing_breaks_enabled)) : cur.wellbeingBreaksEnabled,
        wellbeingIntervalMins: Number(b.wellbeing_interval_mins ?? cur.wellbeingIntervalMins),
        strictFocusLock: b.strict_focus_lock !== undefined ? Boolean(Number(b.strict_focus_lock)) : cur.strictFocusLock,
        unlockDuringBreaks:
          b.unlock_during_breaks !== undefined ? Boolean(Number(b.unlock_during_breaks)) : cur.unlockDuringBreaks,
        notificationSoundEnabled:
          b.notification_sound_enabled !== undefined ? Boolean(Number(b.notification_sound_enabled)) : cur.notificationSoundEnabled,
      };
      this.settings = { ...cur, ...patch };
      await this.patchDoc('settings', 1, patch);
      return { status: 200, body: { settings: this.getSettingsDto() } };
    }

    if (pathname === '/notifications' && method === 'PUT') {
      const b = parseBody();
      const items = Array.isArray(b.notifications) ? b.notifications : [];
      for (const item of items) {
        const id = Number(item.id);
        const existing = this.notificationPrefs.find((p) => Number(p.id) === id);
        if (!existing) continue;
        const patch = {
          enabled: Boolean(Number(item.enabled)),
          customTime: String(item.custom_time || '21:30').slice(0, 10),
          priority: String(item.priority || 'normal').slice(0, 16),
          quietStart: String(item.quiet_start || '23:30').slice(0, 10),
          quietEnd: String(item.quiet_end || '06:00').slice(0, 10),
          frequency: String(item.frequency || 'daily').slice(0, 24),
        };
        Object.assign(existing, patch);
        await this.patchDoc('notificationPrefs', id, patch);
      }
      return { status: 200, body: { notifications: this.notificationPrefs.map((p) => this.mapNotifPref(p)) } };
    }

    if (pathname === '/notifications/feed' && method === 'GET') {
      const sorted = [...this.notifications].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 40);
      const unreadCount = this.notifications.filter((n) => !n.isRead).length;
      return { status: 200, body: { notifications: sorted.map((n) => this.mapNotification(n)), unreadCount } };
    }

    if (pathname === '/notifications/evaluate' && method === 'POST') {
      const b = parseBody();
      const now = new Date();
      const today = String(b.localDate || now.toISOString().slice(0, 10)).slice(0, 10);
      const hhmm = String(b.localTime || now.toTimeString().slice(0, 5)).slice(0, 5);
      const isBn = this.settings.language === 'bn';
      const prefMap = new Map(this.notificationPrefs.map((p) => [String(p.category), p]));
      const dedupSet = new Set(this.notifications.map((n) => n.dedupKey).filter(Boolean));
      const newlyCreated: AnyDoc[] = [];

      const tryQueue = async (category: string, title: string, body: string, actionTab: string, dedupKey: string) => {
        if (dedupSet.has(dedupKey)) return;
        const pref = prefMap.get(category);
        if (pref && !pref.enabled) return;
        if (pref && isInsideQuietHours(hhmm, String(pref.quietStart || '23:30'), String(pref.quietEnd || '06:00'))) return;
        const id = this.genId();
        const docData = {
          id,
          category: category.slice(0, 48),
          title: title.slice(0, 200),
          body: body.slice(0, 1000),
          actionTab: actionTab.slice(0, 32),
          dedupKey: dedupKey.slice(0, 128),
          isRead: false,
        };
        dedupSet.add(dedupKey);
        const withTs = { ...docData, createdAt: new Date().toISOString() };
        this.notifications.unshift(withTs);
        newlyCreated.push(this.mapNotification(withTs));
        await this.putDoc('notifications', id, docData);
      };

      const dueRev = this.revisionItems.filter((r) => r.status === 'pending' && r.scheduledDate === today).length;
      const overRev = this.revisionItems.filter((r) => r.status === 'pending' && String(r.scheduledDate) < today).length;
      if (dueRev + overRev > 0) {
        await tryQueue(
          'revision_due',
          isBn ? 'আজকের রিভিশন অপেক্ষমাণ' : 'Revisions Due Today',
          isBn
            ? `আজ ${dueRev}টি এবং বকেয়া ${overRev}টি রিভিশন রয়েছে। এখনই ঝালাই করুন।`
            : `You have ${dueRev} due and ${overRev} overdue revision items.`,
          'revision',
          `rev-due-${today}`
        );
      }

      for (const tk of this.studyTasks) {
        if (tk.taskDate === today && (tk.status === 'pending' || tk.status === 'in_progress')) {
          if (tk.startTime && String(tk.startTime) <= hhmm) {
            await tryQueue(
              'upcoming_task',
              isBn ? `পড়ার সময় হয়েছে: ${tk.title}` : `Study Task Due: ${tk.title}`,
              isBn ? `নির্ধারিত সময় (${tk.startTime}) — ফোকাস মোড শুরু করতে পারেন।` : `Scheduled at ${tk.startTime} — tap to start Focus Mode.`,
              'planner',
              `task-${tk.id}-${today}`
            );
          }
        }
      }

      for (const ex of this.examinations) {
        if (ex.status !== 'completed' && String(ex.examDate) >= today) {
          const daysLeft = Math.round((new Date(String(ex.examDate)).getTime() - new Date(today).getTime()) / 86400000);
          if (daysLeft <= 7 && daysLeft >= 0) {
            await tryQueue(
              'exam_deadline',
              isBn ? `পরীক্ষার কাউন্টডাউন: ${ex.name}` : `Exam Approaching: ${ex.name}`,
              isBn ? `${ex.name} পরীক্ষার আর মাত্র ${daysLeft} দিন বাকি (${ex.examDate})।` : `${ex.name} is in ${daysLeft} day(s) (${ex.examDate}).`,
              'academics',
              `exam-${ex.id}-${today}`
            );
          }
        }
      }

      const nightlyPref = prefMap.get('nightly_plan');
      const nightlyTime = String(nightlyPref?.customTime || this.settings.nightlyPlanReminderTime || '21:30');
      if (hhmm >= nightlyTime) {
        await tryQueue(
          'nightly_plan',
          isBn ? 'আগামীকালের প্ল্যানিং রিমাইন্ডার' : 'Nightly Planning Reminder',
          isBn ? 'আজকের কাজ রিভিউ করে আগামীকালের রুটিন সেট করুন।' : 'Review unfinished tasks and finalize tomorrow’s plan.',
          'planner',
          `nightly-${today}`
        );
      }

      const sorted = [...this.notifications].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 40);
      const unreadCount = this.notifications.filter((n) => !n.isRead).length;
      return { status: 200, body: { newlyCreated, notifications: sorted.map((n) => this.mapNotification(n)), unreadCount } };
    }

    if (pathname === '/notifications/custom' && method === 'POST') {
      const b = parseBody();
      const category = String(b.category || 'focus_session').slice(0, 48);
      if (!b.bypassQuiet) {
        const pref = this.notificationPrefs.find((p) => p.category === category);
        if (pref && !pref.enabled) return { status: 200, body: { created: null, skipped: 'category_disabled' } };
        const hhmm = String(b.localTime || new Date().toTimeString().slice(0, 5)).slice(0, 5);
        if (pref && isInsideQuietHours(hhmm, String(pref.quietStart || '23:30'), String(pref.quietEnd || '06:00'))) {
          return { status: 200, body: { created: null, skipped: 'quiet_hours' } };
        }
      }
      const id = this.genId();
      const docData = {
        id,
        category,
        title: String(b.title || 'Study OS Reminder').slice(0, 200),
        body: String(b.body || '').slice(0, 1000),
        actionTab: String(b.actionTab || 'home').slice(0, 32),
        dedupKey: null,
        isRead: false,
      };
      const withTs = { ...docData, createdAt: new Date().toISOString() };
      this.notifications.unshift(withTs);
      await this.putDoc('notifications', id, docData);
      const unreadCount = this.notifications.filter((n) => !n.isRead).length;
      return { status: 200, body: { created: this.mapNotification(withTs), unreadCount } };
    }

    if (pathname === '/notifications/read-all' && method === 'PUT') {
      for (const n of this.notifications) {
        if (!n.isRead) {
          n.isRead = true;
          await this.patchDoc('notifications', n.id, { isRead: true });
        }
      }
      return { status: 200, body: { ok: true, unreadCount: 0 } };
    }

    const notifReadMatch = pathname.match(/^\/notifications\/(\d+)\/read$/);
    if (notifReadMatch && method === 'PUT') {
      const id = Number(notifReadMatch[1]);
      const n = this.notifications.find((x) => Number(x.id) === id);
      if (n) {
        n.isRead = true;
        await this.patchDoc('notifications', id, { isRead: true });
      }
      return { status: 200, body: { ok: true, unreadCount: this.notifications.filter((x) => !x.isRead).length } };
    }

    const notifDelMatch = pathname.match(/^\/notifications\/(\d+)$/);
    if (notifDelMatch && method === 'DELETE') {
      const id = Number(notifDelMatch[1]);
      this.notifications = this.notifications.filter((x) => Number(x.id) !== id);
      await this.removeDoc('notifications', id);
      return { status: 200, body: { ok: true, unreadCount: this.notifications.filter((x) => !x.isRead).length } };
    }

    // 2. Onboarding HSC Starter Seed
    if (pathname === '/onboarding/seed-hsc' && method === 'POST') {
      if (this.subjects.length > 0) {
        return { status: 400, body: { error: 'Master Syllabus already contains subjects. Clear data first or add items manually.' } };
      }
      const res = await this.seedHscStarterTemplate();
      return { status: 200, body: { ok: true, ...res } };
    }

    // 3. Home Dashboard
    if (pathname === '/home' && method === 'GET') {
      const today = String(u.searchParams.get('date') || new Date().toISOString().slice(0, 10));
      const daily = this.computeDailyMetrics(today);
      const syllabus = this.computeSyllabusOverview();
      const motivation = this.computeMotivationStats();

      const topicMap = new Map(this.topics.map((t) => [Number(t.id), t]));
      const chapMap = new Map(this.chapters.map((c) => [Number(c.id), c]));
      const subjMap = new Map(this.subjects.map((s) => [Number(s.id), s]));

      const revisionsDue = this.revisionItems
        .filter((r) => r.status === 'pending' && String(r.scheduledDate) <= today)
        .sort((a, b) => String(a.scheduledDate).localeCompare(String(b.scheduledDate)))
        .slice(0, 5)
        .map((r) => {
          const t = topicMap.get(Number(r.topicId));
          const c = t ? chapMap.get(Number(t.chapterId)) : undefined;
          const s = c ? subjMap.get(Number(c.subjectId)) : undefined;
          return {
            id: Number(r.id),
            topic_id: Number(r.topicId),
            topic_name: String(t?.name || ''),
            subject_name: String(s?.name || ''),
            subject_color: String(s?.color || '#0D9488'),
            scheduled_date: String(r.scheduledDate),
          };
        });

      const upcomingExams = this.examinations
        .filter((e) => String(e.examDate) >= today)
        .sort((a, b) => String(a.examDate).localeCompare(String(b.examDate)))
        .slice(0, 3)
        .map((e) => {
          const m = this.computeExamMetrics(Number(e.id));
          return {
            ...this.mapExam(e),
            remainingDays: m?.remainingDays ?? 0,
            totalTopics: m?.totalItems ?? 0,
            completedTopics: m?.globalCompletedCount ?? 0,
            readinessPercent: m?.avgExamReadiness ?? 0,
          };
        });

      const latestReport = [...this.aiReports].sort((a, b) => Number(b.id) - Number(a.id))[0];
      const unfinishedDebtCount = this.studyTasks.filter(
        (t) =>
          (t.status === 'unfinished' && t.isDebt) ||
          ((t.status === 'pending' || t.status === 'in_progress') && String(t.taskDate) < today)
      ).length;
      const focusGoal = this.computeFocusGoalStats(today);

      return {
        status: 200,
        body: {
          today,
          daily,
          syllabus,
          revisionsDue,
          upcomingExams,
          motivation,
          focusGoal,
          unfinishedDebtCount,
          latestReport: latestReport
            ? {
                id: Number(latestReport.id),
                reportType: latestReport.reportType,
                riskLevel: latestReport.riskLevel,
                createdAt: tsToIso(latestReport.createdAt),
                summary: latestReport.summary || {},
              }
            : null,
        },
      };
    }

    // 4. Master Syllabus
    if (pathname === '/syllabus' && method === 'GET') {
      const examMap = new Map(this.examinations.map((e) => [Number(e.id), String(e.name)]));
      const examsByTopic = new Map<number, Array<{ exam_id: number; exam_name: string }>>();
      for (const esi of this.examSyllabusItems) {
        const ename = examMap.get(Number(esi.examinationId));
        if (!ename) continue;
        const list = examsByTopic.get(Number(esi.topicId)) ?? [];
        list.push({ exam_id: Number(esi.examinationId), exam_name: ename });
        examsByTopic.set(Number(esi.topicId), list);
      }

      const subtopicsByTopic = new Map<number, AnyDoc[]>();
      for (const st of [...this.subtopics].sort((a, b) => Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1) || Number(a.id) - Number(b.id))) {
        const list = subtopicsByTopic.get(Number(st.topicId)) ?? [];
        list.push({ id: Number(st.id), topic_id: Number(st.topicId), name: String(st.name), is_completed: st.isCompleted ? 1 : 0, sort_order: Number(st.sortOrder ?? 1) });
        subtopicsByTopic.set(Number(st.topicId), list);
      }

      const topicsByChapter = new Map<number, AnyDoc[]>();
      for (const t of [...this.topics].sort((a, b) => Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1) || Number(a.id) - Number(b.id))) {
        const tid = Number(t.id);
        const list = topicsByChapter.get(Number(t.chapterId)) ?? [];
        list.push({
          ...this.mapTopic(t),
          subtopics: subtopicsByTopic.get(tid) ?? [],
          examinations: examsByTopic.get(tid) ?? [],
        });
        topicsByChapter.set(Number(t.chapterId), list);
      }

      const chaptersBySubject = new Map<number, AnyDoc[]>();
      for (const c of [...this.chapters].sort((a, b) => Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1) || Number(a.id) - Number(b.id))) {
        const list = chaptersBySubject.get(Number(c.subjectId)) ?? [];
        list.push({
          ...this.mapChapter(c),
          topics: topicsByChapter.get(Number(c.id)) ?? [],
        });
        chaptersBySubject.set(Number(c.subjectId), list);
      }

      const tree = [...this.subjects]
        .sort((a, b) => Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1) || Number(a.id) - Number(b.id))
        .map((s) => ({
          ...this.mapSubject(s),
          chapters: chaptersBySubject.get(Number(s.id)) ?? [],
        }));

      return { status: 200, body: { tree, overview: this.computeSyllabusOverview() } };
    }

    if (pathname === '/subjects' && method === 'POST') {
      const b = parseBody();
      const name = String(b.name || '').trim();
      if (!name) return { status: 400, body: { error: 'Subject name is required' } };
      const maxOrder = this.subjects.reduce((m, s) => Math.max(m, Number(s.sortOrder || 0)), 0);
      const id = this.genId();
      const docData = {
        id,
        name: name.slice(0, 180),
        code: String(b.code || '').trim().slice(0, 24),
        color: String(b.color || '#0D9488').slice(0, 24),
        sortOrder: maxOrder + 1,
        description: String(b.description || '').slice(0, 2000),
      };
      this.subjects.push(docData);
      await this.putDoc('subjects', id, docData);
      return { status: 200, body: { id } };
    }

    const subjMatch = pathname.match(/^\/subjects\/(\d+)$/);
    if (subjMatch && method === 'PUT') {
      const id = Number(subjMatch[1]);
      const cur = this.subjects.find((s) => Number(s.id) === id);
      if (!cur) return { status: 404, body: { error: 'Subject not found' } };
      const b = parseBody();
      const patch = {
        name: String(b.name ?? cur.name).slice(0, 180),
        code: String(b.code ?? cur.code).slice(0, 24),
        color: String(b.color ?? cur.color).slice(0, 24),
        sortOrder: Number(b.sort_order ?? cur.sortOrder),
        description: String(b.description ?? cur.description).slice(0, 2000),
      };
      Object.assign(cur, patch);
      await this.patchDoc('subjects', id, patch);
      return { status: 200, body: { ok: true } };
    }

    if (subjMatch && method === 'DELETE') {
      const id = Number(subjMatch[1]);
      const target = this.subjects.find((s) => Number(s.id) === id);
      if (!target) return { status: 404, body: { error: 'Subject not found' } };
      const chaps = this.chapters.filter((c) => Number(c.subjectId) === id);
      const chapIds = new Set(chaps.map((c) => Number(c.id)));
      const tops = this.topics.filter((t) => chapIds.has(Number(t.chapterId)));
      const topicIds = new Set(tops.map((t) => Number(t.id)));
      const subtops = this.subtopics.filter((st) => topicIds.has(Number(st.topicId)));
      const exItems = this.examSyllabusItems.filter((e) => topicIds.has(Number(e.topicId)) || Number(e.subjectId) === id);
      await this.moveToTrash({
        itemType: 'subject',
        sourceCollection: 'subjects',
        originalDoc: target,
        title: String(target.name),
        subtitle: `${target.code ? `${target.code} · ` : ''}${chaps.length} chapters · ${tops.length} topics`,
        relatedItems: [
          ...chaps.map((c) => ({ collection: 'chapters', id: Number(c.id), data: c })),
          ...tops.map((t) => ({ collection: 'topics', id: Number(t.id), data: t })),
          ...subtops.map((st) => ({ collection: 'subtopics', id: Number(st.id), data: st })),
          ...exItems.map((e) => ({ collection: 'examSyllabusItems', id: Number(e.id), data: e })),
        ],
      });
      await Promise.all([
        ...subtops.map((st) => this.removeDoc('subtopics', st.id)),
        ...exItems.map((e) => this.removeDoc('examSyllabusItems', e.id)),
        ...tops.map((t) => this.removeDoc('topics', t.id)),
        ...chaps.map((c) => this.removeDoc('chapters', c.id)),
        this.removeDoc('subjects', id),
      ]);
      this.subtopics = this.subtopics.filter((st) => !topicIds.has(Number(st.topicId)));
      this.examSyllabusItems = this.examSyllabusItems.filter((e) => !topicIds.has(Number(e.topicId)) && Number(e.subjectId) !== id);
      this.topics = this.topics.filter((t) => !chapIds.has(Number(t.chapterId)));
      this.chapters = this.chapters.filter((c) => Number(c.subjectId) !== id);
      this.subjects = this.subjects.filter((s) => Number(s.id) !== id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    if (pathname === '/chapters' && method === 'POST') {
      const b = parseBody();
      if (!b.subject_id || !b.name) return { status: 400, body: { error: 'subject_id and name required' } };
      const sid = Number(b.subject_id);
      const maxOrder = this.chapters.filter((c) => Number(c.subjectId) === sid).reduce((m, c) => Math.max(m, Number(c.sortOrder || 0)), 0);
      const id = this.genId();
      const sizeStr = String(b.size_level || 'medium').toLowerCase();
      const diffStr = String(b.difficulty || 'medium').toLowerCase();
      const docData = {
        id,
        subjectId: sid,
        name: String(b.name).trim().slice(0, 220),
        sortOrder: maxOrder + 1,
        description: String(b.description || '').slice(0, 2000),
        sizeLevel: sizeStr === 'small' || sizeStr === 'large' ? sizeStr : 'medium',
        difficulty: diffStr === 'easy' || diffStr === 'hard' ? diffStr : 'medium',
        progClass: false,
        progNote: false,
        progBook1: false,
        progBook2: false,
        progPractice: false,
        progRevCount: 0,
      };
      this.chapters.push(docData);
      await this.putDoc('chapters', id, docData);
      return { status: 200, body: { id } };
    }

    const chapProgMatch = pathname.match(/^\/chapters\/(\d+)\/progression$/);
    if (chapProgMatch && method === 'PUT') {
      const id = Number(chapProgMatch[1]);
      const cur = this.chapters.find((c) => Number(c.id) === id);
      if (!cur) return { status: 404, body: { error: 'Chapter not found' } };
      const b = parseBody();
      const prevPct = this.computeChapterStagePercent(cur);
      const patch = {
        progClass: b.prog_class !== undefined ? Boolean(b.prog_class) : Boolean(cur.progClass),
        progNote: b.prog_note !== undefined ? Boolean(b.prog_note) : Boolean(cur.progNote),
        progBook1: b.prog_book_1 !== undefined ? Boolean(b.prog_book_1) : Boolean(cur.progBook1),
        progBook2: b.prog_book_2 !== undefined ? Boolean(b.prog_book_2) : Boolean(cur.progBook2),
        progPractice: b.prog_practice !== undefined ? Boolean(b.prog_practice) : Boolean(cur.progPractice),
        progRevCount:
          b.prog_rev_count !== undefined
            ? clamp(Number(b.prog_rev_count), 0, 10)
            : Number(cur.progRevCount ?? 0),
      };
      Object.assign(cur, patch);
      await this.patchDoc('chapters', id, patch);

      const nextPct = this.computeChapterStagePercent(cur);
      for (const esi of this.examSyllabusItems) {
        if (Number(esi.chapterId) === id && Number(esi.topicId || 0) === 0) {
          const curReadiness = Number(esi.examReadinessPercent ?? 0);
          if (curReadiness === 0 || curReadiness === prevPct) {
            const esiPatch = { examReadinessPercent: nextPct, isPrepared: nextPct >= 100 };
            Object.assign(esi, esiPatch);
            await this.patchDoc('examSyllabusItems', esi.id, esiPatch);
          }
        }
      }
      return { status: 200, body: { ok: true, chapter: this.mapChapter(cur) } };
    }

    const chapMatch = pathname.match(/^\/chapters\/(\d+)$/);
    if (chapMatch && method === 'PUT') {
      const id = Number(chapMatch[1]);
      const cur = this.chapters.find((c) => Number(c.id) === id);
      if (!cur) return { status: 404, body: { error: 'Chapter not found' } };
      const b = parseBody();
      const sizeStr = String(b.size_level ?? cur.sizeLevel).toLowerCase();
      const diffStr = String(b.difficulty ?? cur.difficulty).toLowerCase();
      const patch = {
        name: String(b.name ?? cur.name).slice(0, 220),
        sortOrder: Number(b.sort_order ?? cur.sortOrder),
        description: String(b.description ?? cur.description).slice(0, 2000),
        sizeLevel: sizeStr === 'small' || sizeStr === 'large' ? sizeStr : 'medium',
        difficulty: diffStr === 'easy' || diffStr === 'hard' ? diffStr : 'medium',
      };
      Object.assign(cur, patch);
      await this.patchDoc('chapters', id, patch);
      return { status: 200, body: { ok: true } };
    }

    if (chapMatch && method === 'DELETE') {
      const id = Number(chapMatch[1]);
      const target = this.chapters.find((c) => Number(c.id) === id);
      if (!target) return { status: 404, body: { error: 'Chapter not found' } };
      const subj = this.subjects.find((s) => Number(s.id) === Number(target.subjectId));
      const tops = this.topics.filter((t) => Number(t.chapterId) === id);
      const topicIds = new Set(tops.map((t) => Number(t.id)));
      const subtops = this.subtopics.filter((st) => topicIds.has(Number(st.topicId)));
      const exItems = this.examSyllabusItems.filter((e) => topicIds.has(Number(e.topicId)) || Number(e.chapterId) === id);
      await this.moveToTrash({
        itemType: 'chapter',
        sourceCollection: 'chapters',
        originalDoc: target,
        title: String(target.name),
        subtitle: [subj?.name, `${tops.length} topics`].filter(Boolean).join(' · '),
        relatedItems: [
          ...tops.map((t) => ({ collection: 'topics', id: Number(t.id), data: t })),
          ...subtops.map((st) => ({ collection: 'subtopics', id: Number(st.id), data: st })),
          ...exItems.map((e) => ({ collection: 'examSyllabusItems', id: Number(e.id), data: e })),
        ],
      });
      await Promise.all([
        ...subtops.map((st) => this.removeDoc('subtopics', st.id)),
        ...exItems.map((e) => this.removeDoc('examSyllabusItems', e.id)),
        ...tops.map((t) => this.removeDoc('topics', t.id)),
        this.removeDoc('chapters', id),
      ]);
      this.subtopics = this.subtopics.filter((st) => !topicIds.has(Number(st.topicId)));
      this.examSyllabusItems = this.examSyllabusItems.filter((e) => !topicIds.has(Number(e.topicId)) && Number(e.chapterId) !== id);
      this.topics = this.topics.filter((t) => Number(t.chapterId) !== id);
      this.chapters = this.chapters.filter((c) => Number(c.id) !== id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    if (pathname === '/topics' && method === 'POST') {
      const b = parseBody();
      if (!b.chapter_id || !b.name) return { status: 400, body: { error: 'chapter_id and name required' } };
      const cid = Number(b.chapter_id);
      const maxOrder = this.topics.filter((t) => Number(t.chapterId) === cid).reduce((m, t) => Math.max(m, Number(t.sortOrder || 0)), 0);
      const id = this.genId();
      const docData = {
        id,
        chapterId: cid,
        name: String(b.name).trim().slice(0, 240),
        description: String(b.description || '').slice(0, 4000),
        estimatedMinutes: Number(b.estimated_minutes || 90),
        actualMinutes: 0,
        difficulty: String(b.difficulty || 'medium').slice(0, 16),
        importance: String(b.importance || 'high').slice(0, 16),
        status: ['not_started', 'in_progress', 'completed', 'needs_revision'].includes(String(b.status))
          ? String(b.status)
          : 'not_started',
        completionPercent: clamp(Number(b.completion_percent || 0), 0, 100),
        masteryLevel: clamp(Number(b.mastery_level || 0), 0, 100),
        lastStudiedAt: null,
        lastRevisedAt: null,
        notes: String(b.notes || '').slice(0, 8000),
        sortOrder: maxOrder + 1,
      };
      this.topics.push(docData);
      await this.putDoc('topics', id, docData);
      return { status: 200, body: { id } };
    }

    const topicMatch = pathname.match(/^\/topics\/(\d+)$/);
    if (topicMatch && method === 'PUT') {
      const id = Number(topicMatch[1]);
      const cur = this.topics.find((t) => Number(t.id) === id);
      if (!cur) return { status: 404, body: { error: 'Topic not found' } };
      const b = parseBody();
      const prevComp = Number(cur.completionPercent ?? 0);
      const nextStatus = String(b.status ?? cur.status);
      let nextComp = b.completion_percent !== undefined ? clamp(Number(b.completion_percent), 0, 100) : prevComp;
      if (b.status === 'completed' && b.completion_percent === undefined) nextComp = 100;
      if (b.status === 'not_started' && b.completion_percent === undefined) nextComp = 0;
      if ((b.status === 'in_progress' || b.status === 'needs_revision') && b.completion_percent === undefined && nextComp === 0) {
        nextComp = 50;
      }

      const nowDate = new Date().toISOString().slice(0, 10);
      const studiedAt = nextStatus === 'completed' || nextStatus === 'in_progress' ? nowDate : cur.lastStudiedAt;
      const oldStatus = cur.status;
      const oldName = cur.name;

      const patch = {
        name: String(b.name ?? cur.name).slice(0, 240),
        description: String(b.description ?? cur.description).slice(0, 4000),
        estimatedMinutes: Number(b.estimated_minutes ?? cur.estimatedMinutes),
        actualMinutes: Number(b.actual_minutes ?? cur.actualMinutes),
        difficulty: String(b.difficulty ?? cur.difficulty).slice(0, 16),
        importance: String(b.importance ?? cur.importance).slice(0, 16),
        status: ['not_started', 'in_progress', 'completed', 'needs_revision'].includes(nextStatus) ? nextStatus : cur.status,
        completionPercent: nextComp,
        masteryLevel: clamp(Number(b.mastery_level ?? cur.masteryLevel), 0, 100),
        lastStudiedAt: b.last_studied_at !== undefined ? b.last_studied_at : studiedAt,
        lastRevisedAt: cur.lastRevisedAt ?? null,
        notes: String(b.notes ?? cur.notes).slice(0, 8000),
        sortOrder: Number(b.sort_order ?? cur.sortOrder),
      };
      Object.assign(cur, patch);
      await this.patchDoc('topics', id, patch);

      for (const esi of this.examSyllabusItems) {
        if (Number(esi.topicId) === id) {
          const curReadiness = Number(esi.examReadinessPercent ?? 0);
          if (curReadiness === 0 || curReadiness === prevComp) {
            const esiPatch = { examReadinessPercent: nextComp, isPrepared: nextStatus === 'completed' || nextComp >= 100 };
            Object.assign(esi, esiPatch);
            await this.patchDoc('examSyllabusItems', esi.id, esiPatch);
          }
        }
      }

      if (b.name && b.name !== oldName) {
        const linkedExamIds = new Set(this.examSyllabusItems.filter((e) => Number(e.topicId) === id).map((e) => Number(e.examinationId)));
        for (const ex of this.examinations) {
          if (linkedExamIds.has(Number(ex.id)) && ex.syllabusSnapshotAt) {
            ex.needsSyncReview = true;
            await this.patchDoc('examinations', ex.id, { needsSyncReview: true });
          }
        }
      }
      if (nextStatus === 'completed' && oldStatus !== 'completed') {
        await this.awardMotivation('topic_completed', 20, `Completed topic: ${patch.name}`);
      }
      return { status: 200, body: { ok: true } };
    }

    if (topicMatch && method === 'DELETE') {
      const id = Number(topicMatch[1]);
      const target = this.topics.find((t) => Number(t.id) === id);
      if (!target) return { status: 404, body: { error: 'Topic not found' } };
      const chap = this.chapters.find((c) => Number(c.id) === Number(target.chapterId));
      const subj = chap ? this.subjects.find((s) => Number(s.id) === Number(chap.subjectId)) : undefined;
      const subtops = this.subtopics.filter((st) => Number(st.topicId) === id);
      const exItems = this.examSyllabusItems.filter((e) => Number(e.topicId) === id);
      await this.moveToTrash({
        itemType: 'topic',
        sourceCollection: 'topics',
        originalDoc: target,
        title: String(target.name),
        subtitle: [subj?.name, chap?.name].filter(Boolean).join(' › '),
        relatedItems: [
          ...subtops.map((st) => ({ collection: 'subtopics', id: Number(st.id), data: st })),
          ...exItems.map((e) => ({ collection: 'examSyllabusItems', id: Number(e.id), data: e })),
        ],
      });
      await Promise.all([
        ...subtops.map((st) => this.removeDoc('subtopics', st.id)),
        ...exItems.map((e) => this.removeDoc('examSyllabusItems', e.id)),
        this.removeDoc('topics', id),
      ]);
      this.subtopics = this.subtopics.filter((st) => Number(st.topicId) !== id);
      this.examSyllabusItems = this.examSyllabusItems.filter((e) => Number(e.topicId) !== id);
      this.topics = this.topics.filter((t) => Number(t.id) !== id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    if (pathname === '/syllabus/bulk-import' && method === 'POST') {
      const b = parseBody();
      const subjects = Array.isArray(b.subjects) ? b.subjects : [];
      if (subjects.length === 0) return { status: 400, body: { error: 'No subjects provided' } };
      const updateExistingMeta = Boolean(b.updateExistingMeta);
      const palette = ['#0D9488', '#2563EB', '#7C3AED', '#D97706', '#16A34A', '#DC2626'];
      let addedSubjects = 0;
      let addedChapters = 0;
      let addedTopics = 0;

      for (const s of subjects) {
        if (!s?.name) continue;
        const sName = String(s.name).trim();
        let subj = this.subjects.find((x) => String(x.name).toLowerCase() === sName.toLowerCase());
        if (!subj) {
          const maxS = this.subjects.reduce((m, x) => Math.max(m, Number(x.sortOrder || 0)), 0);
          const sid = this.genId();
          subj = {
            id: sid,
            name: sName.slice(0, 180),
            code: String(s.code || '').slice(0, 16),
            color: palette[maxS % palette.length],
            sortOrder: maxS + 1,
            description: '',
          };
          this.subjects.push(subj);
          await this.putDoc('subjects', sid, subj);
          addedSubjects += 1;
        }

        const chapters = Array.isArray(s.chapters) ? s.chapters : [];
        for (const c of chapters) {
          if (!c?.name) continue;
          const cName = String(c.name).trim();
          const szRaw = String(c.size_level ?? c.sizeLevel ?? 'medium').toLowerCase();
          const dfRaw = String(c.difficulty ?? 'medium').toLowerCase();
          const sz = szRaw === 'small' || szRaw === 'large' ? szRaw : 'medium';
          const df = dfRaw === 'easy' || dfRaw === 'hard' ? dfRaw : 'medium';

          let chap = this.chapters.find((x) => Number(x.subjectId) === Number(subj!.id) && String(x.name).toLowerCase() === cName.toLowerCase());
          if (!chap) {
            const maxC = this.chapters.filter((x) => Number(x.subjectId) === Number(subj!.id)).reduce((m, x) => Math.max(m, Number(x.sortOrder || 0)), 0);
            const cid = this.genId();
            chap = {
              id: cid,
              subjectId: Number(subj.id),
              name: cName.slice(0, 220),
              sortOrder: maxC + 1,
              description: '',
              sizeLevel: sz,
              difficulty: df,
              progClass: false,
              progNote: false,
              progBook1: false,
              progBook2: false,
              progPractice: false,
              progRevCount: 0,
            };
            this.chapters.push(chap);
            await this.putDoc('chapters', cid, chap);
            addedChapters += 1;
          } else if (updateExistingMeta && (chap.sizeLevel !== sz || chap.difficulty !== df)) {
            chap.sizeLevel = sz;
            chap.difficulty = df;
            await this.patchDoc('chapters', chap.id, { sizeLevel: sz, difficulty: df });
          }

          const topics = Array.isArray(c.topics) ? c.topics : [];
          for (const t of topics) {
            if (!t?.name) continue;
            const tName = String(t.name).trim();
            if (!tName) continue;
            const existingTopic = this.topics.find(
              (x) => Number(x.chapterId) === Number(chap!.id) && String(x.name).toLowerCase() === tName.toLowerCase()
            );
            if (existingTopic) continue;
            const maxT = this.topics.filter((x) => Number(x.chapterId) === Number(chap!.id)).reduce((m, x) => Math.max(m, Number(x.sortOrder || 0)), 0);
            const tid = this.genId();
            const tDoc = {
              id: tid,
              chapterId: Number(chap.id),
              name: tName.slice(0, 240),
              description: '',
              estimatedMinutes: Number(t.estimatedMinutes || t.estimated_minutes || 90),
              actualMinutes: 0,
              difficulty: String(t.difficulty || 'medium').slice(0, 16),
              importance: String(t.importance || 'high').slice(0, 16),
              status: 'not_started',
              completionPercent: 0,
              masteryLevel: 0,
              lastStudiedAt: null,
              lastRevisedAt: null,
              notes: '',
              sortOrder: maxT + 1,
            };
            this.topics.push(tDoc);
            await this.putDoc('topics', tid, tDoc);
            addedTopics += 1;
          }
        }
      }
      return { status: 200, body: { ok: true, addedSubjects, addedChapters, addedTopics } };
    }

    // 5. Timeline & Examinations
    if (pathname === '/timeline' && method === 'GET') {
      const journeys = [...this.journeys]
        .sort((a, b) => (b.isActive ? 1 : 0) - (a.isActive ? 1 : 0) || Number(b.id) - Number(a.id))
        .map((j) => ({
          id: Number(j.id),
          name: String(j.name),
          start_date: String(j.startDate),
          expected_end_date: String(j.expectedEndDate),
          goals: String(j.goals || ''),
          is_active: j.isActive ? 1 : 0,
        }));
      const phases = [...this.phases]
        .sort((a, b) => Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1) || String(a.startDate).localeCompare(String(b.startDate)))
        .map((p) => ({
          id: Number(p.id),
          journey_id: Number(p.journeyId),
          name: String(p.name),
          start_date: String(p.startDate),
          end_date: String(p.endDate),
          sort_order: Number(p.sortOrder ?? 1),
          description: String(p.description || ''),
          is_admission: p.isAdmission ? 1 : 0,
        }));
      const detailedExams = [...this.examinations]
        .sort((a, b) => String(a.examDate).localeCompare(String(b.examDate)))
        .map((e) => this.computeExamMetrics(Number(e.id)))
        .filter(Boolean);
      return { status: 200, body: { journeys, phases, exams: detailedExams } };
    }

    if (pathname === '/journeys' && method === 'POST') {
      const b = parseBody();
      if (!b.name || !b.start_date || !b.expected_end_date) return { status: 400, body: { error: 'Name and dates required' } };
      for (const j of this.journeys) {
        if (j.isActive) {
          j.isActive = false;
          await this.patchDoc('journeys', j.id, { isActive: false });
        }
      }
      const id = this.genId();
      const docData = {
        id,
        name: String(b.name).slice(0, 220),
        startDate: String(b.start_date).slice(0, 24),
        expectedEndDate: String(b.expected_end_date).slice(0, 24),
        goals: String(b.goals || '').slice(0, 4000),
        isActive: true,
      };
      this.journeys.push(docData);
      await this.putDoc('journeys', id, docData);
      return { status: 200, body: { id } };
    }

    if (pathname === '/phases' && method === 'POST') {
      const b = parseBody();
      if (!b.journey_id || !b.name || !b.start_date || !b.end_date) return { status: 400, body: { error: 'Missing required phase fields' } };
      const jid = Number(b.journey_id);
      const maxO = this.phases.filter((p) => Number(p.journeyId) === jid).reduce((m, p) => Math.max(m, Number(p.sortOrder || 0)), 0);
      const id = this.genId();
      const docData = {
        id,
        journeyId: jid,
        name: String(b.name).slice(0, 220),
        startDate: String(b.start_date).slice(0, 24),
        endDate: String(b.end_date).slice(0, 24),
        sortOrder: maxO + 1,
        description: String(b.description || '').slice(0, 2000),
        isAdmission: Boolean(b.is_admission),
      };
      this.phases.push(docData);
      await this.putDoc('phases', id, docData);
      return { status: 200, body: { id } };
    }

    const phaseMatch = pathname.match(/^\/phases\/(\d+)$/);
    if (phaseMatch && method === 'PUT') {
      const id = Number(phaseMatch[1]);
      const cur = this.phases.find((p) => Number(p.id) === id);
      if (!cur) return { status: 404, body: { error: 'Phase not found' } };
      const b = parseBody();
      const patch = {
        name: String(b.name ?? cur.name).slice(0, 220),
        startDate: String(b.start_date ?? cur.startDate).slice(0, 24),
        endDate: String(b.end_date ?? cur.endDate).slice(0, 24),
        description: String(b.description ?? cur.description).slice(0, 2000),
        isAdmission: b.is_admission !== undefined ? Boolean(b.is_admission) : Boolean(cur.isAdmission),
      };
      Object.assign(cur, patch);
      await this.patchDoc('phases', id, patch);
      return { status: 200, body: { ok: true } };
    }

    if (phaseMatch && method === 'DELETE') {
      const id = Number(phaseMatch[1]);
      const target = this.phases.find((p) => Number(p.id) === id);
      if (!target) return { status: 404, body: { error: 'Phase not found' } };
      await this.moveToTrash({
        itemType: 'phase',
        sourceCollection: 'phases',
        originalDoc: target,
        title: String(target.name),
        subtitle: `${target.startDate} → ${target.endDate}`,
      });
      this.phases = this.phases.filter((p) => Number(p.id) !== id);
      await this.removeDoc('phases', id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    if (pathname === '/examinations' && method === 'POST') {
      const b = parseBody();
      if (!b.name || !b.exam_date) return { status: 400, body: { error: 'Exam name and exam_date required' } };
      const id = this.genId();
      const docData = {
        id,
        phaseId: b.phase_id ? Number(b.phase_id) : null,
        name: String(b.name).slice(0, 220),
        category: String(b.category || 'Internal').slice(0, 64),
        examDate: String(b.exam_date).slice(0, 24),
        examEndDate: b.exam_end_date ? String(b.exam_end_date).slice(0, 24) : null,
        prepStartDate: b.prep_start_date ? String(b.prep_start_date).slice(0, 24) : null,
        syllabusDeadline: b.syllabus_deadline ? String(b.syllabus_deadline).slice(0, 24) : null,
        revisionDeadline: b.revision_deadline ? String(b.revision_deadline).slice(0, 24) : null,
        priority: String(b.priority || 'high').slice(0, 24),
        status: String(b.status || 'upcoming').slice(0, 24),
        notes: String(b.notes || '').slice(0, 4000),
        isFrozen: false,
        syllabusSnapshotAt: null,
        needsSyncReview: false,
      };
      this.examinations.push(docData);
      await this.putDoc('examinations', id, docData);
      return { status: 200, body: { id } };
    }

    const examSylMatch = pathname.match(/^\/examinations\/(\d+)\/syllabus$/);
    if (examSylMatch && method === 'PUT') {
      const examId = Number(examSylMatch[1]);
      const exam = this.examinations.find((e) => Number(e.id) === examId);
      if (!exam) return { status: 404, body: { error: 'Exam not found' } };
      const b = parseBody();
      if (exam.isFrozen && !b.forceUnfreeze) {
        return { status: 400, body: { error: 'Examination syllabus is frozen. Unfreeze first to modify scope.' } };
      }
      const selectAll = Boolean(b.selectAll);
      const topicIds: number[] = selectAll
        ? this.topics.map((t) => Number(t.id))
        : Array.isArray(b.topicIds)
        ? Array.from(new Set(b.topicIds.map(Number).filter((n) => n > 0)))
        : [];
      const chapterIds: number[] = selectAll
        ? this.chapters.map((c) => Number(c.id))
        : Array.isArray(b.chapterIds)
        ? Array.from(new Set(b.chapterIds.map(Number).filter((n) => n > 0)))
        : [];

      const prevItems = this.examSyllabusItems.filter((e) => Number(e.examinationId) === examId);
      const prevTopicMap = new Map(prevItems.filter((i) => Number(i.topicId) > 0).map((i) => [Number(i.topicId), i]));
      const prevChapMap = new Map(prevItems.filter((i) => Number(i.topicId) === 0).map((i) => [Number(i.chapterId), i]));

      await Promise.all(prevItems.map((i) => this.removeDoc('examSyllabusItems', i.id)));
      this.examSyllabusItems = this.examSyllabusItems.filter((e) => Number(e.examinationId) !== examId);

      const topicMap = new Map(this.topics.map((t) => [Number(t.id), t]));
      const chapMap = new Map(this.chapters.map((c) => [Number(c.id), c]));
      const chaptersWithMappedTopics = new Set<number>();

      for (const tid of topicIds) {
        const t = topicMap.get(tid);
        if (!t) continue;
        const c = chapMap.get(Number(t.chapterId));
        if (!c) continue;
        chaptersWithMappedTopics.add(Number(c.id));
        const prev = prevTopicMap.get(tid);
        const livePct =
          Number(t.completionPercent ?? 0) > 0
            ? Number(t.completionPercent)
            : t.status === 'completed'
            ? 100
            : t.status === 'in_progress'
            ? 50
            : 0;
        const initReadiness = prev ? Number(prev.examReadinessPercent ?? livePct) : livePct;
        const initPrepared = prev ? Boolean(prev.isPrepared) : livePct >= 100;
        const itemId = this.genId();
        const itemDoc = {
          id: itemId,
          examinationId: examId,
          subjectId: Number(c.subjectId),
          chapterId: Number(c.id),
          topicId: tid,
          examReadinessPercent: initReadiness,
          isPrepared: initPrepared,
          snapshotTopicName: String(t.name).slice(0, 240),
        };
        this.examSyllabusItems.push(itemDoc);
        await this.putDoc('examSyllabusItems', itemId, itemDoc);
      }

      for (const cid of chapterIds) {
        if (chaptersWithMappedTopics.has(cid)) continue;
        const c = chapMap.get(cid);
        if (!c) continue;
        const prev = prevChapMap.get(cid);
        const liveChapPct = this.computeChapterStagePercent(c);
        const initReadiness =
          prev && Number(prev.examReadinessPercent ?? 0) > 0 ? Number(prev.examReadinessPercent) : liveChapPct;
        const initPrepared = prev ? Boolean(prev.isPrepared || initReadiness >= 100) : liveChapPct >= 100;
        const itemId = this.genId();
        const itemDoc = {
          id: itemId,
          examinationId: examId,
          subjectId: Number(c.subjectId),
          chapterId: cid,
          topicId: 0,
          examReadinessPercent: initReadiness,
          isPrepared: initPrepared,
          snapshotTopicName: String(c.name).slice(0, 240),
        };
        this.examSyllabusItems.push(itemDoc);
        await this.putDoc('examSyllabusItems', itemId, itemDoc);
      }

      const snapAt = new Date().toISOString();
      exam.syllabusSnapshotAt = snapAt;
      exam.needsSyncReview = false;
      await this.patchDoc('examinations', examId, { syllabusSnapshotAt: snapAt, needsSyncReview: false });
      return { status: 200, body: this.computeExamMetrics(examId) || {} };
    }

    const examItemMatch = pathname.match(/^\/examinations\/(\d+)\/items\/(\d+)$/);
    if (examItemMatch && method === 'PUT') {
      const itemId = Number(examItemMatch[2]);
      const cur = this.examSyllabusItems.find((i) => Number(i.id) === itemId);
      if (!cur) return { status: 404, body: { error: 'Exam syllabus item not found' } };
      const b = parseBody();
      const nextReadiness =
        b.exam_readiness_percent !== undefined
          ? clamp(Number(b.exam_readiness_percent), 0, 100)
          : Number(cur.examReadinessPercent);
      const patch = {
        examReadinessPercent: nextReadiness,
        isPrepared:
          b.is_prepared !== undefined ? Boolean(b.is_prepared) : nextReadiness >= 100,
      };
      Object.assign(cur, patch);
      await this.patchDoc('examSyllabusItems', itemId, patch);
      return { status: 200, body: { ok: true } };
    }

    const examMatch = pathname.match(/^\/examinations\/(\d+)$/);
    if (examMatch && method === 'PUT') {
      const id = Number(examMatch[1]);
      const cur = this.examinations.find((e) => Number(e.id) === id);
      if (!cur) return { status: 404, body: { error: 'Exam not found' } };
      const b = parseBody();
      const patch = {
        phaseId: b.phase_id !== undefined ? (b.phase_id ? Number(b.phase_id) : null) : cur.phaseId,
        name: String(b.name ?? cur.name).slice(0, 220),
        category: String(b.category ?? cur.category).slice(0, 64),
        examDate: String(b.exam_date ?? cur.examDate).slice(0, 24),
        examEndDate: b.exam_end_date !== undefined ? b.exam_end_date : cur.examEndDate,
        prepStartDate: b.prep_start_date !== undefined ? b.prep_start_date : cur.prepStartDate,
        syllabusDeadline: b.syllabus_deadline !== undefined ? b.syllabus_deadline : cur.syllabusDeadline,
        revisionDeadline: b.revision_deadline !== undefined ? b.revision_deadline : cur.revisionDeadline,
        priority: String(b.priority ?? cur.priority).slice(0, 24),
        status: String(b.status ?? cur.status).slice(0, 24),
        notes: String(b.notes ?? cur.notes).slice(0, 4000),
        isFrozen: b.is_frozen !== undefined ? Boolean(Number(b.is_frozen)) : Boolean(cur.isFrozen),
        needsSyncReview: b.needs_sync_review !== undefined ? Boolean(Number(b.needs_sync_review)) : Boolean(cur.needsSyncReview),
      };
      Object.assign(cur, patch);
      await this.patchDoc('examinations', id, patch);
      return { status: 200, body: { ok: true } };
    }

    if (examMatch && method === 'DELETE') {
      const id = Number(examMatch[1]);
      const target = this.examinations.find((e) => Number(e.id) === id);
      if (!target) return { status: 404, body: { error: 'Exam not found' } };
      const exItems = this.examSyllabusItems.filter((i) => Number(i.examinationId) === id);
      await this.moveToTrash({
        itemType: 'examination',
        sourceCollection: 'examinations',
        originalDoc: target,
        title: String(target.name),
        subtitle: [target.category, target.examDate].filter(Boolean).join(' · '),
        relatedItems: exItems.map((i) => ({ collection: 'examSyllabusItems', id: Number(i.id), data: i })),
      });
      await Promise.all([
        ...exItems.map((i) => this.removeDoc('examSyllabusItems', i.id)),
        this.removeDoc('examinations', id),
      ]);
      this.examSyllabusItems = this.examSyllabusItems.filter((i) => Number(i.examinationId) !== id);
      this.examinations = this.examinations.filter((e) => Number(e.id) !== id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    // 6. Custom Target Plans
    if (pathname === '/custom-plans' && method === 'GET') {
      const plans = [...this.customTargetPlans]
        .sort((a, b) => String(a.targetDate).localeCompare(String(b.targetDate)))
        .map((p) => ({
          id: Number(p.id),
          name: String(p.name),
          target_date: String(p.targetDate),
          duration_label: String(p.durationLabel || ''),
          selected_chapter_ids_json: JSON.stringify(Array.isArray(p.selectedChapterIds) ? p.selectedChapterIds : []),
          notes: String(p.notes || ''),
          created_at: tsToIso(p.createdAt),
        }));
      return { status: 200, body: { plans } };
    }

    if (pathname === '/custom-plans' && method === 'POST') {
      const b = parseBody();
      const name = String(b.name || '').trim();
      const targetDate = String(b.target_date || '').trim();
      if (!name || !targetDate) return { status: 400, body: { error: 'name and target_date are required' } };
      const chapterIds = Array.isArray(b.selected_chapter_ids)
        ? Array.from(new Set(b.selected_chapter_ids.map(Number).filter((n: number) => Number.isFinite(n) && n > 0))).slice(0, 300)
        : [];
      const id = this.genId();
      const docData = {
        id,
        name: name.slice(0, 220),
        targetDate: targetDate.slice(0, 24),
        durationLabel: String(b.duration_label || '').trim().slice(0, 100),
        selectedChapterIds: chapterIds,
        notes: String(b.notes || '').trim().slice(0, 4000),
      };
      this.customTargetPlans.push({ ...docData, createdAt: new Date().toISOString() });
      await this.putDoc('customTargetPlans', id, docData);
      return { status: 200, body: { id, plan: docData } };
    }

    const cpMatch = pathname.match(/^\/custom-plans\/(\d+)$/);
    if (cpMatch && method === 'PUT') {
      const id = Number(cpMatch[1]);
      const cur = this.customTargetPlans.find((p) => Number(p.id) === id);
      if (!cur) return { status: 404, body: { error: 'Custom plan not found' } };
      const b = parseBody();
      const chapterIds = Array.isArray(b.selected_chapter_ids)
        ? Array.from(new Set(b.selected_chapter_ids.map(Number).filter((n: number) => Number.isFinite(n) && n > 0))).slice(0, 300)
        : cur.selectedChapterIds;
      const patch = {
        name: b.name !== undefined ? String(b.name).trim().slice(0, 220) : cur.name,
        targetDate: b.target_date !== undefined ? String(b.target_date).trim().slice(0, 24) : cur.targetDate,
        durationLabel: b.duration_label !== undefined ? String(b.duration_label).trim().slice(0, 100) : cur.durationLabel,
        selectedChapterIds: chapterIds,
        notes: b.notes !== undefined ? String(b.notes).trim().slice(0, 4000) : cur.notes,
      };
      Object.assign(cur, patch);
      await this.patchDoc('customTargetPlans', id, patch);
      return { status: 200, body: { ok: true, plan: cur } };
    }

    if (cpMatch && method === 'DELETE') {
      const id = Number(cpMatch[1]);
      const target = this.customTargetPlans.find((p) => Number(p.id) === id);
      if (!target) return { status: 404, body: { error: 'Custom plan not found' } };
      await this.moveToTrash({
        itemType: 'customTargetPlan',
        sourceCollection: 'customTargetPlans',
        originalDoc: target,
        title: String(target.name),
        subtitle: [target.durationLabel, target.targetDate].filter(Boolean).join(' · '),
      });
      this.customTargetPlans = this.customTargetPlans.filter((p) => Number(p.id) !== id);
      await this.removeDoc('customTargetPlans', id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    // 7. Plans & Study Tasks
    if (pathname === '/plans' && method === 'GET') {
      const planType = String(u.searchParams.get('type') || 'daily');
      const periodKey = String(u.searchParams.get('periodKey') || new Date().toISOString().slice(0, 10));
      const parsedRange = parsePeriodRangeKey(periodKey, planType === 'monthly' ? 'monthly' : 'weekly');
      const rawPlan =
        this.studyPlans.find((p) => p.planType === planType && p.periodKey === periodKey) ||
        (planType === 'monthly'
          ? this.studyPlans.find(
              (p) =>
                p.planType === 'monthly' &&
                String(p.periodKey || '').length === 7 &&
                parsePeriodRangeKey(String(p.periodKey), 'monthly').startDate === parsedRange.startDate &&
                parsePeriodRangeKey(String(p.periodKey), 'monthly').endDate === parsedRange.endDate
            )
          : undefined);
      const versions = rawPlan && Array.isArray(rawPlan.versions)
        ? [...rawPlan.versions].sort((a, b) => Number(b.versionNumber) - Number(a.versionNumber)).map((v, idx) => ({
            id: idx + 1,
            plan_id: Number(rawPlan.id),
            version_number: Number(v.versionNumber),
            change_reason: String(v.changeReason || ''),
            created_at: String(v.createdAt || ''),
          }))
        : [];
      const plan = rawPlan
        ? {
            id: Number(rawPlan.id),
            plan_type: rawPlan.planType,
            period_key: rawPlan.periodKey,
            title: rawPlan.title,
            goals_json: JSON.stringify(rawPlan.goals || []),
            target_hours: rawPlan.targetHours,
            notes: rawPlan.notes,
            is_confirmed: rawPlan.isConfirmed ? 1 : 0,
            current_version: rawPlan.currentVersion,
          }
        : null;

      let tasks: AnyDoc[] = [];
      let dailyMetrics = null;
      if (planType === 'daily') {
        dailyMetrics = this.computeDailyMetrics(periodKey);
        tasks = dailyMetrics.tasks;
      } else if (planType === 'weekly' || planType === 'monthly') {
        tasks = this.studyTasks
          .filter((t) => String(t.taskDate) >= parsedRange.startDate && String(t.taskDate) <= parsedRange.endDate)
          .sort((a, b) => String(a.taskDate).localeCompare(String(b.taskDate)) || Number(a.sortOrder ?? 1) - Number(b.sortOrder ?? 1))
          .map((t) => this.mapTask(t));
      }

      const savedPlans =
        planType === 'weekly' || planType === 'monthly'
          ? this.studyPlans
              .filter((p) => p.planType === planType && p.periodKey !== 'focus_goal_weekly')
              .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || Number(b.id) - Number(a.id))
              .map((p) => ({
                id: Number(p.id),
                plan_type: p.planType,
                period_key: String(p.periodKey || ''),
                title: String(p.title || ''),
                goals_json: JSON.stringify(p.goals || []),
                target_hours: Number(p.targetHours || 0),
                notes: String(p.notes || ''),
                is_confirmed: p.isConfirmed ? 1 : 0,
                current_version: Number(p.currentVersion || 1),
                updated_at: String(p.updatedAt || ''),
              }))
          : [];

      return { status: 200, body: { plan, versions, tasks, dailyMetrics, savedPlans } };
    }

    const planDelMatch = pathname.match(/^\/plans\/(\d+)$/);
    if (planDelMatch && method === 'DELETE') {
      const id = Number(planDelMatch[1]);
      const target = this.studyPlans.find((p) => Number(p.id) === id);
      if (!target) return { status: 404, body: { error: 'Plan not found' } };
      await this.moveToTrash({
        itemType: 'studyPlan',
        sourceCollection: 'studyPlans',
        originalDoc: target,
        title: String(target.title || target.periodKey || `Plan #${id}`),
        subtitle: [target.planType, target.periodKey].filter(Boolean).join(' · '),
      });
      this.studyPlans = this.studyPlans.filter((p) => Number(p.id) !== id);
      await this.removeDoc('studyPlans', id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    if (pathname === '/plans/save' && method === 'POST') {
      const b = parseBody();
      const planType = b.plan_type === 'weekly' || b.plan_type === 'monthly' ? b.plan_type : 'daily';
      const periodKey = String(b.period_key || '').slice(0, 32);
      if (!periodKey) return { status: 400, body: { error: 'period_key is required' } };
      const goals = Array.isArray(b.goals) ? b.goals.map((g) => String(g).slice(0, 300)).slice(0, 40) : [];
      const existing = this.studyPlans.find((p) => p.planType === planType && p.periodKey === periodKey);
      const snapshotEntry = {
        versionNumber: existing ? Number(existing.currentVersion) + 1 : 1,
        changeReason: String(b.change_reason || 'User saved plan').slice(0, 200),
        createdAt: new Date().toISOString(),
      };

      let planId: number;
      if (existing) {
        planId = Number(existing.id);
        const nextVersions = [...(Array.isArray(existing.versions) ? existing.versions : []), snapshotEntry].slice(-25);
        const patch = {
          title: String(b.title || '').slice(0, 240),
          goals,
          targetHours: Number(b.target_hours || 0),
          notes: String(b.notes || '').slice(0, 6000),
          isConfirmed: Boolean(b.is_confirmed),
          currentVersion: snapshotEntry.versionNumber,
          versions: nextVersions,
        };
        Object.assign(existing, patch);
        await this.patchDoc('studyPlans', planId, patch);
      } else {
        planId = this.genId();
        const docData = {
          id: planId,
          planType,
          periodKey,
          title: String(b.title || '').slice(0, 240),
          goals,
          targetHours: Number(b.target_hours || 0),
          notes: String(b.notes || '').slice(0, 6000),
          isConfirmed: Boolean(b.is_confirmed),
          currentVersion: 1,
          versions: [snapshotEntry],
        };
        this.studyPlans.push(docData);
        await this.putDoc('studyPlans', planId, docData);
      }

      if (b.is_confirmed) {
        await this.awardMotivation('plan_confirmed', 15, `Confirmed ${planType} plan (${periodKey})`);
      }
      return { status: 200, body: { planId, version: snapshotEntry.versionNumber } };
    }

    if (pathname === '/tasks' && method === 'POST') {
      const b = parseBody();
      if (!b.title || !b.task_date) return { status: 400, body: { error: 'title and task_date required' } };
      const id = this.genId();
      const h = this.resolveHierarchy(b.subject_id, b.chapter_id, b.topic_id);
      const docData = {
        id,
        planId: b.plan_id ? Number(b.plan_id) : null,
        taskDate: String(b.task_date).slice(0, 24),
        timeBlock: String(b.time_block || 'morning').slice(0, 24),
        title: String(b.title).trim().slice(0, 280),
        subjectId: h.subjectId,
        chapterId: h.chapterId,
        topicId: h.topicId,
        examinationId: b.examination_id ? Number(b.examination_id) : null,
        startTime: String(b.start_time || '').slice(0, 16),
        endTime: String(b.end_time || '').slice(0, 16),
        estimatedMinutes: Number(b.estimated_minutes || 60),
        actualMinutes: 0,
        priority: String(b.priority || 'medium').slice(0, 24),
        taskType: String(b.task_type || 'study').slice(0, 24),
        status: String(b.status || 'pending').slice(0, 24),
        subtasks: Array.isArray(b.subtasks) ? b.subtasks.slice(0, 30) : [],
        notes: String(b.notes || '').slice(0, 4000),
        unfinishedReason: '',
        isDebt: false,
        sortOrder: this.studyTasks.length + 1,
      };
      this.studyTasks.push(docData);
      await this.putDoc('studyTasks', id, docData);
      return { status: 200, body: { id } };
    }

    const taskMatch = pathname.match(/^\/tasks\/(\d+)$/);
    if (taskMatch && method === 'PUT') {
      const id = Number(taskMatch[1]);
      const cur = this.studyTasks.find((t) => Number(t.id) === id);
      if (!cur) return { status: 404, body: { error: 'Task not found' } };
      const b = parseBody();
      const oldStatus = cur.status;
      const nextStatus = String(b.status ?? cur.status).slice(0, 24);
      const patch = {
        taskDate: String(b.task_date ?? cur.taskDate).slice(0, 24),
        timeBlock: String(b.time_block ?? cur.timeBlock).slice(0, 24),
        title: String(b.title ?? cur.title).slice(0, 280),
        subjectId: b.subject_id !== undefined ? (b.subject_id ? Number(b.subject_id) : null) : cur.subjectId,
        chapterId: b.chapter_id !== undefined ? (b.chapter_id ? Number(b.chapter_id) : null) : cur.chapterId,
        topicId: b.topic_id !== undefined ? (b.topic_id ? Number(b.topic_id) : null) : cur.topicId,
        examinationId: b.examination_id !== undefined ? (b.examination_id ? Number(b.examination_id) : null) : cur.examinationId,
        startTime: String(b.start_time ?? cur.startTime).slice(0, 16),
        endTime: String(b.end_time ?? cur.endTime).slice(0, 16),
        estimatedMinutes: Number(b.estimated_minutes ?? cur.estimatedMinutes),
        actualMinutes: Number(b.actual_minutes ?? cur.actualMinutes),
        priority: String(b.priority ?? cur.priority).slice(0, 24),
        taskType: String(b.task_type ?? cur.taskType).slice(0, 24),
        status: nextStatus,
        subtasks: Array.isArray(b.subtasks) ? b.subtasks.slice(0, 30) : cur.subtasks,
        notes: String(b.notes ?? cur.notes).slice(0, 4000),
        unfinishedReason: String(b.unfinished_reason ?? cur.unfinishedReason).slice(0, 1000),
        isDebt: nextStatus === 'unfinished' ? true : b.is_debt !== undefined ? Boolean(b.is_debt) : Boolean(cur.isDebt),
        sortOrder: Number(b.sort_order ?? cur.sortOrder),
      };
      Object.assign(cur, patch);
      await this.patchDoc('studyTasks', id, patch);
      if (nextStatus === 'completed' && oldStatus !== 'completed') {
        await this.awardMotivation('task_completed', 15, `Completed task: ${patch.title}`);
      }
      return { status: 200, body: { ok: true } };
    }

    if (taskMatch && method === 'DELETE') {
      const id = Number(taskMatch[1]);
      const target = this.studyTasks.find((t) => Number(t.id) === id);
      if (!target) return { status: 404, body: { error: 'Task not found' } };
      const subj = this.subjects.find((s) => Number(s.id) === Number(target.subjectId));
      await this.moveToTrash({
        itemType: 'studyTask',
        sourceCollection: 'studyTasks',
        originalDoc: target,
        title: String(target.title),
        subtitle: [subj?.name, target.taskDate, target.timeBlock].filter(Boolean).join(' · '),
      });
      this.studyTasks = this.studyTasks.filter((t) => Number(t.id) !== id);
      await this.removeDoc('studyTasks', id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    // 8. Recovery Engine
    if (pathname === '/recovery/debt' && method === 'GET') {
      const today = String(u.searchParams.get('date') || new Date().toISOString().slice(0, 10));
      const upcomingExams = this.examinations
        .filter((e) => String(e.examDate) >= today)
        .sort((a, b) => String(a.examDate).localeCompare(String(b.examDate)))
        .slice(0, 2)
        .map((e) => ({ name: String(e.name), exam_date: String(e.examDate) }));
      const todayDaily = this.computeDailyMetrics(today);

      const items = this.studyTasks
        .filter((t) => t.status === 'unfinished' || t.status === 'partial' || (t.status === 'pending' && String(t.taskDate) < today))
        .sort((a, b) => String(b.taskDate).localeCompare(String(a.taskDate)))
        .map((t) => {
          const mapped = this.mapTask(t);
          const rem = Math.max(15, mapped.estimated_minutes - mapped.actual_minutes);
          const projectedMinutes = todayDaily.plannedMinutes + rem;
          return {
            ...mapped,
            remainingMinutes: rem,
            todayWorkload: {
              targetDate: today,
              existingPlannedMinutes: todayDaily.plannedMinutes,
              projectedMinutes,
              revisionsDueCount: todayDaily.revisionsDueCount,
              overloadWarning: projectedMinutes > 480,
              upcomingExams,
            },
          };
        });
      return { status: 200, body: { items } };
    }

    if (pathname === '/recovery/apply' && method === 'POST') {
      const b = parseBody();
      const id = Number(b.taskId);
      const task = this.studyTasks.find((t) => Number(t.id) === id);
      if (!task) return { status: 404, body: { error: 'Task not found' } };
      const today = new Date().toISOString().slice(0, 10);
      const action = String(b.action || '');

      if (action === 'reschedule' || action === 'move_week') {
        const patch = { taskDate: String(b.targetDate || today).slice(0, 24), status: 'pending', isDebt: false, unfinishedReason: String(b.reason || '') };
        Object.assign(task, patch);
        await this.patchDoc('studyTasks', id, patch);
      } else if (action === 'reduce_scope') {
        const mins = Math.max(15, Number(b.newMinutes || Math.round(Number(task.estimatedMinutes) / 2)));
        const patch = { taskDate: String(b.targetDate || today).slice(0, 24), estimatedMinutes: mins, status: 'pending', isDebt: false, unfinishedReason: String(b.reason || '') };
        Object.assign(task, patch);
        await this.patchDoc('studyTasks', id, patch);
      } else if (action === 'divide_task') {
        const half = Math.max(20, Math.round(Number(task.estimatedMinutes) / 2));
        const d1 = String(b.targetDate || today).slice(0, 24);
        const d2Obj = new Date(d1);
        d2Obj.setDate(d2Obj.getDate() + 1);
        const d2 = d2Obj.toISOString().slice(0, 10);
        const origTitle = String(task.title);
        const patch = { taskDate: d1, title: `${origTitle} (Part 1)`.slice(0, 280), estimatedMinutes: half, status: 'pending', isDebt: false };
        Object.assign(task, patch);
        await this.patchDoc('studyTasks', id, patch);

        const newId = this.genId();
        const part2 = {
          id: newId,
          planId: task.planId ?? null,
          taskDate: d2,
          timeBlock: String(task.timeBlock || 'morning'),
          title: `${origTitle} (Part 2)`.slice(0, 280),
          subjectId: task.subjectId ?? null,
          chapterId: task.chapterId ?? null,
          topicId: task.topicId ?? null,
          examinationId: task.examinationId ?? null,
          startTime: '',
          endTime: '',
          estimatedMinutes: half,
          actualMinutes: 0,
          priority: String(task.priority || 'medium'),
          taskType: String(task.taskType || 'study'),
          status: 'pending',
          subtasks: [],
          notes: '',
          unfinishedReason: '',
          isDebt: false,
          sortOrder: this.studyTasks.length + 1,
        };
        this.studyTasks.push(part2);
        await this.putDoc('studyTasks', newId, part2);
      } else if (action === 'deprioritize') {
        const patch = { status: 'deprioritized', priority: 'low', isDebt: false, unfinishedReason: String(b.reason || '') };
        Object.assign(task, patch);
        await this.patchDoc('studyTasks', id, patch);
      } else if (action === 'remove') {
        const subj = this.subjects.find((s) => Number(s.id) === Number(task.subjectId));
        await this.moveToTrash({
          itemType: 'studyTask',
          sourceCollection: 'studyTasks',
          originalDoc: task,
          title: String(task.title),
          subtitle: [subj?.name, task.taskDate, task.timeBlock].filter(Boolean).join(' · '),
        });
        this.studyTasks = this.studyTasks.filter((t) => Number(t.id) !== id);
        await this.removeDoc('studyTasks', id);
      }
      await this.awardMotivation('recovery_action', 10, `Recovered task cleanly (${action})`);
      return { status: 200, body: { ok: true } };
    }

    // 9. Focus Sessions & App Usage
    if (pathname === '/focus/start' && method === 'POST') {
      const b = parseBody();
      const id = this.genId();
      const startedAt = new Date().toISOString();
      const docData = {
        id,
        studyTaskId: b.study_task_id ? Number(b.study_task_id) : null,
        subjectId: b.subject_id ? Number(b.subject_id) : null,
        topicId: b.topic_id ? Number(b.topic_id) : null,
        taskTitle: String(b.task_title || 'Focus Session').slice(0, 280),
        plannedSeconds: Number(b.planned_seconds || 3000),
        actualSeconds: 0,
        pausedSeconds: 0,
        startedAt,
        endedAt: null,
        distractionCount: 0,
        enforcementLevel: Number(b.enforcement_level || 1),
        outcome: 'in_progress',
        notes: '',
      };
      this.focusSessions.unshift(docData);
      await this.putDoc('focusSessions', id, docData);
      if (b.study_task_id) {
        const tk = this.studyTasks.find((t) => Number(t.id) === Number(b.study_task_id));
        if (tk && tk.status === 'pending') {
          tk.status = 'in_progress';
          await this.patchDoc('studyTasks', tk.id, { status: 'in_progress' });
        }
      }
      return { status: 200, body: { id } };
    }

    if (pathname.match(/^\/focus\/\d+\/state$/) && method === 'PUT') {
      return { status: 200, body: { ok: true } };
    }

    const focusFinMatch = pathname.match(/^\/focus\/(\d+)\/finish$/);
    if (focusFinMatch && method === 'PUT') {
      const id = Number(focusFinMatch[1]);
      const session = this.focusSessions.find((f) => Number(f.id) === id);
      if (!session) return { status: 404, body: { error: 'Focus session not found' } };
      const b = parseBody();
      const actualSec = Number(b.actual_seconds || 0);
      const actualMins = Math.round(actualSec / 60);
      const outcomeRaw = String(b.outcome || 'completed');
      const outcome = ['completed', 'partial', 'cancelled'].includes(outcomeRaw) ? outcomeRaw : 'completed';

      if (session.outcome === 'in_progress') {
        const patch = {
          actualSeconds: actualSec,
          pausedSeconds: Number(b.paused_seconds || 0),
          endedAt: new Date().toISOString(),
          distractionCount: Number(b.distraction_count || 0),
          outcome,
          notes: String(b.notes || '').slice(0, 4000),
        };
        Object.assign(session, patch);
        await this.patchDoc('focusSessions', id, patch);
      }

      if (session.studyTaskId) {
        const tk = this.studyTasks.find((t) => Number(t.id) === Number(session.studyTaskId));
        if (tk) {
          const nextMins = Number(tk.actualMinutes || 0) + actualMins;
          const nextStatus = b.markTaskCompleted ? 'completed' : b.markTaskPartial ? 'partial' : tk.status;
          tk.actualMinutes = nextMins;
          tk.status = nextStatus;
          await this.patchDoc('studyTasks', tk.id, { actualMinutes: nextMins, status: nextStatus });
        }
      }
      if (session.topicId && actualMins > 0) {
        const tp = this.topics.find((t) => Number(t.id) === Number(session.topicId));
        if (tp) {
          const nextMins = Number(tp.actualMinutes || 0) + actualMins;
          const studied = new Date().toISOString().slice(0, 10);
          tp.actualMinutes = nextMins;
          tp.lastStudiedAt = studied;
          await this.patchDoc('topics', tp.id, { actualMinutes: nextMins, lastStudiedAt: studied });
        }
      }
      if (outcome === 'completed' && actualMins >= 10) {
        await this.awardMotivation('focus_session', 20, `Completed ${actualMins}m focus session`);
      }
      return { status: 200, body: { ok: true } };
    }

    if (pathname === '/focus/history' && method === 'GET') {
      const subjMap = new Map(this.subjects.map((s) => [Number(s.id), String(s.name)]));
      const topicMap = new Map(this.topics.map((t) => [Number(t.id), String(t.name)]));
      const taskMap = new Map(this.studyTasks.map((t) => [Number(t.id), String(t.title)]));
      const sessions = [...this.focusSessions]
        .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
        .slice(0, 60)
        .map((fs) => ({
          id: Number(fs.id),
          task_title: fs.studyTaskId ? taskMap.get(Number(fs.studyTaskId)) || fs.taskTitle : fs.taskTitle,
          subject_name: fs.subjectId ? subjMap.get(Number(fs.subjectId)) || '' : '',
          topic_name: fs.topicId ? topicMap.get(Number(fs.topicId)) || '' : '',
          started_at: fs.startedAt,
          actual_seconds: fs.actualSeconds,
          distraction_count: fs.distractionCount,
          outcome: fs.outcome,
        }));
      return { status: 200, body: { sessions } };
    }

    if (pathname === '/focus/weekly-goal' && method === 'POST') {
      const b = parseBody();
      const targetHours = clamp(Number(b.target_hours ?? 15), 1, 140);
      const dailyTargetMinutes = clamp(Number(b.daily_target_minutes ?? 60), 10, 600);
      const existing = this.studyPlans.find((p) => p.planType === 'weekly' && p.periodKey === 'focus_goal_weekly');
      const notesPayload = JSON.stringify({ dailyTargetMinutes });
      const snapshotEntry = {
        versionNumber: existing ? Number(existing.currentVersion) + 1 : 1,
        changeReason: 'Updated weekly focus goal',
        createdAt: new Date().toISOString(),
      };

      if (existing) {
        const nextVersions = [...(Array.isArray(existing.versions) ? existing.versions : []), snapshotEntry].slice(-25);
        const patch = {
          title: 'Weekly Focus Goal',
          goals: [`daily:${dailyTargetMinutes}m`, `weekly:${targetHours}h`],
          targetHours,
          notes: notesPayload,
          isConfirmed: false,
          currentVersion: snapshotEntry.versionNumber,
          versions: nextVersions,
        };
        Object.assign(existing, patch);
        await this.patchDoc('studyPlans', Number(existing.id), patch);
      } else {
        const planId = this.genId();
        const docData = {
          id: planId,
          planType: 'weekly',
          periodKey: 'focus_goal_weekly',
          title: 'Weekly Focus Goal',
          goals: [`daily:${dailyTargetMinutes}m`, `weekly:${targetHours}h`],
          targetHours,
          notes: notesPayload,
          isConfirmed: false,
          currentVersion: 1,
          versions: [snapshotEntry],
        };
        this.studyPlans.push(docData);
        await this.putDoc('studyPlans', planId, docData);
      }
      return { status: 200, body: { ok: true, focusGoal: this.computeFocusGoalStats() } };
    }

    if (pathname === '/usage' && method === 'GET') {
      const days = Math.max(1, Number(u.searchParams.get('days') || 14));
      const sinceDt = new Date();
      sinceDt.setDate(sinceDt.getDate() - (days - 1));
      const since = `${sinceDt.getFullYear()}-${String(sinceDt.getMonth() + 1).padStart(2, '0')}-${String(sinceDt.getDate()).padStart(2, '0')}`;
      const records = this.appUsageRecords
        .filter((r) => String(r.recordDate) >= since)
        .sort((a, b) => String(b.recordDate).localeCompare(String(a.recordDate)) || Number(b.durationMinutes) - Number(a.durationMinutes));

      const catMap = new Map<string, { category: string; total_minutes: number; focus_minutes: number }>();
      const appMap = new Map<
        string,
        { app_name: string; package_name: string; category: string; source: string; total_minutes: number; focus_minutes: number; open_count: number }
      >();
      let totalMinutes = 0;
      let focusMinutes = 0;
      let distractingMinutes = 0;

      for (const r of records) {
        const mins = Number(r.durationMinutes || 0);
        const cat = String(r.category || 'Other');
        const focusM = r.duringFocus ? mins : 0;
        totalMinutes += mins;
        focusMinutes += focusM;
        if (cat === 'Entertainment' || cat === 'Social Media' || cat === 'Gaming') distractingMinutes += mins;

        const cEntry = catMap.get(cat) ?? { category: cat, total_minutes: 0, focus_minutes: 0 };
        cEntry.total_minutes += mins;
        cEntry.focus_minutes += focusM;
        catMap.set(cat, cEntry);

        const aKey = String(r.appName).toLowerCase();
        const aEntry = appMap.get(aKey) ?? {
          app_name: String(r.appName),
          package_name: String(r.packageName || ''),
          category: cat,
          source: String(r.source || 'manual'),
          total_minutes: 0,
          focus_minutes: 0,
          open_count: 0,
        };
        aEntry.total_minutes += mins;
        aEntry.focus_minutes += focusM;
        aEntry.open_count += Number(r.openCount || 1);
        appMap.set(aKey, aEntry);
      }

      return {
        status: 200,
        body: {
          records,
          byCategory: Array.from(catMap.values()).sort((a, b) => b.total_minutes - a.total_minutes),
          byApp: Array.from(appMap.values()).sort((a, b) => b.total_minutes - a.total_minutes).slice(0, 30),
          totals: { total_minutes: totalMinutes, focus_minutes: focusMinutes, distracting_minutes: distractingMinutes },
        },
      };
    }

    if (pathname === '/usage' && method === 'POST') {
      const b = parseBody();
      if (!b.app_name) return { status: 400, body: { error: 'app_name required' } };
      const id = await this.upsertUsageRecord({
        recordDate: String(b.record_date || new Date().toISOString().slice(0, 10)).slice(0, 10),
        appName: String(b.app_name).trim(),
        packageName: String(b.package_name || ''),
        category: String(b.category || 'Other'),
        durationMinutes: Number(b.duration_minutes ?? 15),
        duringFocus: Boolean(b.during_focus),
        openCount: Number(b.open_count ?? 1),
        source: String(b.source || 'manual'),
      });
      return { status: 200, body: { id } };
    }

    if (pathname === '/usage/import' && method === 'POST') {
      const b = parseBody();
      const items = Array.isArray(b.items) ? b.items : [];
      if (items.length === 0) return { status: 400, body: { error: 'items array required' } };
      const nowLocal = new Date();
      const today = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
      let imported = 0;
      for (const item of items) {
        const appName = String(item.app_name || item.appName || '').trim();
        const mins = Number(item.duration_minutes ?? item.durationMinutes ?? 0);
        if (!appName || !Number.isFinite(mins) || mins < 0) continue;
        await this.upsertUsageRecord({
          recordDate: String(item.record_date || item.recordDate || today).slice(0, 10),
          appName,
          packageName: String(item.package_name || item.packageName || ''),
          category: String(item.category || 'Other'),
          durationMinutes: mins,
          duringFocus: Boolean(item.during_focus ?? item.duringFocus),
          openCount: Number(item.open_count ?? item.openCount ?? 1),
          source: String(item.source || b.source || 'import'),
        });
        imported += 1;
      }
      return { status: 200, body: { ok: true, imported } };
    }

    if (pathname === '/usage' && method === 'DELETE') {
      await Promise.all(this.appUsageRecords.map((r) => this.removeDoc('appUsageRecords', r.id)));
      this.appUsageRecords = [];
      return { status: 200, body: { ok: true } };
    }

    // 10. Revisions & Flashcards & Recall & Mistakes
    if (pathname === '/revisions' && method === 'GET') {
      const topicMap = new Map(this.topics.map((t) => [Number(t.id), t]));
      const chapMap = new Map(this.chapters.map((c) => [Number(c.id), c]));
      const subjMap = new Map(this.subjects.map((s) => [Number(s.id), s]));
      const items = [...this.revisionItems]
        .sort((a, b) => String(a.scheduledDate).localeCompare(String(b.scheduledDate)) || Number(b.id) - Number(a.id))
        .map((r) => {
          const t = topicMap.get(Number(r.topicId));
          const c = t ? chapMap.get(Number(t.chapterId)) : undefined;
          const s = c ? subjMap.get(Number(c.subjectId)) : undefined;
          if (!t || !c || !s) return null;
          return {
            id: Number(r.id),
            topic_id: Number(r.topicId),
            scheduled_date: String(r.scheduledDate),
            interval_days: Number(r.intervalDays),
            status: String(r.status),
            recall_rating: r.recallRating ?? null,
            completed_at: r.completedAt ?? null,
            notes: String(r.notes || ''),
            source_type: String(r.sourceType || 'syllabus'),
            topic_name: String(t.name),
            mastery_level: Number(t.masteryLevel ?? 0),
            chapter_name: String(c.name),
            subject_name: String(s.name),
            subject_color: String(s.color || '#0D9488'),
          };
        })
        .filter(Boolean);
      return { status: 200, body: { items } };
    }

    if (pathname === '/revisions' && method === 'POST') {
      const b = parseBody();
      if (!b.topic_id) return { status: 400, body: { error: 'topic_id required' } };
      const todayStr = new Date().toISOString().slice(0, 10);
      const defaultDays = b.interval_days !== undefined ? Number(b.interval_days) : 3;
      const dt = new Date();
      dt.setDate(dt.getDate() + defaultDays);
      const dateStr = b.scheduled_date ? String(b.scheduled_date).slice(0, 10) : dt.toISOString().slice(0, 10);
      const computedInterval =
        b.interval_days !== undefined
          ? Number(b.interval_days)
          : Math.max(0, Math.round((new Date(dateStr).getTime() - new Date(todayStr).getTime()) / 86400000));
      const id = this.genId();
      const docData = {
        id,
        topicId: Number(b.topic_id),
        scheduledDate: dateStr,
        intervalDays: computedInterval,
        status: 'pending',
        recallRating: null,
        completedAt: null,
        notes: String(b.notes || '').slice(0, 4000),
        sourceType: String(b.source_type || 'syllabus').slice(0, 32),
      };
      this.revisionItems.push(docData);
      await this.putDoc('revisionItems', id, docData);
      return { status: 200, body: { id, scheduled_date: dateStr } };
    }

    const revCompleteMatch = pathname.match(/^\/revisions\/(\d+)\/complete$/);
    if (revCompleteMatch && method === 'PUT') {
      const id = Number(revCompleteMatch[1]);
      const item = this.revisionItems.find((r) => Number(r.id) === id);
      if (!item) return { status: 404, body: { error: 'Revision item not found' } };
      const b = parseBody();
      const recallRating = String(b.recall_rating || 'moderate').slice(0, 24);
      const nowIso = new Date().toISOString();

      if (item.status !== 'completed') {
        const patch = {
          status: 'completed',
          recallRating,
          completedAt: nowIso,
          notes: String(b.notes || item.notes || '').slice(0, 4000),
        };
        Object.assign(item, patch);
        await this.patchDoc('revisionItems', id, patch);
      }

      const masteryDeltaMap: Record<string, number> = {
        very_easy: 15,
        easy: 10,
        moderate: 5,
        difficult: -2,
        could_not_recall: -8,
      };
      const nextIntervalMap: Record<string, number> = {
        very_easy: Math.min(45, Math.max(14, Number(item.intervalDays) * 2 + 7)),
        easy: Math.min(30, Math.max(7, Number(item.intervalDays) * 2)),
        moderate: 7,
        difficult: 3,
        could_not_recall: 1,
      };

      const topic = this.topics.find((t) => Number(t.id) === Number(item.topicId));
      if (topic) {
        const nextMastery = clamp(Number(topic.masteryLevel || 0) + (masteryDeltaMap[recallRating] ?? 5), 0, 100);
        const nextStatus = recallRating === 'could_not_recall' ? 'needs_revision' : 'completed';
        const tPatch = { masteryLevel: nextMastery, lastRevisedAt: nowIso.slice(0, 10), status: nextStatus };
        Object.assign(topic, tPatch);
        await this.patchDoc('topics', topic.id, tPatch);
      }

      const recommendedDays = nextIntervalMap[recallRating] ?? 7;
      let nextRevisionId: number | null = null;
      if (b.schedule_next !== false) {
        const nextDt = new Date();
        nextDt.setDate(nextDt.getDate() + recommendedDays);
        const nextDateStr = b.override_next_date || nextDt.toISOString().slice(0, 10);
        nextRevisionId = this.genId();
        const nextDoc = {
          id: nextRevisionId,
          topicId: Number(item.topicId),
          scheduledDate: String(nextDateStr).slice(0, 24),
          intervalDays: recommendedDays,
          status: 'pending',
          recallRating: null,
          completedAt: null,
          notes: '',
          sourceType: String(item.sourceType || 'syllabus'),
        };
        this.revisionItems.push(nextDoc);
        await this.putDoc('revisionItems', nextRevisionId, nextDoc);
      }
      await this.awardMotivation('revision_completed', 20, `Completed spaced revision (${recallRating})`);
      return { status: 200, body: { ok: true, recommendedDays, nextRevisionId } };
    }

    const revMatch = pathname.match(/^\/revisions\/(\d+)$/);
    if (revMatch && method === 'DELETE') {
      const id = Number(revMatch[1]);
      const target = this.revisionItems.find((r) => Number(r.id) === id);
      if (!target) return { status: 404, body: { error: 'Revision item not found' } };
      const tp = this.topics.find((t) => Number(t.id) === Number(target.topicId));
      const ch = tp ? this.chapters.find((c) => Number(c.id) === Number(tp.chapterId)) : undefined;
      const sb = ch ? this.subjects.find((s) => Number(s.id) === Number(ch.subjectId)) : undefined;
      await this.moveToTrash({
        itemType: 'revisionItem',
        sourceCollection: 'revisionItems',
        originalDoc: target,
        title: String(tp?.name || `Revision #${id}`),
        subtitle: [sb?.name, target.scheduledDate].filter(Boolean).join(' · '),
      });
      this.revisionItems = this.revisionItems.filter((r) => Number(r.id) !== id);
      await this.removeDoc('revisionItems', id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    if (pathname === '/flashcards' && method === 'GET') {
      const topicMap = new Map(this.topics.map((t) => [Number(t.id), t]));
      const chapMap = new Map(this.chapters.map((c) => [Number(c.id), c]));
      const subjMap = new Map(this.subjects.map((s) => [Number(s.id), s]));
      const cards = [...this.flashcards]
        .sort((a, b) => Number(b.stars ?? 0) - Number(a.stars ?? 0) || Number(b.id) - Number(a.id))
        .map((f) => {
          const t = f.topicId ? topicMap.get(Number(f.topicId)) : undefined;
          const cid = f.chapterId ?? t?.chapterId ?? null;
          const c = cid ? chapMap.get(Number(cid)) : undefined;
          const sid = f.subjectId ?? c?.subjectId ?? null;
          const s = sid ? subjMap.get(Number(sid)) : undefined;
          return {
            id: Number(f.id),
            subject_id: sid ? Number(sid) : null,
            chapter_id: cid ? Number(cid) : null,
            topic_id: f.topicId ? Number(f.topicId) : null,
            subject_name: s?.name || null,
            chapter_name: c?.name || null,
            topic_name: t?.name || null,
            question: String(f.question),
            answer: String(f.answer),
            difficulty: String(f.difficulty || 'medium'),
            notes: String(f.notes || ''),
            source: String(f.source || 'manual'),
            stars: clamp(Number(f.stars ?? 0), 0, 5),
            review_count: Number(f.reviewCount ?? 0),
            last_reviewed_at: f.lastReviewedAt ?? null,
          };
        });
      return { status: 200, body: { cards } };
    }

    if (pathname === '/flashcards' && method === 'POST') {
      const b = parseBody();
      if (!b.question || !b.answer) return { status: 400, body: { error: 'question and answer required' } };
      const h = this.resolveHierarchy(b.subject_id, b.chapter_id, b.topic_id);
      const id = this.genId();
      const docData = {
        id,
        subjectId: h.subjectId,
        chapterId: h.chapterId,
        topicId: h.topicId,
        question: String(b.question).slice(0, 4000),
        answer: String(b.answer).slice(0, 4000),
        difficulty: String(b.difficulty || 'medium').slice(0, 24),
        notes: String(b.notes || '').slice(0, 4000),
        source: String(b.source || 'manual').slice(0, 40),
        stars: clamp(Number(b.stars ?? 0), 0, 5),
        reviewCount: 0,
        lastReviewedAt: null,
      };
      this.flashcards.unshift(docData);
      await this.putDoc('flashcards', id, docData);
      return { status: 200, body: { id } };
    }

    if (pathname === '/flashcards/batch' && method === 'POST') {
      const b = parseBody();
      const cards = Array.isArray(b.cards) ? b.cards.slice(0, 200) : [];
      const validSubjIds = new Set(this.subjects.map((s) => Number(s.id)));
      const validChapIds = new Set(this.chapters.map((c) => Number(c.id)));
      const validTopicIds = new Set(this.topics.map((t) => Number(t.id)));
      let importedCount = 0;
      let skippedCount = 0;

      for (const c of cards) {
        const q = String(c?.question || '').trim();
        const a = String(c?.answer || '').trim();
        if (!q || !a) {
          skippedCount += 1;
          continue;
        }
        const safeSubj = c.subject_id && validSubjIds.has(Number(c.subject_id)) ? Number(c.subject_id) : null;
        const safeChap = c.chapter_id && validChapIds.has(Number(c.chapter_id)) ? Number(c.chapter_id) : null;
        const safeTopic = c.topic_id && validTopicIds.has(Number(c.topic_id)) ? Number(c.topic_id) : null;
        const h = this.resolveHierarchy(safeSubj, safeChap, safeTopic);
        const id = this.genId();
        const docData = {
          id,
          subjectId: h.subjectId,
          chapterId: h.chapterId,
          topicId: h.topicId,
          question: q.slice(0, 4000),
          answer: a.slice(0, 4000),
          difficulty: String(c.difficulty || 'medium').slice(0, 24),
          notes: String(c.notes || '').slice(0, 4000),
          source: String(c.source || 'ai_approved').slice(0, 40),
          stars: clamp(Number(c.stars ?? 0), 0, 5),
          reviewCount: 0,
          lastReviewedAt: null,
        };
        this.flashcards.unshift(docData);
        await this.putDoc('flashcards', id, docData);
        importedCount += 1;
      }
      return { status: 200, body: { ok: true, importedCount, skippedCount } };
    }

    const fcRevMatch = pathname.match(/^\/flashcards\/(\d+)\/review$/);
    if (fcRevMatch && method === 'PUT') {
      const id = Number(fcRevMatch[1]);
      const card = this.flashcards.find((f) => Number(f.id) === id);
      if (card) {
        const patch = { reviewCount: Number(card.reviewCount || 0) + 1, lastReviewedAt: new Date().toISOString() };
        Object.assign(card, patch);
        await this.patchDoc('flashcards', id, patch);
      }
      return { status: 200, body: { ok: true } };
    }

    const fcMatch = pathname.match(/^\/flashcards\/(\d+)$/);
    if (fcMatch && method === 'PUT') {
      const id = Number(fcMatch[1]);
      const card = this.flashcards.find((f) => Number(f.id) === id);
      if (!card) return { status: 404, body: { error: 'Flashcard not found' } };
      const b = parseBody();
      const patch: AnyDoc = {};
      if (b.subject_id !== undefined || b.chapter_id !== undefined || b.topic_id !== undefined) {
        const h = this.resolveHierarchy(
          b.subject_id !== undefined ? b.subject_id : card.subjectId,
          b.chapter_id !== undefined ? b.chapter_id : card.chapterId,
          b.topic_id !== undefined ? b.topic_id : card.topicId
        );
        patch.subjectId = h.subjectId;
        patch.chapterId = h.chapterId;
        patch.topicId = h.topicId;
      }
      if (b.stars !== undefined) patch.stars = clamp(Number(b.stars), 0, 5);
      if (b.question !== undefined && String(b.question).trim()) patch.question = String(b.question).trim().slice(0, 4000);
      if (b.answer !== undefined && String(b.answer).trim()) patch.answer = String(b.answer).trim().slice(0, 4000);
      if (b.difficulty !== undefined) patch.difficulty = String(b.difficulty).slice(0, 24);
      if (b.notes !== undefined) patch.notes = String(b.notes).slice(0, 4000);
      Object.assign(card, patch);
      await this.patchDoc('flashcards', id, patch);
      return { status: 200, body: { ok: true, stars: Number(card.stars ?? 0) } };
    }

    if (fcMatch && method === 'DELETE') {
      const id = Number(fcMatch[1]);
      const target = this.flashcards.find((f) => Number(f.id) === id);
      if (!target) return { status: 404, body: { error: 'Flashcard not found' } };
      const tp = target.topicId ? this.topics.find((t) => Number(t.id) === Number(target.topicId)) : undefined;
      const ch = target.chapterId ? this.chapters.find((c) => Number(c.id) === Number(target.chapterId)) : undefined;
      const sb = target.subjectId ? this.subjects.find((s) => Number(s.id) === Number(target.subjectId)) : undefined;
      await this.moveToTrash({
        itemType: 'flashcard',
        sourceCollection: 'flashcards',
        originalDoc: target,
        title: String(target.question).slice(0, 200),
        subtitle: [sb?.name, ch?.name, tp?.name].filter(Boolean).join(' › '),
      });
      this.flashcards = this.flashcards.filter((f) => Number(f.id) !== id);
      await this.removeDoc('flashcards', id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    if (pathname === '/recall/sessions' && method === 'POST') {
      const b = parseBody();
      const id = this.genId();
      const docData = {
        id,
        topicId: b.topic_id ? Number(b.topic_id) : null,
        mode: String(b.mode || 'concept_map').slice(0, 40),
        promptOrNotes: String(b.prompt_or_notes || '').slice(0, 6000),
        userResponse: String(b.user_response || '').slice(0, 8000),
        aiFeedback: b.ai_feedback && typeof b.ai_feedback === 'object' ? b.ai_feedback : {},
        scoreNotes: String(b.score_notes || '').slice(0, 2000),
      };
      this.recallSessions.unshift(docData);
      await this.putDoc('recallSessions', id, docData);
      await this.awardMotivation('active_recall', 15, `Completed ${b.mode || 'active recall'} session`);
      return { status: 200, body: { id } };
    }

    if (pathname === '/mistakes' && method === 'GET') {
      const topicMap = new Map(this.topics.map((t) => [Number(t.id), t]));
      const chapMap = new Map(this.chapters.map((c) => [Number(c.id), c]));
      const subjMap = new Map(this.subjects.map((s) => [Number(s.id), s]));
      const catCounts = new Map<string, number>();

      const mistakes = [...this.mistakeRecords]
        .sort((a, b) => String(b.mistakeDate).localeCompare(String(a.mistakeDate)) || Number(b.id) - Number(a.id))
        .map((m) => {
          const cat = String(m.category || 'conceptual');
          catCounts.set(cat, (catCounts.get(cat) || 0) + 1);
          const t = m.topicId ? topicMap.get(Number(m.topicId)) : undefined;
          const cid = m.chapterId ?? t?.chapterId ?? null;
          const c = cid ? chapMap.get(Number(cid)) : undefined;
          const sid = m.subjectId ?? c?.subjectId ?? null;
          const s = sid ? subjMap.get(Number(sid)) : undefined;
          return {
            id: Number(m.id),
            subject_id: sid ? Number(sid) : null,
            chapter_id: cid ? Number(cid) : null,
            topic_id: m.topicId ? Number(m.topicId) : null,
            subject_name: s?.name || null,
            chapter_name: c?.name || null,
            topic_name: t?.name || null,
            question_text: String(m.questionText),
            image_path: m.imageDataUrl ?? null,
            attempted_solution: String(m.attemptedSolution || ''),
            correct_solution: String(m.correctSolution || ''),
            category: cat,
            personal_explanation: String(m.personalExplanation || ''),
            mistake_date: String(m.mistakeDate),
            repractice_scheduled_date: m.repracticeScheduledDate ?? null,
            is_corrected: m.isCorrected ? 1 : 0,
          };
        });

      const byCategory = Array.from(catCounts.entries())
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count);

      return { status: 200, body: { mistakes, byCategory, problematicTopics: [] } };
    }

    if (pathname === '/mistakes' && method === 'POST') {
      const b = parseBody();
      if (!b.question_text) return { status: 400, body: { error: 'question_text required' } };
      const h = this.resolveHierarchy(b.subject_id, b.chapter_id, b.topic_id);
      const id = this.genId();
      const rawImg = b.image_path && typeof b.image_path === 'string' ? await this.ensureMediaFitsFirestore(b.image_path) : null;
      const imgStr = rawImg && rawImg.length <= 400000 ? rawImg : null;
      const docData = {
        id,
        subjectId: h.subjectId,
        chapterId: h.chapterId,
        topicId: h.topicId,
        questionText: String(b.question_text).slice(0, 4000),
        imageDataUrl: imgStr,
        attemptedSolution: String(b.attempted_solution || '').slice(0, 4000),
        correctSolution: String(b.correct_solution || '').slice(0, 4000),
        category: String(b.category || 'conceptual').slice(0, 48),
        personalExplanation: String(b.personal_explanation || '').slice(0, 4000),
        mistakeDate: String(b.mistake_date || new Date().toISOString().slice(0, 10)).slice(0, 24),
        repracticeScheduledDate: null,
        isCorrected: false,
      };
      this.mistakeRecords.unshift(docData);
      await this.putDoc('mistakeRecords', id, docData);
      return { status: 200, body: { id } };
    }

    const mistakeMatch = pathname.match(/^\/mistakes\/(\d+)$/);
    if (mistakeMatch && method === 'PUT') {
      const id = Number(mistakeMatch[1]);
      const cur = this.mistakeRecords.find((m) => Number(m.id) === id);
      if (!cur) return { status: 404, body: { error: 'Mistake not found' } };
      const b = parseBody();
      const wasCorrected = Boolean(cur.isCorrected);
      const nextCorrected = b.is_corrected !== undefined ? Boolean(b.is_corrected) : wasCorrected;
      const patch = {
        category: String(b.category ?? cur.category).slice(0, 48),
        personalExplanation: String(b.personal_explanation ?? cur.personalExplanation).slice(0, 4000),
        correctSolution: String(b.correct_solution ?? cur.correctSolution).slice(0, 4000),
        repracticeScheduledDate: b.repractice_scheduled_date !== undefined ? b.repractice_scheduled_date : cur.repracticeScheduledDate,
        isCorrected: nextCorrected,
      };
      Object.assign(cur, patch);
      await this.patchDoc('mistakeRecords', id, patch);

      if (b.scheduleRevision && cur.topicId) {
        const dateStr = b.repractice_scheduled_date || new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
        const revId = this.genId();
        const revDoc = {
          id: revId,
          topicId: Number(cur.topicId),
          scheduledDate: String(dateStr).slice(0, 24),
          intervalDays: 2,
          status: 'pending',
          recallRating: null,
          completedAt: null,
          notes: `Mistake re-practice: ${String(cur.questionText).slice(0, 80)}`,
          sourceType: 'mistake',
        };
        this.revisionItems.push(revDoc);
        await this.putDoc('revisionItems', revId, revDoc);
      }
      if (nextCorrected && !wasCorrected) {
        await this.awardMotivation('mistake_corrected', 20, 'Corrected recorded mistake');
      }
      return { status: 200, body: { ok: true } };
    }

    if (mistakeMatch && method === 'DELETE') {
      const id = Number(mistakeMatch[1]);
      const target = this.mistakeRecords.find((m) => Number(m.id) === id);
      if (!target) return { status: 404, body: { error: 'Mistake record not found' } };
      const sb = target.subjectId ? this.subjects.find((s) => Number(s.id) === Number(target.subjectId)) : undefined;
      await this.moveToTrash({
        itemType: 'mistakeRecord',
        sourceCollection: 'mistakeRecords',
        originalDoc: target,
        title: String(target.questionText).slice(0, 200),
        subtitle: [sb?.name, target.category, target.mistakeDate].filter(Boolean).join(' · '),
      });
      this.mistakeRecords = this.mistakeRecords.filter((m) => Number(m.id) !== id);
      await this.removeDoc('mistakeRecords', id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    // 11. Resources
    if (pathname === '/resources' && method === 'GET') {
      const topicMap = new Map(this.topics.map((t) => [Number(t.id), t]));
      const chapMap = new Map(this.chapters.map((c) => [Number(c.id), c]));
      const subjMap = new Map(this.subjects.map((s) => [Number(s.id), s]));
      const examMap = new Map(this.examinations.map((e) => [Number(e.id), e]));
      const resources = [...this.resources]
        .sort((a, b) => Number(b.id) - Number(a.id))
        .map((r) => {
          const t = r.topicId ? topicMap.get(Number(r.topicId)) : undefined;
          const cid = r.chapterId ?? t?.chapterId ?? null;
          const c = cid ? chapMap.get(Number(cid)) : undefined;
          const sid = r.subjectId ?? c?.subjectId ?? null;
          const s = sid ? subjMap.get(Number(sid)) : undefined;
          const e = r.examinationId ? examMap.get(Number(r.examinationId)) : undefined;
          return {
            id: Number(r.id),
            title: String(r.title),
            resource_type: String(r.resourceType),
            url_or_path: String(r.urlOrPath || ''),
            content_text: String(r.contentText || ''),
            subject_id: sid ? Number(sid) : null,
            chapter_id: cid ? Number(cid) : null,
            topic_id: r.topicId ? Number(r.topicId) : null,
            subject_name: s?.name || null,
            subject_color: s?.color || null,
            chapter_name: c?.name || null,
            topic_name: t?.name || null,
            exam_name: e?.name || null,
          };
        });
      return { status: 200, body: { resources } };
    }

    if (pathname === '/resources' && method === 'POST') {
      const b = parseBody();
      if (!b.title) return { status: 400, body: { error: 'title required' } };
      let urlStr = String(b.url_or_path || '');
      if (urlStr && (b.resource_type === 'youtube' || b.resource_type === 'link')) {
        try {
          const parsed = new URL(urlStr);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return { status: 400, body: { error: 'Only http/https links are permitted' } };
          }
        } catch {
          return { status: 400, body: { error: 'Invalid URL format' } };
        }
      }
      if (urlStr.length > 360000) {
        urlStr = await this.ensureMediaFitsFirestore(urlStr);
      }
      if (urlStr.length > 400000) {
        return { status: 400, body: { error: 'Resource attachment metadata exceeded Firestore field limit.' } };
      }
      const h = this.resolveHierarchy(b.subject_id, b.chapter_id, b.topic_id);
      const id = this.genId();
      const docData = {
        id,
        title: String(b.title).slice(0, 240),
        resourceType: String(b.resource_type || 'link').slice(0, 32),
        urlOrPath: urlStr,
        contentText: String(b.content_text || '').slice(0, 12000),
        subjectId: h.subjectId,
        chapterId: h.chapterId,
        topicId: h.topicId,
        examinationId: b.examination_id ? Number(b.examination_id) : null,
        mistakeId: b.mistake_id ? Number(b.mistake_id) : null,
        revisionId: b.revision_id ? Number(b.revision_id) : null,
      };
      this.resources.unshift(docData);
      await this.putDoc('resources', id, docData);
      return { status: 200, body: { id } };
    }

    const resMatch = pathname.match(/^\/resources\/(\d+)$/);
    if (resMatch && method === 'PUT') {
      const id = Number(resMatch[1]);
      const target = this.resources.find((r) => Number(r.id) === id);
      if (!target) return { status: 404, body: { error: 'Resource not found' } };
      const b = parseBody();
      const patch: AnyDoc = {};
      if (b.title !== undefined && String(b.title).trim()) {
        patch.title = String(b.title).trim().slice(0, 240);
      }
      if (b.content_text !== undefined) {
        patch.contentText = String(b.content_text).slice(0, 12000);
      }
      if (b.url_or_path !== undefined) {
        let nextUrl = String(b.url_or_path || '');
        if (nextUrl.length > 360000) {
          nextUrl = await this.ensureMediaFitsFirestore(nextUrl);
        }
        if (nextUrl.length > 400000) {
          return { status: 400, body: { error: 'Resource attachment metadata exceeded Firestore field limit.' } };
        }
        patch.urlOrPath = nextUrl;
      }
      if (b.subject_id !== undefined || b.chapter_id !== undefined || b.topic_id !== undefined) {
        const h = this.resolveHierarchy(
          b.subject_id !== undefined ? b.subject_id : target.subjectId,
          b.chapter_id !== undefined ? b.chapter_id : target.chapterId,
          b.topic_id !== undefined ? b.topic_id : target.topicId
        );
        patch.subjectId = h.subjectId;
        patch.chapterId = h.chapterId;
        patch.topicId = h.topicId;
      }
      Object.assign(target, patch);
      await this.patchDoc('resources', id, patch);
      return { status: 200, body: { ok: true } };
    }

    if (resMatch && method === 'DELETE') {
      const id = Number(resMatch[1]);
      const target = this.resources.find((r) => Number(r.id) === id);
      if (!target) return { status: 404, body: { error: 'Resource not found' } };
      const sb = target.subjectId ? this.subjects.find((s) => Number(s.id) === Number(target.subjectId)) : undefined;
      await this.moveToTrash({
        itemType: 'resource',
        sourceCollection: 'resources',
        originalDoc: target,
        title: String(target.title),
        subtitle: [sb?.name, target.resourceType].filter(Boolean).join(' · '),
      });
      this.resources = this.resources.filter((r) => Number(r.id) !== id);
      await this.removeDoc('resources', id);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    // 12. Analytics Overview
    if (pathname === '/analytics/overview' && method === 'GET') {
      const days = u.searchParams.get('range') === '30d' ? 30 : 7;
      const today = new Date().toISOString().slice(0, 10);
      const start = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
      const rangeMetrics = this.computeRangeMetrics(start, today);
      const syllabus = this.computeSyllabusOverview();
      const motivation = this.computeMotivationStats();
      const focusGoal = this.computeFocusGoalStats(today);

      const dailySeries: Array<{ date: string; focusMinutes: number; plannedMinutes: number }> = [];
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
        const dm = this.computeDailyMetrics(d);
        dailySeries.push({ date: d, focusMinutes: dm.actualFocusMinutes, plannedMinutes: dm.plannedMinutes });
      }

      const reports = [...this.aiReports]
        .sort((a, b) => Number(b.id) - Number(a.id))
        .slice(0, 12)
        .map((r) => ({
          id: Number(r.id),
          report_type: r.reportType,
          target_key: r.targetKey,
          risk_level: r.riskLevel,
          created_at: tsToIso(r.createdAt),
          summary: r.summary || {},
        }));

      return { status: 200, body: { rangeMetrics, syllabus, motivation, focusGoal, dailySeries, reports } };
    }

    // 13. AI Conversations & Actions
    if (pathname === '/ai/conversations' && method === 'GET') {
      const conversations = [...this.aiConversations]
        .sort((a, b) => tsToIso(b.updatedAt).localeCompare(tsToIso(a.updatedAt)))
        .map((c) => ({
          id: Number(c.id),
          title: String(c.title),
          context_scopes_json: JSON.stringify(c.contextScopes || []),
        }));
      return { status: 200, body: { conversations } };
    }

    if (pathname === '/ai/conversations' && method === 'POST') {
      const b = parseBody();
      const id = this.genId();
      const scopes = Array.isArray(b.scopes) ? b.scopes.map(String).slice(0, 10) : ['syllabus', 'timeline', 'plans'];
      const docData = {
        id,
        title: String(b.title || 'Study Consultation').slice(0, 240),
        contextScopes: scopes,
      };
      this.aiConversations.unshift({ ...docData, updatedAt: new Date().toISOString() });
      await this.putDoc('aiConversations', id, docData);
      return { status: 200, body: { id } };
    }

    const convMsgMatch = pathname.match(/^\/ai\/conversations\/(\d+)\/messages$/);
    if (convMsgMatch && method === 'GET') {
      const convId = Number(convMsgMatch[1]);
      const messages = this.aiMessages
        .filter((m) => Number(m.conversationId) === convId)
        .sort((a, b) => Number(a.id) - Number(b.id))
        .map((m) => ({
          id: Number(m.id),
          role: m.role,
          content: m.content,
          proposed_actions_json: JSON.stringify(m.proposedActions || []),
        }));
      return { status: 200, body: { messages } };
    }

    const convDelMatch = pathname.match(/^\/ai\/conversations\/(\d+)$/);
    if (convDelMatch && method === 'DELETE') {
      const convId = Number(convDelMatch[1]);
      const target = this.aiConversations.find((c) => Number(c.id) === convId);
      if (!target) return { status: 404, body: { error: 'Conversation not found' } };
      const msgs = this.aiMessages.filter((m) => Number(m.conversationId) === convId);
      await this.moveToTrash({
        itemType: 'aiConversation',
        sourceCollection: 'aiConversations',
        originalDoc: target,
        title: String(target.title),
        subtitle: `${msgs.length} messages`,
        relatedItems: msgs.map((m) => ({ collection: 'aiMessages', id: Number(m.id), data: m })),
      });
      await Promise.all([
        ...msgs.map((m) => this.removeDoc('aiMessages', m.id)),
        this.removeDoc('aiConversations', convId),
      ]);
      this.aiMessages = this.aiMessages.filter((m) => Number(m.conversationId) !== convId);
      this.aiConversations = this.aiConversations.filter((c) => Number(c.id) !== convId);
      return { status: 200, body: { ok: true, movedToTrash: true } };
    }

    if (pathname === '/ai/apply-audit-action' && method === 'POST') {
      const b = parseBody();
      const actionType = String(b.actionType || '');
      const today = new Date().toISOString().slice(0, 10);

      if (actionType === 'reduce_scope' && b.targetTaskId) {
        const tk = this.studyTasks.find((t) => Number(t.id) === Number(b.targetTaskId));
        if (tk) {
          const mins = Math.max(20, Number(b.suggestedMinutes || 45));
          tk.estimatedMinutes = mins;
          await this.patchDoc('studyTasks', tk.id, { estimatedMinutes: mins });
        }
      } else if (actionType === 'reschedule_task' && b.targetTaskId) {
        const tk = this.studyTasks.find((t) => Number(t.id) === Number(b.targetTaskId));
        if (tk) {
          const dt = new Date();
          dt.setDate(dt.getDate() + Number(b.daysOffset || 1));
          const nextDate = dt.toISOString().slice(0, 10);
          tk.taskDate = nextDate;
          await this.patchDoc('studyTasks', tk.id, { taskDate: nextDate });
        }
      } else if (actionType === 'add_break') {
        const id = this.genId();
        const taskDoc = {
          id,
          planId: null,
          taskDate: today,
          timeBlock: 'afternoon',
          title: String(b.title || 'Well-being & Eye Rest Break').slice(0, 280),
          subjectId: null,
          chapterId: null,
          topicId: null,
          examinationId: null,
          startTime: '',
          endTime: '',
          estimatedMinutes: Number(b.suggestedMinutes || 20),
          actualMinutes: 0,
          priority: 'medium',
          taskType: 'rest',
          status: 'pending',
          subtasks: [],
          notes: '',
          unfinishedReason: '',
          isDebt: false,
          sortOrder: this.studyTasks.length + 1,
        };
        this.studyTasks.push(taskDoc);
        await this.putDoc('studyTasks', id, taskDoc);
      } else if (actionType === 'add_revision' || actionType === 'schedule_revision') {
        if (b.topicId) {
          const dt = new Date();
          dt.setDate(dt.getDate() + Number(b.daysOffset || 1));
          const id = this.genId();
          const revDoc = {
            id,
            topicId: Number(b.topicId),
            scheduledDate: dt.toISOString().slice(0, 10),
            intervalDays: 3,
            status: 'pending',
            recallRating: null,
            completedAt: null,
            notes: String(b.title || 'AI-suggested revision').slice(0, 4000),
            sourceType: 'syllabus',
          };
          this.revisionItems.push(revDoc);
          await this.putDoc('revisionItems', id, revDoc);
        } else {
          const id = this.genId();
          const taskDoc = {
            id,
            planId: null,
            taskDate: today,
            timeBlock: 'evening',
            title: String(b.title || 'Scheduled Revision Block').slice(0, 280),
            subjectId: null,
            chapterId: null,
            topicId: null,
            examinationId: null,
            startTime: '',
            endTime: '',
            estimatedMinutes: Number(b.suggestedMinutes || 45),
            actualMinutes: 0,
            priority: 'high',
            taskType: 'revision',
            status: 'pending',
            subtasks: [],
            notes: '',
            unfinishedReason: '',
            isDebt: false,
            sortOrder: this.studyTasks.length + 1,
          };
          this.studyTasks.push(taskDoc);
          await this.putDoc('studyTasks', id, taskDoc);
        }
      }
      return { status: 200, body: { ok: true } };
    }

    // 14. Backup Export / Restore / Clear Data
    if (pathname === '/backup/export' && method === 'GET') {
      return {
        status: 200,
        body: {
          app: 'Study OS',
          schemaVersion: 2,
          exportedAt: new Date().toISOString(),
          data: {
            settings: this.settings,
            notificationPrefs: this.notificationPrefs,
            journeys: this.journeys,
            phases: this.phases,
            subjects: this.subjects,
            chapters: this.chapters,
            topics: this.topics,
            subtopics: this.subtopics,
            examinations: this.examinations,
            examSyllabusItems: this.examSyllabusItems,
            studyPlans: this.studyPlans,
            studyTasks: this.studyTasks,
            customTargetPlans: this.customTargetPlans,
            focusSessions: this.focusSessions,
            appUsageRecords: this.appUsageRecords,
            revisionItems: this.revisionItems,
            flashcards: this.flashcards,
            recallSessions: this.recallSessions,
            mistakeRecords: this.mistakeRecords,
            resources: this.resources,
            aiReports: this.aiReports,
            motivationEvents: this.motivationEvents,
            notifications: this.notifications,
          },
        },
      };
    }

    if (pathname === '/backup/import' && method === 'POST') {
      const body = parseBody();
      if (!body || body.app !== 'Study OS' || !body.data || typeof body.data !== 'object') {
        return { status: 400, body: { error: 'Invalid Study OS backup file format' } };
      }
      const d = body.data as Record<string, AnyDoc[]>;
      const colNames = [
        'journeys',
        'phases',
        'subjects',
        'chapters',
        'topics',
        'subtopics',
        'examinations',
        'examSyllabusItems',
        'studyPlans',
        'studyTasks',
        'customTargetPlans',
        'focusSessions',
        'appUsageRecords',
        'revisionItems',
        'flashcards',
        'recallSessions',
        'mistakeRecords',
        'resources',
        'aiReports',
        'motivationEvents',
        'notifications',
      ];
      await this.clearCollections(colNames);
      for (const colName of colNames) {
        const rows = Array.isArray(d[colName]) ? d[colName] : [];
        for (const r of rows) {
          const clean = { ...r };
          delete clean.createdAt;
          delete clean.updatedAt;
          delete clean.ownerId;
          const id = Number(clean.id || this.genId());
          clean.id = id;
          await this.putDoc(colName, id, clean);
        }
      }
      this.initPromise = null;
      await this.init();
      return { status: 200, body: { ok: true } };
    }

    if (pathname === '/data/clear' && method === 'POST') {
      const b = parseBody();
      const scope = String(b.scope || 'all');
      if (scope === 'usage') {
        await this.clearCollections(['appUsageRecords']);
        this.appUsageRecords = [];
      } else if (scope === 'plans') {
        await this.clearCollections(['studyTasks', 'studyPlans']);
        this.studyTasks = [];
        this.studyPlans = [];
      } else {
        await Promise.all([
          ...this.mistakeRecords.filter((m) => m.imageDataUrl).map((m) => deleteMediaBlobsFromRaw(String(m.imageDataUrl))),
          ...this.resources.filter((r) => r.urlOrPath).map((r) => deleteMediaBlobsFromRaw(String(r.urlOrPath))),
          ...this.trashItems.map((t) => this.purgeTrashDocMediaAndRemove(t)),
        ]);
        const allCols = [
          'motivationEvents',
          'resources',
          'mistakeRecords',
          'recallSessions',
          'flashcards',
          'revisionItems',
          'appUsageRecords',
          'focusSessions',
          'studyTasks',
          'studyPlans',
          'customTargetPlans',
          'examSyllabusItems',
          'examinations',
          'subtopics',
          'topics',
          'chapters',
          'subjects',
          'phases',
          'journeys',
          'aiReports',
          'aiMessages',
          'aiConversations',
          'notifications',
          'trashItems',
        ];
        await this.clearCollections(allCols);
        this.motivationEvents = [];
        this.resources = [];
        this.mistakeRecords = [];
        this.recallSessions = [];
        this.flashcards = [];
        this.revisionItems = [];
        this.appUsageRecords = [];
        this.focusSessions = [];
        this.studyTasks = [];
        this.studyPlans = [];
        this.customTargetPlans = [];
        this.examSyllabusItems = [];
        this.examinations = [];
        this.subtopics = [];
        this.topics = [];
        this.chapters = [];
        this.subjects = [];
        this.phases = [];
        this.journeys = [];
        this.aiReports = [];
        this.aiMessages = [];
        this.aiConversations = [];
        this.notifications = [];
        this.trashItems = [];
        this.emitTrashUpdated();
      }
      return { status: 200, body: { ok: true } };
    }

    // 15. 24-Hour Recycle Bin / Trash
    if (pathname === '/trash' && method === 'GET') {
      await this.purgeExpiredTrash();
      const now = Date.now();
      const items = [...this.trashItems]
        .filter((t) => Number(t.expiresAtMs || 0) > now)
        .sort((a, b) => Number(b.deletedAtMs || 0) - Number(a.deletedAtMs || 0))
        .map((t) => ({
          id: Number(t.id),
          item_type: String(t.itemType),
          source_collection: String(t.sourceCollection),
          original_id: Number(t.originalId),
          title: String(t.title),
          subtitle: String(t.subtitle || ''),
          related_count: Array.isArray(t.relatedItems) ? t.relatedItems.length : 0,
          deleted_at_ms: Number(t.deletedAtMs),
          expires_at_ms: Number(t.expiresAtMs),
          remaining_ms: Math.max(0, Number(t.expiresAtMs) - now),
        }));
      return { status: 200, body: { items, count: items.length } };
    }

    const trashRestoreMatch = pathname.match(/^\/trash\/(\d+)\/restore$/);
    if (trashRestoreMatch && method === 'POST') {
      return this.restoreTrashItem(Number(trashRestoreMatch[1]));
    }

    const trashDelMatch = pathname.match(/^\/trash\/(\d+)$/);
    if (trashDelMatch && method === 'DELETE') {
      const trashId = Number(trashDelMatch[1]);
      const target = this.trashItems.find((t) => Number(t.id) === trashId);
      if (!target) return { status: 404, body: { error: 'Trash item not found' } };
      this.trashItems = this.trashItems.filter((t) => Number(t.id) !== trashId);
      await this.purgeTrashDocMediaAndRemove(target);
      this.emitTrashUpdated();
      return { status: 200, body: { ok: true } };
    }

    if (pathname === '/trash' && method === 'DELETE') {
      const all = [...this.trashItems];
      this.trashItems = [];
      await Promise.all(all.map((t) => this.purgeTrashDocMediaAndRemove(t)));
      this.emitTrashUpdated();
      return { status: 200, body: { ok: true } };
    }

    // 16. Firebase Cloud Storage & Free-Tier Quota Estimate (computed from cached state; zero extra reads)
    if (pathname === '/storage/stats' && method === 'GET') {
      const encoder = new TextEncoder();
      const measure = (docs: AnyDoc[]): { bytes: number; docs: number } => {
        let bytes = 0;
        for (const d of docs) {
          bytes += encoder.encode(JSON.stringify(d)).length + 96;
        }
        return { bytes, docs: docs.length };
      };

      const resourcesStat = measure(this.resources);
      const mistakesStat = measure(this.mistakeRecords);
      const flashcardsStat = measure([...this.flashcards, ...this.recallSessions, ...this.revisionItems]);
      const syllabusStat = measure([
        ...this.subjects,
        ...this.chapters,
        ...this.topics,
        ...this.subtopics,
        ...this.journeys,
        ...this.phases,
        ...this.examinations,
        ...this.examSyllabusItems,
        ...this.studyPlans,
        ...this.studyTasks,
        ...this.customTargetPlans,
      ]);
      const trashStat = measure(this.trashItems);
      const otherStat = measure([
        this.settings,
        ...this.notificationPrefs,
        ...this.notifications,
        ...this.focusSessions,
        ...this.appUsageRecords,
        ...this.aiConversations,
        ...this.aiMessages,
        ...this.aiReports,
        ...this.motivationEvents,
      ]);

      const breakdown = [
        { key: 'resources', labelBn: 'রিসোর্স ভল্ট ও ফাইল', labelEn: 'Resource Vault & Files', ...resourcesStat },
        { key: 'mistakes', labelBn: 'ভুলের খাতা ও ছবি', labelEn: 'Mistake Notebook & Photos', ...mistakesStat },
        { key: 'flashcards', labelBn: 'ফ্ল্যাশকার্ড ও রিভিশন', labelEn: 'Flashcards & Revisions', ...flashcardsStat },
        { key: 'syllabus', labelBn: 'সিলেবাস, পরীক্ষা ও প্ল্যান', labelEn: 'Syllabus, Exams & Plans', ...syllabusStat },
        { key: 'trash', labelBn: 'রিসাইকেল বিন (২৪ ঘণ্টা)', labelEn: 'Recycle Bin (24h)', ...trashStat },
        { key: 'other', labelBn: 'ফোকাস, AI ও সেটিংস', labelEn: 'Focus, AI & Settings', ...otherStat },
      ];

      const totalBytes = breakdown.reduce((sum, b) => sum + b.bytes, 0);
      const totalDocs = breakdown.reduce((sum, b) => sum + b.docs, 0);
      const quotaBytes = 1024 * 1024 * 1024; // 1 GiB Firestore Spark Free Tier storage quota
      const remainingBytes = Math.max(0, quotaBytes - totalBytes);
      const usedPercent = Number(((totalBytes / quotaBytes) * 100).toFixed(4));

      return {
        status: 200,
        body: {
          totalBytes,
          quotaBytes,
          remainingBytes,
          usedPercent,
          totalDocs,
          breakdown,
        },
      };
    }

    return { status: 404, body: { error: `Unknown endpoint: ${method} ${pathname}` } };
  }

  private async clearCollections(colNames: string[]): Promise<void> {
    for (const colName of colNames) {
      const docs = await this.listCol(colName);
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = docs.slice(i, i + 400);
        for (const d of chunk) {
          batch.delete(doc(db, 'users', this.uid, colName, String(d.id)));
        }
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, this.userPath(colName));
        }
      }
    }
  }

  private async upsertUsageRecord(entry: {
    recordDate: string;
    appName: string;
    packageName?: string;
    category?: string;
    durationMinutes: number;
    duringFocus?: boolean;
    openCount?: number;
    source?: string;
  }): Promise<number> {
    const src = entry.source || 'manual';
    const existing = this.appUsageRecords.find(
      (r) =>
        r.recordDate === entry.recordDate &&
        String(r.appName).toLowerCase() === entry.appName.toLowerCase() &&
        Boolean(r.duringFocus) === Boolean(entry.duringFocus) &&
        r.source === src
    );

    if (existing && (src === 'android_native' || src === 'import')) {
      const patch = {
        durationMinutes: Math.max(0, Math.round(entry.durationMinutes)),
        openCount: Math.max(1, Math.round(entry.openCount || 1)),
        category: String(entry.category || 'Other').slice(0, 64),
        packageName: String(entry.packageName || '').slice(0, 200),
        lastSyncedAt: new Date().toISOString(),
      };
      Object.assign(existing, patch);
      await this.patchDoc('appUsageRecords', existing.id, patch);
      return Number(existing.id);
    }

    const id = this.genId();
    const docData = {
      id,
      recordDate: entry.recordDate.slice(0, 24),
      appName: entry.appName.slice(0, 160),
      packageName: String(entry.packageName || '').slice(0, 200),
      category: String(entry.category || 'Other').slice(0, 64),
      durationMinutes: Math.max(0, Math.round(entry.durationMinutes)),
      duringFocus: Boolean(entry.duringFocus),
      openCount: Math.max(1, Math.round(entry.openCount || 1)),
      source: src.slice(0, 40),
      lastSyncedAt: new Date().toISOString(),
    };
    this.appUsageRecords.unshift(docData);
    await this.putDoc('appUsageRecords', id, docData);
    return id;
  }

  private async seedHscStarterTemplate(): Promise<{ journeyId: number; subjectCount: number; topicCount: number }> {
    const journeyId = this.genId();
    const journeyDoc = {
      id: journeyId,
      name: 'HSC Science & University Admission Journey',
      startDate: '2025-07-01',
      expectedEndDate: '2027-11-30',
      goals: 'Complete canonical HSC Science Master Syllabus with high conceptual mastery, excel in college internals & HSC board exam, and prepare systematically for University Admission.',
      isActive: true,
    };
    this.journeys.push(journeyDoc);
    await this.putDoc('journeys', journeyId, journeyDoc);

    const phasesDef = [
      { name: 'Year 1 (HSC 1st Paper Foundation)', start: '2025-07-01', end: '2026-06-30', order: 1, adm: false, desc: 'Core foundational concepts and Half-Yearly / Year-End internals' },
      { name: 'Year 2 (HSC 2nd Paper & Pre-Test)', start: '2026-07-01', end: '2027-02-28', order: 2, adm: false, desc: 'Complete 2nd paper, Pre-Test and Model Test cycles' },
      { name: 'HSC Final Revision & Board Exam', start: '2027-03-01', end: '2027-06-30', order: 3, adm: false, desc: 'Full Master Syllabus consolidation and final revision' },
      { name: 'Admission Preparation Phase', start: '2027-07-15', end: '2027-11-30', order: 4, adm: true, desc: 'Post-HSC intensive conceptual speed & accuracy preparation' },
    ];
    const phaseIds: number[] = [];
    for (const p of phasesDef) {
      const pid = this.genId();
      const pDoc = {
        id: pid,
        journeyId,
        name: p.name,
        startDate: p.start,
        endDate: p.end,
        sortOrder: p.order,
        description: p.desc,
        isAdmission: p.adm,
      };
      this.phases.push(pDoc);
      await this.putDoc('phases', pid, pDoc);
      phaseIds.push(pid);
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
            topics: [{ name: 'C3, C4 Cycle & Photophosphorylation', mins: 120, diff: 'hard', imp: 'high' }],
          },
        ],
      },
    ];

    const allTopics: Array<{ id: number; subjectId: number; chapterId: number; name: string }> = [];
    for (let sIdx = 0; sIdx < curriculum.length; sIdx++) {
      const subj = curriculum[sIdx];
      const sid = this.genId();
      const sDoc = { id: sid, name: subj.name, code: subj.code, color: subj.color, sortOrder: sIdx + 1, description: '' };
      this.subjects.push(sDoc);
      await this.putDoc('subjects', sid, sDoc);

      for (let cIdx = 0; cIdx < subj.chapters.length; cIdx++) {
        const chap = subj.chapters[cIdx];
        const cid = this.genId();
        const cDoc = {
          id: cid,
          subjectId: sid,
          name: chap.name,
          sortOrder: cIdx + 1,
          description: '',
          sizeLevel: 'medium',
          difficulty: 'medium',
          progClass: false,
          progNote: false,
          progBook1: false,
          progBook2: false,
          progPractice: false,
          progRevCount: 0,
        };
        this.chapters.push(cDoc);
        await this.putDoc('chapters', cid, cDoc);

        for (let tIdx = 0; tIdx < chap.topics.length; tIdx++) {
          const top = chap.topics[tIdx];
          const tid = this.genId();
          const tDoc = {
            id: tid,
            chapterId: cid,
            name: top.name,
            description: '',
            estimatedMinutes: top.mins,
            actualMinutes: 0,
            difficulty: top.diff,
            importance: top.imp,
            status: 'not_started',
            completionPercent: 0,
            masteryLevel: 0,
            lastStudiedAt: null,
            lastRevisedAt: null,
            notes: '',
            sortOrder: tIdx + 1,
          };
          this.topics.push(tDoc);
          await this.putDoc('topics', tid, tDoc);
          allTopics.push({ id: tid, subjectId: sid, chapterId: cid, name: top.name });
        }
      }
    }

    const today = new Date();
    const plusDays = (d: number) => {
      const dt = new Date(today);
      dt.setDate(dt.getDate() + d);
      return dt.toISOString().slice(0, 10);
    };

    const snapNow = new Date().toISOString();
    const halfId = this.genId();
    const halfDoc = {
      id: halfId,
      phaseId: phaseIds[1],
      name: 'Yearly / Pre-Test Exam',
      category: 'Model Test',
      examDate: plusDays(42),
      examEndDate: null,
      prepStartDate: plusDays(-10),
      syllabusDeadline: plusDays(28),
      revisionDeadline: plusDays(38),
      priority: 'high',
      status: 'active',
      notes: 'Selected core mechanics, organic chemistry, calculus, and cell biology topics from Master Syllabus.',
      isFrozen: false,
      syllabusSnapshotAt: snapNow,
      needsSyncReview: false,
    };
    this.examinations.push(halfDoc);
    await this.putDoc('examinations', halfId, halfDoc);

    const hscId = this.genId();
    const hscDoc = {
      id: hscId,
      phaseId: phaseIds[2],
      name: 'HSC Final Examination',
      category: 'Board Exam',
      examDate: plusDays(160),
      examEndDate: null,
      prepStartDate: plusDays(45),
      syllabusDeadline: plusDays(120),
      revisionDeadline: plusDays(150),
      priority: 'critical',
      status: 'upcoming',
      notes: 'Full canonical Master Syllabus mapped without topic duplication.',
      isFrozen: false,
      syllabusSnapshotAt: snapNow,
      needsSyncReview: false,
    };
    this.examinations.push(hscDoc);
    await this.putDoc('examinations', hscId, hscDoc);

    for (let idx = 0; idx < allTopics.length; idx++) {
      const tp = allTopics[idx];
      if (idx % 2 === 0 || idx < 6) {
        const iid = this.genId();
        const item1 = {
          id: iid,
          examinationId: halfId,
          subjectId: tp.subjectId,
          chapterId: tp.chapterId,
          topicId: tp.id,
          examReadinessPercent: 0,
          isPrepared: false,
          snapshotTopicName: tp.name,
        };
        this.examSyllabusItems.push(item1);
        await this.putDoc('examSyllabusItems', iid, item1);
      }
      const iid2 = this.genId();
      const item2 = {
        id: iid2,
        examinationId: hscId,
        subjectId: tp.subjectId,
        chapterId: tp.chapterId,
        topicId: tp.id,
        examReadinessPercent: 0,
        isPrepared: false,
        snapshotTopicName: tp.name,
      };
      this.examSyllabusItems.push(item2);
      await this.putDoc('examSyllabusItems', iid2, item2);
    }

    return { journeyId, subjectCount: curriculum.length, topicCount: allTopics.length };
  }
}
