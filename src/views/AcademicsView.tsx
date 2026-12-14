import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  FlaskConical,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  ListChecks,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Target,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { ChapterItem, CustomTargetPlanItem, ExamItem, SubjectItem, TopicItem } from '../types/study';
import { apiFetch } from '../utils/apiClient';
import { safeFetch, safeReadJson } from '../utils/safeFetch';
import {
  computeChapterProgress,
  type ChapterProgressSummary,
  type ProgressCalcMode,
  type SuggestedPeriodBlock,
} from '../utils/examPlanEngine';
import { TargetPlanCard } from '../components/TargetPlanCard';
import { HSC_SYLLABUS_PRESET } from '../data/hscSyllabus';
import { AttachmentStrip } from '../components/AttachmentStrip';
import { MediaViewerModal } from '../components/MediaViewerModal';
import { LinkActionButton } from '../components/LinkActionButton';
import { AssistiveInput, AssistiveTextarea } from '../components/AssistiveInput';
import {
  formatFileSize,
  MAX_MEDIA_FILE_BYTES,
  parseMediaAttachments,
  serializeMediaAttachments,
  type MediaAttachment,
} from '../utils/localBlobStore';
import { extractHttpUrlsFromText, isHttpUrl } from '../utils/urlButtonHelper';
import { FormattedStudyText } from '../components/FormattedStudyText';
import { FormulaSheetsPanel } from '../components/academics/FormulaSheetsPanel';

interface ExtractedSubject {
  name: string;
  code?: string;
  chapters: Array<{
    name: string;
    size_level?: 'small' | 'medium' | 'large';
    difficulty?: 'easy' | 'medium' | 'hard';
    topics?: Array<{ name: string; estimatedMinutes: number; difficulty: string; importance: string }>;
  }>;
}

interface ResourceItem {
  id: number;
  title: string;
  resource_type: string;
  url_or_path: string;
  content_text: string;
  subject_id?: number | null;
  subject_name?: string;
  subject_color?: string;
  chapter_id?: number | null;
  chapter_name?: string;
  topic_id?: number | null;
  topic_name?: string;
  exam_name?: string;
}

