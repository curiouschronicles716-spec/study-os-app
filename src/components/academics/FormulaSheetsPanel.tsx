import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  FileText,
  FlaskConical,
  Image as ImageIcon,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { SubjectItem, TopicItem } from '../../types/study';
import { apiFetch } from '../../utils/apiClient';
import {
  formatFileSize,
  MAX_MEDIA_FILE_BYTES,
  parseMediaAttachments,
  serializeMediaAttachments,
  type MediaAttachment,
} from '../../utils/localBlobStore';
import { safeReadJson } from '../../utils/safeFetch';
import { extractHttpUrlsFromText } from '../../utils/urlButtonHelper';
import { AssistiveInput, AssistiveTextarea } from '../AssistiveInput';
import { AttachmentStrip } from '../AttachmentStrip';
import { FormattedStudyText, normalizeSearchableStudyText } from '../FormattedStudyText';
import { LinkActionButton } from '../LinkActionButton';

export interface FormulaResourceItem {
  id: number;
  title: string;
  resource_type: string;
  url_or_path: string;
  content_text: string;
  subject_id?: number | null;
  subject_name?: string | null;
  subject_color?: string | null;
  chapter_id?: number | null;
  chapter_name?: string | null;
  topic_id?: number | null;
  topic_name?: string | null;
  exam_name?: string | null;
}

interface FormulaSheetsPanelProps {
  tree: SubjectItem[];
  resources: FormulaResourceItem[];
  allTopicsFlat: Array<
    TopicItem & {
      subjectId: number;
      chapterId: number;
      subjectName: string;
      chapterName: string;
    }
  >;
  initialSubjectId?: string;
  initialChapterId?: string;
  isBn: boolean;
  bumpDataVersion: () => void;
  showActionFeedback: (message: string, type?: 'success' | 'error' | 'info') => void;
  onOpenViewer: (title: string, attachments: MediaAttachment[], index: number) => void;
}

