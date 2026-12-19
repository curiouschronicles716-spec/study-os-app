import type { ChapterItem, ExamItem, SubjectItem } from '../types/study';
import { computeChapterProgress } from './examPlanEngine';

export type PeriodPlanType = 'weekly' | 'monthly';

export interface PeriodTargetItem {
  id: string;
  kind: 'chapter' | 'custom';
  subjectId: number | null;
  chapterId: number | null;
  title: string;
  done: boolean;
  estHours: number;
}

export interface ParsedPeriodRange {
  startDate: string;
  endDate: string;
  daysCount: number;
  periodKey: string;
  isLegacyKey: boolean;
}

export interface SmartChapterSuggestion {
  subjectId: number;
  subjectName: string;
  subjectColor: string;
  chapterId: number;
  chapterName: string;
  sizeLevel: 'small' | 'medium' | 'large';
  difficulty: 'easy' | 'medium' | 'hard';
  progressPercent: number;
  estHours: number;
  reasonBn: string;
  reasonEn: string;
  examMatched: boolean;
}

export interface OverloadAnalysis {
  severity: 'ok' | 'warning' | 'danger';
  totalPlannedHours: number;
  dailyAverageHours: number;
  heavyChapterCount: number;
  recommendedMaxHeavy: number;
  messageBn: string;
  messageEn: string;
}

export interface RangeExamAlert {
  id: number;
  name: string;
  category: string;
  examDate: string;
  daysUntil: number;
  inRange: boolean;
  avgReadiness: number;
}

