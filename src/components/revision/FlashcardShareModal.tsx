import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Share2, Upload, X } from 'lucide-react';
import type { SubjectItem } from '../../types/study';
import { apiFetch } from '../../utils/apiClient';
import { safeReadJson } from '../../utils/safeFetch';
import { FormattedStudyText, normalizeSearchableStudyText } from '../FormattedStudyText';

export interface ShareFlashcardItem {
  id: number;
  subject_id: number | null;
  chapter_id: number | null;
  topic_id: number | null;
  subject_name?: string;
  chapter_name?: string;
  topic_name?: string;
  question: string;
  answer: string;
  difficulty: string;
  stars?: number;
  review_count: number;
}

interface ParsedImportCard {
  question: string;
  answer: string;
  difficulty: string;
  stars: number;
  subject_id: number | null;
  chapter_id: number | null;
  topic_id: number | null;
  subject_name?: string;
  chapter_name?: string;
  topic_name?: string;
}

interface FlashcardShareModalProps {
  open: boolean;
  onClose: () => void;
  allCards: ShareFlashcardItem[];
  filteredCards: ShareFlashcardItem[];
  hasActiveFilter: boolean;
  subjects: SubjectItem[];
  chapters: Array<{ id: number; name: string; subjectId: number; subjectName: string }>;
  topics: Array<{
    id: number;
    name: string;
    subjectId: number;
    chapterId: number;
    subjectName: string;
    chapterName: string;
  }>;
  isBn: boolean;
  onImported: () => void;
  showFeedback: (message: string, type?: 'success' | 'error' | 'info') => void;
}

function splitCsvRow(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function parseFlashcardImportText(raw: string): Array<{
  question: string;
  answer: string;
  difficulty?: string;
  stars?: number;
  subject_id?: number | null;
  chapter_id?: number | null;
  topic_id?: number | null;
  subject_name?: string;
  chapter_name?: string;
  topic_name?: string;
}> {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // 1. Try JSON (array or { cards: [...] })
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.cards)
        ? parsed.cards
        : [];
      const mapped = list
        .map((c: Record<string, unknown>) => ({
          question: String(c?.question ?? c?.q ?? c?.front ?? '').trim(),
          answer: String(c?.answer ?? c?.a ?? c?.back ?? '').trim(),
          difficulty: String(c?.difficulty || 'medium'),
          stars: Number(c?.stars ?? 0),
          subject_id: c?.subject_id ? Number(c.subject_id) : null,
          chapter_id: c?.chapter_id ? Number(c.chapter_id) : null,
          topic_id: c?.topic_id ? Number(c.topic_id) : null,
          subject_name: c?.subject_name ? String(c.subject_name) : undefined,
          chapter_name: c?.chapter_name ? String(c.chapter_name) : undefined,
          topic_name: c?.topic_name ? String(c.topic_name) : undefined,
        }))
        .filter((c: { question: string; answer: string }) => c.question && c.answer);
      if (mapped.length > 0) return mapped;
    } catch {
      // fall through to text/CSV parsing
    }
  }

  // 2. Try Q:/A: or প্রশ্ন:/উত্তর: blocks
  const qMarkerRe = /(?:^|\n)\s*(?:Q|প্রশ্ন)\s*[:ঃ\-]\s*/i;
  if (qMarkerRe.test(trimmed)) {
    const blocks = trimmed
      .split(/\n(?=\s*(?:Q|প্রশ্ন)\s*[:ঃ\-])/i)
      .map((b) => b.trim())
      .filter(Boolean);
    const out: Array<{ question: string; answer: string }> = [];
    for (const block of blocks) {
      const ansMatch = block.match(/\n\s*(?:A|উত্তর)\s*[:ঃ\-]\s*([\s\S]*)$/i);
      if (!ansMatch) continue;
      const qPart = block
        .slice(0, ansMatch.index)
        .replace(/^\s*(?:Q|প্রশ্ন)\s*[:ঃ\-]\s*/i, '')
        .trim();
      const aPart = ansMatch[1].trim();
      if (qPart && aPart) {
        out.push({ question: qPart, answer: aPart });
      }
    }
    if (out.length > 0) return out;
  }

  // 3. Try TSV or CSV lines
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const csvOut: Array<{ question: string; answer: string; difficulty?: string }> = [];
  lines.forEach((line, idx) => {
    const cols = line.includes('\t') ? line.split('\t').map((c) => c.trim()) : splitCsvRow(line);
    if (cols.length < 2) return;
    if (idx === 0 && /^(question|প্রশ্ন|front)$/i.test(cols[0]) && /^(answer|উত্তর|back)$/i.test(cols[1])) {
      return;
    }
    const q = cols[0].trim();
    const a = cols[1].trim();
    if (q && a) {
      csvOut.push({ question: q, answer: a, difficulty: cols[2] || 'medium' });
    }
  });
  return csvOut;
}