export const AcademicsView: React.FC = () => {
  const { language, t, dataVersion, bumpDataVersion, showActionFeedback } = useApp();
  const isBn = language === 'bn';

  const [subTab, setSubTab] = useState<'syllabus' | 'progression' | 'exam_plans' | 'exams' | 'formula_sheets' | 'resources'>('syllabus');
  const [tree, setTree] = useState<SubjectItem[]>([]);
  const [overview, setOverview] = useState<{
    totalTopics: number;
    completedTopics: number;
    overallCompletionPercent: number;
    overallMasteryPercent: number;
    remainingEstimatedMinutes: number;
  } | null>(null);
  const [exams, setExams] = useState<
    Array<{ exam: ExamItem; items: Array<{ topic_id: number; chapter_id?: number; subject_id?: number }> }>
  >([]);
  const [customPlans, setCustomPlans] = useState<CustomTargetPlanItem[]>([]);
  const [resources, setResources] = useState<ResourceItem[]>([]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [expandedSubjects, setExpandedSubjects] = useState<Record<number, boolean>>({});
  const [expandedChapters, setExpandedChapters] = useState<Record<number, boolean>>({});

  // Add & Edit Subject / Chapter / Topic forms
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectCode, setNewSubjectCode] = useState('');
  const [editingSubjectId, setEditingSubjectId] = useState<number | null>(null);
  const [editSubjName, setEditSubjName] = useState('');
  const [editSubjCode, setEditSubjCode] = useState('');
  const [editSubjColor, setEditSubjColor] = useState('#0D9488');
  const [editingChapterId, setEditingChapterId] = useState<number | null>(null);
  const [editChapName, setEditChapName] = useState('');
  const [addingChapterFor, setAddingChapterFor] = useState<number | null>(null);
  const [newChapterName, setNewChapterName] = useState('');
  const [newChapterSize, setNewChapterSize] = useState<'small' | 'medium' | 'large'>('medium');
  const [newChapterDifficulty, setNewChapterDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [addingTopicFor, setAddingTopicFor] = useState<number | null>(null);
  const [newTopicName, setNewTopicName] = useState('');
  const [newTopicMins, setNewTopicMins] = useState(90);
  const [editingTopicId, setEditingTopicId] = useState<number | null>(null);
  const [editTopicName, setEditTopicName] = useState('');
  const [editTopicMins, setEditTopicMins] = useState(90);
  const [editTopicDifficulty, setEditTopicDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');

  // Progression filters & Target Plan Calculation Mode
  const [progSubjectFilter, setProgSubjectFilter] = useState<string>('');
  const [progOnlyIncomplete, setProgOnlyIncomplete] = useState(false);
  const [examPlanMode, setExamPlanMode] = useState<ProgressCalcMode>(() => {
    try {
      return localStorage.getItem('study_os_target_progress_mode') === 'class_practice'
        ? 'class_practice'
        : 'full';
    } catch {
      return 'full';
    }
  });
  const handleChangeExamPlanMode = (mode: ProgressCalcMode) => {
    setExamPlanMode(mode);
    try {
      localStorage.setItem('study_os_target_progress_mode', mode);
    } catch {
      // ignore storage failure
    }
  };

  // Custom Target Plan Builder
  const [showCustomPlanBuilder, setShowCustomPlanBuilder] = useState(false);
  const [editingCustomPlanId, setEditingCustomPlanId] = useState<number | null>(null);
  const [customPlanName, setCustomPlanName] = useState('');
  const [customPlanDurationLabel, setCustomPlanDurationLabel] = useState(isBn ? '১ বছর' : '1 Year');
  const [customPlanDate, setCustomPlanDate] = useState(() => {
    const dt = new Date();
    dt.setFullYear(dt.getFullYear() + 1);
    return dt.toISOString().slice(0, 10);
  });
  const [customPlanChapterIds, setCustomPlanChapterIds] = useState<Set<number>>(new Set());
  const [savingCustomPlan, setSavingCustomPlan] = useState(false);

  // Bulk & AI Syllabus Extractor Modal
  const [showExtractor, setShowExtractor] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [extractFile, setExtractFile] = useState<File | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [hscUploading, setHscUploading] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [extractedPreview, setExtractedPreview] = useState<ExtractedSubject[] | null>(null);

  // Exam Syllabus Mapping
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [selectedTopicIds, setSelectedTopicIds] = useState<Set<number>>(new Set());
  const [selectedChapterIds, setSelectedChapterIds] = useState<Set<number>>(new Set());
  const [examMapSearch, setExamMapSearch] = useState('');
  const [savingExamMap, setSavingExamMap] = useState(false);

  // Resource Vault Form
  const [resTitle, setResTitle] = useState('');
  const [resType, setResType] = useState('image');
  const [resUrl, setResUrl] = useState('');
  const [resText, setResText] = useState('');
  const [resSubjectId, setResSubjectId] = useState<string>('');
  const [resChapterId, setResChapterId] = useState<string>('');
  const [resTopicId, setResTopicId] = useState<string>('');
  const [resFilterSubjectId, setResFilterSubjectId] = useState<string>('');
  const [formulaTarget, setFormulaTarget] = useState<{ subjectId: string; chapterId: string }>({
    subjectId: '',
    chapterId: '',
  });
  const [resFiles, setResFiles] = useState<
    Array<{ id: string; file: File; previewUrl: string; kind: 'image' | 'pdf' }>
  >([]);
  const [viewerState, setViewerState] = useState<{
    open: boolean;
    title: string;
    attachments: MediaAttachment[];
    index: number;
  }>({ open: false, title: '', attachments: [], index: 0 });
  const [resError, setResError] = useState('');
  const [resSaving, setResSaving] = useState(false);

  // Custom date revision scheduling from Syllabus topic row
  const [reviseTopicId, setReviseTopicId] = useState<number | null>(null);
  const [reviseDate, setReviseDate] = useState(() => {
    const dt = new Date();
    dt.setDate(dt.getDate() + 3);
    return dt.toISOString().slice(0, 10);
  });
  const [reviseNotice, setReviseNotice] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [sylRes, tlRes, resRes, cpRes] = await Promise.all([
        safeFetch('/api/syllabus'),
        safeFetch('/api/timeline'),
        safeFetch('/api/resources'),
        safeFetch('/api/custom-plans'),
      ]);
      if (sylRes?.ok) {
        const sData = await sylRes.json();
        setTree(sData.tree || []);
        setOverview(sData.overview || null);
        if (sData.tree?.length && Object.keys(expandedSubjects).length === 0) {
          setExpandedSubjects({ [sData.tree[0].id]: true });
        }
      }
      if (tlRes?.ok) {
        const tData = await tlRes.json();
        const exList = tData.exams || [];
        setExams(exList);
        if (!selectedExamId && exList.length > 0) {
          setSelectedExamId(exList[0].exam.id);
          const initItems = exList[0].items as Array<{ topic_id: number; chapter_id?: number }>;
          setSelectedTopicIds(new Set(initItems.filter((i) => i.topic_id > 0).map((i) => i.topic_id)));
          setSelectedChapterIds(
            new Set(initItems.filter((i) => i.chapter_id && i.topic_id === 0).map((i) => i.chapter_id!))
          );
        }
      }
      if (resRes?.ok) {
        const rData = await resRes.json();
        setResources(rData.resources || []);
      }
      if (cpRes?.ok) {
        const cData = await cpRes.json();
        setCustomPlans(cData.plans || []);
      }
    } catch {
      // ignore transient network errors
    }
  }, [selectedExamId]);

  useEffect(() => {
    loadData();
  }, [loadData, dataVersion]);

  const handleSelectExamForMap = (id: number) => {
    setSelectedExamId(id);
    const found = exams.find((e) => e.exam.id === id);
    const items = found ? found.items : [];
    setSelectedTopicIds(new Set(items.filter((i) => i.topic_id > 0).map((i) => i.topic_id)));
    setSelectedChapterIds(new Set(items.filter((i) => i.chapter_id && i.topic_id === 0).map((i) => i.chapter_id!)));
  };

  const addSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubjectName.trim()) {
      showActionFeedback(isBn ? 'বিষয়ের নাম লিখুন।' : 'Enter a subject name.', 'error');
      return;
    }
    const name = newSubjectName.trim();
    const res = await apiFetch('/api/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, code: newSubjectCode }),
    });
    if (res.ok) {
      setNewSubjectName('');
      setNewSubjectCode('');
      bumpDataVersion();
      showActionFeedback(isBn ? `বিষয় যোগ হয়েছে: ${name}` : `Subject added: ${name}`);
    } else {
      showActionFeedback(isBn ? 'বিষয় যোগ করা যায়নি।' : 'Could not add subject.', 'error');
    }
  };

  const addChapter = async (subjectId: number) => {
    if (!newChapterName.trim()) {
      showActionFeedback(isBn ? 'অধ্যায়ের নাম লিখুন।' : 'Enter a chapter name.', 'error');
      return;
    }
    const name = newChapterName.trim();
    const res = await apiFetch('/api/chapters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject_id: subjectId,
        name,
        size_level: newChapterSize,
        difficulty: newChapterDifficulty,
      }),
    });
    if (res.ok) {
      setNewChapterName('');
      setNewChapterSize('medium');
      setNewChapterDifficulty('medium');
      setAddingChapterFor(null);
      bumpDataVersion();
      showActionFeedback(isBn ? `অধ্যায় যোগ হয়েছে: ${name}` : `Chapter added: ${name}`);
    } else {
      showActionFeedback(isBn ? 'অধ্যায় যোগ করা যায়নি।' : 'Could not add chapter.', 'error');
    }
  };

  const saveSubjectEdit = async (subjectId: number) => {
    if (!editSubjName.trim()) {
      showActionFeedback(isBn ? 'বিষয়ের নাম লিখুন।' : 'Enter subject name.', 'error');
      return;
    }
    const res = await apiFetch(`/api/subjects/${subjectId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: editSubjName.trim(),
        code: editSubjCode.trim(),
        color: editSubjColor,
      }),
    });
    if (res.ok) {
      setEditingSubjectId(null);
      bumpDataVersion();
      showActionFeedback(isBn ? 'বিষয়ের তথ্য আপডেট হয়েছে।' : 'Subject updated.');
    } else {
      showActionFeedback(isBn ? 'বিষয় আপডেট ব্যর্থ হয়েছে।' : 'Failed to update subject.', 'error');
    }
  };

  const saveChapterName = async (chapterId: number) => {
    if (!editChapName.trim()) {
      showActionFeedback(isBn ? 'অধ্যায়ের নাম লিখুন।' : 'Enter chapter name.', 'error');
      return;
    }
    const res = await apiFetch(`/api/chapters/${chapterId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: editChapName.trim() }),
    });
    if (res.ok) {
      setEditingChapterId(null);
      bumpDataVersion();
      showActionFeedback(isBn ? 'অধ্যায়ের নাম আপডেট হয়েছে।' : 'Chapter renamed.');
    } else {
      showActionFeedback(isBn ? 'অধ্যায় আপডেট ব্যর্থ হয়েছে।' : 'Failed to rename chapter.', 'error');
    }
  };

  const updateChapterMeta = async (
    chapterId: number,
    patch: Partial<Pick<ChapterItem, 'size_level' | 'difficulty'>>
  ) => {
    const prevTree = tree;
    setTree((cur) =>
      cur.map((s) => ({
        ...s,
        chapters: s.chapters.map((c) => (c.id === chapterId ? { ...c, ...patch } : c)),
      }))
    );
    const res = await apiFetch(`/api/chapters/${chapterId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      bumpDataVersion();
      showActionFeedback(isBn ? 'অধ্যায়ের ধরন আপডেট হয়েছে।' : 'Chapter size/difficulty updated.');
    } else {
      setTree(prevTree);
      showActionFeedback(isBn ? 'আপডেট ব্যর্থ হয়েছে।' : 'Failed to update chapter.', 'error');
    }
  };

  const updateChapterProgression = async (
    chapterId: number,
    patch: Partial<
      Pick<
        ChapterItem,
        'prog_class' | 'prog_note' | 'prog_book_1' | 'prog_book_2' | 'prog_practice' | 'prog_rev_count'
      >
    >
  ) => {
    const prevTree = tree;
    setTree((cur) =>
      cur.map((s) => ({
        ...s,
        chapters: s.chapters.map((c) => (c.id === chapterId ? { ...c, ...patch } : c)),
      }))
    );
    try {
      const res = await apiFetch(`/api/chapters/${chapterId}/progression`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error('Update failed');
      bumpDataVersion();
    } catch {
      setTree(prevTree);
      showActionFeedback(isBn ? 'প্রগ্রেস সংরক্ষণ করা যায়নি।' : 'Could not save chapter progression.', 'error');
    }
  };

  const applyDurationPreset = (months: number, labelBn: string, labelEn: string) => {
    const dt = new Date();
    dt.setMonth(dt.getMonth() + months);
    setCustomPlanDate(dt.toISOString().slice(0, 10));
    setCustomPlanDurationLabel(isBn ? labelBn : labelEn);
  };

  const createCustomPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPlanName.trim()) {
      showActionFeedback(isBn ? 'প্ল্যানের নাম লিখুন।' : 'Enter a plan name.', 'error');
      return;
    }
    if (!customPlanDate) {
      showActionFeedback(isBn ? 'লক্ষ্য তারিখ নির্বাচন করুন।' : 'Choose a target date.', 'error');
      return;
    }
    if (customPlanChapterIds.size === 0) {
      showActionFeedback(isBn ? 'কমপক্ষে একটি অধ্যায় নির্বাচন করুন।' : 'Select at least one chapter.', 'error');
      return;
    }
    setSavingCustomPlan(true);
    try {
      const isEdit = editingCustomPlanId !== null;
      const res = await apiFetch(isEdit ? `/api/custom-plans/${editingCustomPlanId}` : '/api/custom-plans', {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: customPlanName.trim(),
          target_date: customPlanDate,
          duration_label: customPlanDurationLabel,
          selected_chapter_ids: Array.from(customPlanChapterIds),
        }),
      });
      if (!res.ok) throw new Error('Failed');
      setEditingCustomPlanId(null);
      setCustomPlanName('');
      setCustomPlanChapterIds(new Set());
      setShowCustomPlanBuilder(false);
      bumpDataVersion();
      showActionFeedback(
        isEdit
          ? isBn ? 'কাস্টম টার্গেট প্ল্যান আপডেট হয়েছে!' : 'Custom target plan updated!'
          : isBn ? 'কাস্টম টার্গেট প্ল্যান তৈরি হয়েছে!' : 'Custom target plan created!'
      );
    } catch {
      showActionFeedback(isBn ? 'কাস্টম প্ল্যান সংরক্ষণ করা যায়নি।' : 'Could not save custom plan.', 'error');
    } finally {
      setSavingCustomPlan(false);
    }
  };

  const deleteCustomPlan = async (id: number, name: string) => {
    const res = await apiFetch(`/api/custom-plans/${id}`, { method: 'DELETE' });
    if (res.ok) {
      bumpDataVersion();
      showActionFeedback(isBn ? `প্ল্যান মুছে ফেলা হয়েছে: ${name}` : `Deleted plan: ${name}`, 'info');
    }
  };

  const pushPeriodToPlanner = async (block: SuggestedPeriodBlock, planTitle: string) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const rawStart = block.dateRangeLabel.split('→')[0]?.trim() || todayStr;
    const baseDateStr = rawStart < todayStr ? todayStr : rawStart;
    const baseDate = new Date(baseDateStr);
    const timeBlocks: Array<'morning' | 'afternoon' | 'evening'> = ['morning', 'afternoon', 'evening'];

    let created = 0;
    for (let i = 0; i < block.chapters.length; i++) {
      const ch = block.chapters[i];
      const dt = new Date(baseDate);
      dt.setDate(dt.getDate() + (i % 6));
      const taskDate = dt.toISOString().slice(0, 10);
      const res = await apiFetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task_date: taskDate,
          time_block: timeBlocks[i % timeBlocks.length],
          title: `${ch.subjectName}: ${ch.chapterName}`,
          subject_id: ch.subjectId,
          chapter_id: ch.chapterId,
          estimated_minutes: Math.max(45, Math.min(180, ch.effortWeight * 30)),
          priority: ch.difficulty === 'hard' ? 'high' : 'medium',
          task_type: 'study',
          notes: `${planTitle} · ${isBn ? block.labelBn : block.labelEn}`,
        }),
      });
      if (res.ok) created++;
    }
    if (created > 0) {
      bumpDataVersion();
      showActionFeedback(
        isBn
          ? `${created}টি অধ্যায় প্ল্যানারে যোগ করা হয়েছে (${block.labelBn})।`
          : `Added ${created} chapters to Planner (${block.labelEn}).`
      );
    } else {
      showActionFeedback(isBn ? 'প্ল্যানারে যোগ করা যায়নি।' : 'Could not add tasks to Planner.', 'error');
    }
  };

  const addTopic = async (chapterId: number) => {
    if (!newTopicName.trim()) {
      showActionFeedback(isBn ? 'টপিকের নাম লিখুন।' : 'Enter a topic name.', 'error');
      return;
    }
    const name = newTopicName.trim();
    const res = await apiFetch('/api/topics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapter_id: chapterId, name, estimated_minutes: newTopicMins }),
    });
    if (res.ok) {
      setNewTopicName('');
      setAddingTopicFor(null);
      bumpDataVersion();
      showActionFeedback(isBn ? `টপিক যোগ হয়েছে: ${name}` : `Topic added: ${name}`);
    }
  };

  const updateTopic = async (topicId: number, patch: Partial<TopicItem>) => {
    const res = await apiFetch(`/api/topics/${topicId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      bumpDataVersion();
      showActionFeedback(isBn ? 'টপিকের অগ্রগতি আপডেট হয়েছে।' : 'Topic progress updated.');
    }
  };

  const saveTopicEdit = async (topicId: number) => {
    const cleanName = editTopicName.trim();
    if (!cleanName) {
      showActionFeedback(isBn ? 'টপিকের নাম লিখুন।' : 'Enter a topic name.', 'error');
      return;
    }
    const res = await apiFetch(`/api/topics/${topicId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: cleanName,
        estimated_minutes: Math.max(5, Number(editTopicMins) || 60),
        difficulty: editTopicDifficulty,
      }),
    });
    if (res.ok) {
      setEditingTopicId(null);
      bumpDataVersion();
      showActionFeedback(isBn ? 'টপিকের তথ্য আপডেট হয়েছে।' : 'Topic updated.');
    } else {
      showActionFeedback(isBn ? 'টপিক আপডেট ব্যর্থ হয়েছে।' : 'Failed to update topic.', 'error');
    }
  };

  const deleteTopic = async (topicId: number, topicName: string) => {
    const res = await apiFetch(`/api/topics/${topicId}`, { method: 'DELETE' });
    if (res.ok) {
      if (editingTopicId === topicId) setEditingTopicId(null);
      if (reviseTopicId === topicId) setReviseTopicId(null);
      bumpDataVersion();
      showActionFeedback(
        isBn ? `টপিক রিসাইকেল বিনে পাঠানো হয়েছে: ${topicName}` : `Moved topic to Recycle Bin: ${topicName}`,
        'info'
      );
    } else {
      showActionFeedback(isBn ? 'টপিক মুছে ফেলা যায়নি।' : 'Could not delete topic.', 'error');
    }
  };

  const deleteChapter = async (chapterId: number, chapterName: string) => {
    const res = await apiFetch(`/api/chapters/${chapterId}`, { method: 'DELETE' });
    if (res.ok) {
      if (editingChapterId === chapterId) setEditingChapterId(null);
      if (addingTopicFor === chapterId) setAddingTopicFor(null);
      bumpDataVersion();
      showActionFeedback(
        isBn ? `অধ্যায় রিসাইকেল বিনে পাঠানো হয়েছে: ${chapterName}` : `Moved chapter to Recycle Bin: ${chapterName}`,
        'info'
      );
    } else {
      showActionFeedback(isBn ? 'অধ্যায় মুছে ফেলা যায়নি।' : 'Could not delete chapter.', 'error');
    }
  };

  const handleSelectResourceFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setResError('');
    const nextItems: Array<{ id: string; file: File; previewUrl: string; kind: 'image' | 'pdf' }> = [];
    const oversized: string[] = [];

    for (const file of Array.from(fileList)) {
      if (file.size > MAX_MEDIA_FILE_BYTES) {
        oversized.push(`${file.name} (${formatFileSize(file.size)})`);
        continue;
      }
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      const isImg = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name);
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
      setResError(msg);
      showActionFeedback(msg, 'error');
    }

    if (nextItems.length > 0) {
      setResFiles((prev) => [...prev, ...nextItems]);
    }
  };

  const removeResourceFile = (id: string) => {
    setResFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const offsetDateStr = (days: number) => {
    const dt = new Date();
    dt.setDate(dt.getDate() + days);
    return dt.toISOString().slice(0, 10);
  };

  const scheduleTopicRevision = async (topicId: number, topicName: string, dateStr: string) => {
    const res = await apiFetch('/api/revisions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic_id: topicId, scheduled_date: dateStr }),
    });
    if (res.ok) {
      setReviseTopicId(null);
      const msg = isBn
        ? `রিভিশন শিডিউল হয়েছে: ${topicName} (${dateStr})`
        : `Revision scheduled: ${topicName} (${dateStr})`;
      setReviseNotice(msg);
      showActionFeedback(msg);
      bumpDataVersion();
    } else {
      showActionFeedback(isBn ? 'রিভিশন শিডিউল করা যায়নি।' : 'Could not schedule revision.', 'error');
    }
  };

  const tryParseSyllabusJson = (raw: string): ExtractedSubject[] | null => {
    try {
      const parsed = JSON.parse(raw);
      const normalizeTopics = (list: unknown[]): Array<{ name: string; estimatedMinutes: number; difficulty: string; importance: string }> =>
        list
          .map((tp) => {
            if (typeof tp === 'string') {
              return { name: tp, estimatedMinutes: 90, difficulty: 'medium', importance: 'high' };
            }
            if (tp && typeof tp === 'object') {
              const obj = tp as Record<string, unknown>;
              const name = String(obj.name ?? obj.title ?? obj.topic ?? '').trim();
              if (!name) return null;
              return {
                name,
                estimatedMinutes: Number(obj.estimatedMinutes ?? obj.estimated_minutes ?? 90) || 90,
                difficulty: String(obj.difficulty || 'medium'),
                importance: String(obj.importance || 'high'),
              };
            }
            return null;
          })
          .filter((x): x is { name: string; estimatedMinutes: number; difficulty: string; importance: string } => Boolean(x));

      const normSize = (v: unknown): 'small' | 'medium' | 'large' => {
        const s = String(v || 'medium').toLowerCase();
        return s === 'small' || s === 'large' ? s : 'medium';
      };
      const normDiff = (v: unknown): 'easy' | 'medium' | 'hard' => {
        const s = String(v || 'medium').toLowerCase();
        return s === 'easy' || s === 'hard' ? s : 'medium';
      };

      const normalizeSubjectArray = (arr: unknown[]): ExtractedSubject[] =>
        arr
          .map((s): ExtractedSubject | null => {
            if (!s || typeof s !== 'object') return null;
            const sObj = s as Record<string, unknown>;
            const sName = String(sObj.name ?? sObj.subject ?? sObj.title ?? '').trim();
            if (!sName) return null;
            const chapsRaw = Array.isArray(sObj.chapters) ? sObj.chapters : [];
            const chapters = chapsRaw
              .map((c): ExtractedSubject['chapters'][number] | null => {
                if (typeof c === 'string') {
                  const cname = c.trim();
                  return cname ? { name: cname, size_level: 'medium', difficulty: 'medium', topics: [] } : null;
                }
                if (!c || typeof c !== 'object') return null;
                const cObj = c as Record<string, unknown>;
                const cName = String(cObj.name ?? cObj.chapter ?? cObj.title ?? '').trim();
                if (!cName) return null;
                const tps = Array.isArray(cObj.topics) ? normalizeTopics(cObj.topics) : [];
                return {
                  name: cName,
                  size_level: normSize(cObj.size_level),
                  difficulty: normDiff(cObj.difficulty),
                  topics: tps,
                };
              })
              .filter((x): x is ExtractedSubject['chapters'][number] => Boolean(x));
            return { name: sName, ...(sObj.code ? { code: String(sObj.code) } : {}), chapters };
          })
          .filter((x): x is ExtractedSubject => Boolean(x));

      // 1) { subjects: [...] }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.subjects)) {
        const res = normalizeSubjectArray(parsed.subjects);
        return res.length > 0 ? res : null;
      }
      // 2) Study OS Backup JSON: { data: { subjects, chapters, topics } }
      if (
        parsed?.data &&
        Array.isArray(parsed.data.subjects) &&
        Array.isArray(parsed.data.chapters) &&
        Array.isArray(parsed.data.topics)
      ) {
        const chapsBySubj = new Map<
          number,
          Array<{ id: number; name: string; size_level: 'small' | 'medium' | 'large'; difficulty: 'easy' | 'medium' | 'hard' }>
        >();
        for (const c of parsed.data.chapters as Array<Record<string, unknown>>) {
          const sid = Number(c.subject_id);
          if (!chapsBySubj.has(sid)) chapsBySubj.set(sid, []);
          chapsBySubj.get(sid)!.push({
            id: Number(c.id),
            name: String(c.name),
            size_level: normSize(c.size_level),
            difficulty: normDiff(c.difficulty),
          });
        }
        const topicsByChap = new Map<number, Array<Record<string, unknown>>>();
        for (const tp of parsed.data.topics as Array<Record<string, unknown>>) {
          const cid = Number(tp.chapter_id);
          if (!topicsByChap.has(cid)) topicsByChap.set(cid, []);
          topicsByChap.get(cid)!.push(tp);
        }
        const out: ExtractedSubject[] = (parsed.data.subjects as Array<Record<string, unknown>>).map((s) => ({
          name: String(s.name),
          code: s.code ? String(s.code) : undefined,
          chapters: (chapsBySubj.get(Number(s.id)) || []).map((c) => ({
            name: c.name,
            size_level: c.size_level,
            difficulty: c.difficulty,
            topics: normalizeTopics(topicsByChap.get(c.id) || []),
          })),
        }));
        return out.length > 0 ? out : null;
      }
      // 3) Direct array of subjects
      if (Array.isArray(parsed)) {
        const res = normalizeSubjectArray(parsed);
        return res.length > 0 ? res : null;
      }
      return null;
    } catch {
      return null;
    }
  };

  const handleExtractFileChange = async (file: File | null) => {
    setExtractFile(file);
    setExtractError('');
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.json') || file.type === 'application/json') {
      try {
        const content = await file.text();
        const parsed = tryParseSyllabusJson(content);
        if (parsed) {
          setExtractedPreview(parsed);
        } else {
          setBulkText(content.slice(0, 12000));
          setExtractError(
            isBn
              ? 'JSON ফাইলটির কাঠামো ভিন্ন হওয়ায় টেক্সট হিসেবে লোড করা হয়েছে—এখন "Gemini দিয়ে এক্সট্র্যাক্ট" চাপুন।'
              : 'JSON loaded as text because its structure differs from standard syllabus JSON—click "Extract with Gemini".'
          );
        }
      } catch {
        setExtractError(isBn ? 'JSON ফাইল পড়া যায়নি।' : 'Could not read JSON file.');
      }
    }
  };

  const handleAiExtract = async () => {
    setExtracting(true);
    setExtractError('');
    try {
      const fd = new FormData();
      if (bulkText.trim()) fd.append('text', bulkText.trim());
      if (extractFile) fd.append('file', extractFile);
      const res = await apiFetch('/api/ai/extract-syllabus', { method: 'POST', body: fd });
      const data = await safeReadJson<{ subjects?: ExtractedSubject[]; error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Extraction failed');
      const extracted = data.subjects || [];
      setExtractedPreview(extracted);
      showActionFeedback(
        isBn
          ? `${extracted.length}টি বিষয় এক্সট্র্যাক্ট হয়েছে — প্রিভিউ যাচাই করে সংরক্ষণ করুন।`
          : `Extracted ${extracted.length} subject(s) — review and save.`
      );
    } catch (err) {
      const msg = (err as Error).message;
      setExtractError(msg);
      showActionFeedback(msg, 'error');
    } finally {
      setExtracting(false);
    }
  };

  const handlePlainBulkParse = () => {
    const jsonSubjects = tryParseSyllabusJson(bulkText.trim());
    if (jsonSubjects) {
      setExtractedPreview(jsonSubjects);
      setExtractError('');
      showActionFeedback(
        isBn ? `${jsonSubjects.length}টি বিষয় প্রিভিউ লোড হয়েছে।` : `Loaded ${jsonSubjects.length} subject(s) in preview.`
      );
      return;
    }
    // Deterministic outline parser: # Subject / ## Chapter / optional - Topic
    const lines = bulkText.split('\n').map((l) => l.trim()).filter(Boolean);
    const subjects: ExtractedSubject[] = [];
    let curS: ExtractedSubject | null = null;
    let curC: ExtractedSubject['chapters'][number] | null = null;

    for (const line of lines) {
      if (line.startsWith('# ') || /^(subject|বিষয়|বিষয়)\s*:/i.test(line)) {
        curS = { name: line.replace(/^#\s*|^(subject|বিষয়|বিষয়)\s*:\s*/i, '').trim(), chapters: [] };
        if (curS.name) subjects.push(curS);
        curC = null;
      } else if (line.startsWith('## ') || /^(chapter|অধ্যায়|অধ্যায়)\s*:/i.test(line)) {
        if (!curS) {
          curS = { name: isBn ? 'সাধারণ বিষয়' : 'General Subject', chapters: [] };
          subjects.push(curS);
        }
        curC = {
          name: line.replace(/^##\s*|^(chapter|অধ্যায়|অধ্যায়)\s*:\s*/i, '').trim(),
          size_level: 'medium',
          difficulty: 'medium',
          topics: [],
        };
        if (curC.name) curS.chapters.push(curC);
      } else {
        if (!curS) {
          curS = { name: isBn ? 'সাধারণ বিষয়' : 'General Subject', chapters: [] };
          subjects.push(curS);
        }
        if (!curC) {
          // If line has no topic prefix and there are no chapters yet, treat line as a chapter unless prefixed with bullet
          if (!/^[-*•]\s*/.test(line)) {
            const chName = line.replace(/^\d+[.)]\s*/, '').trim();
            curS.chapters.push({ name: chName, size_level: 'medium', difficulty: 'medium', topics: [] });
            continue;
          }
          curC = { name: 'Chapter 1', size_level: 'medium', difficulty: 'medium', topics: [] };
          curS.chapters.push(curC);
        }
        if (!curC.topics) curC.topics = [];
        curC.topics.push({
          name: line.replace(/^[-*•]\s*/, '').trim(),
          estimatedMinutes: 90,
          difficulty: 'medium',
          importance: 'high',
        });
      }
    }
    setExtractedPreview(subjects);
    if (subjects.length > 0) {
      showActionFeedback(
        isBn ? `${subjects.length}টি বিষয় প্রিভিউ লোড হয়েছে।` : `Loaded ${subjects.length} subject(s) in preview.`
      );
    }
  };

  const confirmBulkImport = async () => {
    if (!extractedPreview || extractedPreview.length === 0) return;
    const res = await apiFetch('/api/syllabus/bulk-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjects: extractedPreview, updateExistingMeta: true }),
    });
    if (res.ok) {
      const count = extractedPreview.length;
      setExtractedPreview(null);
      setBulkText('');
      setExtractFile(null);
      setShowExtractor(false);
      bumpDataVersion();
      showActionFeedback(isBn ? `${count}টি বিষয় মূল সিলেবাসে সংরক্ষিত হয়েছে।` : `Imported ${count} subject(s) to Master Syllabus.`);
    } else {
      showActionFeedback(isBn ? 'সিলেবাস সংরক্ষণ ব্যর্থ হয়েছে।' : 'Bulk import failed.', 'error');
    }
  };

  const handleUploadHscSyllabus = async () => {
    if (hscUploading) return;
    setHscUploading(true);
    setExtractError('');
    try {
      const res = await apiFetch('/api/syllabus/bulk-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjects: HSC_SYLLABUS_PRESET,
          updateExistingMeta: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'HSC import failed');
      setShowExtractor(false);
      setExtractedPreview(null);
      bumpDataVersion();
      showActionFeedback(
        isBn
          ? 'বাংলা ১ম পত্র, ইংরেজি ১ম পত্র, ICT, পদার্থ, রসায়ন, জীববিজ্ঞান ও উচ্চতর গণিত সহ সম্পূর্ণ HSC সিলেবাস মাস্টার সিলেবাসে যুক্ত হয়েছে!'
          : `Uploaded HSC syllabus (${data.addedSubjects ?? 0} new subjects, ${data.addedChapters ?? 0} new chapters)!`
      );
    } catch (err) {
      const msg = (err as Error).message;
      setExtractError(msg);
      showActionFeedback(msg, 'error');
    } finally {
      setHscUploading(false);
    }
  };

  const saveExamMapping = async (selectAll = false) => {
    if (!selectedExamId) return;
    setSavingExamMap(true);
    try {
      const res = await apiFetch(`/api/examinations/${selectedExamId}/syllabus`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selectAll,
          chapterIds: Array.from(selectedChapterIds),
          topicIds: Array.from(selectedTopicIds),
        }),
      });
      if (res.ok) {
        const updated = await res.json();
        const updatedItems = (updated.items || []) as Array<{ topic_id: number; chapter_id?: number }>;
        setSelectedTopicIds(new Set(updatedItems.filter((i) => i.topic_id > 0).map((i) => i.topic_id)));
        setSelectedChapterIds(
          new Set(updatedItems.filter((i) => i.chapter_id && i.topic_id === 0).map((i) => i.chapter_id!))
        );
        bumpDataVersion();
        showActionFeedback(
          isBn
            ? `পরীক্ষার সিলেবাস সংরক্ষিত হয়েছে (${updatedItems.length}টি অধ্যায়/টপিক)।`
            : `Exam syllabus saved (${updatedItems.length} chapters/topics).`
        );
      } else {
        showActionFeedback(isBn ? 'পরীক্ষার সিলেবাস সংরক্ষণ করা যায়নি।' : 'Could not save exam syllabus.', 'error');
      }
    } finally {
      setSavingExamMap(false);
    }
  };

  const toggleExamFreeze = async (exam: ExamItem) => {
    const nextFreeze = exam.is_frozen === 1 ? 0 : 1;
    const res = await apiFetch(`/api/examinations/${exam.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_frozen: nextFreeze }),
    });
    if (res.ok) {
      bumpDataVersion();
      showActionFeedback(
        nextFreeze === 1
          ? isBn ? 'পরীক্ষার সিলেবাস ফ্রিজ করা হয়েছে।' : 'Exam syllabus frozen.'
          : isBn ? 'পরীক্ষার সিলেবাস আনফ্রিজ করা হয়েছে।' : 'Exam syllabus unfrozen.',
        'info'
      );
    }
  };

  const addResource = async (e: React.FormEvent) => {
    e.preventDefault();
    setResError('');
    const titleToSave =
      resTitle.trim() ||
      (resFiles.length > 0 ? resFiles[0].file.name.replace(/\.[^/.]+$/, '') : '');
    if (!titleToSave) {
      const msg = isBn ? 'অনুগ্রহ করে শিরোনাম লিখুন বা ফাইল নির্বাচন করুন।' : 'Please enter a title or attach a file.';
      setResError(msg);
      showActionFeedback(msg, 'error');
      return;
    }
    setResSaving(true);
    try {
      let urlOrPath = resUrl.trim();
      if (resFiles.length > 0) {
        const imageCount = resFiles.filter((f) => f.kind === 'image').length;
        const metadataOverhead = resFiles.length * 220 + 250;
        const perImageBudget =
          imageCount > 0 ? Math.floor(Math.max(0, 355000 - metadataOverhead) / imageCount) : 0;
        const uploadedAttachments: MediaAttachment[] = [];
        for (let i = 0; i < resFiles.length; i++) {
          const item = resFiles[i];
          const fd = new FormData();
          fd.append('file', item.file);
          fd.append('maxInlineChars', String(item.kind === 'image' ? perImageBudget : 0));
          const up = await apiFetch('/api/upload', { method: 'POST', body: fd });
          const uData = await safeReadJson<{ url: string; error?: string }>(up);
          if (!up.ok) {
            throw new Error(uData.error || (isBn ? 'ফাইল আপলোড ব্যর্থ হয়েছে' : 'File upload failed'));
          }
          uploadedAttachments.push({
            id: `${Date.now()}_${i}`,
            kind: item.kind,
            name: item.file.name,
            mimeType: item.file.type || (item.kind === 'pdf' ? 'application/pdf' : 'image/jpeg'),
            size: item.file.size,
            url: uData.url,
          });
        }
        urlOrPath = serializeMediaAttachments(uploadedAttachments);
      }
      const res = await apiFetch('/api/resources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: titleToSave,
          resource_type: resType,
          url_or_path: urlOrPath,
          content_text: resText,
          subject_id: resSubjectId ? Number(resSubjectId) : null,
          chapter_id: resChapterId ? Number(resChapterId) : null,
          topic_id: resTopicId ? Number(resTopicId) : null,
        }),
      });
      if (!res.ok) {
        const errData = await safeReadJson<{ error?: string }>(res, {});
        throw new Error(errData.error || 'Failed to save resource');
      }
      resFiles.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
      setResTitle('');
      setResUrl('');
      setResText('');
      setResFiles([]);
      bumpDataVersion();
      showActionFeedback(isBn ? `রিসোর্স ভোল্টে সংরক্ষিত হয়েছে: ${titleToSave}` : `Saved to Resource Vault: ${titleToSave}`);
    } catch (err) {
      const msg = (err as Error).message;
      setResError(msg);
      showActionFeedback(msg, 'error');
    } finally {
      setResSaving(false);
    }
  };

  const allTopicsFlat = tree.flatMap((s) =>
    s.chapters.flatMap((c) =>
      c.topics.map((tp) => ({
        ...tp,
        subjectId: s.id,
        chapterId: c.id,
        subjectName: s.name,
        chapterName: c.name,
      }))
    )
  );

  const selectedExamObj = exams.find((e) => e.exam.id === selectedExamId)?.exam;

  return (
    <div className="space-y-6">
      {/* Header + Sub-tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">{t('navAcademics')}</h1>
          {overview && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
              {overview.completedTopics}/{overview.totalTopics} {t('topics')} · {t('completion')}: {overview.overallCompletionPercent}% ·{' '}
              {t('mastery')}: {overview.overallMasteryPercent}%
            </p>
          )}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 overflow-x-auto max-w-full">
          {(['syllabus', 'progression', 'exam_plans', 'exams', 'formula_sheets', 'resources'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSubTab(tab)}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                subTab === tab
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {tab === 'syllabus'
                ? t('tabSyllabus')
                : tab === 'progression'
                  ? t('tabProgression')
                  : tab === 'exam_plans'
                    ? t('tabExamPlans')
                    : tab === 'exams'
                      ? t('tabExamMapping')
                      : tab === 'formula_sheets'
                        ? isBn ? 'সূত্র ও বিক্রিয়া শিট' : 'Formula Sheets'
                        : t('tabResources')}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: MASTER SYLLABUS */}
      {subTab === 'syllabus' && (
        <div className="space-y-5">
          {/* Toolbar: Search, Filter, Bulk/AI Import */}
          <div className="flex flex-col md:flex-row gap-3 justify-between min-w-0">
            <div className="flex flex-1 gap-2 min-w-0">
              <div className="relative flex-1 min-w-0 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={isBn ? 'বিষয়, অধ্যায় বা টপিক খুঁজুন...' : 'Search subject, chapter, or topic...'}
                  className="w-full min-w-0 min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="min-w-0 max-w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm truncate"
              >
                <option value="all">{isBn ? 'সব অবস্থা' : 'All Statuses'}</option>
                <option value="not_started">{t('notStarted')}</option>
                <option value="in_progress">{t('inProgress')}</option>
                <option value="completed">{t('completed')}</option>
                <option value="needs_revision">{t('needsRevision')}</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={hscUploading}
                onClick={handleUploadHscSyllabus}
                className="min-h-[44px] px-4 rounded-xl border border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/70 text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>{hscUploading ? t('loading') : isBn ? 'HSC সিলেবাস আপলোড' : 'Upload HSC Syllabus'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowExtractor((v) => !v)}
                className="min-h-[44px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4" />
                <span>{isBn ? 'বাল্ক / AI সিলেবাস আমদানি' : 'Bulk / AI Syllabus Import'}</span>
              </button>
            </div>
          </div>

          {/* Bulk / AI Extractor Panel */}
          {showExtractor && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-semibold">
                    {isBn ? 'মাস্টার সিলেবাস ইনপুট (JSON, PDF, ছবি বা টেক্সট)' : 'Master Syllabus Input (JSON, PDF, Image or Text)'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {isBn
                      ? 'সাবজেক্ট ও অধ্যায় দেওয়া আবশ্যক, তবে টপিক দেওয়া ঐচ্ছিক। চাইলে এক ক্লিকেই সম্পূর্ণ HSC সিলেবাস আপলোড করতে পারেন।'
                      : 'Subject & Chapters are enough; Topics are optional. Or upload the full HSC preset in one tap.'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={hscUploading}
                    onClick={handleUploadHscSyllabus}
                    className="min-h-[38px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>{hscUploading ? t('loading') : isBn ? 'HSC সিলেবাস আপলোড' : 'Upload HSC Syllabus'}</span>
                  </button>
                  <button type="button" onClick={() => setShowExtractor(false)} className="text-xs text-slate-500 cursor-pointer px-2 py-1">
                    {t('cancel')}
                  </button>
                </div>
              </div>
              <AssistiveTextarea
                rows={4}
                value={bulkText}
                onValueChange={setBulkText}
                placeholder={
                  isBn
                    ? '# পদার্থবিজ্ঞান ১ম পত্র\n## ১ম অধ্যায়: ভৌত জগৎ ও পরিমাপ\n## ২য় অধ্যায়: ভেক্টর\n- ডট ও ক্রস গুণন (টপিক ঐচ্ছিক)\nঅথবা সরাসরি JSON পেস্ট করুন...'
                    : '# Physics 1st Paper\n## Chapter 1: Vector\n- Dot and Cross Product (topics optional)\nOr paste JSON directly...'
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm font-mono"
              />
              <div className="flex flex-wrap items-center gap-3">
                <label className="min-h-[40px] px-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 text-xs font-medium inline-flex items-center gap-2 cursor-pointer">
                  <Upload className="w-4 h-4 text-teal-600" />
                  <span>{extractFile ? extractFile.name : isBn ? 'PDF / JSON / ছবি / TXT ফাইল দিন' : 'Attach PDF, JSON, Image or TXT'}</span>
                  <input
                    type="file"
                    accept=".json,application/json,application/pdf,.pdf,image/*,.txt,.md"
                    className="hidden"
                    onChange={(e) => handleExtractFileChange(e.target.files?.[0] ?? null)}
                  />
                </label>

                <button
                  type="button"
                  onClick={handlePlainBulkParse}
                  disabled={!bulkText.trim()}
                  className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {isBn ? 'JSON / টেক্সট প্রিভিউ (অফলাইন)' : 'Parse JSON / Outline (Offline)'}
                </button>

                <button
                  type="button"
                  onClick={handleAiExtract}
                  disabled={extracting || (!bulkText.trim() && !extractFile)}
                  className="min-h-[40px] px-4 rounded-xl bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{extracting ? t('loading') : isBn ? 'Gemini দিয়ে এক্সট্র্যাক্ট (PDF/ছবি/JSON)' : 'Extract with Gemini'}</span>
                </button>
              </div>

              {extractError && <p className="text-xs text-rose-600 dark:text-rose-400">{extractError}</p>}

              {extractedPreview && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <h3 className="text-sm font-semibold text-teal-600 dark:text-teal-400">
                    {isBn ? 'প্রিভিউ — নিশ্চিত করার আগে নাম ও ধরন সংশোধন করতে পারেন:' : 'Preview — Review Before Saving to Master Syllabus:'}
                  </h3>
                  {extractedPreview.map((subj, sIdx) => (
                    <div key={sIdx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 space-y-2">
                      <input
                        value={subj.name}
                        onChange={(e) => {
                          const next = [...extractedPreview];
                          next[sIdx].name = e.target.value;
                          setExtractedPreview(next);
                        }}
                        className="font-semibold text-sm bg-transparent border-b border-slate-300 dark:border-slate-700 w-full pb-1"
                      />
                      {subj.chapters.map((chap, cIdx) => {
                        const chapTopics = chap.topics || [];
                        return (
                          <div key={cIdx} className="pl-3 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                value={chap.name}
                                onChange={(e) => {
                                  const next = [...extractedPreview];
                                  next[sIdx].chapters[cIdx].name = e.target.value;
                                  setExtractedPreview(next);
                                }}
                                className="flex-1 min-w-[160px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-transparent border-b border-slate-200 dark:border-slate-800 py-0.5"
                              />
                              <select
                                value={chap.size_level || 'medium'}
                                onChange={(e) => {
                                  const next = [...extractedPreview];
                                  next[sIdx].chapters[cIdx].size_level = e.target.value as 'small' | 'medium' | 'large';
                                  setExtractedPreview(next);
                                }}
                                className="min-h-[28px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                              >
                                <option value="small">{isBn ? 'ছোট' : 'Small'}</option>
                                <option value="medium">{isBn ? 'মাঝারি' : 'Medium'}</option>
                                <option value="large">{isBn ? 'বড়' : 'Large'}</option>
                              </select>
                              <select
                                value={chap.difficulty || 'medium'}
                                onChange={(e) => {
                                  const next = [...extractedPreview];
                                  next[sIdx].chapters[cIdx].difficulty = e.target.value as 'easy' | 'medium' | 'hard';
                                  setExtractedPreview(next);
                                }}
                                className="min-h-[28px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                              >
                                <option value="easy">{isBn ? 'সহজ' : 'Easy'}</option>
                                <option value="medium">{isBn ? 'মাঝারি' : 'Medium'}</option>
                                <option value="hard">{isBn ? 'কঠিন' : 'Hard'}</option>
                              </select>
                            </div>
                            {chapTopics.length === 0 ? (
                              <p className="pl-3 text-[11px] text-slate-400">
                                {isBn ? 'টপিক নেই (ঐচ্ছিক)' : 'No topics (optional)'}
                              </p>
                            ) : (
                              chapTopics.map((top, tIdx) => (
                                <div key={tIdx} className="flex items-center gap-2 pl-3 text-xs">
                                  <input
                                    value={top.name}
                                    onChange={(e) => {
                                      const next = [...extractedPreview];
                                      const list = next[sIdx].chapters[cIdx].topics || [];
                                      list[tIdx].name = e.target.value;
                                      next[sIdx].chapters[cIdx].topics = list;
                                      setExtractedPreview(next);
                                    }}
                                    className="flex-1 bg-transparent border-b border-slate-200 dark:border-slate-800 py-0.5"
                                  />
                                  <span className="font-mono tabular-nums text-slate-500">{top.estimatedMinutes}m</span>
                                </div>
                              ))
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setExtractedPreview(null)}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                    >
                      {t('cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={confirmBulkImport}
                      className="min-h-[40px] px-4 rounded-xl bg-emerald-600 text-white text-xs font-medium cursor-pointer"
                    >
                      {isBn ? 'মূল সিলেবাসে সংরক্ষণ করুন' : 'Confirm & Save to Master Syllabus'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Add Subject Bar */}
          <form onSubmit={addSubject} className="flex flex-wrap gap-2">
            <AssistiveInput
              wrapperClassName="flex-1 min-w-[200px]"
              value={newSubjectName}
              onValueChange={setNewSubjectName}
              placeholder={isBn ? 'নতুন বিষয়ের নাম (যেমন: Physics 1st Paper)' : 'New subject name...'}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            />
            <input
              value={newSubjectCode}
              onChange={(e) => setNewSubjectCode(e.target.value)}
              placeholder={isBn ? 'কোড (PHY)' : 'Code'}
              className="w-28 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            />
            <button
              type="submit"
              className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{isBn ? 'বিষয় যোগ করুন' : 'Add Subject'}</span>
            </button>
          </form>

          {reviseNotice && (
            <div className="p-3 rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/30 text-xs text-teal-700 dark:text-teal-300 flex items-center justify-between">
              <span>{reviseNotice}</span>
              <button type="button" onClick={() => setReviseNotice('')} className="text-xs underline cursor-pointer">
                {t('cancel')}
              </button>
            </div>
          )}

          {/* Canonical Subject -> Chapter -> Topic Tree */}
          <div className="space-y-4">
            {tree.map((subj) => {
              const isSubjOpen = expandedSubjects[subj.id] ?? false;
              const subjTopics = subj.chapters.flatMap((c) => c.topics);
              const subjComp = subj.chapters.length
                ? Math.round(
                    subj.chapters.reduce((acc, c) => {
                      const stagePct = computeChapterProgress(c, subj).progressPercent;
                      const tAvg = c.topics.length
                        ? Math.round(c.topics.reduce((a, tp) => a + tp.completion_percent, 0) / c.topics.length)
                        : 0;
                      return acc + (c.topics.length > 0 && tAvg > 0 ? Math.max(tAvg, stagePct) : stagePct);
                    }, 0) / subj.chapters.length
                  )
                : subjTopics.length
                ? Math.round(subjTopics.reduce((a, t) => a + t.completion_percent, 0) / subjTopics.length)
                : 0;

              return (
                <div key={subj.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setExpandedSubjects((p) => ({ ...p, [subj.id]: !isSubjOpen }))}
                      className="flex items-start sm:items-center gap-3 text-left flex-1 min-w-0 cursor-pointer min-h-[40px]"
                    >
                      {isSubjOpen ? <ChevronDown className="w-4 h-4 shrink-0 mt-1 sm:mt-0" /> : <ChevronRight className="w-4 h-4 shrink-0 mt-1 sm:mt-0" />}
                      <span className="w-3 h-3 rounded-full shrink-0 mt-1.5 sm:mt-0" style={{ backgroundColor: subj.color }} />
                      <div className="min-w-0 flex-1">
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words">
                          {subj.name}
                          {subj.code ? (
                            <span className="ml-1.5 text-xs font-mono text-slate-400">({subj.code})</span>
                          ) : null}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                          {subj.chapters.length} {isBn ? 'অধ্যায়' : 'chapters'} · {subjTopics.length} {t('topics')} · {subjComp}%
                        </p>
                      </div>
                    </button>

                    <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 pl-7 sm:pl-0">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedSubjects((p) => ({ ...p, [subj.id]: true }));
                          setAddingChapterFor(subj.id);
                        }}
                        className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                      >
                        + {isBn ? 'অধ্যায়' : 'Chapter'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (editingSubjectId === subj.id) {
                            setEditingSubjectId(null);
                          } else {
                            setEditingSubjectId(subj.id);
                            setEditSubjName(subj.name);
                            setEditSubjCode(subj.code || '');
                            setEditSubjColor(subj.color || '#0D9488');
                          }
                        }}
                        aria-label={isBn ? 'বিষয় এডিট করুন' : 'Edit subject'}
                        title={isBn ? 'বিষয় এডিট' : 'Edit Subject'}
                        className="min-h-[38px] min-w-[38px] rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-center cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/subjects/${subj.id}`, { method: 'DELETE' });
                          bumpDataVersion();
                          showActionFeedback(isBn ? `বিষয় মুছে ফেলা হয়েছে: ${subj.name}` : `Deleted subject: ${subj.name}`, 'info');
                        }}
                        aria-label="Delete subject"
                        title={isBn ? 'বিষয় মুছুন' : 'Delete Subject'}
                        className="min-h-[38px] min-w-[38px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {editingSubjectId === subj.id && (
                    <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <AssistiveInput
                          wrapperClassName="flex-1 min-w-[180px]"
                          value={editSubjName}
                          onValueChange={setEditSubjName}
                          placeholder={isBn ? 'বিষয়ের নাম' : 'Subject name'}
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                        />
                        <input
                          value={editSubjCode}
                          onChange={(e) => setEditSubjCode(e.target.value)}
                          placeholder={isBn ? 'কোড' : 'Code'}
                          className="w-24 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-slate-500">{isBn ? 'রং:' : 'Color:'}</span>
                          {['#0D9488', '#2563EB', '#7C3AED', '#D97706', '#16A34A', '#DC2626', '#DB2777'].map((clr) => (
                            <button
                              key={clr}
                              type="button"
                              onClick={() => setEditSubjColor(clr)}
                              aria-label={clr}
                              className={`w-6 h-6 rounded-full cursor-pointer border-2 ${
                                editSubjColor === clr ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'
                              }`}
                              style={{ backgroundColor: clr }}
                            />
                          ))}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => saveSubjectEdit(subj.id)}
                            className="min-h-[36px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{t('save')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSubjectId(null)}
                            className="min-h-[36px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                          >
                            {t('cancel')}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {isSubjOpen && (
                    <div className="p-4 space-y-3">
                      {addingChapterFor === subj.id && (
                        <div className="flex flex-wrap items-center gap-2 pb-2">
                          <AssistiveInput
                            wrapperClassName="flex-1 min-w-[180px]"
                            value={newChapterName}
                            onValueChange={setNewChapterName}
                            placeholder={isBn ? 'অধ্যায়ের নাম...' : 'Chapter name...'}
                            className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                          />
                          <select
                            value={newChapterSize}
                            onChange={(e) => setNewChapterSize(e.target.value as 'small' | 'medium' | 'large')}
                            aria-label={isBn ? 'অধ্যায়ের আকার' : 'Chapter size'}
                            className="min-h-[40px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs max-w-full"
                          >
                            <option value="small">{isBn ? 'আকার: ছোট' : 'Size: Small'}</option>
                            <option value="medium">{isBn ? 'আকার: মাঝারি' : 'Size: Medium'}</option>
                            <option value="large">{isBn ? 'আকার: বড়' : 'Size: Large'}</option>
                          </select>
                          <select
                            value={newChapterDifficulty}
                            onChange={(e) => setNewChapterDifficulty(e.target.value as 'easy' | 'medium' | 'hard')}
                            aria-label={isBn ? 'অধ্যায়ের কাঠিন্য' : 'Chapter difficulty'}
                            className="min-h-[40px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs max-w-full"
                          >
                            <option value="easy">{isBn ? 'কঠিন্য: সহজ' : 'Diff: Easy'}</option>
                            <option value="medium">{isBn ? 'কঠিন্য: মাঝারি' : 'Diff: Medium'}</option>
                            <option value="hard">{isBn ? 'কঠিন্য: কঠিন' : 'Diff: Hard'}</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => addChapter(subj.id)}
                            className="min-h-[40px] px-3 rounded-xl bg-teal-600 text-white text-xs font-medium cursor-pointer"
                          >
                            {t('save')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setAddingChapterFor(null)}
                            className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                          >
                            {t('cancel')}
                          </button>
                        </div>
                      )}

                      {subj.chapters.map((chap) => {
                        const isChapOpen = expandedChapters[chap.id] ?? true;
                        const q = search.trim().toLowerCase();
                        const chapOrSubjMatches =
                          !q ||
                          chap.name.toLowerCase().includes(q) ||
                          subj.name.toLowerCase().includes(q);
                        const filteredTopics = chap.topics.filter((tp) => {
                          const matchesSearch =
                            !q ||
                            tp.name.toLowerCase().includes(q) ||
                            chap.name.toLowerCase().includes(q) ||
                            subj.name.toLowerCase().includes(q);
                          const matchesStatus = statusFilter === 'all' || tp.status === statusFilter;
                          return matchesSearch && matchesStatus;
                        });

                        if (
                          q &&
                          filteredTopics.length === 0 &&
                          !(chap.topics.length === 0 && chapOrSubjMatches && statusFilter === 'all')
                        ) {
                          return null;
                        }

                        return (
                          <div key={chap.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800 pb-3.5 last:pb-0">
                            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 py-2 min-w-0">
                              {editingChapterId === chap.id ? (
                                <div className="flex items-center gap-1.5 flex-1 min-w-0">
                                  <AssistiveInput
                                    wrapperClassName="flex-1 min-w-0"
                                    value={editChapName}
                                    onValueChange={setEditChapName}
                                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-teal-500 bg-white dark:bg-slate-950 text-xs"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => saveChapterName(chap.id)}
                                    aria-label={t('save')}
                                    className="min-h-[36px] min-w-[36px] rounded-lg bg-teal-600 text-white text-xs flex items-center justify-center cursor-pointer shrink-0"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingChapterId(null)}
                                    aria-label={t('cancel')}
                                    className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs flex items-center justify-center cursor-pointer shrink-0"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setExpandedChapters((p) => ({ ...p, [chap.id]: !isChapOpen }))}
                                  className="flex items-start gap-2 text-left text-sm font-semibold text-slate-800 dark:text-slate-200 cursor-pointer min-w-0 flex-1 py-0.5"
                                >
                                  {isChapOpen ? (
                                    <ChevronDown className="w-4 h-4 shrink-0 mt-0.5" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4 shrink-0 mt-0.5" />
                                  )}
                                  <span className="leading-snug break-words flex-1 min-w-0">{chap.name}</span>
                                </button>
                              )}

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-6 md:pl-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingChapterId(chap.id);
                                    setEditChapName(chap.name);
                                  }}
                                  aria-label={isBn ? 'অধ্যায় এডিট' : 'Rename chapter'}
                                  title={isBn ? 'অধ্যায়ের নাম এডিট' : 'Rename chapter'}
                                  className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200/80 dark:border-slate-800 text-slate-500 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-center cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <select
                                  value={chap.size_level || 'medium'}
                                  onChange={(e) =>
                                    updateChapterMeta(chap.id, {
                                      size_level: e.target.value as 'small' | 'medium' | 'large',
                                    })
                                  }
                                  aria-label={isBn ? 'অধ্যায়ের আকার' : 'Chapter size'}
                                  className="min-h-[34px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] text-slate-600 dark:text-slate-300"
                                >
                                  <option value="small">{isBn ? 'ছোট' : 'Small'}</option>
                                  <option value="medium">{isBn ? 'মাঝারি' : 'Medium'}</option>
                                  <option value="large">{isBn ? 'বড়' : 'Large'}</option>
                                </select>
                                <select
                                  value={chap.difficulty || 'medium'}
                                  onChange={(e) =>
                                    updateChapterMeta(chap.id, {
                                      difficulty: e.target.value as 'easy' | 'medium' | 'hard',
                                    })
                                  }
                                  aria-label={isBn ? 'অধ্যায়ের কাঠিন্য' : 'Chapter difficulty'}
                                  className="min-h-[34px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] text-slate-600 dark:text-slate-300"
                                >
                                  <option value="easy">{isBn ? 'সহজ' : 'Easy'}</option>
                                  <option value="medium">{isBn ? 'মাঝারি' : 'Medium'}</option>
                                  <option value="hard">{isBn ? 'কঠিন' : 'Hard'}</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setExpandedChapters((p) => ({ ...p, [chap.id]: true }));
                                    setAddingTopicFor(addingTopicFor === chap.id ? null : chap.id);
                                  }}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-teal-200 dark:border-teal-800/80 bg-teal-50/50 dark:bg-teal-950/30 text-xs text-teal-700 dark:text-teal-300 font-medium cursor-pointer"
                                >
                                  + {isBn ? 'টপিক (ঐচ্ছিক)' : 'Topic (Opt.)'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFormulaTarget({ subjectId: String(subj.id), chapterId: String(chap.id) });
                                    setSubTab('formula_sheets');
                                  }}
                                  title={isBn ? 'এই অধ্যায়ের সূত্র ও বিক্রিয়া শিট' : 'Formula & reaction sheets for this chapter'}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-teal-500 text-xs text-slate-700 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <FlaskConical className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                                  <span>{isBn ? 'সূত্র শিট' : 'Formulas'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteChapter(chap.id, chap.name)}
                                  aria-label={isBn ? 'অধ্যায় মুছুন' : 'Delete chapter'}
                                  title={isBn ? 'অধ্যায় রিসাইকেল বিনে পাঠান' : 'Move chapter to Recycle Bin'}
                                  className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200/80 dark:border-slate-800 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {addingTopicFor === chap.id && (
                              <div className="flex flex-wrap items-center gap-2 py-2 pl-3 sm:pl-5">
                                <AssistiveInput
                                  wrapperClassName="flex-1 min-w-[180px]"
                                  value={newTopicName}
                                  onValueChange={setNewTopicName}
                                  placeholder={isBn ? 'টপিকের নাম...' : 'Topic name...'}
                                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                                />
                                <input
                                  type="number"
                                  min={5}
                                  value={newTopicMins}
                                  onChange={(e) => setNewTopicMins(Number(e.target.value))}
                                  aria-label={isBn ? 'আনুমানিক মিনিট' : 'Estimated minutes'}
                                  className="w-24 min-h-[40px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono tabular-nums"
                                />
                                <button
                                  type="button"
                                  onClick={() => addTopic(chap.id)}
                                  className="min-h-[40px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-medium cursor-pointer"
                                >
                                  {t('save')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAddingTopicFor(null)}
                                  className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                                >
                                  {t('cancel')}
                                </button>
                              </div>
                            )}

                            {isChapOpen && (
                              <div className="pl-3 sm:pl-5 mt-1 divide-y divide-slate-100 dark:divide-slate-800/80">
                                {filteredTopics.map((topic) => (
                                  <div key={topic.id} className="py-2.5 space-y-2">
                                    {editingTopicId === topic.id ? (
                                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-teal-200 dark:border-teal-800/80 space-y-2">
                                        <AssistiveInput
                                          value={editTopicName}
                                          onValueChange={setEditTopicName}
                                          placeholder={isBn ? 'টপিকের নাম...' : 'Topic name...'}
                                          className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                                        />
                                        <div className="flex flex-wrap items-center gap-2">
                                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                                            <span>{isBn ? 'সময় (মিনিট):' : 'Mins:'}</span>
                                            <input
                                              type="number"
                                              min={5}
                                              value={editTopicMins}
                                              onChange={(e) => setEditTopicMins(Number(e.target.value))}
                                              className="w-20 min-h-[36px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
                                            />
                                          </label>
                                          <select
                                            value={editTopicDifficulty}
                                            onChange={(e) =>
                                              setEditTopicDifficulty(e.target.value as 'easy' | 'medium' | 'hard')
                                            }
                                            aria-label={isBn ? 'টপিকের কাঠিন্য' : 'Topic difficulty'}
                                            className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                                          >
                                            <option value="easy">{isBn ? 'সহজ' : 'Easy'}</option>
                                            <option value="medium">{isBn ? 'মাঝারি' : 'Medium'}</option>
                                            <option value="hard">{isBn ? 'কঠিন' : 'Hard'}</option>
                                          </select>
                                          <div className="flex items-center gap-1.5 ml-auto">
                                            <button
                                              type="button"
                                              onClick={() => saveTopicEdit(topic.id)}
                                              className="min-h-[36px] px-3 rounded-lg bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                                            >
                                              <Check className="w-3.5 h-3.5" />
                                              <span>{t('save')}</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setEditingTopicId(null)}
                                              className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                                            >
                                              {t('cancel')}
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                                        <div className="flex items-start justify-between gap-2 min-w-0 flex-1">
                                          <div className="min-w-0 flex-1 space-y-0.5">
                                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug break-words">
                                              {topic.name}
                                            </p>
                                            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums break-words">
                                              {topic.estimated_minutes}m est · {topic.actual_minutes}m actual · {topic.difficulty}
                                              {topic.examinations && topic.examinations.length > 0 && (
                                                <> · {topic.examinations.map((e) => e.exam_name).join(', ')}</>
                                              )}
                                            </p>
                                          </div>
                                          <div className="flex items-center gap-1 shrink-0 lg:hidden">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingTopicId(topic.id);
                                                setEditTopicName(topic.name);
                                                setEditTopicMins(topic.estimated_minutes || 90);
                                                setEditTopicDifficulty(
                                                  (topic.difficulty as 'easy' | 'medium' | 'hard') || 'medium'
                                                );
                                              }}
                                              aria-label={isBn ? 'টপিক এডিট করুন' : 'Edit topic'}
                                              title={isBn ? 'টপিক এডিট' : 'Edit Topic'}
                                              className="min-h-[34px] min-w-[34px] rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-center cursor-pointer"
                                            >
                                              <Pencil className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => deleteTopic(topic.id, topic.name)}
                                              aria-label={isBn ? 'টপিক মুছুন' : 'Delete topic'}
                                              title={isBn ? 'টপিক রিসাইকেল বিনে পাঠান' : 'Move topic to Recycle Bin'}
                                              className="min-h-[34px] min-w-[34px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                                          <select
                                            value={topic.status}
                                            onChange={(e) =>
                                              updateTopic(topic.id, { status: e.target.value as TopicItem['status'] })
                                            }
                                            className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                                          >
                                            <option value="not_started">{t('notStarted')}</option>
                                            <option value="in_progress">{t('inProgress')}</option>
                                            <option value="completed">{t('completed')}</option>
                                            <option value="needs_revision">{t('needsRevision')}</option>
                                          </select>

                                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                                            <span>{t('mastery')}</span>
                                            <input
                                              type="number"
                                              min={0}
                                              max={100}
                                              value={topic.mastery_level}
                                              onChange={(e) =>
                                                updateTopic(topic.id, { mastery_level: Math.min(100, Math.max(0, Number(e.target.value))) })
                                              }
                                              className="w-14 min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                                            />
                                            <span>%</span>
                                          </label>

                                          <button
                                            type="button"
                                            onClick={() => {
                                              if (reviseTopicId === topic.id) {
                                                setReviseTopicId(null);
                                              } else {
                                                setReviseTopicId(topic.id);
                                                setReviseDate(offsetDateStr(3));
                                              }
                                            }}
                                            title={isBn ? 'তারিখসহ রিভিশন শিডিউল করুন' : 'Schedule Revision Date'}
                                            className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-teal-600 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950 inline-flex items-center gap-1 cursor-pointer"
                                          >
                                            <RotateCcw className="w-3.5 h-3.5" />
                                            <span>{isBn ? 'রিভিশন' : 'Revise'}</span>
                                          </button>

                                          <div className="hidden lg:flex items-center gap-1">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingTopicId(topic.id);
                                                setEditTopicName(topic.name);
                                                setEditTopicMins(topic.estimated_minutes || 90);
                                                setEditTopicDifficulty(
                                                  (topic.difficulty as 'easy' | 'medium' | 'hard') || 'medium'
                                                );
                                              }}
                                              aria-label={isBn ? 'টপিক এডিট করুন' : 'Edit topic'}
                                              title={isBn ? 'টপিক এডিট' : 'Edit Topic'}
                                              className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-center cursor-pointer"
                                            >
                                              <Pencil className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => deleteTopic(topic.id, topic.name)}
                                              aria-label={isBn ? 'টপিক মুছুন' : 'Delete topic'}
                                              title={isBn ? 'টপিক রিসাইকেল বিনে পাঠান' : 'Move topic to Recycle Bin'}
                                              className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    )}
                                    {reviseTopicId === topic.id && (
                                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
                                        <Calendar className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                                        <span className="text-xs font-medium">
                                          {isBn ? 'রিভিশনের তারিখ:' : 'Revision Date:'}
                                        </span>
                                        <input
                                          type="date"
                                          value={reviseDate}
                                          onChange={(e) => setReviseDate(e.target.value)}
                                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                                        />
                                        {[
                                          [0, isBn ? 'আজ' : 'Today'],
                                          [3, '+3d'],
                                          [7, '+7d'],
                                          [14, '+14d'],
                                        ].map(([d, lbl]) => (
                                          <button
                                            key={String(d)}
                                            type="button"
                                            onClick={() => setReviseDate(offsetDateStr(Number(d)))}
                                            className="min-h-[30px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                                          >
                                            {lbl}
                                          </button>
                                        ))}
                                        <button
                                          type="button"
                                          onClick={() => scheduleTopicRevision(topic.id, topic.name, reviseDate)}
                                          className="min-h-[34px] px-3 rounded-lg bg-teal-600 text-white text-xs font-medium cursor-pointer"
                                        >
                                          {t('save')}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setReviseTopicId(null)}
                                          className="min-h-[34px] px-2.5 text-xs text-slate-500 cursor-pointer"
                                        >
                                          {t('cancel')}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB: SYLLABUS PROGRESSION (5-STAGE CHAPTER TRACKER) */}
      {subTab === 'progression' && (() => {
        const allChapterSummaries: ChapterProgressSummary[] = tree.flatMap((s) =>
          s.chapters.map((c) => computeChapterProgress(c, s))
        );
        const totalChapters = allChapterSummaries.length;
        const completedChapters = allChapterSummaries.filter((c) => c.isFullyCompleted).length;
        const combinedPercent =
          totalChapters > 0
            ? Math.round(allChapterSummaries.reduce((acc, c) => acc + c.progressPercent, 0) / totalChapters)
            : 0;

        const stageCounts = {
          classDone: allChapterSummaries.filter((c) => c.progClass).length,
          noteDone: allChapterSummaries.filter((c) => c.progNote).length,
          bookBothDone: allChapterSummaries.filter((c) => c.progBook1 && c.progBook2).length,
          practiceDone: allChapterSummaries.filter((c) => c.progPractice).length,
          rev3Done: allChapterSummaries.filter((c) => c.progRevCount >= 3).length,
        };

        const filteredSubjects = tree.filter(
          (s) => !progSubjectFilter || String(s.id) === progSubjectFilter
        );

        const sizeLabel = (sz?: string) =>
          sz === 'small' ? (isBn ? 'ছোট' : 'Small') : sz === 'large' ? (isBn ? 'বড়' : 'Large') : isBn ? 'মাঝারি' : 'Medium';
        const diffLabel = (df?: string) =>
          df === 'easy' ? (isBn ? 'সহজ' : 'Easy') : df === 'hard' ? (isBn ? 'কঠিন' : 'Hard') : isBn ? 'মাঝারি' : 'Medium';

        return (
          <div className="space-y-5 min-w-0">
            {/* Combined Overall Progress Card */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 min-w-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <ListChecks className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                      {isBn ? 'সম্মিলিত সিলেবাস প্রগ্রেশন' : 'Combined Syllabus Progression'}
                    </h2>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {isBn
                      ? 'প্রতিটি অধ্যায়ের ৫টি ধাপ — ক্লাস, নোট, বই (পড়ার সময় ও শেষে ২ বার), প্র্যাকটিস এবং কমপক্ষে ৩ বার রিভিশন।'
                      : '5 stages per chapter — Class, Note, Book (2×), Practice, and Revision (3×).'}
                  </p>
                </div>

                <div className="text-left sm:text-right shrink-0">
                  <p className="text-2xl font-bold font-mono tabular-nums text-teal-600 dark:text-teal-400">
                    {combinedPercent}%
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {completedChapters}/{totalChapters} {isBn ? 'অধ্যায় সম্পূর্ণ' : 'chapters done'}
                  </p>
                </div>
              </div>

              <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-teal-600 dark:bg-teal-500 rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, combinedPercent)}%` }}
                />
              </div>

              {/* Stage summary metrics + filters */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1 min-w-0">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 flex-1 min-w-0 text-xs">
                  {[
                    { label: isBn ? '১. ক্লাস' : '1. Class', done: stageCounts.classDone },
                    { label: isBn ? '২. নোট' : '2. Note', done: stageCounts.noteDone },
                    { label: isBn ? '৩. বই (২×)' : '3. Book (2×)', done: stageCounts.bookBothDone },
                    { label: isBn ? '৪. প্র্যাকটিস' : '4. Practice', done: stageCounts.practiceDone },
                    { label: isBn ? '৫. রিভিশন (৩×)' : '5. Revision (3×)', done: stageCounts.rev3Done },
                  ].map((st) => (
                    <div
                      key={st.label}
                      className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800 min-w-0"
                    >
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{st.label}</p>
                      <p className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                        {st.done}/{totalChapters}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 min-w-0">
                  <select
                    value={progSubjectFilter}
                    onChange={(e) => setProgSubjectFilter(e.target.value)}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs max-w-full truncate"
                  >
                    <option value="">{isBn ? 'সব বিষয়' : 'All Subjects'}</option>
                    {tree.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name}
                      </option>
                    ))}
                  </select>

                  <label className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={progOnlyIncomplete}
                      onChange={(e) => setProgOnlyIncomplete(e.target.checked)}
                      className="w-4 h-4 accent-teal-600"
                    />
                    <span>{isBn ? 'শুধু অসম্পূর্ণ' : 'Incomplete only'}</span>
                  </label>
                </div>
              </div>
            </div>

            {tree.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
                {isBn
                  ? 'এখনো কোনো বিষয় বা অধ্যায় যোগ করা হয়নি। "মাস্টার সিলেবাস" থেকে অধ্যায় যোগ করুন।'
                  : 'No subjects or chapters yet. Add them in Master Syllabus.'}
              </div>
            ) : (
              <div className="space-y-4 min-w-0">
                {filteredSubjects.map((subj) => {
                  const summaries = subj.chapters.map((c) => ({
                    raw: c,
                    summary: computeChapterProgress(c, subj),
                  }));
                  const subjAvg =
                    summaries.length > 0
                      ? Math.round(
                          summaries.reduce((acc, item) => acc + item.summary.progressPercent, 0) /
                            summaries.length
                        )
                      : 0;
                  const subjCompleted = summaries.filter((item) => item.summary.isFullyCompleted).length;
                  const visibleChapters = progOnlyIncomplete
                    ? summaries.filter((item) => !item.summary.isFullyCompleted)
                    : summaries;

                  return (
                    <div
                      key={subj.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 min-w-0"
                    >
                      {/* Subject Header + Progress Bar */}
                      <div className="space-y-2 min-w-0">
                        <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 min-w-0">
                          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                            <span
                              className="w-3 h-3 rounded-full shrink-0 mt-1.5 sm:mt-0"
                              style={{ backgroundColor: subj.color || '#0D9488' }}
                            />
                            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
                              {subj.name}
                            </h3>
                          </div>
                          <div className="text-right shrink-0 font-mono tabular-nums">
                            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                              {subjAvg}%
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400 ml-2">
                              ({subjCompleted}/{subj.chapters.length})
                            </span>
                          </div>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.min(100, subjAvg)}%`,
                              backgroundColor: subj.color || '#0D9488',
                            }}
                          />
                        </div>
                      </div>

                      {/* Chapters under this subject */}
                      {visibleChapters.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                          {subj.chapters.length === 0
                            ? isBn
                              ? 'এই বিষয়ে এখনো অধ্যায় যোগ করা হয়নি।'
                              : 'No chapters in this subject yet.'
                            : isBn
                              ? 'এই বিষয়ের সব অধ্যায় সম্পূর্ণ হয়েছে!'
                              : 'All chapters in this subject are completed!'}
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
                          {visibleChapters.map(({ raw: chap, summary }) => (
                            <div key={chap.id} className="py-3.5 first:pt-1 last:pb-0 space-y-3 min-w-0">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start gap-2 min-w-0">
                                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words">
                                      {chap.name}
                                    </p>
                                    {summary.isFullyCompleted && (
                                      <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                                    {sizeLabel(chap.size_level)} · {diffLabel(chap.difficulty)} ·{' '}
                                    {chap.topics.length} {t('topics')}
                                  </p>
                                </div>

                                <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                                  <div className="w-16 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className="h-full bg-teal-600 dark:bg-teal-500 rounded-full transition-all"
                                      style={{ width: `${summary.progressPercent}%` }}
                                    />
                                  </div>
                                  <span className="text-xs font-mono tabular-nums font-bold text-slate-800 dark:text-slate-200">
                                    {summary.progressPercent}%
                                  </span>
                                </div>
                              </div>

                              {/* 5-Stage Interactive Checkmarks */}
                              <div className="flex flex-wrap items-center gap-2">
                                {/* 1. Class */}
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateChapterProgression(chap.id, {
                                      prog_class: summary.progClass ? 0 : 1,
                                    })
                                  }
                                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                                    summary.progClass
                                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  <span
                                    className={`w-4 h-4 rounded flex items-center justify-center border ${
                                      summary.progClass
                                        ? 'bg-teal-600 border-teal-600 text-white'
                                        : 'border-slate-300 dark:border-slate-600'
                                    }`}
                                  >
                                    {summary.progClass && <Check className="w-3 h-3" />}
                                  </span>
                                  <span>{isBn ? 'ক্লাস' : 'Class'}</span>
                                </button>

                                {/* 2. Note */}
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateChapterProgression(chap.id, {
                                      prog_note: summary.progNote ? 0 : 1,
                                    })
                                  }
                                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                                    summary.progNote
                                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  <span
                                    className={`w-4 h-4 rounded flex items-center justify-center border ${
                                      summary.progNote
                                        ? 'bg-teal-600 border-teal-600 text-white'
                                        : 'border-slate-300 dark:border-slate-600'
                                    }`}
                                  >
                                    {summary.progNote && <Check className="w-3 h-3" />}
                                  </span>
                                  <span>{isBn ? 'নোট' : 'Note'}</span>
                                </button>

                                {/* 3. Book (2x: During & After) */}
                                <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/70">
                                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 px-1.5">
                                    {isBn ? 'বই:' : 'Book:'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateChapterProgression(chap.id, {
                                        prog_book_1: summary.progBook1 ? 0 : 1,
                                      })
                                    }
                                    title={isBn ? '১ম বার: অধ্যায় পড়ার সময়' : '1st read: during chapter'}
                                    className={`min-h-[30px] px-2 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                      summary.progBook1
                                        ? 'bg-teal-600 text-white'
                                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                                    }`}
                                  >
                                    {summary.progBook1 && <Check className="w-3 h-3" />}
                                    <span>{isBn ? 'পড়ার সময়' : 'During'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateChapterProgression(chap.id, {
                                        prog_book_2: summary.progBook2 ? 0 : 1,
                                      })
                                    }
                                    title={isBn ? '২য় বার: অধ্যায় শেষ করার পর' : '2nd read: after completing'}
                                    className={`min-h-[30px] px-2 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                      summary.progBook2
                                        ? 'bg-teal-600 text-white'
                                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                                    }`}
                                  >
                                    {summary.progBook2 && <Check className="w-3 h-3" />}
                                    <span>{isBn ? 'শেষে' : 'After'}</span>
                                  </button>
                                </div>

                                {/* 4. Practice */}
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateChapterProgression(chap.id, {
                                      prog_practice: summary.progPractice ? 0 : 1,
                                    })
                                  }
                                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                                    summary.progPractice
                                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  <span
                                    className={`w-4 h-4 rounded flex items-center justify-center border ${
                                      summary.progPractice
                                        ? 'bg-teal-600 border-teal-600 text-white'
                                        : 'border-slate-300 dark:border-slate-600'
                                    }`}
                                  >
                                    {summary.progPractice && <Check className="w-3 h-3" />}
                                  </span>
                                  <span>{isBn ? 'প্র্যাকটিস' : 'Practice'}</span>
                                </button>

                                {/* 5. Revision (At least 3x) */}
                                <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/70">
                                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 px-1.5">
                                    {isBn ? 'রিভিশন:' : 'Rev:'}
                                  </span>
                                  {[1, 2, 3].map((slot) => {
                                    const active = summary.progRevCount >= slot;
                                    const bnDigits = ['১', '২', '৩'];
                                    return (
                                      <button
                                        key={slot}
                                        type="button"
                                        onClick={() =>
                                          updateChapterProgression(chap.id, {
                                            prog_rev_count: summary.progRevCount === slot ? slot - 1 : slot,
                                          })
                                        }
                                        title={
                                          isBn
                                            ? `রিভিশন ${bnDigits[slot - 1]} (কমপক্ষে ৩ বার)`
                                            : `Revision ${slot} (min 3×)`
                                        }
                                        className={`min-h-[30px] min-w-[30px] px-2 rounded-lg text-[11px] font-mono tabular-nums font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                                          active
                                            ? 'bg-emerald-600 text-white'
                                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                                        }`}
                                      >
                                        {active && <Check className="w-3 h-3" />}
                                        <span>{isBn ? bnDigits[slot - 1] : slot}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* TAB: EXAM PLANS & CUSTOM TARGET PLANS */}
      {subTab === 'exam_plans' && (() => {
        const chapterLookup = new Map<number, { chap: ChapterItem; subj: SubjectItem }>();
        const topicToChapterLookup = new Map<number, number>();
        for (const s of tree) {
          for (const c of s.chapters) {
            chapterLookup.set(c.id, { chap: c, subj: s });
            for (const tp of c.topics) {
              topicToChapterLookup.set(tp.id, c.id);
            }
          }
        }
        const allChapterIds = Array.from(chapterLookup.keys());

        return (
          <div className="space-y-6 min-w-0">
            {/* Section 1: Auto-Generated Plans per Exam */}
            <div className="space-y-4 min-w-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Target className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
                    <span>{isBn ? 'পরীক্ষাভিত্তিক অটো এক্সাম প্ল্যান' : 'Auto-Generated Exam Plans'}</span>
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {examPlanMode === 'class_practice'
                      ? isBn
                        ? 'মোড ২ চালু: ক্লাস + প্র্যাকটিস শেষ হলেই অধ্যায় সম্পূর্ণ ধরে টার্গেট ও প্রগ্রেস হিসাব করা হচ্ছে।'
                        : 'Mode 2 active: Chapters count as 100% done once Class + Practice are completed.'
                      : isBn
                        ? 'সিলেবাস প্রগ্রেশন ও পরীক্ষার বাকি সময় অনুযায়ী স্বয়ংক্রিয়ভাবে সাপ্তাহিক বা মাসিক টার্গেট এবং ব্যালান্সড কম্বিনেশন তৈরি হয়।'
                        : 'Automatically calculates weekly or monthly subject targets and balanced chapter combinations from Syllabus Progression.'}
                  </p>
                </div>

                {/* Progress Mode Switcher */}
                <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 p-1 shrink-0 self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={() => handleChangeExamPlanMode('full')}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                      examPlanMode === 'full'
                        ? 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {isBn ? '৫ ধাপ (পূর্ণ)' : '5-Stage (Full)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChangeExamPlanMode('class_practice')}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                      examPlanMode === 'class_practice'
                        ? 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {isBn ? 'ক্লাস + প্র্যাকটিস' : 'Class + Practice'}
                  </button>
                </div>
              </div>

              {exams.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    {isBn ? 'এখনো কোনো পরীক্ষা যোগ করা হয়নি' : 'No examinations added yet'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isBn
                      ? 'প্ল্যানার → "টাইমলাইন ও পরীক্ষা" সেকশনে পরীক্ষা যোগ করুন, তারপর এখানে অটো প্ল্যান দেখাবে।'
                      : 'Add an examination in Planner → Timeline & Exams to auto-generate plans here.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {exams.map(({ exam, items }) => {
                    const chapIdSet = new Set<number>();
                    for (const item of items) {
                      const cid = item.chapter_id || topicToChapterLookup.get(item.topic_id);
                      if (cid && chapterLookup.has(cid)) {
                        chapIdSet.add(cid);
                      }
                    }
                    const examChapters: ChapterProgressSummary[] = Array.from(chapIdSet)
                      .map((cid) => chapterLookup.get(cid))
                      .filter((x): x is { chap: ChapterItem; subj: SubjectItem } => Boolean(x))
                      .map(({ chap, subj }) => computeChapterProgress(chap, subj, examPlanMode));

                    const targetDate = exam.syllabus_deadline || exam.exam_date;

                    return (
                      <TargetPlanCard
                        key={exam.id}
                        title={exam.name}
                        subtitle={exam.category || undefined}
                        targetDate={targetDate}
                        chapters={examChapters}
                        isBn={isBn}
                        calcMode={examPlanMode}
                        onChangeCalcMode={handleChangeExamPlanMode}
                        emptyActionLabel={isBn ? 'সিলেবাস ম্যাপিং করুন' : 'Map Syllabus'}
                        onEmptyAction={() => {
                          setSubTab('exams');
                          handleSelectExamForMap(exam.id);
                        }}
                        onAddPeriodToPlanner={pushPeriodToPlanner}
                      />
                    );
                  })}
                </div>
              )}
            </div>

            {/* Section 2: Custom Target Plans (e.g., 1 Year Full Syllabus) */}
            <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800 min-w-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                    {isBn ? 'কাস্টম টার্গেট প্ল্যান (যেমন: ১ বছরে ফুল সিলেবাস)' : 'Custom Target Plans (e.g., 1-Year Full Syllabus)'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {isBn
                      ? 'যেকোনো সময়সীমা (১ মাস, ৩ মাস, ৬ মাস, ১ বছর) ও নির্দিষ্ট অধ্যায় বেছে নিয়ে নিজের টার্গেট প্ল্যান তৈরি করুন।'
                      : 'Create custom goals for any duration and choose full syllabus or specific subjects/chapters.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (showCustomPlanBuilder && editingCustomPlanId !== null) {
                      setEditingCustomPlanId(null);
                      setCustomPlanName('');
                      setCustomPlanChapterIds(new Set(allChapterIds));
                      return;
                    }
                    setEditingCustomPlanId(null);
                    setShowCustomPlanBuilder((v) => !v);
                    if (!showCustomPlanBuilder && customPlanChapterIds.size === 0 && allChapterIds.length > 0) {
                      setCustomPlanChapterIds(new Set(allChapterIds));
                    }
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>{isBn ? 'নতুন কাস্টম প্ল্যান' : 'New Custom Plan'}</span>
                </button>
              </div>

              {showCustomPlanBuilder && (
                <form
                  onSubmit={createCustomPlan}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 min-w-0"
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        {isBn ? 'প্ল্যানের নাম' : 'Plan Name'}
                      </label>
                      <AssistiveInput
                        value={customPlanName}
                        onValueChange={setCustomPlanName}
                        placeholder={isBn ? 'যেমন: ১ বছরে ফুল সিলেবাস শেষ' : 'e.g. Finish Full Syllabus in 1 Year'}
                        className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        {isBn ? 'টার্গেট শেষ তারিখ' : 'Target Completion Date'}
                      </label>
                      <input
                        type="date"
                        value={customPlanDate}
                        onChange={(e) => {
                          setCustomPlanDate(e.target.value);
                          setCustomPlanDurationLabel('');
                        }}
                        className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono"
                      />
                    </div>
                  </div>

                  {/* Quick duration presets */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {isBn ? 'সময়সীমা বেছে নিন:' : 'Quick presets:'}
                    </span>
                    {[
                      { m: 1, bn: '১ মাস', en: '1 Month' },
                      { m: 3, bn: '৩ মাস', en: '3 Months' },
                      { m: 6, bn: '৬ মাস', en: '6 Months' },
                      { m: 12, bn: '১ বছর', en: '1 Year' },
                    ].map((preset) => (
                      <button
                        key={preset.m}
                        type="button"
                        onClick={() => applyDurationPreset(preset.m, preset.bn, preset.en)}
                        className={`min-h-[34px] px-3 rounded-lg border text-xs font-medium cursor-pointer ${
                          customPlanDurationLabel === (isBn ? preset.bn : preset.en)
                            ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {isBn ? preset.bn : preset.en}
                      </button>
                    ))}
                  </div>

                  {/* Scope Selector (Full Syllabus or Selected Chapters) */}
                  <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {isBn
                          ? `অধ্যায় নির্বাচন করুন (${customPlanChapterIds.size}/${allChapterIds.length}টি নির্বাচিত)`
                          : `Select Chapters (${customPlanChapterIds.size}/${allChapterIds.length} selected)`}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setCustomPlanChapterIds(new Set(allChapterIds))}
                          className="min-h-[32px] px-2.5 rounded-lg border border-teal-600 text-teal-700 dark:text-teal-300 text-xs font-medium cursor-pointer"
                        >
                          {isBn ? 'পুরো মাস্টার সিলেবাস' : 'Full Master Syllabus'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCustomPlanChapterIds(new Set())}
                          className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-500 cursor-pointer"
                        >
                          {isBn ? 'সব বাদ' : 'Clear'}
                        </button>
                      </div>
                    </div>

                    <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                      {tree.map((subj) => {
                        const sChapIds = subj.chapters.map((c) => c.id);
                        const allChecked =
                          sChapIds.length > 0 && sChapIds.every((id) => customPlanChapterIds.has(id));
                        return (
                          <div
                            key={subj.id}
                            className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2 min-w-0 flex-1">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: subj.color }}
                                />
                                <span className="leading-snug break-words">{subj.name}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = new Set(customPlanChapterIds);
                                  if (allChecked) sChapIds.forEach((id) => next.delete(id));
                                  else sChapIds.forEach((id) => next.add(id));
                                  setCustomPlanChapterIds(next);
                                }}
                                className="text-xs text-teal-600 dark:text-teal-400 font-medium cursor-pointer shrink-0"
                              >
                                {allChecked ? (isBn ? 'সব বাদ' : 'Unselect') : isBn ? 'পুরো বিষয়' : 'Select All'}
                              </button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {subj.chapters.map((c) => {
                                const checked = customPlanChapterIds.has(c.id);
                                return (
                                  <label
                                    key={c.id}
                                    className="flex items-start gap-2 p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-900 cursor-pointer text-xs min-w-0"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => {
                                        const next = new Set(customPlanChapterIds);
                                        if (checked) next.delete(c.id);
                                        else next.add(c.id);
                                        setCustomPlanChapterIds(next);
                                      }}
                                      className="w-4 h-4 mt-0.5 accent-teal-600 shrink-0"
                                    />
                                    <span className="leading-snug break-words text-slate-700 dark:text-slate-300">
                                      {c.name}
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowCustomPlanBuilder(false);
                        setEditingCustomPlanId(null);
                      }}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                    >
                      {t('cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={savingCustomPlan}
                      className="min-h-[40px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      {savingCustomPlan
                        ? t('loading')
                        : editingCustomPlanId !== null
                        ? isBn ? 'প্ল্যান আপডেট করুন' : 'Update Target Plan'
                        : isBn ? 'টার্গেট প্ল্যান সংরক্ষণ' : 'Save Target Plan'}
                    </button>
                  </div>
                </form>
              )}

              {customPlans.length > 0 && (
                <div className="space-y-4">
                  {customPlans.map((plan) => {
                    let parsedIds: number[] = [];
                    try {
                      const raw = JSON.parse(plan.selected_chapter_ids_json || '[]');
                      if (Array.isArray(raw)) parsedIds = raw.map(Number);
                    } catch {
                      parsedIds = [];
                    }
                    const planChapters = parsedIds
                      .map((cid) => chapterLookup.get(cid))
                      .filter((x): x is { chap: ChapterItem; subj: SubjectItem } => Boolean(x))
                      .map(({ chap, subj }) => computeChapterProgress(chap, subj, examPlanMode));

                    return (
                      <TargetPlanCard
                        key={plan.id}
                        title={plan.name}
                        subtitle={plan.duration_label || undefined}
                        targetDate={plan.target_date}
                        chapters={planChapters}
                        isBn={isBn}
                        calcMode={examPlanMode}
                        onChangeCalcMode={handleChangeExamPlanMode}
                        emptyMessage={
                          isBn
                            ? 'এই কাস্টম প্ল্যানের নির্বাচিত অধ্যায়গুলো মাস্টার সিলেবাসে পাওয়া যায়নি।'
                            : 'Selected chapters for this plan were not found in Master Syllabus.'
                        }
                        onEdit={() => {
                          setEditingCustomPlanId(plan.id);
                          setCustomPlanName(plan.name);
                          setCustomPlanDate(plan.target_date);
                          setCustomPlanDurationLabel(plan.duration_label || '');
                          setCustomPlanChapterIds(new Set(parsedIds));
                          setShowCustomPlanBuilder(true);
                        }}
                        onDelete={() => deleteCustomPlan(plan.id, plan.name)}
                        onAddPeriodToPlanner={pushPeriodToPlanner}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* TAB 2: EXAMINATION SYLLABUS MAPPING (CHAPTERS + OPTIONAL TOPICS, NO DUPLICATION) */}
      {subTab === 'exams' && (() => {
        const isChapterChecked = (chap: ChapterItem) => {
          if (chap.topics.length === 0) return selectedChapterIds.has(chap.id);
          return chap.topics.every((tp) => selectedTopicIds.has(tp.id));
        };
        const isChapterPartial = (chap: ChapterItem) => {
          if (chap.topics.length === 0) return false;
          const cnt = chap.topics.filter((tp) => selectedTopicIds.has(tp.id)).length;
          return cnt > 0 && cnt < chap.topics.length;
        };
        const toggleChapter = (chap: ChapterItem) => {
          const checked = isChapterChecked(chap);
          if (chap.topics.length === 0) {
            const nextCh = new Set(selectedChapterIds);
            if (checked) nextCh.delete(chap.id);
            else nextCh.add(chap.id);
            setSelectedChapterIds(nextCh);
          } else {
            const nextTp = new Set(selectedTopicIds);
            const nextCh = new Set(selectedChapterIds);
            if (checked) {
              chap.topics.forEach((tp) => nextTp.delete(tp.id));
              nextCh.delete(chap.id);
            } else {
              chap.topics.forEach((tp) => nextTp.add(tp.id));
              nextCh.add(chap.id);
            }
            setSelectedTopicIds(nextTp);
            setSelectedChapterIds(nextCh);
          }
        };

        // Count how many chapters/topics will be saved
        const chapterOnlyCount = Array.from(selectedChapterIds).filter((cid) => {
          for (const s of tree) {
            const found = s.chapters.find((c) => c.id === cid);
            if (found) {
              return found.topics.length === 0 || !found.topics.some((tp) => selectedTopicIds.has(tp.id));
            }
          }
          return false;
        }).length;
        const selectedMappedCount = selectedTopicIds.size + chapterOnlyCount;

        const q = examMapSearch.trim().toLowerCase();
        const filteredSubjects = tree.filter((subj) => {
          if (!q) return true;
          if (subj.name.toLowerCase().includes(q)) return true;
          return subj.chapters.some(
            (c) => c.name.toLowerCase().includes(q) || c.topics.some((tp) => tp.name.toLowerCase().includes(q))
          );
        });

        const sizeLabel = (sz?: string) =>
          isBn ? (sz === 'small' ? 'ছোট' : sz === 'large' ? 'বড়' : 'মাঝারি') : sz || 'medium';
        const diffLabel = (df?: string) =>
          isBn ? (df === 'easy' ? 'সহজ' : df === 'hard' ? 'কঠিন' : 'মাঝারি') : df || 'medium';

        return (
          <div className="space-y-5">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {isBn ? 'একই মূল সিলেবাস থেকে পরীক্ষার সিলেবাস নির্বাচন' : 'Map Canonical Master Syllabus to Examinations'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {isBn
                      ? 'প্রতিটি পরীক্ষার জন্য সরাসরি অধ্যায় অথবা ভেতরের টপিক বেছে নিন — টপিক না থাকলেও পুরো অধ্যায় সিলেক্ট করা যাবে।'
                      : 'Select whole chapters (even without sub-topics) or individual topics directly from your Master Syllabus.'}
                  </p>
                </div>
                <select
                  value={selectedExamId ?? ''}
                  onChange={(e) => handleSelectExamForMap(Number(e.target.value))}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-medium min-w-0 max-w-full truncate"
                >
                  {exams.map((ex) => (
                    <option key={ex.exam.id} value={ex.exam.id}>
                      {ex.exam.name} ({ex.exam.exam_date})
                    </option>
                  ))}
                </select>
              </div>

              {exams.length === 0 ? (
                <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-1.5">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    {isBn ? 'কোনো পরীক্ষা এখনো যোগ করা হয়নি' : 'No examinations found'}
                  </p>
                  <p className="text-xs text-slate-500">
                    {isBn
                      ? 'প্ল্যানার → "টাইমলাইন ও পরীক্ষা" ট্যাব থেকে আগে একটি পরীক্ষা যোগ করুন।'
                      : 'Add an examination under Planner → Timeline & Exams first.'}
                  </p>
                </div>
              ) : (
                selectedExamObj && (
                  <>
                    {selectedExamObj.needs_sync_review === 1 && (
                      <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-200">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>
                          {isBn
                            ? 'মূল সিলেবাসে পরিবর্তন হয়েছে। নিশ্চিতকৃত পরীক্ষার সিলেবাস স্বয়ংক্রিয়ভাবে বদলানো হয়নি—প্রয়োজনে নিচে রিভিউ করে সংরক্ষণ করুন।'
                            : 'Master Syllabus changed after confirmation. Review and save manually if needed.'}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={selectedExamObj.is_frozen === 1 || savingExamMap}
                        onClick={() => saveExamMapping(true)}
                        className="min-h-[40px] px-3.5 rounded-xl border border-teal-600 text-teal-700 dark:text-teal-300 text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        {isBn ? 'সম্পূর্ণ মূল সিলেবাস নির্বাচন করুন (HSC)' : 'Select Full Master Syllabus (HSC)'}
                      </button>
                      <button
                        type="button"
                        disabled={selectedExamObj.is_frozen === 1 || savingExamMap}
                        onClick={() => saveExamMapping(false)}
                        className="min-h-[40px] px-4 rounded-xl bg-teal-600 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        {savingExamMap
                          ? t('loading')
                          : isBn
                          ? `নির্বাচিত ${selectedMappedCount}টি অধ্যায়/টপিক সংরক্ষণ`
                          : `Save ${selectedMappedCount} Selected Items`}
                      </button>
                      <button
                        type="button"
                        disabled={selectedExamObj.is_frozen === 1 || savingExamMap || selectedMappedCount === 0}
                        onClick={() => {
                          setSelectedChapterIds(new Set());
                          setSelectedTopicIds(new Set());
                        }}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer disabled:opacity-40"
                      >
                        {isBn ? 'সব খালি করুন' : 'Clear Selection'}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleExamFreeze(selectedExamObj)}
                        className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>
                          {selectedExamObj.is_frozen === 1
                            ? isBn ? 'ফ্রিজ করা আছে (আনফ্রিজ)' : 'Frozen (Unfreeze)'
                            : isBn ? 'চূড়ান্ত সিলেবাস ফ্রিজ করুন' : 'Freeze Final Syllabus'}
                        </span>
                      </button>
                    </div>

                    <div className="relative max-w-md">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={examMapSearch}
                        onChange={(e) => setExamMapSearch(e.target.value)}
                        placeholder={isBn ? 'বিষয় বা অধ্যায় খুঁজুন (যেমন: রসায়ন ২য় পত্র, পরিবেশ রসায়ন)...' : 'Search subject, chapter, or topic...'}
                        className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      />
                    </div>

                    <div className="space-y-3 pt-1">
                      {filteredSubjects.map((subj) => {
                        const allSubjSelected =
                          subj.chapters.length > 0 && subj.chapters.every((c) => isChapterChecked(c));
                        const selectedSubjChapterCount = subj.chapters.filter(
                          (c) => isChapterChecked(c) || isChapterPartial(c)
                        ).length;
                        const visibleChapters = !q || subj.name.toLowerCase().includes(q)
                          ? subj.chapters
                          : subj.chapters.filter(
                              (c) =>
                                c.name.toLowerCase().includes(q) ||
                                c.topics.some((tp) => tp.name.toLowerCase().includes(q))
                            );

                        return (
                          <div key={subj.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0 mt-1.5 sm:mt-0"
                                  style={{ backgroundColor: subj.color }}
                                />
                                <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 leading-snug break-words">
                                  {subj.name}
                                </span>
                                <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0 mt-0.5 sm:mt-0">
                                  ({selectedSubjChapterCount}/{subj.chapters.length} {isBn ? 'অধ্যায়' : 'ch'})
                                </span>
                              </div>
                              <button
                                type="button"
                                disabled={selectedExamObj.is_frozen === 1 || subj.chapters.length === 0}
                                onClick={() => {
                                  const nextCh = new Set(selectedChapterIds);
                                  const nextTp = new Set(selectedTopicIds);
                                  for (const c of subj.chapters) {
                                    if (allSubjSelected) {
                                      nextCh.delete(c.id);
                                      c.topics.forEach((tp) => nextTp.delete(tp.id));
                                    } else {
                                      nextCh.add(c.id);
                                      c.topics.forEach((tp) => nextTp.add(tp.id));
                                    }
                                  }
                                  setSelectedChapterIds(nextCh);
                                  setSelectedTopicIds(nextTp);
                                }}
                                className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-teal-600 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 cursor-pointer disabled:opacity-40"
                              >
                                {allSubjSelected ? (isBn ? 'সব বাদ দিন' : 'Unselect All') : (isBn ? 'পুরো বিষয় নির্বাচন' : 'Select Subject')}
                              </button>
                            </div>

                            {visibleChapters.length === 0 ? (
                              <p className="text-xs text-slate-400">
                                {isBn ? 'এই বিষয়ে এখনো কোনো অধ্যায় যোগ করা হয়নি।' : 'No chapters in this subject yet.'}
                              </p>
                            ) : (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                {visibleChapters.map((chap) => {
                                  const chChecked = isChapterChecked(chap);
                                  const chPartial = isChapterPartial(chap);
                                  return (
                                    <div
                                      key={chap.id}
                                      className={`rounded-xl border p-2.5 space-y-2 transition-colors ${
                                        chChecked || chPartial
                                          ? 'border-teal-300 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/20'
                                          : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40'
                                      }`}
                                    >
                                      <label className="flex items-start gap-2.5 cursor-pointer min-h-[28px]">
                                        <input
                                          type="checkbox"
                                          disabled={selectedExamObj.is_frozen === 1}
                                          checked={chChecked}
                                          ref={(el) => {
                                            if (el) el.indeterminate = chPartial;
                                          }}
                                          onChange={() => toggleChapter(chap)}
                                          className="w-4 h-4 mt-0.5 accent-teal-600 shrink-0"
                                        />
                                        <div className="min-w-0 flex-1">
                                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                                            {chap.name}
                                          </p>
                                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                            {sizeLabel(chap.size_level)} · {diffLabel(chap.difficulty)}
                                            {chap.topics.length > 0 && (
                                              <span className="ml-1.5 font-mono tabular-nums text-teal-700 dark:text-teal-300">
                                                ({chap.topics.filter((tp) => selectedTopicIds.has(tp.id)).length}/{chap.topics.length}{' '}
                                                {isBn ? 'টপিক' : 'topics'})
                                              </span>
                                            )}
                                          </p>
                                        </div>
                                      </label>

                                      {chap.topics.length > 0 && (
                                        <div className="pl-6 space-y-1 border-t border-slate-200/60 dark:border-slate-800 pt-1.5">
                                          {chap.topics.map((tp) => {
                                            const checked = selectedTopicIds.has(tp.id);
                                            return (
                                              <label
                                                key={tp.id}
                                                className="flex items-start gap-2 py-1 rounded-lg hover:bg-white/70 dark:hover:bg-slate-900/70 cursor-pointer text-xs"
                                              >
                                                <input
                                                  type="checkbox"
                                                  disabled={selectedExamObj.is_frozen === 1}
                                                  checked={checked}
                                                  onChange={() => {
                                                    const nextTp = new Set(selectedTopicIds);
                                                    if (checked) nextTp.delete(tp.id);
                                                    else nextTp.add(tp.id);
                                                    const nextCh = new Set(selectedChapterIds);
                                                    if (chap.topics.every((item) => nextTp.has(item.id))) {
                                                      nextCh.add(chap.id);
                                                    } else {
                                                      nextCh.delete(chap.id);
                                                    }
                                                    setSelectedTopicIds(nextTp);
                                                    setSelectedChapterIds(nextCh);
                                                  }}
                                                  className="w-3.5 h-3.5 mt-0.5 accent-teal-600 shrink-0"
                                                />
                                                <span className="leading-snug break-words text-slate-700 dark:text-slate-300">
                                                  {tp.name}
                                                </span>
                                              </label>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )
              )}
            </div>
          </div>
        );
      })()}

      {/* TAB: FORMULA & REACTION SHEETS */}
      {subTab === 'formula_sheets' && (
        <FormulaSheetsPanel
          tree={tree}
          resources={resources}
          allTopicsFlat={allTopicsFlat}
          initialSubjectId={formulaTarget.subjectId}
          initialChapterId={formulaTarget.chapterId}
          isBn={isBn}
          bumpDataVersion={bumpDataVersion}
          showActionFeedback={showActionFeedback}
          onOpenViewer={(title, attachments, index) =>
            setViewerState({ open: true, title, attachments, index })
          }
        />
      )}

      {/* TAB 3: STUDY RESOURCE VAULT */}
      {subTab === 'resources' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 min-w-0">
          <form onSubmit={addResource} className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 h-fit">
            <h2 className="text-base font-semibold">{isBn ? 'নতুন রিসোর্স বা ছবি যোগ করুন' : 'Add Study Resource or Photo'}</h2>
            <AssistiveInput
              value={resTitle}
              onValueChange={setResTitle}
              placeholder={isBn ? 'শিরোনাম (যেমন: ভেক্টর ফর্মুলা শিট / ছবি)' : 'Title (e.g. Vector Formula Sheet)'}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <select
              value={resType}
              onChange={(e) => {
                setResType(e.target.value);
                setResError('');
              }}
              className="w-full min-w-0 max-w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm truncate"
            >
              <option value="image">{isBn ? 'ছবি (একাধিক Image / Diagram)' : 'Images (Multiple)'}</option>
              <option value="handwritten">{isBn ? 'হাতে লেখা নোটের ছবি (একাধিক)' : 'Handwritten Note Photos'}</option>
              <option value="pdf">{isBn ? 'PDF ফাইল (সর্বোচ্চ ৫০০ MB)' : 'PDF File (up to 500 MB)'}</option>
              <option value="youtube">{isBn ? 'YouTube লিংক' : 'YouTube Link'}</option>
              <option value="link">{isBn ? 'ওয়েবসাইট / Drive লিংক' : 'Website / Drive Link'}</option>
              <option value="formula">{isBn ? 'ফর্মুলা / টেক্সট নোট' : 'Formula Sheet / Text Note'}</option>
            </select>
            {(resType === 'youtube' || resType === 'link') && (
              <AssistiveInput
                disableMath
                value={resUrl}
                onValueChange={setResUrl}
                placeholder="https://..."
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            )}
            {(resType === 'pdf' || resType === 'image' || resType === 'handwritten') && (
              <div className="space-y-2.5">
                <label className="w-full min-h-[48px] px-3 py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 flex items-center justify-between gap-2 text-xs cursor-pointer">
                  <span className="flex items-center gap-2 min-w-0">
                    <ImageIcon className="w-4 h-4 text-teal-600 shrink-0" />
                    <span className="truncate">
                      {resFiles.length > 0
                        ? isBn
                          ? `${resFiles.length}টি ফাইল নির্বাচিত — আরও যোগ করুন`
                          : `${resFiles.length} file(s) selected — add more`
                        : resType === 'pdf'
                        ? isBn ? 'PDF বা ছবি নির্বাচন করুন (সর্বোচ্চ ৫০০ MB)' : 'Choose PDF/Images (max 500 MB)'
                        : isBn ? 'একাধিক ছবি বা PDF নির্বাচন করুন (৫০০ MB পর্যন্ত)' : 'Choose Multiple Images or PDFs (up to 500 MB)'}
                    </span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">≤500MB</span>
                  <input
                    type="file"
                    multiple
                    accept={resType === 'pdf' ? 'application/pdf,.pdf,image/*' : 'image/*,application/pdf,.pdf'}
                    className="hidden"
                    onChange={(e) => {
                      handleSelectResourceFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>

                {resFiles.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-2">
                      {resFiles.map((item) =>
                        item.kind === 'image' && item.previewUrl ? (
                          <div
                            key={item.id}
                            className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          >
                            <img src={item.previewUrl} alt={item.file.name} className="w-full h-full object-cover" />
                            <button
                              type="button"
                              onClick={() => removeResourceFile(item.id)}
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
                              onClick={() => removeResourceFile(item.id)}
                              className="text-slate-500 hover:text-rose-600 cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
            <AssistiveTextarea
              rows={3}
              value={resText}
              onValueChange={setResText}
              placeholder={isBn ? 'নোট, সূত্র বা ব্যাখ্যা লিখুন...' : 'Notes or formulas...'}
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <select
              value={resSubjectId}
              onChange={(e) => {
                setResSubjectId(e.target.value);
                setResChapterId('');
                setResTopicId('');
              }}
              className="w-full min-w-0 max-w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
            >
              <option value="">{isBn ? 'বিষয় নির্বাচন (ঐচ্ছিক)' : 'Link Subject (Optional)'}</option>
              {tree.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <select
              value={resChapterId}
              onChange={(e) => {
                const cid = e.target.value;
                setResChapterId(cid);
                setResTopicId('');
                if (cid && !resSubjectId) {
                  const foundSubj = tree.find((s) => s.chapters.some((c) => c.id === Number(cid)));
                  if (foundSubj) setResSubjectId(String(foundSubj.id));
                }
              }}
              className="w-full min-w-0 max-w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
            >
              <option value="">{isBn ? 'অধ্যায় নির্বাচন (ঐচ্ছিক)' : 'Link Chapter (Optional)'}</option>
              {tree
                .filter((s) => !resSubjectId || s.id === Number(resSubjectId))
                .flatMap((s) =>
                  s.chapters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {!resSubjectId ? `${s.name} — ${c.name}` : c.name}
                    </option>
                  ))
                )}
            </select>
            <select
              value={resTopicId}
              onChange={(e) => {
                const tid = e.target.value;
                setResTopicId(tid);
                if (tid) {
                  const found = allTopicsFlat.find((tp) => tp.id === Number(tid));
                  if (found) {
                    setResSubjectId(String(found.subjectId));
                    setResChapterId(String(found.chapterId));
                  }
                }
              }}
              className="w-full min-w-0 max-w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
            >
              <option value="">{isBn ? 'টপিক নির্বাচন (ঐচ্ছিক)' : 'Link Topic (Optional)'}</option>
              {allTopicsFlat
                .filter(
                  (tp) =>
                    (!resSubjectId || tp.subjectId === Number(resSubjectId)) &&
                    (!resChapterId || tp.chapterId === Number(resChapterId))
                )
                .map((tp) => (
                  <option key={tp.id} value={tp.id}>{tp.subjectName} — {tp.name}</option>
                ))}
            </select>
            {resError && <p className="text-xs text-rose-600 dark:text-rose-400">{resError}</p>}
            <button
              type="submit"
              disabled={resSaving}
              className="w-full min-h-[44px] rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-medium cursor-pointer disabled:opacity-50"
            >
              {resSaving ? t('loading') : t('save')}
            </button>
          </form>

          <div className="lg:col-span-2 min-w-0 space-y-4">
            {(() => {
              const subjectColorLookup = new Map(tree.map((s) => [s.id, s.color]));
              const filteredResources = resources
                .filter((r) => r.resource_type !== 'formula_sheet')
                .filter((r) => {
                  if (resFilterSubjectId === '__unassigned__') return !r.subject_id;
                  if (resFilterSubjectId && String(r.subject_id || '') !== resFilterSubjectId) return false;
                  return true;
                });

              const groupedMap = new Map<
                string,
                { key: string; subjectName: string; subjectColor: string; items: ResourceItem[] }
              >();
              for (const r of filteredResources) {
                const sKey = r.subject_id ? String(r.subject_id) : '__none__';
                const sName = r.subject_name || (isBn ? 'সাধারণ / অনির্ধারিত বিষয়' : 'General / Unassigned');
                const sColor =
                  r.subject_color ||
                  (r.subject_id ? subjectColorLookup.get(r.subject_id) || '#0d9488' : '#64748b');
                if (!groupedMap.has(sKey)) {
                  groupedMap.set(sKey, { key: sKey, subjectName: sName, subjectColor: sColor, items: [] });
                }
                groupedMap.get(sKey)!.items.push(r);
              }
              const subjectGroups = Array.from(groupedMap.values());

              return (
                <>
                  {/* Subject Filter Strip */}
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <FolderOpen className="w-4 h-4 text-teal-600 shrink-0" />
                      <h2 className="text-base font-semibold truncate">{t('tabResources')}</h2>
                      <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
                        ({filteredResources.length})
                      </span>
                    </div>

                    <div className="flex items-center gap-2 w-full sm:w-auto min-w-0">
                      <select
                        value={resFilterSubjectId}
                        onChange={(e) => setResFilterSubjectId(e.target.value)}
                        className="w-full sm:w-auto sm:max-w-[220px] min-w-0 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                      >
                        <option value="">{isBn ? 'সব বিষয়' : 'All Subjects'}</option>
                        {tree.map((s) => (
                          <option key={s.id} value={String(s.id)}>{s.name}</option>
                        ))}
                        {resources.some((r) => !r.subject_id) && (
                          <option value="__unassigned__">{isBn ? 'সাধারণ / অনির্ধারিত' : 'General / Unassigned'}</option>
                        )}
                      </select>
                      {resFilterSubjectId && (
                        <button
                          type="button"
                          onClick={() => setResFilterSubjectId('')}
                          className="text-xs text-teal-600 dark:text-teal-400 hover:underline cursor-pointer shrink-0"
                        >
                          {isBn ? 'সব দেখুন' : 'Reset'}
                        </button>
                      )}
                    </div>
                  </div>

                  {subjectGroups.length === 0 ? (
                    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
                      {t('noData')}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {subjectGroups.map((group) => (
                        <div
                          key={group.key}
                          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2"
                        >
                          <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                            <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0 mt-1.5 sm:mt-0"
                                style={{ backgroundColor: group.subjectColor }}
                              />
                              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
                                {group.subjectName}
                              </h3>
                            </div>
                            <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                              {group.items.length} {isBn ? 'টি রিসোর্স' : 'items'}
                            </span>
                          </div>

                          <div className="divide-y divide-slate-100 dark:divide-slate-800">
                            {group.items.map((r) => {
                              const attachments = parseMediaAttachments(r.url_or_path, r.title);
                              const directLink =
                                attachments.length === 0 && isHttpUrl(r.url_or_path) ? r.url_or_path : '';
                              const textLinks = extractHttpUrlsFromText(r.content_text || '').filter(
                                (u) => u !== directLink
                              );
                              const isImage =
                                attachments.some((a) => a.kind === 'image') ||
                                r.resource_type === 'image' ||
                                r.resource_type === 'handwritten';
                              return (
                                <div key={r.id} className="py-3.5 first:pt-2 last:pb-0 flex items-start justify-between gap-3">
                                  <div className="space-y-2 min-w-0 flex-1">
                                    <div className="flex items-start gap-2">
                                      {r.resource_type === 'link' || r.resource_type === 'youtube' ? (
                                        <Link2 className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                                      ) : isImage ? (
                                        <ImageIcon className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                                      ) : (
                                        <FileText className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                                      )}
                                      <h4 className="text-sm font-semibold leading-snug break-words">{r.title}</h4>
                                    </div>
                                    <p className="text-xs text-slate-500">
                                      {[r.resource_type, r.chapter_name, r.topic_name].filter(Boolean).join(' · ')}
                                    </p>
                                    {r.content_text && (
                                      <p className="text-xs text-slate-600 dark:text-slate-300 break-words">
                                        <FormattedStudyText text={r.content_text} />
                                      </p>
                                    )}
                                    {attachments.length > 0 && (
                                      <AttachmentStrip
                                        attachments={attachments}
                                        isBn={isBn}
                                        onOpenViewer={(index) =>
                                          setViewerState({
                                            open: true,
                                            title: r.title,
                                            attachments,
                                            index,
                                          })
                                        }
                                      />
                                    )}
                                    {(directLink || textLinks.length > 0) && (
                                      <div className="flex flex-wrap gap-2 pt-0.5">
                                        {directLink && <LinkActionButton url={directLink} isBn={isBn} />}
                                        {textLinks.map((lnk) => (
                                          <LinkActionButton key={lnk} url={lnk} isBn={isBn} />
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await apiFetch(`/api/resources/${r.id}`, { method: 'DELETE' });
                                      bumpDataVersion();
                                      showActionFeedback(isBn ? 'রিসোর্স মুছে ফেলা হয়েছে।' : 'Resource deleted.', 'info');
                                    }}
                                    className="min-h-[36px] min-w-[36px] text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      <MediaViewerModal
        open={viewerState.open}
        onClose={() => setViewerState((p) => ({ ...p, open: false }))}
        title={viewerState.title}
        attachments={viewerState.attachments}
        initialIndex={viewerState.index}
        isBn={isBn}
      />
    </div>
  );
};
