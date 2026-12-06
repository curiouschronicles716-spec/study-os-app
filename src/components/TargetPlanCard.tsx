import React, { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Layers,
  ListChecks,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  computeTargetPlanMetrics,
  type ChapterProgressSummary,
  type ProgressCalcMode,
  type SuggestedPeriodBlock,
} from '../utils/examPlanEngine';

interface TargetPlanCardProps {
  title: string;
  subtitle?: string;
  targetDate: string;
  chapters: ChapterProgressSummary[];
  isBn: boolean;
  calcMode?: ProgressCalcMode;
  onChangeCalcMode?: (mode: ProgressCalcMode) => void;
  emptyMessage?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onAddPeriodToPlanner?: (block: SuggestedPeriodBlock, planTitle: string) => Promise<void>;
}

const SIZE_LABELS_BN: Record<ChapterProgressSummary['sizeLevel'], string> = {
  small: 'ছোট',
  medium: 'মাঝারি',
  large: 'বড়',
};

const SIZE_LABELS_EN: Record<ChapterProgressSummary['sizeLevel'], string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
};

const DIFF_LABELS_BN: Record<ChapterProgressSummary['difficulty'], string> = {
  easy: 'সহজ',
  medium: 'মাঝারি',
  hard: 'কঠিন',
};

const DIFF_LABELS_EN: Record<ChapterProgressSummary['difficulty'], string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