const STRUCTURED_PREFIX = '@sp:';

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return new Date().toISOString().slice(0, 10);
  dt.setDate(dt.getDate() + deltaDays);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayIsoLocal(): string {
  const dt = new Date();
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDefaultRollingRange(type: PeriodPlanType, anchorIso?: string): { startDate: string; endDate: string } {
  const startDate = anchorIso && /^\d{4}-\d{2}-\d{2}$/.test(anchorIso) ? anchorIso : getTodayIsoLocal();
  const endDate = addDaysIso(startDate, type === 'weekly' ? 6 : 29);
  return { startDate, endDate };
}

export function getCurrentCalendarRange(type: PeriodPlanType): { startDate: string; endDate: string } {
  const now = new Date();
  if (type === 'weekly') {
    const day = now.getDay(); // 0=Sun..6=Sat; week starts Sat or Sun? In BD/standard, let's start Sat (day===6 -> 0, else day+1) or Mon? Standard: Saturday start in BD or Sunday? Let's use Saturday as start if bn? Keep simple: Sunday/Saturday? Actually ISO Monday or Saturday: let's compute current Sat..Fri in BD/academic week! Wait: (day + 1) % 7 days back from Sat.
    const daysSinceSat = (day + 1) % 7;
    const sat = new Date(now);
    sat.setDate(now.getDate() - daysSinceSat);
    const startDate = `${sat.getFullYear()}-${String(sat.getMonth() + 1).padStart(2, '0')}-${String(sat.getDate()).padStart(2, '0')}`;
    return { startDate, endDate: addDaysIso(startDate, 6) };
  }
  const y = now.getFullYear();
  const m = now.getMonth();
  const startDate = `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const lastDay = new Date(y, m + 1, 0);
  const endDate = `${lastDay.getFullYear()}-${String(lastDay.getMonth() + 1).padStart(2, '0')}-${String(lastDay.getDate()).padStart(2, '0')}`;
  return { startDate, endDate };
}

export function formatRangeKey(startDate: string, endDate: string): string {
  const s = startDate.slice(0, 10);
  const e = endDate < s ? s : endDate.slice(0, 10);
  return `${s}..${e}`;
}

export function diffDaysInclusive(startDate: string, endDate: string): number {
  const s = new Date(`${startDate}T00:00:00`).getTime();
  const e = new Date(`${endDate}T00:00:00`).getTime();
  if (Number.isNaN(s) || Number.isNaN(e)) return 1;
  return Math.max(1, Math.round((e - s) / 86400000) + 1);
}

export function parsePeriodRangeKey(periodKey: string, planType: PeriodPlanType | string): ParsedPeriodRange {
  const raw = String(periodKey || '').trim();
  const rangeMatch = raw.match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/);
  if (rangeMatch) {
    const startDate = rangeMatch[1];
    const endDate = rangeMatch[2] >= startDate ? rangeMatch[2] : startDate;
    return {
      startDate,
      endDate,
      daysCount: diffDaysInclusive(startDate, endDate),
      periodKey: `${startDate}..${endDate}`,
      isLegacyKey: false,
    };
  }

  const monthMatch = raw.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const year = Number(monthMatch[1]);
    const monthIdx = Number(monthMatch[2]) - 1;
    const startDate = `${monthMatch[1]}-${monthMatch[2]}-01`;
    const last = new Date(year, monthIdx + 1, 0);
    const endDate = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
    return {
      startDate,
      endDate,
      daysCount: diffDaysInclusive(startDate, endDate),
      periodKey: raw,
      isLegacyKey: true,
    };
  }

  const dayMatch = raw.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (dayMatch) {
    const startDate = dayMatch[1];
    const endDate = addDaysIso(startDate, planType === 'monthly' ? 29 : 6);
    return {
      startDate,
      endDate,
      daysCount: diffDaysInclusive(startDate, endDate),
      periodKey: raw,
      isLegacyKey: true,
    };
  }

  const fallback = getDefaultRollingRange(planType === 'monthly' ? 'monthly' : 'weekly');
  return {
    ...fallback,
    daysCount: diffDaysInclusive(fallback.startDate, fallback.endDate),
    periodKey: formatRangeKey(fallback.startDate, fallback.endDate),
    isLegacyKey: false,
  };
}

export function formatShortDateLabel(isoDate: string, isBn: boolean): string {
  const dt = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString(isBn ? 'bn-BD' : 'en-US', {
    day: 'numeric',
    month: 'short',
  });
}

export function estimateChapterHours(chap: ChapterItem, subject: Pick<SubjectItem, 'id' | 'name' | 'color'>): number {
  const summary = computeChapterProgress(chap, subject, 'full');
  const baseBySize = summary.sizeLevel === 'small' ? 2.5 : summary.sizeLevel === 'large' ? 7 : 4.5;
  const multByDiff = summary.difficulty === 'easy' ? 0.85 : summary.difficulty === 'hard' ? 1.25 : 1;
  const remainingScale = Math.max(0.25, summary.remainingFraction);
  const raw = baseBySize * multByDiff * remainingScale;
  return Math.max(1, Math.round(raw * 2) / 2);
}

export function makeTargetId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function parsePeriodGoals(raw: unknown): PeriodTargetItem[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }

  return arr
    .map((entry, idx): PeriodTargetItem | null => {
      if (typeof entry === 'string') {
        const str = entry.trim();
        if (!str) return null;
        if (str.startsWith(STRUCTURED_PREFIX)) {
          try {
            const obj = JSON.parse(str.slice(STRUCTURED_PREFIX.length)) as Record<string, unknown>;
            const title = String(obj.t || '').trim();
            if (!title) return null;
            return {
              id: String(obj.i || `g_${idx}`),
              kind: obj.k === 'c' ? 'chapter' : 'custom',
              subjectId: typeof obj.s === 'number' ? obj.s : null,
              chapterId: typeof obj.c === 'number' ? obj.c : null,
              title,
              done: Boolean(obj.d),
              estHours: Math.max(0, Number(obj.h || 0)),
            };
          } catch {
            // Fall back to plain string if JSON malformed
          }
        }
        return {
          id: `legacy_${idx}`,
          kind: 'custom',
          subjectId: null,
          chapterId: null,
          title: str,
          done: false,
          estHours: 0,
        };
      }
      if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const title = String(obj.title || obj.t || '').trim();
        if (!title) return null;
        return {
          id: String(obj.id || obj.i || `obj_${idx}`),
          kind: obj.kind === 'chapter' || obj.k === 'c' ? 'chapter' : 'custom',
          subjectId: typeof obj.subjectId === 'number' ? obj.subjectId : null,
          chapterId: typeof obj.chapterId === 'number' ? obj.chapterId : null,
          title,
          done: Boolean(obj.done ?? obj.d),
          estHours: Math.max(0, Number(obj.estHours ?? obj.h ?? 0)),
        };
      }
      return null;
    })
    .filter((item): item is PeriodTargetItem => Boolean(item));
}

export function serializePeriodGoals(items: PeriodTargetItem[]): string[] {
  return items.slice(0, 40).map((item) => {
    let maxTitleLen = 180;
    const buildStr = (len: number) => {
      const payload: Record<string, unknown> = {
        i: String(item.id || makeTargetId()).slice(0, 16),
        k: item.kind === 'chapter' ? 'c' : 'x',
        t: item.title.trim().slice(0, len),
        d: item.done ? 1 : 0,
        h: Math.max(0, Math.round(Number(item.estHours || 0) * 10) / 10),
      };
      if (item.subjectId) payload.s = Number(item.subjectId);
      if (item.chapterId) payload.c = Number(item.chapterId);
      return `${STRUCTURED_PREFIX}${JSON.stringify(payload)}`;
    };

    let serialized = buildStr(maxTitleLen);
    while (serialized.length > 295 && maxTitleLen > 24) {
      maxTitleLen -= 25;
      serialized = buildStr(maxTitleLen);
    }
    return serialized.slice(0, 300);
  });
}

export function computeSmartChapterSuggestions(params: {
  subjects: SubjectItem[];
  exams: Array<{
    exam: ExamItem;
    items?: Array<{ topic_id: number }>;
  }>;
  currentItems: PeriodTargetItem[];
  startDate: string;
  endDate: string;
  limit?: number;
}): SmartChapterSuggestion[] {
  const { subjects, exams, currentItems, startDate, endDate, limit = 6 } = params;
  const alreadyChapterIds = new Set(
    currentItems.map((it) => it.chapterId).filter((id): id is number => typeof id === 'number')
  );

  // Collect topic IDs belonging to exams within or shortly after the selected range
  const relevantEnd = addDaysIso(endDate, 21);
  const urgentTopicIds = new Set<number>();
  for (const bundle of exams) {
    const d = bundle.exam?.exam_date || '';
    if (d && d >= startDate && d <= relevantEnd && Array.isArray(bundle.items)) {
      for (const item of bundle.items) {
        urgentTopicIds.add(Number(item.topic_id));
      }
    }
  }

  interface ScoredCandidate extends SmartChapterSuggestion {
    score: number;
  }
  const candidates: ScoredCandidate[] = [];

  for (const subj of subjects) {
    for (const chap of subj.chapters || []) {
      if (alreadyChapterIds.has(chap.id)) continue;
      const summary = computeChapterProgress(chap, subj, 'full');
      if (summary.isFullyCompleted && summary.progressPercent >= 100) continue;

      const hasUrgentExam = (chap.topics || []).some((tp) => urgentTopicIds.has(tp.id));
      const estHours = estimateChapterHours(chap, subj);

      // Score: prioritize exam-mapped chapters, mid-progress chapters (momentum), and reasonable effort
      let score = 0;
      if (hasUrgentExam) score += 50;
      if (summary.progressPercent > 0 && summary.progressPercent < 100) score += 20;
      score += Math.max(0, 15 - summary.remainingEffort);

      const reasonBn = hasUrgentExam
        ? `আসন্ন পরীক্ষার সিলেবাস · ${summary.progressPercent}% সম্পন্ন`
        : summary.progressPercent > 0
        ? `চলমান অধ্যায় (${summary.progressPercent}% সম্পন্ন) · শেষ করা সহজ`
        : `সিলেবাসের বাকি অধ্যায় · আনুমানিক ${estHours} ঘণ্টা`;

      const reasonEn = hasUrgentExam
        ? `Upcoming exam syllabus · ${summary.progressPercent}% done`
        : summary.progressPercent > 0
        ? `In progress (${summary.progressPercent}% done) · ready to finish`
        : `Pending syllabus · est. ${estHours}h`;

      candidates.push({
        subjectId: subj.id,
        subjectName: subj.name,
        subjectColor: subj.color || '#0D9488',
        chapterId: chap.id,
        chapterName: chap.name,
        sizeLevel: summary.sizeLevel,
        difficulty: summary.difficulty,
        progressPercent: summary.progressPercent,
        estHours,
        reasonBn,
        reasonEn,
        examMatched: hasUrgentExam,
        score,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Pick balanced across subjects first
  const picked: SmartChapterSuggestion[] = [];
  const subjCount = new Map<number, number>();
  for (const cand of candidates) {
    if (picked.length >= limit) break;
    const count = subjCount.get(cand.subjectId) ?? 0;
    if (count >= 2 && candidates.length > limit) continue;
    picked.push(cand);
    subjCount.set(cand.subjectId, count + 1);
  }
  if (picked.length < limit) {
    const pickedIds = new Set(picked.map((p) => p.chapterId));
    for (const cand of candidates) {
      if (picked.length >= limit) break;
      if (!pickedIds.has(cand.chapterId)) {
        picked.push(cand);
      }
    }
  }

  return picked;
}

export function computeOverloadAnalysis(params: {
  items: PeriodTargetItem[];
  targetHours: number;
  daysCount: number;
  subjects: SubjectItem[];
}): OverloadAnalysis {
  const { items, targetHours, daysCount, subjects } = params;
  const safeDays = Math.max(1, daysCount);

  const chapterMap = new Map<number, { sizeLevel: string; difficulty: string }>();
  for (const subj of subjects) {
    for (const ch of subj.chapters || []) {
      chapterMap.set(ch.id, {
        sizeLevel: ch.size_level || 'medium',
        difficulty: ch.difficulty || 'medium',
      });
    }
  }

  const remainingItems = items.filter((it) => !it.done);
  const itemHoursSum = items.reduce((sum, it) => sum + Math.max(0, Number(it.estHours || 0)), 0);
  const totalPlannedHours = Number(Math.max(itemHoursSum, Number(targetHours || 0)).toFixed(1));
  const dailyAverageHours = Number((totalPlannedHours / safeDays).toFixed(1));

  let heavyChapterCount = 0;
  for (const it of remainingItems) {
    if (it.chapterId && chapterMap.has(it.chapterId)) {
      const meta = chapterMap.get(it.chapterId)!;
      if (meta.sizeLevel === 'large' || meta.difficulty === 'hard') {
        heavyChapterCount += 1;
      }
    }
  }

  const weeksSpan = Math.max(1, safeDays / 7);
  const recommendedMaxHeavy = Math.max(2, Math.round(weeksSpan * 3));
  const heavyDensityHigh = heavyChapterCount > recommendedMaxHeavy;
  const heavyDensityDanger = heavyChapterCount > Math.round(recommendedMaxHeavy * 1.6);

  if (dailyAverageHours > 8 || (heavyDensityDanger && dailyAverageHours > 5.5)) {
    return {
      severity: 'danger',
      totalPlannedHours,
      dailyAverageHours,
      heavyChapterCount,
      recommendedMaxHeavy,
      messageBn: `উচ্চ চাপ সতর্কতা: এই ${safeDays} দিনে গড়ে প্রতিদিন ${dailyAverageHours} ঘণ্টা পড়া লাগবে এবং ${heavyChapterCount}টি বড়/কঠিন অধ্যায় বাকি আছে। লক্ষ্য কিছুটা কমিয়ে বা সময় বাড়িয়ে নিন।`,
      messageEn: `High overload: ${dailyAverageHours}h/day pace across ${safeDays} days with ${heavyChapterCount} heavy chapters remaining. Consider trimming scope or extending dates.`,
    };
  }

  if (dailyAverageHours > 5.5 || heavyDensityHigh) {
    return {
      severity: 'warning',
      totalPlannedHours,
      dailyAverageHours,
      heavyChapterCount,
      recommendedMaxHeavy,
      messageBn: `মাঝারি-বেশি চাপ: দৈনিক গড় ${dailyAverageHours} ঘণ্টা${heavyDensityHigh ? ` ও ${heavyChapterCount}টি ভারী অধ্যায়` : ''}—প্রতিদিন রুটিনে পর্যাপ্ত রিভিশন ও বিরতি রাখুন।`,
      messageEn: `Elevated load: ${dailyAverageHours}h/day pace${heavyDensityHigh ? ` with ${heavyChapterCount} heavy chapters` : ''}. Keep daily buffer and revision slots.`,
    };
  }

  return {
    severity: 'ok',
    totalPlannedHours,
    dailyAverageHours,
    heavyChapterCount,
    recommendedMaxHeavy,
    messageBn: `ভারসাম্যপূর্ণ প্ল্যান: ${safeDays} দিনে দৈনিক গড় ${dailyAverageHours} ঘণ্টা চাপ।`,
    messageEn: `Balanced plan: ${dailyAverageHours}h/day average pace across ${safeDays} days.`,
  };
}

export function findExamsInOrNearRange(params: {
  exams: Array<{ exam: ExamItem; avgExamReadiness: number }>;
  startDate: string;
  endDate: string;
}): RangeExamAlert[] {
  const { exams, startDate, endDate } = params;
  const todayIso = getTodayIsoLocal();
  const nearLimit = addDaysIso(endDate, 14);
  const todayMs = new Date(`${todayIso}T00:00:00`).getTime();

  return exams
    .filter((b) => {
      const d = b.exam?.exam_date || '';
      return d && d >= startDate && d <= nearLimit;
    })
    .map((b) => {
      const d = b.exam.exam_date;
      const dMs = new Date(`${d}T00:00:00`).getTime();
      const daysUntil = Math.max(0, Math.round((dMs - todayMs) / 86400000));
      return {
        id: b.exam.id,
        name: b.exam.name,
        category: b.exam.category,
        examDate: d,
        daysUntil,
        inRange: d >= startDate && d <= endDate,
        avgReadiness: Math.round(b.avgExamReadiness || 0),
      };
    })
    .sort((a, b) => a.examDate.localeCompare(b.examDate));
}
