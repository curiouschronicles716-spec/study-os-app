import React, { useCallback, useEffect, useState } from 'react';
import { Clock, RotateCcw, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { TrashItemRecord, TrashItemType } from '../types/study';
import { apiFetch } from '../utils/apiClient';
import { safeReadJson } from '../utils/safeFetch';

interface TrashBinPanelProps {
  compact?: boolean;
}

const TYPE_LABELS: Record<TrashItemType, { bn: string; en: string }> = {
  subject: { bn: 'বিষয়', en: 'Subject' },
  chapter: { bn: 'অধ্যায়', en: 'Chapter' },
  topic: { bn: 'টপিক', en: 'Topic' },
  subtopic: { bn: 'সাবটপিক', en: 'Subtopic' },
  phase: { bn: 'একাডেমিক ফেজ', en: 'Phase' },
  examination: { bn: 'পরীক্ষা', en: 'Exam' },
  customTargetPlan: { bn: 'এক্সাম প্ল্যান', en: 'Target Plan' },
  studyPlan: { bn: 'স্টাডি প্ল্যান', en: 'Study Plan' },
  studyTask: { bn: 'টাস্ক', en: 'Study Task' },
  revisionItem: { bn: 'রিভিশন', en: 'Revision' },
  flashcard: { bn: 'ফ্ল্যাশকার্ড', en: 'Flashcard' },
  mistakeRecord: { bn: 'ভুলের খাতা', en: 'Mistake' },
  resource: { bn: 'রিসোর্স', en: 'Resource' },
  aiConversation: { bn: 'AI চ্যাট', en: 'AI Chat' },
};

function formatRemaining(ms: number, isBn: boolean): string {
  const clamped = Math.max(0, ms);
  const totalMins = Math.floor(clamped / 60000);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs <= 0 && mins <= 0) {
    return isBn ? '১ মিনিটের কম বাকি' : '<1m left';
  }
  if (hrs <= 0) {
    return isBn ? `${mins} মি. বাকি` : `${mins}m left`;
  }
  return isBn ? `${hrs} ঘ. ${mins} মি. বাকি` : `${hrs}h ${mins}m left`;
}

