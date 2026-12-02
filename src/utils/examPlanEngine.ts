import type { ChapterItem, SubjectItem } from '../types/study';

export interface ChapterProgressSummary {
  chapterId: number;
  subjectId: number;
  subjectName: string;
  subjectColor: string;
  chapterName: string;
  sizeLevel: 'small' | 'medium' | 'large';
  difficulty: 'easy' | 'medium' | 'hard';
  progClass: boolean;
  progNote: boolean;
  progBook1: boolean;
  progBook2: boolean;
  progPractice: boolean;
  progRevCount: number;
  progressPercent: number;
  isFullyCompleted: boolean;
  remainingFraction: number;
  effortWeight: number;
  remainingEffort: number;
}

export interface SubjectPacingSummary {
  subjectId: number;
  subjectName: string;
  subjectColor: string;
  totalChapters: number;
  completedChapters: number;
  remainingChapters: number;
  progressPercent: number;
  perWeek: number;
  perMonth: number;
}

export interface SuggestedPeriodBlock {
  index: number;
  labelBn: string;
  labelEn: string;
  dateRangeLabel: string;
  chapters: ChapterProgressSummary[];
  heavyCount: number;
  lightOrMediumCount: number;
  subjectCount: number;
  totalEffort: number;
}

export interface ComputedTargetPlan {
  totalChapters: number;
  completedChapters: number;
  remainingChapters: number;
  overallProgressPercent: number;
  daysRemaining: number;
  weeksRemaining: number;
  monthsRemaining: number;
  pacingMode: 'weekly' | 'monthly';
  totalPerWeek: number;
  totalPerMonth: number;
  bySubject: SubjectPacingSummary[];
  weeklySuggestions: SuggestedPeriodBlock[];
  monthlySuggestions: SuggestedPeriodBlock[];
}

export type ProgressCalcMode = 'full' | 'class_practice';

export function computeChapterProgress(
  chap: ChapterItem,
  subj: Pick<SubjectItem, 'id' | 'name' | 'color'>,
  mode: ProgressCalcMode = 'full'
): ChapterProgressSummary {
  const progClass = Number(chap.prog_class || 0) === 1;
  const progNote = Number(chap.prog_note || 0) === 1;
  const progBook1 = Number(chap.prog_book_1 || 0) === 1;
  const progBook2 = Number(chap.prog_book_2 || 0) === 1;
  const progPractice = Number(chap.prog_practice || 0) === 1;
  const progRevCount = Math.max(0, Number(chap.prog_rev_count || 0));

  let progressPercent = 0;
  let isFullyCompleted = false;

  if (mode === 'class_practice') {
    // Mode 2: Chapter is complete once Class + Practice (50% + 50%) are done
    const score = (progClass ? 1 : 0) + (progPractice ? 1 : 0);
    progressPercent = Math.round((score / 2) * 100);
    isFullyCompleted = progClass && progPractice;
  } else {
    // Mode 1 (Full): 5 equal stages (20% each): Class, Note, Book (2x), Practice, Revision (3x)
    const stageScore =
      (progClass ? 1 : 0) +
      (progNote ? 1 : 0) +
      ((progBook1 ? 0.5 : 0) + (progBook2 ? 0.5 : 0)) +
      (progPractice ? 1 : 0) +
      Math.min(1, progRevCount / 3);

    progressPercent = Math.round((stageScore / 5) * 100);
    isFullyCompleted =
      progClass && progNote && progBook1 && progBook2 && progPractice && progRevCount >= 3;
  }

  const remainingFraction = Math.max(0, (100 - progressPercent) / 100);

  const sizeLevel = (chap.size_level === 'small' || chap.size_level === 'large' ? chap.size_level : 'medium') as
    | 'small'
    | 'medium'
    | 'large';
  const difficulty = (chap.difficulty === 'easy' || chap.difficulty === 'hard' ? chap.difficulty : 'medium') as
    | 'easy'
    | 'medium'
    | 'hard';

  const sizeWeight = sizeLevel === 'small' ? 1 : sizeLevel === 'large' ? 3 : 2;
  const diffWeight = difficulty === 'easy' ? 1 : difficulty === 'hard' ? 3 : 2;
  const effortWeight = sizeWeight + diffWeight; // 2..6
  const remainingEffort = Number((effortWeight * remainingFraction).toFixed(2));

  return {
    chapterId: chap.id,
    subjectId: subj.id,
    subjectName: subj.name,
    subjectColor: subj.color || '#0D9488',
    chapterName: chap.name,
    sizeLevel,
    difficulty,
    progClass,
    progNote,
    progBook1,
    progBook2,
    progPractice,
    progRevCount,
    progressPercent,
    isFullyCompleted,
    remainingFraction,
    effortWeight,
    remainingEffort,
  };
}