export const FlashcardShareModal: React.FC<FlashcardShareModalProps> = ({
  open,
  onClose,
  allCards,
  filteredCards,
  hasActiveFilter,
  subjects,
  chapters,
  topics,
  isBn,
  onImported,
  showFeedback,
}) => {
  const [tab, setTab] = useState<'export' | 'import'>('export');
  const [exportScope, setExportScope] = useState<'filtered' | 'all'>('filtered');
  const [copiedMode, setCopiedMode] = useState<'' | 'json' | 'text'>('');

  // Import state
  const [importText, setImportText] = useState('');
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [fallbackSubjectId, setFallbackSubjectId] = useState('');
  const [fallbackChapterId, setFallbackChapterId] = useState('');
  const [fallbackTopicId, setFallbackTopicId] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');

  useEffect(() => {
    if (!open) return;
    setExportScope(hasActiveFilter ? 'filtered' : 'all');
    setCopiedMode('');
    setImportError('');
  }, [open, hasActiveFilter]);

  const exportList = useMemo(() => {
    if (exportScope === 'filtered' && hasActiveFilter) return filteredCards;
    return allCards;
  }, [exportScope, hasActiveFilter, filteredCards, allCards]);

  const exportJsonString = useMemo(() => {
    const payload = {
      format: 'study-os-flashcards-v1',
      exportedAt: new Date().toISOString(),
      count: exportList.length,
      cards: exportList.map((c) => ({
        question: c.question,
        answer: c.answer,
        difficulty: c.difficulty || 'medium',
        stars: c.stars ?? 0,
        subject_name: c.subject_name || '',
        chapter_name: c.chapter_name || '',
        topic_name: c.topic_name || '',
      })),
    };
    return JSON.stringify(payload, null, 2);
  }, [exportList]);

  const exportReadableText = useMemo(() => {
    return exportList
      .map((c, idx) => {
        const meta = [c.subject_name, c.chapter_name, c.topic_name].filter(Boolean).join(' · ');
        return `${idx + 1}. ${meta ? `[${meta}]\n` : ''}Q: ${c.question}\nA: ${c.answer}`;
      })
      .join('\n\n');
  }, [exportList]);

  const fallbackChapters = useMemo(() => {
    if (!fallbackSubjectId) return chapters;
    return chapters.filter((c) => c.subjectId === Number(fallbackSubjectId));
  }, [chapters, fallbackSubjectId]);

  const fallbackTopics = useMemo(() => {
    return topics.filter((tp) => {
      if (fallbackChapterId) return tp.chapterId === Number(fallbackChapterId);
      if (fallbackSubjectId) return tp.subjectId === Number(fallbackSubjectId);
      return true;
    });
  }, [topics, fallbackSubjectId, fallbackChapterId]);

  const existingKeys = useMemo(() => {
    const set = new Set<string>();
    for (const c of allCards) {
      set.add(`${normalizeSearchableStudyText(c.question)}:::${normalizeSearchableStudyText(c.answer)}`);
    }
    return set;
  }, [allCards]);

  const parsedPreview = useMemo(() => {
    const rawItems = parseFlashcardImportText(importText);
    const seenBatch = new Set<string>();
    let duplicateCount = 0;
    const readyCards: ParsedImportCard[] = [];

    for (const item of rawItems) {
      const key = `${normalizeSearchableStudyText(item.question)}:::${normalizeSearchableStudyText(item.answer)}`;
      const isDup = existingKeys.has(key) || seenBatch.has(key);
      if (skipDuplicates && isDup) {
        duplicateCount += 1;
        continue;
      }
      seenBatch.add(key);

      // Try matching syllabus by ID or name, otherwise apply fallback selection
      const matchedSubj =
        (item.subject_id ? subjects.find((s) => s.id === item.subject_id) : undefined) ||
        (item.subject_name
          ? subjects.find((s) => s.name.trim().toLowerCase() === item.subject_name!.trim().toLowerCase())
          : undefined);

      const matchedChap =
        (item.chapter_id ? chapters.find((c) => c.id === item.chapter_id) : undefined) ||
        (item.chapter_name
          ? chapters.find(
              (c) =>
                c.name.trim().toLowerCase() === item.chapter_name!.trim().toLowerCase() &&
                (!matchedSubj || c.subjectId === matchedSubj.id)
            )
          : undefined);

      const matchedTopic =
        (item.topic_id ? topics.find((t) => t.id === item.topic_id) : undefined) ||
        (item.topic_name
          ? topics.find(
              (t) =>
                t.name.trim().toLowerCase() === item.topic_name!.trim().toLowerCase() &&
                (!matchedChap || t.chapterId === matchedChap.id)
            )
          : undefined);

      const resolvedTopicId = matchedTopic?.id ?? (fallbackTopicId ? Number(fallbackTopicId) : null);
      const resolvedChapterId =
        matchedTopic?.chapterId ?? matchedChap?.id ?? (fallbackChapterId ? Number(fallbackChapterId) : null);
      const resolvedSubjectId =
        matchedTopic?.subjectId ??
        matchedChap?.subjectId ??
        matchedSubj?.id ??
        (fallbackSubjectId ? Number(fallbackSubjectId) : null);

      readyCards.push({
        question: item.question,
        answer: item.answer,
        difficulty: item.difficulty || 'medium',
        stars: Math.max(0, Math.min(5, Number(item.stars ?? 0))),
        subject_id: resolvedSubjectId,
        chapter_id: resolvedChapterId,
        topic_id: resolvedTopicId,
        subject_name: item.subject_name,
        chapter_name: item.chapter_name,
        topic_name: item.topic_name,
      });
    }

    return { totalParsed: rawItems.length, duplicateCount, readyCards };
  }, [
    importText,
    skipDuplicates,
    existingKeys,
    subjects,
    chapters,
    topics,
    fallbackSubjectId,
    fallbackChapterId,
    fallbackTopicId,
  ]);

  if (!open) return null;

  const handleDownloadJson = () => {
    const blob = new Blob([exportJsonString], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `study-os-flashcards-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showFeedback(
      isBn ? `${exportList.length}টি ফ্ল্যাশকার্ড JSON ফাইল ডাউনলোড হয়েছে।` : `Downloaded ${exportList.length} flashcard(s).`
    );
  };

  const handleCopy = async (mode: 'json' | 'text') => {
    const content = mode === 'json' ? exportJsonString : exportReadableText;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode(''), 2000);
      showFeedback(
        mode === 'json'
          ? isBn
            ? 'JSON কপি হয়েছে — অন্য অ্যাকাউন্ট বা ইমপোর্ট ট্যাবে পেস্ট করতে পারবেন।'
            : 'JSON copied to clipboard.'
          : isBn
          ? 'ফ্ল্যাশকার্ড টেক্সট কপি হয়েছে!'
          : 'Flashcard text copied!'
      );
    } catch {
      showFeedback(isBn ? 'ক্লিপবোর্ডে কপি করা যায়নি।' : 'Clipboard copy failed.', 'error');
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: isBn ? 'Study OS ফ্ল্যাশকার্ড' : 'Study OS Flashcards',
          text: exportReadableText,
        });
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
      }
    }
    await handleCopy('text');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError('');
    try {
      const content = await file.text();
      setImportText(content);
    } catch {
      setImportError(isBn ? 'ফাইল পড়া যায়নি।' : 'Could not read selected file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportSubmit = async () => {
    if (parsedPreview.readyCards.length === 0 || importing) return;
    setImporting(true);
    setImportError('');
    try {
      let totalImported = 0;
      const chunkSize = 150;
      for (let i = 0; i < parsedPreview.readyCards.length; i += chunkSize) {
        const slice = parsedPreview.readyCards.slice(i, i + chunkSize).map((c) => ({
          subject_id: c.subject_id,
          chapter_id: c.chapter_id,
          topic_id: c.topic_id,
          question: c.question,
          answer: c.answer,
          difficulty: c.difficulty,
          stars: c.stars,
          source: 'imported',
        }));
        const res = await apiFetch('/api/flashcards/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cards: slice }),
        });
        const out = await safeReadJson<{ importedCount?: number; error?: string }>(res);
        if (!res.ok) throw new Error(out.error || 'Import failed');
        totalImported += Number(out.importedCount ?? slice.length);
      }

      setImportText('');
      onImported();
      showFeedback(
        isBn
          ? `${totalImported}টি ফ্ল্যাশকার্ড সফলভাবে ইমপোর্ট হয়েছে!`
          : `Successfully imported ${totalImported} flashcard(s)!`
      );
      onClose();
    } catch (err) {
      const msg = (err as Error).message || (isBn ? 'ইমপোর্ট ব্যর্থ হয়েছে।' : 'Import failed.');
      setImportError(msg);
      showFeedback(msg, 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isBn ? 'ফ্ল্যাশকার্ড শেয়ার ও ইমপোর্ট/এক্সপোর্ট' : 'Flashcard Share & Import/Export'}
    >
      <div className="w-full max-w-2xl max-h-[92vh] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Share2 className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
              {isBn ? 'ফ্ল্যাশকার্ড শেয়ার ও ইমপোর্ট/এক্সপোর্ট' : 'Flashcard Share & Import/Export'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isBn ? 'বন্ধ করুন' : 'Close'}
            className="min-h-[36px] min-w-[36px] rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-4 sm:px-5 pt-3 shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setTab('export')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
                tab === 'export'
                  ? 'bg-white dark:bg-slate-900 shadow-sm text-teal-700 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {isBn ? 'এক্সপোর্ট ও শেয়ার' : 'Export & Share'}
            </button>
            <button
              type="button"
              onClick={() => setTab('import')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
                tab === 'import'
                  ? 'bg-white dark:bg-slate-900 shadow-sm text-teal-700 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {isBn ? 'ইমপোর্ট (JSON / টেক্সট / CSV)' : 'Import (JSON / Text / CSV)'}
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {tab === 'export' && (
            <div className="space-y-4">
              {hasActiveFilter && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setExportScope('filtered')}
                    className={`p-3 rounded-xl border text-left text-xs cursor-pointer ${
                      exportScope === 'filtered'
                        ? 'border-teal-500 bg-teal-50/60 dark:bg-teal-950/30 text-teal-900 dark:text-teal-100'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <p className="font-semibold">{isBn ? 'বর্তমান ফিল্টারকৃত কার্ড' : 'Filtered Cards Only'}</p>
                    <p className="font-mono tabular-nums text-[11px] opacity-80 mt-0.5">
                      {filteredCards.length} {isBn ? 'টি কার্ড' : 'cards'}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportScope('all')}
                    className={`p-3 rounded-xl border text-left text-xs cursor-pointer ${
                      exportScope === 'all'
                        ? 'border-teal-500 bg-teal-50/60 dark:bg-teal-950/30 text-teal-900 dark:text-teal-100'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <p className="font-semibold">{isBn ? 'সব ফ্ল্যাশকার্ড' : 'All Flashcards'}</p>
                    <p className="font-mono tabular-nums text-[11px] opacity-80 mt-0.5">
                      {allCards.length} {isBn ? 'টি কার্ড' : 'cards'}
                    </p>
                  </button>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {isBn ? 'এক্সপোর্ট প্রিভিউ' : 'Export Summary'}
                  </span>
                  <span className="font-mono tabular-nums text-teal-600 dark:text-teal-400 font-semibold">
                    {exportList.length} {isBn ? 'টি ফ্ল্যাশকার্ড' : 'cards'}
                  </span>
                </div>
                {exportList.length > 0 ? (
                  <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-words max-h-44 overflow-y-auto bg-white dark:bg-slate-900 rounded-lg p-2.5 border border-slate-200 dark:border-slate-800">
                    {exportReadableText.slice(0, 900)}
                    {exportReadableText.length > 900 ? '\n...' : ''}
                  </pre>
                ) : (
                  <p className="text-xs text-slate-500 py-3 text-center">
                    {isBn ? 'এক্সপোর্ট করার মতো কোনো ফ্ল্যাশকার্ড নেই।' : 'No flashcards available to export.'}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  disabled={exportList.length === 0}
                  onClick={handleDownloadJson}
                  className="min-h-[44px] px-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{isBn ? 'JSON ডাউনলোড' : 'Download JSON'}</span>
                </button>

                <button
                  type="button"
                  disabled={exportList.length === 0}
                  onClick={() => handleCopy('json')}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {copiedMode === 'json' ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  <span>{isBn ? 'JSON কপি' : 'Copy JSON'}</span>
                </button>

                <button
                  type="button"
                  disabled={exportList.length === 0}
                  onClick={handleNativeShare}
                  className="min-h-[44px] px-3 rounded-xl border border-teal-600 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Share2 className="w-4 h-4 shrink-0" />
                  <span>{isBn ? 'টেক্সট শেয়ার / কপি' : 'Share / Copy Text'}</span>
                </button>
              </div>
            </div>
          )}

          {tab === 'import' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="min-h-[42px] px-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 text-xs font-medium inline-flex items-center gap-2 cursor-pointer">
                  <Upload className="w-4 h-4 text-teal-600" />
                  <span>{isBn ? 'JSON / TXT / CSV ফাইল আপলোড করুন' : 'Upload JSON / TXT / CSV File'}</span>
                  <input
                    type="file"
                    accept=".json,.txt,.csv,application/json,text/plain,text/csv"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>

                {importText && (
                  <button
                    type="button"
                    onClick={() => setImportText('')}
                    className="text-xs text-slate-500 hover:text-rose-600 cursor-pointer"
                  >
                    {isBn ? 'টেক্সট মুছুন' : 'Clear'}
                  </button>
                )}
              </div>

              <textarea
                rows={5}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={
                  isBn
                    ? 'Study OS JSON পেস্ট করুন অথবা এভাবে লিখুন:\nQ: ভেক্টর রাশি কাকে বলে?\nA: যে রাশির মান ও দিক উভয়ই আছে।'
                    : 'Paste Study OS JSON, CSV (question,answer), or Q:/A: blocks:\nQ: What is Avogadro constant?\nA: 6.022 x 10^23 mol^-1'
                }
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
              />

              {/* Fallback Syllabus Placement */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {isBn
                    ? 'সিলেবাস না থাকলে নিচের বিষয়/অধ্যায়ে যুক্ত হবে (ঐচ্ছিক):'
                    : 'Default Subject/Chapter for cards without syllabus tags (Optional):'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={fallbackSubjectId}
                    onChange={(e) => {
                      setFallbackSubjectId(e.target.value);
                      setFallbackChapterId('');
                      setFallbackTopicId('');
                    }}
                    className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="">{isBn ? 'বিষয় (ঐচ্ছিক)' : 'Subject (Opt.)'}</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={fallbackChapterId}
                    onChange={(e) => {
                      const cid = e.target.value;
                      setFallbackChapterId(cid);
                      setFallbackTopicId('');
                      if (cid && !fallbackSubjectId) {
                        const found = chapters.find((c) => c.id === Number(cid));
                        if (found) setFallbackSubjectId(String(found.subjectId));
                      }
                    }}
                    className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="">{isBn ? 'অধ্যায় (ঐচ্ছিক)' : 'Chapter (Opt.)'}</option>
                    {fallbackChapters.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {!fallbackSubjectId ? `${c.subjectName} — ${c.name}` : c.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={fallbackTopicId}
                    onChange={(e) => {
                      const tid = e.target.value;
                      setFallbackTopicId(tid);
                      if (tid) {
                        const found = topics.find((tp) => tp.id === Number(tid));
                        if (found) {
                          setFallbackSubjectId(String(found.subjectId));
                          setFallbackChapterId(String(found.chapterId));
                        }
                      }
                    }}
                    className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="">{isBn ? 'টপিক (ঐচ্ছিক)' : 'Topic (Opt.)'}</option>
                    {fallbackTopics.map((tp) => (
                      <option key={tp.id} value={String(tp.id)}>
                        {!fallbackChapterId ? `${tp.chapterName} — ${tp.name}` : tp.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="w-4 h-4 accent-teal-600"
                />
                <span>
                  {isBn
                    ? 'আগে থেকে থাকা ডুপ্লিকেট ফ্ল্যাশকার্ড বাদ দিন'
                    : 'Skip duplicate flashcards already in your deck'}
                </span>
              </label>

              {parsedPreview.totalParsed > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-teal-700 dark:text-teal-300">
                      {isBn
                        ? `মোট ${parsedPreview.totalParsed}টি শনাক্ত · নতুন ইমপোর্ট হবে: ${parsedPreview.readyCards.length}টি`
                        : `Detected ${parsedPreview.totalParsed} · Ready to import: ${parsedPreview.readyCards.length}`}
                    </span>
                    {parsedPreview.duplicateCount > 0 && (
                      <span className="text-[11px] text-amber-600 font-mono">
                        {isBn
                          ? `ডুপ্লিকেট বাদ: ${parsedPreview.duplicateCount}`
                          : `Skipped duplicates: ${parsedPreview.duplicateCount}`}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    {parsedPreview.readyCards.slice(0, 3).map((c, idx) => (
                      <div
                        key={idx}
                        className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs space-y-0.5"
                      >
                        <p className="font-semibold">
                          Q: <FormattedStudyText text={c.question} />
                        </p>
                        <p className="text-slate-600 dark:text-slate-300">
                          A: <FormattedStudyText text={c.answer} />
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {importError && <p className="text-xs text-rose-600 dark:text-rose-400">{importError}</p>}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={parsedPreview.readyCards.length === 0 || importing}
                  onClick={handleImportSubmit}
                  className="min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {importing
                    ? isBn
                      ? 'ইমপোর্ট হচ্ছে...'
                      : 'Importing...'
                    : isBn
                    ? `${parsedPreview.readyCards.length}টি কার্ড ইমপোর্ট করুন`
                    : `Import ${parsedPreview.readyCards.length} Card(s)`}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