export const TrashBinPanel: React.FC<TrashBinPanelProps> = ({ compact = false }) => {
  const { language, dataVersion, bumpDataVersion, showActionFeedback, refreshTrashCount } = useApp();
  const isBn = language === 'bn';

  const [items, setItems] = useState<TrashItemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadTrash = useCallback(async () => {
    try {
      const res = await apiFetch('/api/trash');
      if (res.ok) {
        const data = await safeReadJson<{ items?: TrashItemRecord[] }>(res, {});
        setItems(Array.isArray(data.items) ? data.items : []);
      }
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTrash();
  }, [loadTrash, dataVersion]);

  useEffect(() => {
    const onTrashChanged = () => {
      loadTrash();
    };
    window.addEventListener('studyos-trash-updated', onTrashChanged);
    return () => window.removeEventListener('studyos-trash-updated', onTrashChanged);
  }, [loadTrash]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (items.some((item) => item.expires_at_ms <= now)) {
        loadTrash();
      }
    }, 30000);
    return () => window.clearInterval(timer);
  }, [items, loadTrash]);

  const handleRestore = async (item: TrashItemRecord) => {
    setBusyId(item.id);
    try {
      const res = await apiFetch(`/api/trash/${item.id}/restore`, { method: 'POST' });
      const out = await safeReadJson<{ ok?: boolean; error?: string }>(res, {});
      if (!res.ok) {
        throw new Error(out.error || 'Restore failed');
      }
      await loadTrash();
      await refreshTrashCount();
      bumpDataVersion();
      showActionFeedback(
        isBn ? `পুনরুদ্ধার সম্পন্ন হয়েছে: ${item.title}` : `Restored: ${item.title}`,
        'success'
      );
    } catch (err) {
      showActionFeedback((err as Error).message, 'error');
      await loadTrash();
    } finally {
      setBusyId(null);
    }
  };

  const handlePermanentDelete = async (item: TrashItemRecord) => {
    setBusyId(item.id);
    try {
      const res = await apiFetch(`/api/trash/${item.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Delete failed');
      await loadTrash();
      await refreshTrashCount();
      showActionFeedback(
        isBn ? `চিরতরে মুছে ফেলা হয়েছে: ${item.title}` : `Permanently deleted: ${item.title}`,
        'info'
      );
    } catch (err) {
      showActionFeedback((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleEmptyTrash = async () => {
    setBusyId(-1);
    try {
      const res = await apiFetch('/api/trash', { method: 'DELETE' });
      if (!res.ok) throw new Error('Empty trash failed');
      setConfirmEmpty(false);
      setItems([]);
      await refreshTrashCount();
      showActionFeedback(isBn ? 'রিসাইকেল বিন খালি করা হয়েছে।' : 'Recycle Bin emptied.', 'info');
    } catch (err) {
      showActionFeedback((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isBn
            ? 'ডিলিট করা সব ডেটা এখানে ২৪ ঘণ্টা পর্যন্ত থাকবে, এরপর স্বয়ংক্রিয়ভাবে চিরতরে মুছে যাবে।'
            : 'Deleted items stay here for 24 hours before being permanently deleted automatically.'}
        </p>
        {items.length > 0 && (
          confirmEmpty ? (
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                disabled={busyId === -1}
                onClick={handleEmptyTrash}
                className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white font-medium cursor-pointer disabled:opacity-50"
              >
                {isBn ? 'সব চিরতরে মুছুন' : 'Delete All Forever'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmEmpty(false)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmEmpty(true)}
              className="px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-xs font-medium hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer shrink-0"
            >
              {isBn ? 'সব খালি করুন' : 'Empty Bin'}
            </button>
          )
        )}
      </div>

      {loading ? (
        <p className="py-8 text-center text-xs text-slate-400">
          {isBn ? 'লোড হচ্ছে...' : 'Loading...'}
        </p>
      ) : items.length === 0 ? (
        <div className="py-8 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-1.5">
          <Trash2 className="w-6 h-6 text-slate-300 dark:text-slate-600 mx-auto" />
          <p className="text-xs font-medium text-slate-500">
            {isBn ? 'রিসাইকেল বিন খালি আছে' : 'Recycle Bin is empty'}
          </p>
          <p className="text-[11px] text-slate-400">
            {isBn
              ? 'কোনো কিছু ডিলিট করলে ২৪ ঘণ্টা পর্যন্ত এখান থেকে পুনরুদ্ধার করতে পারবেন।'
              : 'Anything you delete can be restored here within 24 hours.'}
          </p>
        </div>
      ) : (
        <div className={`space-y-2 ${compact ? 'max-h-80 overflow-y-auto pr-1' : ''}`}>
          {items.map((item) => {
            const typeMeta = TYPE_LABELS[item.item_type] || { bn: item.item_type, en: item.item_type };
            const remMs = Math.max(0, item.expires_at_ms - nowMs);
            const isBusy = busyId === item.id || busyId === -1;
            return (
              <div
                key={item.id}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/70 border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 text-[10px] font-semibold">
                      {isBn ? typeMeta.bn : typeMeta.en}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-amber-600 dark:text-amber-400">
                      <Clock className="w-3 h-3" />
                      <span>{formatRemaining(remMs, isBn)}</span>
                    </span>
                    {item.related_count > 0 && (
                      <span className="text-[11px] text-slate-400">
                        {isBn ? `(+${item.related_count}টি সংযুক্ত)` : `(+${item.related_count} linked)`}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words line-clamp-2">
                    {item.title}
                  </p>
                  {item.subtitle && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {item.subtitle}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy || remMs <= 0}
                    onClick={() => handleRestore(item)}
                    className="min-h-[36px] px-3 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{isBn ? 'পুনরুদ্ধার' : 'Restore'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handlePermanentDelete(item)}
                    aria-label={isBn ? 'চিরতরে মুছুন' : 'Delete Forever'}
                    title={isBn ? 'চিরতরে মুছুন' : 'Delete Forever'}
                    className="min-h-[36px] min-w-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 hover:border-rose-300 dark:hover:border-rose-800 inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