export const TargetPlanCard: React.FC<TargetPlanCardProps> = ({
  title,
  subtitle,
  targetDate,
  chapters,
  isBn,
  calcMode = 'full',
  onChangeCalcMode,
  emptyMessage,
  emptyActionLabel,
  onEmptyAction,
  onEdit,
  onDelete,
  onAddPeriodToPlanner,
}) => {
  const [showSchedule, setShowSchedule] = useState(false);
  const [unitOverride, setUnitOverride] = useState<'auto' | 'weekly' | 'monthly'>('auto');
  const [pushingIdx, setPushingIdx] = useState<number | null>(null);

  const metrics = useMemo(
    () => computeTargetPlanMetrics(chapters, targetDate),
    [chapters, targetDate]
  );

  const activeMode = unitOverride === 'auto' ? metrics.pacingMode : unitOverride;
  const activeSuggestions =
    activeMode === 'weekly' ? metrics.weeklySuggestions : metrics.monthlySuggestions;

  const handlePushPeriod = async (block: SuggestedPeriodBlock) => {
    if (!onAddPeriodToPlanner) return;
    setPushingIdx(block.index);
    try {
      await onAddPeriodToPlanner(block, title);
    } finally {
      setPushingIdx(null);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 min-w-0">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
              {title}
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="inline-flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
              {targetDate}
            </span>
            <span>·</span>
            <span className="font-semibold text-teal-700 dark:text-teal-300">
              {metrics.daysRemaining} {isBn ? 'দিন বাকি' : 'days left'} (
              {metrics.pacingMode === 'weekly'
                ? `${metrics.weeksRemaining} ${isBn ? 'সপ্তাহ' : 'wks'}`
                : `${metrics.monthsRemaining} ${isBn ? 'মাস' : 'mos'}`}
              )
            </span>
            {subtitle && (
              <>
                <span>·</span>
                <span>{subtitle}</span>
              </>
            )}
          </p>
        </div>

        {(onEdit || onDelete) && (
          <div className="flex items-center gap-1 shrink-0">
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                aria-label={isBn ? 'প্ল্যান এডিট করুন' : 'Edit plan'}
                className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-center cursor-pointer shrink-0"
              >
                <Pencil className="w-4 h-4" />
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={onDelete}
                aria-label={isBn ? 'প্ল্যান মুছুন' : 'Delete plan'}
                className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Empty state if no chapters mapped */}
      {chapters.length === 0 ? (
        <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {emptyMessage ||
              (isBn
                ? 'এই পরীক্ষার সিলেবাস এখনো ম্যাপ করা হয়নি। "পরীক্ষার সিলেবাস ম্যাপিং" থেকে টপিক যোগ করলে অটো প্ল্যান তৈরি হবে।'
                : 'No chapters mapped to this exam yet. Map topics in Exam Syllabus Mapping to generate the plan.')}
          </p>
          {emptyActionLabel && onEmptyAction && (
            <button
              type="button"
              onClick={onEmptyAction}
              className="min-h-[40px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium cursor-pointer shrink-0"
            >
              {emptyActionLabel}
            </button>
          )}
        </div>
      ) : (
        <>
          {onChangeCalcMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 text-xs">
              <span className="px-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {isBn ? 'হিসাবের ধরন:' : 'Mode:'}
              </span>
              <div className="grid grid-cols-2 gap-1 flex-1 sm:flex-none">
                <button
                  type="button"
                  onClick={() => onChangeCalcMode('full')}
                  className={`min-h-[32px] px-2.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    calcMode === 'full'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isBn ? 'পূর্ণ ৫ ধাপ' : 'Full 5-Stage'}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeCalcMode('class_practice')}
                  className={`min-h-[32px] px-2.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    calcMode === 'class_practice'
                      ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isBn ? 'ক্লাস + প্র্যাকটিস' : 'Class + Practice'}
                </button>
              </div>
            </div>
          )}

          {/* Progress + Headline Pacing */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 space-y-2 min-w-0">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400 font-medium">
                  {calcMode === 'class_practice'
                    ? isBn
                      ? 'ক্লাস + প্র্যাকটিস থেকে অগ্রগতি'
                      : 'Class + Practice Progress'
                    : isBn
                      ? 'সিলেবাস প্রগ্রেশন থেকে অগ্রগতি'
                      : 'Syllabus Progression'}
                </span>
                <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                  {metrics.overallProgressPercent}%
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-teal-600 dark:bg-teal-500 rounded-full transition-all"
                  style={{ width: `${Math.min(100, metrics.overallProgressPercent)}%` }}
                />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {metrics.completedChapters}/{metrics.totalChapters}{' '}
                {isBn ? 'অধ্যায় সম্পূর্ণ' : 'chapters completed'} ·{' '}
                {metrics.remainingChapters} {isBn ? 'বাকি' : 'remaining'}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-900/60 flex flex-col justify-between min-w-0">
              <span className="text-xs font-medium text-teal-800 dark:text-teal-300">
                {metrics.pacingMode === 'weekly'
                  ? isBn
                    ? 'সাপ্তাহিক লক্ষ্যমাত্রা (সময় কম থাকায়)'
                    : 'Weekly Target Pace'
                  : isBn
                    ? 'মাসিক লক্ষ্যমাত্রা (দীর্ঘমেয়াদী প্ল্যান)'
                    : 'Monthly Target Pace'}
              </span>
              {metrics.remainingChapters === 0 ? (
                <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                  {isBn ? 'সব অধ্যায় সম্পন্ন হয়েছে!' : 'All chapters completed!'}
                </p>
              ) : (
                <>
                  <p className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums mt-1">
                    {metrics.pacingMode === 'weekly'
                      ? isBn
                        ? `সপ্তাহে ~${metrics.totalPerWeek}টি অধ্যায়`
                        : `~${metrics.totalPerWeek} chapters / week`
                      : isBn
                        ? `মাসে ~${metrics.totalPerMonth}টি অধ্যায়`
                        : `~${metrics.totalPerMonth} chapters / month`}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                    {metrics.pacingMode === 'weekly'
                      ? isBn
                        ? `মাসে ~${metrics.totalPerMonth}টি হারে`
                        : `~${metrics.totalPerMonth} / month`
                      : isBn
                        ? `অর্থাৎ সপ্তাহে ~${metrics.totalPerWeek}টি অধ্যায়`
                        : `~${metrics.totalPerWeek} chapters / week`}
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Subject-wise Breakdown */}
          <div className="space-y-2 min-w-0">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                {isBn ? 'বিষয়ভিত্তিক টার্গেট ও প্রগ্রেস' : 'Subject-wise Pacing & Progress'}
              </span>
              <span className="text-slate-500 dark:text-slate-400 font-normal">
                {metrics.pacingMode === 'weekly'
                  ? isBn
                    ? 'সপ্তাহে কতটি শেষ করতে হবে'
                    : 'Chapters / week'
                  : isBn
                    ? 'মাসে কতটি শেষ করতে হবে'
                    : 'Chapters / month'}
              </span>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
              {metrics.bySubject.map((subj) => (
                <div
                  key={subj.subjectId}
                  className="px-3.5 py-2.5 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: subj.subjectColor }}
                      />
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words">
                        {subj.subjectName}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums shrink-0">
                        {subj.completedChapters}/{subj.totalChapters} ({subj.progressPercent}%)
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden max-w-md">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.min(100, subj.progressPercent)}%`,
                          backgroundColor: subj.subjectColor,
                        }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 text-xs font-mono tabular-nums">
                    <span className="text-slate-500 dark:text-slate-400">
                      {isBn ? `বাকি ${subj.remainingChapters}টি` : `${subj.remainingChapters} left`}
                    </span>
                    <span className="font-bold text-teal-700 dark:text-teal-300">
                      {subj.remainingChapters === 0
                        ? isBn
                          ? 'সম্পন্ন'
                          : 'Done'
                        : metrics.pacingMode === 'weekly'
                          ? isBn
                            ? `সপ্তাহে ${subj.perWeek}টি`
                            : `${subj.perWeek}/wk`
                          : isBn
                            ? `মাসে ${subj.perMonth}টি`
                            : `${subj.perMonth}/mo`}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Smart Balanced Combination Schedule */}
          {metrics.remainingChapters > 0 && (
            <div className="pt-1 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowSchedule((v) => !v)}
                  className="min-h-[40px] px-3.5 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/50 dark:bg-teal-950/20 text-xs font-semibold text-teal-700 dark:text-teal-300 inline-flex items-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {showSchedule
                      ? isBn
                        ? 'সাজেস্টেড কম্বিনেশন লুকান'
                        : 'Hide Balanced Combination Plan'
                      : isBn
                        ? 'ব্যালান্সড কম্বিনেশন প্ল্যান দেখুন (বড়+ছোট / সহজ+কঠিন)'
                        : 'View Balanced Combination Schedule'}
                  </span>
                  {showSchedule ? (
                    <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>

                {showSchedule && (
                  <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs">
                    {(['auto', 'weekly', 'monthly'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setUnitOverride(mode)}
                        className={`min-h-[32px] px-2.5 rounded-lg font-medium cursor-pointer transition-colors ${
                          unitOverride === mode
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {mode === 'auto'
                          ? isBn
                            ? 'অটো'
                            : 'Auto'
                          : mode === 'weekly'
                            ? isBn
                              ? 'সাপ্তাহিক'
                              : 'Weekly'
                            : isBn
                              ? 'মাসিক'
                              : 'Monthly'}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {showSchedule && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isBn
                      ? 'প্রতিটি ধাপে বড়/কঠিন অধ্যায়ের সাথে ছোট/সহজ অধ্যায় এবং ভিন্ন ভিন্ন বিষয় মিলিয়ে ভারসাম্যপূর্ণ কম্বিনেশন সাজানো হয়েছে:'
                      : 'Each period mixes heavy/hard chapters with lighter ones across subjects for sustainable workload:'}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {activeSuggestions.map((block) => (
                      <div
                        key={`${activeMode}-${block.index}`}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-2.5 min-w-0"
                      >
                        <div className="flex items-start justify-between gap-2 min-w-0">
                          <div className="min-w-0">
                            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                              {isBn ? block.labelBn : block.labelEn}
                            </h4>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              {block.dateRangeLabel} · {block.chapters.length}{' '}
                              {isBn ? 'অধ্যায়' : 'ch'} · {block.heavyCount}{' '}
                              {isBn ? 'ভারী/কঠিন' : 'heavy'} + {block.lightOrMediumCount}{' '}
                              {isBn ? 'হালকা/মাঝারি' : 'light/med'}
                            </p>
                          </div>

                          {onAddPeriodToPlanner && (
                            <button
                              type="button"
                              disabled={pushingIdx === block.index}
                              onClick={() => handlePushPeriod(block)}
                              className="min-h-[34px] px-2.5 rounded-lg border border-teal-600 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
                            >
                              <Plus className="w-3 h-3" />
                              <span>
                                {pushingIdx === block.index
                                  ? isBn
                                    ? 'যোগ হচ্ছে...'
                                    : 'Adding...'
                                  : isBn
                                    ? 'প্ল্যানারে যোগ'
                                    : 'To Planner'}
                              </span>
                            </button>
                          )}
                        </div>

                        <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                          {block.chapters.map((ch) => (
                            <div
                              key={ch.chapterId}
                              className="py-1.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2 min-w-0 text-xs"
                            >
                              <div className="flex items-start gap-2 min-w-0 flex-1">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0 mt-1.5"
                                  style={{ backgroundColor: ch.subjectColor }}
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="font-medium text-slate-800 dark:text-slate-200 leading-snug break-words">
                                    {ch.chapterName}
                                  </p>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400 break-words">
                                    {ch.subjectName} ·{' '}
                                    {isBn
                                      ? `${SIZE_LABELS_BN[ch.sizeLevel]} · ${DIFF_LABELS_BN[ch.difficulty]}`
                                      : `${SIZE_LABELS_EN[ch.sizeLevel]} · ${DIFF_LABELS_EN[ch.difficulty]}`}
                                  </p>
                                </div>
                              </div>
                              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                                {ch.progressPercent}%
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {metrics.remainingChapters === 0 && (
            <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 font-medium pt-1">
              <ListChecks className="w-4 h-4 shrink-0" />
              <span>
                {calcMode === 'class_practice'
                  ? isBn
                    ? 'এই পরিকল্পনার সব অধ্যায়ের ক্লাস ও প্র্যাকটিস সম্পন্ন হয়েছে।'
                    : 'All chapters in this plan have completed Class + Practice.'
                  : isBn
                    ? 'এই পরিকল্পনার সব অধ্যায়ের ক্লাস, নোট, ২× বই, প্র্যাকটিস ও ৩× রিভিশন সম্পন্ন হয়েছে।'
                    : 'All chapters in this plan have completed all 5 progression stages.'}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
};