function buildBalancedPeriods(
  remainingChapters: ChapterProgressSummary[],
  periodCount: number,
  unit: 'week' | 'month',
  startDate: Date
): SuggestedPeriodBlock[] {
  if (remainingChapters.length === 0 || periodCount <= 0) return [];

  const cappedPeriods = Math.min(unit === 'week' ? 8 : 6, Math.max(1, periodCount));
  const buckets: ChapterProgressSummary[][] = Array.from({ length: cappedPeriods }, () => []);
  const bucketEfforts = new Array<number>(cappedPeriods).fill(0);
  const bucketSubjects: Array<Set<number>> = Array.from({ length: cappedPeriods }, () => new Set<number>());

  // Interleave heavy/hard chapters with lighter ones across subjects so each period gets a smart combination
  const heavy = remainingChapters
    .filter((c) => c.sizeLevel === 'large' || c.difficulty === 'hard')
    .sort((a, b) => b.remainingEffort - a.remainingEffort);
  const medium = remainingChapters
    .filter((c) => c.sizeLevel !== 'large' && c.difficulty !== 'hard' && (c.sizeLevel === 'medium' || c.difficulty === 'medium'))
    .sort((a, b) => b.remainingEffort - a.remainingEffort);
  const light = remainingChapters
    .filter((c) => c.sizeLevel === 'small' && c.difficulty === 'easy')
    .sort((a, b) => b.remainingEffort - a.remainingEffort);

  const assignList = (list: ChapterProgressSummary[]) => {
    for (const ch of list) {
      let bestIdx = 0;
      let bestScore = Infinity;
      for (let i = 0; i < cappedPeriods; i++) {
        // Prefer lowest current effort + bonus for subject diversity + slight balance by chapter count
        const sameSubjectPenalty = bucketSubjects[i].has(ch.subjectId) ? 1.6 : 0;
        const score = bucketEfforts[i] + buckets[i].length * 0.75 + sameSubjectPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      buckets[bestIdx].push(ch);
      bucketEfforts[bestIdx] += Math.max(1, ch.remainingEffort || ch.effortWeight);
      bucketSubjects[bestIdx].add(ch.subjectId);
    }
  };

  assignList(heavy);
  assignList(medium);
  assignList(light);

  const fmtDate = (d: Date) => d.toISOString().slice(0, 10);

  return buckets
    .map((chapters, i) => {
      const pStart = new Date(startDate);
      const pEnd = new Date(startDate);
      if (unit === 'week') {
        pStart.setDate(pStart.getDate() + i * 7);
        pEnd.setDate(pStart.getDate() + 6);
      } else {
        pStart.setMonth(pStart.getMonth() + i);
        pEnd.setMonth(pStart.getMonth() + 1);
        pEnd.setDate(pEnd.getDate() - 1);
      }
      const heavyCount = chapters.filter((c) => c.sizeLevel === 'large' || c.difficulty === 'hard').length;
      const lightOrMediumCount = chapters.length - heavyCount;
      return {
        index: i + 1,
        labelBn: unit === 'week' ? `সপ্তাহ ${i + 1}` : `মাস ${i + 1}`,
        labelEn: unit === 'week' ? `Week ${i + 1}` : `Month ${i + 1}`,
        dateRangeLabel: `${fmtDate(pStart)} → ${fmtDate(pEnd)}`,
        chapters,
        heavyCount,
        lightOrMediumCount,
        subjectCount: new Set(chapters.map((c) => c.subjectId)).size,
        totalEffort: Number(bucketEfforts[i].toFixed(1)),
      };
    })
    .filter((b) => b.chapters.length > 0);
}

export function computeTargetPlanMetrics(
  chapters: ChapterProgressSummary[],
  targetDateStr: string
): ComputedTargetPlan {
  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);
  const todayMs = new Date(todayStr).getTime();
  const targetMs = new Date(targetDateStr || todayStr).getTime();
  const daysRemaining = Math.max(1, Math.ceil((targetMs - todayMs) / 86400000));
  const weeksRemaining = Math.max(1, Math.ceil(daysRemaining / 7));
  const monthsRemaining = Math.max(1, Number((daysRemaining / 30).toFixed(1)));
  // <= 60 days -> weekly pacing; > 60 days -> monthly pacing
  const pacingMode: 'weekly' | 'monthly' = daysRemaining <= 60 ? 'weekly' : 'monthly';

  const totalChapters = chapters.length;
  const completedChapters = chapters.filter((c) => c.isFullyCompleted).length;
  const remainingChaptersList = chapters.filter((c) => !c.isFullyCompleted);
  const remainingChapters = remainingChaptersList.length;

  const overallProgressPercent =
    totalChapters > 0
      ? Math.round(chapters.reduce((acc, c) => acc + c.progressPercent, 0) / totalChapters)
      : 0;

  // Group by subject
  const subjMap = new Map<number, { name: string; color: string; items: ChapterProgressSummary[] }>();
  for (const ch of chapters) {
    if (!subjMap.has(ch.subjectId)) {
      subjMap.set(ch.subjectId, { name: ch.subjectName, color: ch.subjectColor, items: [] });
    }
    subjMap.get(ch.subjectId)!.items.push(ch);
  }

  const bySubject: SubjectPacingSummary[] = Array.from(subjMap.entries()).map(([subjectId, grp]) => {
    const subjCompleted = grp.items.filter((c) => c.isFullyCompleted).length;
    const subjRemaining = grp.items.length - subjCompleted;
    const subjProgress = Math.round(
      grp.items.reduce((acc, c) => acc + c.progressPercent, 0) / Math.max(1, grp.items.length)
    );
    return {
      subjectId,
      subjectName: grp.name,
      subjectColor: grp.color,
      totalChapters: grp.items.length,
      completedChapters: subjCompleted,
      remainingChapters: subjRemaining,
      progressPercent: subjProgress,
      perWeek: Number((subjRemaining / weeksRemaining).toFixed(1)),
      perMonth: Number((subjRemaining / monthsRemaining).toFixed(1)),
    };
  });

  const totalPerWeek = Number((remainingChapters / weeksRemaining).toFixed(1));
  const totalPerMonth = Number((remainingChapters / monthsRemaining).toFixed(1));

  const weeklySuggestions = buildBalancedPeriods(remainingChaptersList, weeksRemaining, 'week', today);
  const monthlySuggestions = buildBalancedPeriods(
    remainingChaptersList,
    Math.max(1, Math.round(monthsRemaining)),
    'month',
    today
  );

  return {
    totalChapters,
    completedChapters,
    remainingChapters,
    overallProgressPercent,
    daysRemaining,
    weeksRemaining,
    monthsRemaining,
    pacingMode,
    totalPerWeek,
    totalPerMonth,
    bySubject,
    weeklySuggestions,
    monthlySuggestions,
  };
}