export const FormulaSheetsPanel: React.FC<FormulaSheetsPanelProps> = ({
  tree,
  resources,
  allTopicsFlat,
  initialSubjectId = '',
  initialChapterId = '',
  isBn,
  bumpDataVersion,
  showActionFeedback,
  onOpenViewer,
}) => {
  // Upload / Create form state
  const [title, setTitle] = useState('');
  const [contentText, setContentText] = useState('');
  const [subjectId, setSubjectId] = useState(initialSubjectId);
  const [chapterId, setChapterId] = useState(initialChapterId);
  const [topicId, setTopicId] = useState('');
  const [files, setFiles] = useState<
    Array<{ id: string; file: File; previewUrl: string; kind: 'image' | 'pdf' }>
  >([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  // Filter & Search state
  const [filterSubjectId, setFilterSubjectId] = useState(initialSubjectId);
  const [filterChapterId, setFilterChapterId] = useState(initialChapterId);
  const [searchQuery, setSearchQuery] = useState('');

  // Inline Edit state
  const [editingSheet, setEditingSheet] = useState<{
    id: number;
    title: string;
    content_text: string;
    subject_id: string;
    chapter_id: string;
    topic_id: string;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    if (initialSubjectId || initialChapterId) {
      setSubjectId(initialSubjectId);
      setChapterId(initialChapterId);
      setTopicId('');
      setFilterSubjectId(initialSubjectId);
      setFilterChapterId(initialChapterId);
    }
  }, [initialSubjectId, initialChapterId]);

  const allChaptersFlat = useMemo(
    () =>
      tree.flatMap((s) =>
        s.chapters.map((c) => ({
          id: c.id,
          name: c.name,
          subjectId: s.id,
          subjectName: s.name,
        }))
      ),
    [tree]
  );

  const formChapters = useMemo(
    () => allChaptersFlat.filter((c) => !subjectId || c.subjectId === Number(subjectId)),
    [allChaptersFlat, subjectId]
  );

  const formTopics = useMemo(
    () =>
      allTopicsFlat.filter(
        (tp) =>
          (!subjectId || tp.subjectId === Number(subjectId)) &&
          (!chapterId || tp.chapterId === Number(chapterId))
      ),
    [allTopicsFlat, subjectId, chapterId]
  );

  const filterChapters = useMemo(
    () =>
      allChaptersFlat.filter(
        (c) =>
          !filterSubjectId ||
          filterSubjectId === '__unassigned__' ||
          c.subjectId === Number(filterSubjectId)
      ),
    [allChaptersFlat, filterSubjectId]
  );

  const formulaSheets = useMemo(
    () =>
      resources.filter(
        (r) => r.resource_type === 'formula_sheet' || r.resource_type === 'formula'
      ),
    [resources]
  );

  const normalizedQuery = normalizeSearchableStudyText(searchQuery);

  const filteredSheets = useMemo(() => {
    const terms = normalizedQuery ? normalizedQuery.split(' ').filter(Boolean) : [];
    return formulaSheets.filter((item) => {
      if (filterSubjectId === '__unassigned__') {
        if (item.subject_id) return false;
      } else if (filterSubjectId && String(item.subject_id || '') !== filterSubjectId) {
        return false;
      }

      if (filterChapterId === '__unassigned__') {
        if (item.chapter_id) return false;
      } else if (filterChapterId && String(item.chapter_id || '') !== filterChapterId) {
        return false;
      }

      if (!normalizedQuery) return true;
      const haystack = normalizeSearchableStudyText(
        [
          item.title,
          item.content_text,
          item.subject_name || '',
          item.chapter_name || '',
          item.topic_name || '',
        ].join(' ')
      );
      if (haystack.includes(normalizedQuery)) return true;
      return terms.length > 1 && terms.every((t) => haystack.includes(t));
    });
  }, [formulaSheets, filterSubjectId, filterChapterId, normalizedQuery]);

  const groupedSheets = useMemo(() => {
    const subjectMap = new Map<
      string,
      {
        key: string;
        subjectName: string;
        chapters: Map<string, { key: string; chapterName: string; items: FormulaResourceItem[] }>;
      }
    >();

    for (const sheet of filteredSheets) {
      const sKey = sheet.subject_id ? String(sheet.subject_id) : '__none__';
      const sName =
        sheet.subject_name || (isBn ? 'সাধারণ / অনির্ধারিত বিষয়' : 'General / Unassigned Subject');
      if (!subjectMap.has(sKey)) {
        subjectMap.set(sKey, { key: sKey, subjectName: sName, chapters: new Map() });
      }
      const sGroup = subjectMap.get(sKey)!;
      const cKey = sheet.chapter_id ? String(sheet.chapter_id) : '__none__';
      const cName =
        sheet.chapter_name || (isBn ? 'অনির্ধারিত অধ্যায়' : 'General / Unassigned Chapter');
      if (!sGroup.chapters.has(cKey)) {
        sGroup.chapters.set(cKey, { key: cKey, chapterName: cName, items: [] });
      }
      sGroup.chapters.get(cKey)!.items.push(sheet);
    }

    return Array.from(subjectMap.values());
  }, [filteredSheets, isBn]);

  const handleSelectFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setFormError('');
    const nextItems: Array<{ id: string; file: File; previewUrl: string; kind: 'image' | 'pdf' }> =
      [];
    const oversized: string[] = [];

    for (const file of Array.from(fileList)) {
      if (file.size > MAX_MEDIA_FILE_BYTES) {
        oversized.push(`${file.name} (${formatFileSize(file.size)})`);
        continue;
      }
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      const isImg =
        file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name);
      if (!isPdf && !isImg) continue;
      nextItems.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: isImg ? URL.createObjectURL(file) : '',
        kind: isPdf ? 'pdf' : 'image',
      });
    }

    if (oversized.length > 0) {
      const msg = isBn
        ? `সর্বোচ্চ ৫০০ MB পর্যন্ত ফাইল আপলোড করা যাবে (${oversized[0]})।`
        : `Max file size is 500 MB (${oversized[0]}).`;
      setFormError(msg);
      showActionFeedback(msg, 'error');
    }

    if (nextItems.length > 0) {
      setFiles((prev) => [...prev, ...nextItems]);
    }
  };

  const removeFile = (id: string) => {
    setFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const finalTitle =
      title.trim() || (files.length > 0 ? files[0].file.name.replace(/\.[^/.]+$/, '') : '');
    if (!finalTitle) {
      const msg = isBn
        ? 'অনুগ্রহ করে শিটের শিরোনাম লিখুন বা অন্তত একটি ছবি/PDF নির্বাচন করুন।'
        : 'Please enter a sheet title or attach an image/PDF.';
      setFormError(msg);
      showActionFeedback(msg, 'error');
      return;
    }

    setSaving(true);
    try {
      let urlOrPath = '';
      if (files.length > 0) {
        const imageCount = files.filter((f) => f.kind === 'image').length;
        const metadataOverhead = files.length * 220 + 250;
        const perImageBudget =
          imageCount > 0 ? Math.floor(Math.max(0, 355000 - metadataOverhead) / imageCount) : 0;

        const uploaded: MediaAttachment[] = [];
        for (let i = 0; i < files.length; i++) {
          const item = files[i];
          const fd = new FormData();
          fd.append('file', item.file);
          fd.append('maxInlineChars', String(item.kind === 'image' ? perImageBudget : 0));
          const up = await apiFetch('/api/upload', { method: 'POST', body: fd });
          const uData = await safeReadJson<{ url: string; error?: string }>(up);
          if (!up.ok) {
            throw new Error(uData.error || (isBn ? 'ফাইল আপলোড ব্যর্থ হয়েছে।' : 'File upload failed.'));
          }
          uploaded.push({
            id: `${Date.now()}_${i}`,
            kind: item.kind,
            name: item.file.name,
            mimeType: item.file.type || (item.kind === 'pdf' ? 'application/pdf' : 'image/jpeg'),
            size: item.file.size,
            url: uData.url,
          });
        }
        urlOrPath = serializeMediaAttachments(uploaded);
      }

      const res = await apiFetch('/api/resources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: finalTitle,
          resource_type: 'formula_sheet',
          url_or_path: urlOrPath,
          content_text: contentText,
          subject_id: subjectId ? Number(subjectId) : null,
          chapter_id: chapterId ? Number(chapterId) : null,
          topic_id: topicId ? Number(topicId) : null,
        }),
      });
      if (!res.ok) {
        const errData = await safeReadJson<{ error?: string }>(res, {});
        throw new Error(errData.error || (isBn ? 'শিট সংরক্ষণ করা যায়নি।' : 'Could not save sheet.'));
      }

      files.forEach((f) => {
        if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
      });
      setTitle('');
      setContentText('');
      setFiles([]);
      bumpDataVersion();
      showActionFeedback(
        isBn ? `ফর্মুলা শিট সংরক্ষিত হয়েছে: ${finalTitle}` : `Saved formula sheet: ${finalTitle}`
      );
    } catch (err) {
      const msg = (err as Error).message;
      setFormError(msg);
      showActionFeedback(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSheet || !editingSheet.title.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      const res = await apiFetch(`/api/resources/${editingSheet.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editingSheet.title.trim(),
          content_text: editingSheet.content_text,
          subject_id: editingSheet.subject_id ? Number(editingSheet.subject_id) : null,
          chapter_id: editingSheet.chapter_id ? Number(editingSheet.chapter_id) : null,
          topic_id: editingSheet.topic_id ? Number(editingSheet.topic_id) : null,
        }),
      });
      if (!res.ok) throw new Error('Update failed');
      setEditingSheet(null);
      bumpDataVersion();
      showActionFeedback(isBn ? 'ফর্মুলা শিট আপডেট হয়েছে।' : 'Formula sheet updated.');
    } catch {
      showActionFeedback(isBn ? 'আপডেট করা যায়নি।' : 'Could not update sheet.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 min-w-0">
      {/* Left Upload & Entry Form */}
      <form
        onSubmit={handleUploadSubmit}
        className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 h-fit"
      >
        <div className="flex items-center gap-2">
          <FlaskConical className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
          <h2 className="text-base font-semibold">
            {isBn ? 'সূত্র ও বিক্রিয়া ফর্মুলা শিট আপলোড' : 'Upload Formula & Reaction Sheet'}
          </h2>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isBn
            ? 'আপনার হাতে লেখা সূত্রের ছবি, PDF শিট বা বিক্রিয়া নোট আপলোড করে অধ্যায়ভিত্তিক সাজিয়ে রাখুন।'
            : 'Upload handwritten formula photos, PDF sheets, or typed reactions organized by chapter.'}
        </p>

        <AssistiveInput
          value={title}
          onValueChange={setTitle}
          placeholder={
            isBn
              ? 'শিটের নাম (যেমন: জৈব রসায়ন বিক্রিয়া শিট)'
              : 'Sheet title (e.g. Organic Reactions Sheet)'
          }
          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
        />

        <select
          value={subjectId}
          onChange={(e) => {
            setSubjectId(e.target.value);
            setChapterId('');
            setTopicId('');
          }}
          className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
        >
          <option value="">{isBn ? 'বিষয় নির্বাচন (ঐচ্ছিক)' : 'Select Subject (Optional)'}</option>
          {tree.map((s) => (
            <option key={s.id} value={String(s.id)}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          value={chapterId}
          onChange={(e) => {
            const cid = e.target.value;
            setChapterId(cid);
            setTopicId('');
            if (cid && !subjectId) {
              const found = allChaptersFlat.find((c) => c.id === Number(cid));
              if (found) setSubjectId(String(found.subjectId));
            }
          }}
          className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
        >
          <option value="">{isBn ? 'অধ্যায় নির্বাচন (ঐচ্ছিক)' : 'Select Chapter (Optional)'}</option>
          {formChapters.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {!subjectId ? `${c.subjectName} — ${c.name}` : c.name}
            </option>
          ))}
        </select>

        <select
          value={topicId}
          onChange={(e) => {
            const tid = e.target.value;
            setTopicId(tid);
            if (tid) {
              const found = allTopicsFlat.find((tp) => tp.id === Number(tid));
              if (found) {
                setSubjectId(String(found.subjectId));
                setChapterId(String(found.chapterId));
              }
            }
          }}
          className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
        >
          <option value="">{isBn ? 'টপিক নির্বাচন (ঐচ্ছিক)' : 'Select Topic (Optional)'}</option>
          {formTopics.map((tp) => (
            <option key={tp.id} value={String(tp.id)}>
              {!chapterId ? `${tp.chapterName} — ${tp.name}` : tp.name}
            </option>
          ))}
        </select>

        {/* Multi-file Image & PDF Uploader */}
        <div className="space-y-2.5">
          <label className="w-full min-h-[48px] px-3 py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 flex items-center justify-between gap-2 text-xs cursor-pointer">
            <span className="flex items-center gap-2 min-w-0">
              <ImageIcon className="w-4 h-4 text-teal-600 shrink-0" />
              <span className="truncate">
                {files.length > 0
                  ? isBn
                    ? `${files.length}টি ফাইল নির্বাচিত — আরও যোগ করুন`
                    : `${files.length} file(s) selected — add more`
                  : isBn
                  ? 'ফর্মুলা / বিক্রিয়া শিটের ছবি বা PDF দিন'
                  : 'Upload Sheet Images or PDF (up to 500 MB)'}
              </span>
            </span>
            <span className="text-[10px] font-mono text-slate-400 shrink-0">≤500MB</span>
            <input
              type="file"
              multiple
              accept="image/*,application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                handleSelectFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </label>

          {files.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {files.map((item) =>
                item.kind === 'image' && item.previewUrl ? (
                  <div
                    key={item.id}
                    className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <img src={item.previewUrl} alt={item.file.name} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => removeFile(item.id)}
                      aria-label="Remove file"
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-950/80 text-white flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <div
                    key={item.id}
                    className="inline-flex items-center gap-2 min-h-[36px] px-2.5 py-1 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-xs max-w-full"
                  >
                    <FileText className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                    <span className="truncate max-w-[140px]">{item.file.name}</span>
                    <span className="text-[10px] font-mono opacity-75 shrink-0">
                      {formatFileSize(item.file.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeFile(item.id)}
                      className="text-slate-500 hover:text-rose-600 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )
              )}
            </div>
          )}
        </div>

        <AssistiveTextarea
          rows={3}
          value={contentText}
          onValueChange={setContentText}
          placeholder={
            isBn
              ? 'ঐচ্ছিক: গুরুত্বপূর্ণ সূত্র বা বিক্রিয়া লিখে রাখুন (গণিত/রসায়ন কীবোর্ড সহ)...'
              : 'Optional: key formulas or reactions (supports Math/Chem symbols)...'
          }
          className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
        />

        {formError && <p className="text-xs text-rose-600 dark:text-rose-400">{formError}</p>}

        <button
          type="submit"
          disabled={saving}
          className="w-full min-h-[44px] rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
          <span>{saving ? (isBn ? 'আপলোড হচ্ছে...' : 'Uploading...') : isBn ? 'ফর্মুলা শিট আপলোড করুন' : 'Upload Formula Sheet'}</span>
        </button>
      </form>

      {/* Right Library View */}
      <div className="lg:col-span-2 min-w-0 space-y-4">
        {/* Filter & Search Bar */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <FlaskConical className="w-4 h-4 text-teal-600 shrink-0" />
              <h2 className="text-base font-semibold truncate">
                {isBn ? 'সূত্র ও বিক্রিয়া ফর্মুলা শিট' : 'Formula & Reaction Sheets'}
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
                ({filteredSheets.length})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <select
                value={filterSubjectId}
                onChange={(e) => {
                  setFilterSubjectId(e.target.value);
                  setFilterChapterId('');
                }}
                className="min-h-[38px] max-w-[180px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
              >
                <option value="">{isBn ? 'সব বিষয়' : 'All Subjects'}</option>
                {tree.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
                {formulaSheets.some((r) => !r.subject_id) && (
                  <option value="__unassigned__">{isBn ? 'অনির্ধারিত' : 'Unassigned'}</option>
                )}
              </select>

              <select
                value={filterChapterId}
                onChange={(e) => setFilterChapterId(e.target.value)}
                className="min-h-[38px] max-w-[190px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
              >
                <option value="">{isBn ? 'সব অধ্যায়' : 'All Chapters'}</option>
                {filterChapters.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {!filterSubjectId ? `${c.subjectName} — ${c.name}` : c.name}
                  </option>
                ))}
                {formulaSheets.some((r) => !r.chapter_id) && (
                  <option value="__unassigned__">{isBn ? 'অনির্ধারিত অধ্যায়' : 'Unassigned Chapter'}</option>
                )}
              </select>

              {(filterSubjectId || filterChapterId || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterSubjectId('');
                    setFilterChapterId('');
                    setSearchQuery('');
                  }}
                  className="text-xs text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  {isBn ? 'রিসেট' : 'Reset'}
                </button>
              )}
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isBn
                  ? 'শিটের নাম, সূত্র বা বিক্রিয়া দিয়ে খুঁজুন...'
                  : 'Search formula sheets by title, formula, or reaction...'
              }
              className="w-full min-h-[40px] pl-9 pr-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={isBn ? 'সার্চ মুছুন' : 'Clear search'}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Grouped Cards */}
        {groupedSheets.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
            {isBn
              ? 'এখনো কোনো সূত্র বা বিক্রিয়া ফর্মুলা শিট আপলোড করা হয়নি।'
              : 'No formula or reaction sheets uploaded yet.'}
          </div>
        ) : (
          <div className="space-y-4">
            {groupedSheets.map((sGroup) => {
              const chapterGroups = Array.from(sGroup.chapters.values());
              const totalCount = chapterGroups.reduce((acc, ch) => acc + ch.items.length, 0);
              return (
                <div
                  key={sGroup.key}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full bg-teal-600 shrink-0" />
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                        {sGroup.subjectName}
                      </h3>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                      {totalCount} {isBn ? 'টি শিট' : 'sheets'}
                    </span>
                  </div>

                  <div className="space-y-4">
                    {chapterGroups.map((cGroup) => (
                      <div key={cGroup.key} className="space-y-2.5">
                        <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                          <span className="font-semibold">{cGroup.chapterName}</span>
                          <span className="font-mono tabular-nums text-slate-400">
                            {cGroup.items.length} {isBn ? 'টি' : 'items'}
                          </span>
                        </div>

                        <div className="space-y-2.5">
                          {cGroup.items.map((r) => {
                            const attachments = parseMediaAttachments(r.url_or_path, r.title);
                            const links = extractHttpUrlsFromText(r.content_text || '');
                            const isEditing = editingSheet?.id === r.id;

                            return (
                              <div
                                key={r.id}
                                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-2.5 min-w-0"
                              >
                                {isEditing && editingSheet ? (
                                  <form onSubmit={handleSaveEdit} className="space-y-2.5">
                                    <AssistiveInput
                                      value={editingSheet.title}
                                      onValueChange={(val) =>
                                        setEditingSheet((p) => (p ? { ...p, title: val } : p))
                                      }
                                      className="w-full min-h-[38px] px-3 rounded-lg border border-teal-400 bg-white dark:bg-slate-900 text-sm"
                                    />
                                    <AssistiveTextarea
                                      rows={3}
                                      value={editingSheet.content_text}
                                      onValueChange={(val) =>
                                        setEditingSheet((p) => (p ? { ...p, content_text: val } : p))
                                      }
                                      className="w-full p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                                    />
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      <select
                                        value={editingSheet.subject_id}
                                        onChange={(e) =>
                                          setEditingSheet((p) =>
                                            p
                                              ? { ...p, subject_id: e.target.value, chapter_id: '', topic_id: '' }
                                              : p
                                          )
                                        }
                                        className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                                      >
                                        <option value="">{isBn ? 'বিষয়' : 'Subject'}</option>
                                        {tree.map((s) => (
                                          <option key={s.id} value={String(s.id)}>
                                            {s.name}
                                          </option>
                                        ))}
                                      </select>
                                      <select
                                        value={editingSheet.chapter_id}
                                        onChange={(e) => {
                                          const cid = e.target.value;
                                          const found = cid
                                            ? allChaptersFlat.find((c) => c.id === Number(cid))
                                            : undefined;
                                          setEditingSheet((p) =>
                                            p
                                              ? {
                                                  ...p,
                                                  chapter_id: cid,
                                                  subject_id: found ? String(found.subjectId) : p.subject_id,
                                                  topic_id: '',
                                                }
                                              : p
                                          );
                                        }}
                                        className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                                      >
                                        <option value="">{isBn ? 'অধ্যায়' : 'Chapter'}</option>
                                        {allChaptersFlat
                                          .filter(
                                            (c) =>
                                              !editingSheet.subject_id ||
                                              c.subjectId === Number(editingSheet.subject_id)
                                          )
                                          .map((c) => (
                                            <option key={c.id} value={String(c.id)}>
                                              {c.name}
                                            </option>
                                          ))}
                                      </select>
                                    </div>
                                    <div className="flex justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setEditingSheet(null)}
                                        className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                                      >
                                        {isBn ? 'বাতিল' : 'Cancel'}
                                      </button>
                                      <button
                                        type="submit"
                                        disabled={savingEdit}
                                        className="min-h-[34px] px-3 rounded-lg bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                        <span>{isBn ? 'সংরক্ষণ' : 'Save'}</span>
                                      </button>
                                    </div>
                                  </form>
                                ) : (
                                  <>
                                    <div className="flex items-start justify-between gap-2.5">
                                      <div className="min-w-0 flex-1 space-y-0.5">
                                        <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                                          <FormattedStudyText text={r.title} highlightQuery={searchQuery} />
                                        </h4>
                                        {r.topic_name && (
                                          <p className="text-[11px] text-slate-500">{r.topic_name}</p>
                                        )}
                                      </div>

                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setEditingSheet({
                                              id: r.id,
                                              title: r.title,
                                              content_text: r.content_text || '',
                                              subject_id: r.subject_id ? String(r.subject_id) : '',
                                              chapter_id: r.chapter_id ? String(r.chapter_id) : '',
                                              topic_id: r.topic_id ? String(r.topic_id) : '',
                                            })
                                          }
                                          aria-label={isBn ? 'শিট এডিট করুন' : 'Edit sheet'}
                                          className="min-h-[32px] min-w-[32px] rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-center cursor-pointer"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            await apiFetch(`/api/resources/${r.id}`, { method: 'DELETE' });
                                            bumpDataVersion();
                                            showActionFeedback(
                                              isBn
                                                ? 'ফর্মুলা শিট রিসাইকেল বিনে পাঠানো হয়েছে।'
                                                : 'Formula sheet moved to Recycle Bin.',
                                              'info'
                                            );
                                          }}
                                          aria-label={isBn ? 'শিট মুছুন' : 'Delete sheet'}
                                          className="min-h-[32px] min-w-[32px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </div>

                                    {r.content_text && (
                                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed break-words">
                                        <FormattedStudyText
                                          text={r.content_text}
                                          highlightQuery={searchQuery}
                                        />
                                      </p>
                                    )}

                                    {attachments.length > 0 && (
                                      <AttachmentStrip
                                        attachments={attachments}
                                        isBn={isBn}
                                        onOpenViewer={(idx) => onOpenViewer(r.title, attachments, idx)}
                                      />
                                    )}

                                    {links.length > 0 && (
                                      <div className="flex flex-wrap gap-2 pt-0.5">
                                        {links.map((lnk) => (
                                          <LinkActionButton key={lnk} url={lnk} isBn={isBn} />
                                        ))}
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
