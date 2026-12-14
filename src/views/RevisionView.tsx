import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  BookMarked,
  Brain,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  FlipHorizontal,
  GitBranch,
  HelpCircle,
  ImagePlus,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useApp } from '../context/AppContext';
import type { SubjectItem } from '../types/study';
import { apiFetch } from '../utils/apiClient';
import { safeFetch, safeReadJson } from '../utils/safeFetch';
import { AttachmentStrip } from '../components/AttachmentStrip';
import { MediaViewerModal } from '../components/MediaViewerModal';
import { LinkActionButton } from '../components/LinkActionButton';
import { AssistiveInput, AssistiveTextarea } from '../components/AssistiveInput';
import { FormattedStudyText, normalizeSearchableStudyText } from '../components/FormattedStudyText';
import {
  formatFileSize,
  MAX_MEDIA_FILE_BYTES,
  parseMediaAttachments,
  serializeMediaAttachments,
  type MediaAttachment,
} from '../utils/localBlobStore';
import { extractHttpUrlsFromText } from '../utils/urlButtonHelper';
import { MistakeQuizModal } from '../components/revision/MistakeQuizModal';
import { FlashcardShareModal } from '../components/revision/FlashcardShareModal';

interface RevisionItem {
  id: number;
  topic_id: number;
  topic_name: string;
  chapter_name: string;
  subject_name: string;
  subject_color: string;
  mastery_level: number;
  scheduled_date: string;
  interval_days: number;
  status: string;
  recall_rating: string | null;
  source_type: string;
  notes?: string;
}

interface Flashcard {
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

type RecallQuestionType = 'mcq_no_option' | 'short_question' | 'mcq_with_option';

interface MistakeRecord {
  id: number;
  subject_id: number | null;
  chapter_id: number | null;
  topic_id: number | null;
  subject_name?: string;
  chapter_name?: string;
  topic_name?: string;
  question_text: string;
  image_path: string | null;
  attempted_solution: string;
  correct_solution: string;
  category: string;
  personal_explanation: string;
  mistake_date: string;
  is_corrected: number;
}

export const RevisionView: React.FC = () => {
  const { language, t, dataVersion, bumpDataVersion, showActionFeedback } = useApp();
  const isBn = language === 'bn';

  const [subTab, setSubTab] = useState<'inbox' | 'recall' | 'mistakes'>('inbox');
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [revisions, setRevisions] = useState<RevisionItem[]>([]);
  const [inboxFilter, setInboxFilter] = useState<'due' | 'overdue' | 'upcoming' | 'completed'>('due');
  const [evaluatingRevId, setEvaluatingRevId] = useState<number | null>(null);
  const [overrideDate, setOverrideDate] = useState('');
  const [showSchedForm, setShowSchedForm] = useState(true);
  const [schedSubjectId, setSchedSubjectId] = useState('');
  const [schedTopicId, setSchedTopicId] = useState('');
  const [schedDate, setSchedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [schedNotes, setSchedNotes] = useState('');
  const [schedNotice, setSchedNotice] = useState('');

  // Active Recall sub-mode
  const [recallMode, setRecallMode] = useState<'flashcards' | 'topic_recall' | 'brain_dump' | 'teach_back' | 'concept_map'>('flashcards');
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [flippedCard, setFlippedCard] = useState<Record<number, boolean>>({});
  const [fcQuestion, setFcQuestion] = useState('');
  const [fcAnswer, setFcAnswer] = useState('');
  const [fcSubjectId, setFcSubjectId] = useState('');
  const [fcChapterId, setFcChapterId] = useState('');
  const [fcTopicId, setFcTopicId] = useState('');
  const [fcStars, setFcStars] = useState(0);
  const [fcFilterSubjectId, setFcFilterSubjectId] = useState('');
  const [fcFilterChapterId, setFcFilterChapterId] = useState('');
  const [fcFilterTopicId, setFcFilterTopicId] = useState('');
  const [fcSearchQuery, setFcSearchQuery] = useState('');
  const [fcSearchScope, setFcSearchScope] = useState<'all' | 'question' | 'answer'>('all');
  const [fcSourceMaterial, setFcSourceMaterial] = useState('');
  const [fcNoteImages, setFcNoteImages] = useState<Array<{ file: File; previewUrl: string }>>([]);
  const [fcSuggestCount, setFcSuggestCount] = useState('');
  const [suggestedCards, setSuggestedCards] = useState<Array<{ question: string; answer: string; difficulty: string }>>([]);
  const [selectedSuggestedIdxs, setSelectedSuggestedIdxs] = useState<Set<number>>(new Set());
  const [editingCard, setEditingCard] = useState<{
    id: number;
    subject_id: string;
    chapter_id: string;
    topic_id: string;
    question: string;
    answer: string;
    difficulty: string;
    stars: number;
  } | null>(null);
  const [savingEditCard, setSavingEditCard] = useState(false);

  // Quick Revision animated deck modal
  const [qrOpen, setQrOpen] = useState(false);
  const [qrStage, setQrStage] = useState<'picker' | 'deck' | 'done'>('picker');
  const [qrSubjectId, setQrSubjectId] = useState('');
  const [qrChapterId, setQrChapterId] = useState('');
  const [qrTopicId, setQrTopicId] = useState('');
  const [qrDeck, setQrDeck] = useState<Flashcard[]>([]);
  const [qrIndex, setQrIndex] = useState(0);
  const [qrFlipped, setQrFlipped] = useState(false);
  const [qrDirection, setQrDirection] = useState<1 | -1>(1);
  const [qrReviewedCount, setQrReviewedCount] = useState(0);

  // AI Chapter/Topic Recall
  const [recallSubjectId, setRecallSubjectId] = useState('');
  const [recallChapterId, setRecallChapterId] = useState('');
  const [recallTopicId, setRecallTopicId] = useState('');
  const [recallQuestionType, setRecallQuestionType] = useState<RecallQuestionType>('short_question');
  const [recallNotes, setRecallNotes] = useState('');
  const [recallNoteImages, setRecallNoteImages] = useState<Array<{ file: File; previewUrl: string }>>([]);
  const [recallCurQ, setRecallCurQ] = useState('');
  const [recallOptions, setRecallOptions] = useState<string[]>([]);
  const [recallSelectedOptIdx, setRecallSelectedOptIdx] = useState<number | null>(null);
  const [recallUserAns, setRecallUserAns] = useState('');
  const [recallFeedback, setRecallFeedback] = useState<{
    evaluation: string;
    missingConcepts: string[];
    correction: string;
    weakConceptSummary: string;
    nextQuestion: string;
    options?: string[];
    correctOptionIndex?: number;
  } | null>(null);
  const [recallLoading, setRecallLoading] = useState(false);

  // Brain Dump & Teach-Back
  const [dumpReference, setDumpReference] = useState('');
  const [dumpNoteImages, setDumpNoteImages] = useState<Array<{ file: File; previewUrl: string }>>([]);
  const [dumpText, setDumpText] = useState('');
  const [dumpEval, setDumpEval] = useState<{
    correctlyRecalled: string[];
    missingConcepts: string[];
    incorrectStatements: string[];
    needsFurtherReview: string[];
    summaryFeedback: string;
  } | null>(null);

  // Concept Map (lightweight node + edge pairs)
  const [cmNodeA, setCmNodeA] = useState('');
  const [cmRelation, setCmRelation] = useState('leads to');
  const [cmNodeB, setCmNodeB] = useState('');
  const [cmLinks, setCmLinks] = useState<Array<{ from: string; rel: string; to: string }>>([]);

  // Mistake Notebook
  const [mistakes, setMistakes] = useState<MistakeRecord[]>([]);
  const [mistakeCats, setMistakeCats] = useState<Array<{ category: string; count: number }>>([]);
  const [mQuestion, setMQuestion] = useState('');
  const [mAttempted, setMAttempted] = useState('');
  const [mCorrect, setMCorrect] = useState('');
  const [mCategory, setMCategory] = useState('conceptual');
  const [mExplain, setMExplain] = useState('');
  const [mSubjectId, setMSubjectId] = useState('');
  const [mChapterId, setMChapterId] = useState('');
  const [mTopicId, setMTopicId] = useState('');
  const [mFilterSubjectId, setMFilterSubjectId] = useState('');
  const [mFilterChapterId, setMFilterChapterId] = useState('');
  const [mAttachments, setMAttachments] = useState<
    Array<{ id: string; file: File; previewUrl: string; kind: 'image' | 'pdf' }>
  >([]);
  const [viewerState, setViewerState] = useState<{
    open: boolean;
    title: string;
    attachments: MediaAttachment[];
    index: number;
  }>({ open: false, title: '', attachments: [], index: 0 });
  const [fcShareOpen, setFcShareOpen] = useState(false);
  const [fcShareFilteredSnapshot, setFcShareFilteredSnapshot] = useState<Flashcard[]>([]);
  const [mQuizOpen, setMQuizOpen] = useState(false);
  const [aiError, setAiError] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [syl, rev, fc, mis] = await Promise.all([
        safeFetch('/api/syllabus'),
        safeFetch('/api/revisions'),
        safeFetch('/api/flashcards'),
        safeFetch('/api/mistakes'),
      ]);
      if (syl?.ok) setSubjects((await syl.json()).tree || []);
      if (rev?.ok) setRevisions((await rev.json()).items || []);
      if (fc?.ok) setFlashcards((await fc.json()).cards || []);
      if (mis?.ok) {
        const mData = await mis.json();
        setMistakes(mData.mistakes || []);
        setMistakeCats(mData.byCategory || []);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll, dataVersion]);

  const allChapters = subjects.flatMap((s) =>
    s.chapters.map((c) => ({ id: c.id, name: c.name, subjectId: s.id, subjectName: s.name }))
  );
  const allTopics = subjects.flatMap((s) =>
    s.chapters.flatMap((c) =>
      c.topics.map((tp) => ({
        ...tp,
        subjectName: s.name,
        subjectId: s.id,
        chapterId: c.id,
        chapterName: c.name,
      }))
    )
  );
  const today = new Date().toISOString().slice(0, 10);

  const filteredRevisions = revisions.filter((r) => {
    if (inboxFilter === 'completed') return r.status === 'completed';
    if (r.status !== 'pending') return false;
    if (inboxFilter === 'overdue') return r.scheduled_date < today;
    if (inboxFilter === 'due') return r.scheduled_date === today;
    return r.scheduled_date > today;
  });

  const completeRevision = async (id: number, rating: string) => {
    try {
      const res = await apiFetch(`/api/revisions/${id}/complete`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recall_rating: rating,
          override_next_date: overrideDate || undefined,
          schedule_next: true,
        }),
      });
      if (!res.ok) throw new Error('Failed');
      const out = await res.json();
      setEvaluatingRevId(null);
      setOverrideDate('');
      bumpDataVersion();
      showActionFeedback(
        isBn
          ? `রিভিশন সম্পন্ন! পরবর্তী রিভিশন +${out.recommendedDays ?? 7} দিন পর নির্ধারিত হয়েছে।`
          : `Revision completed! Next review scheduled (+${out.recommendedDays ?? 7}d).`
      );
    } catch {
      showActionFeedback(isBn ? 'রিভিশন সম্পন্ন করা যায়নি।' : 'Could not complete revision.', 'error');
    }
  };

  const addOffsetDays = (days: number) => {
    const dt = new Date();
    dt.setDate(dt.getDate() + days);
    return dt.toISOString().slice(0, 10);
  };

  const handleScheduleRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedTopicId || !schedDate) return;
    try {
      const res = await apiFetch('/api/revisions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic_id: Number(schedTopicId),
          scheduled_date: schedDate,
          notes: schedNotes.trim(),
        }),
      });
      if (res.ok) {
        const topicObj = allTopics.find((tp) => tp.id === Number(schedTopicId));
        const msg = isBn
          ? `রিভিশন যোগ করা হয়েছে: ${topicObj?.name || 'টপিক'} (${schedDate})`
          : `Scheduled revision: ${topicObj?.name || 'Topic'} (${schedDate})`;
        setSchedNotice(msg);
        showActionFeedback(msg);
        setSchedTopicId('');
        setSchedNotes('');
        if (schedDate < today) setInboxFilter('overdue');
        else if (schedDate === today) setInboxFilter('due');
        else setInboxFilter('upcoming');
        bumpDataVersion();
      } else {
        showActionFeedback(isBn ? 'রিভিশন যোগ করা যায়নি।' : 'Failed to schedule revision.', 'error');
      }
    } catch {
      showActionFeedback(isBn ? 'নেটওয়ার্ক ত্রুটি, আবার চেষ্টা করুন।' : 'Network error, please retry.', 'error');
    }
  };

  const sortByStarsDesc = (a: Flashcard, b: Flashcard) =>
    Number(b.stars ?? 0) - Number(a.stars ?? 0) || b.id - a.id;

  const shuffleArray = <T,>(items: T[]): T[] => {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  const updateFlashcardStars = async (cardId: number, nextStars: number) => {
    const clamped = Math.max(0, Math.min(5, Math.round(nextStars)));
    const prevCards = flashcards;
    const prevDeck = qrDeck;
    setFlashcards((cur) =>
      cur.map((c) => (c.id === cardId ? { ...c, stars: clamped } : c)).sort(sortByStarsDesc)
    );
    setQrDeck((cur) => cur.map((c) => (c.id === cardId ? { ...c, stars: clamped } : c)));
    try {
      const res = await apiFetch(`/api/flashcards/${cardId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stars: clamped }),
      });
      if (!res.ok) throw new Error('Star update failed');
      bumpDataVersion();
    } catch {
      setFlashcards(prevCards);
      setQrDeck(prevDeck);
      showActionFeedback(isBn ? 'স্টার সংরক্ষণ করা যায়নি।' : 'Could not update stars.', 'error');
    }
  };

  const openQuickRevisionModal = () => {
    const validSubj = fcFilterSubjectId && fcFilterSubjectId !== '__unassigned__' ? fcFilterSubjectId : '';
    const validChap = fcFilterChapterId && fcFilterChapterId !== '__unassigned__' ? fcFilterChapterId : '';
    const validTopic = fcFilterTopicId && fcFilterTopicId !== '__unassigned__' ? fcFilterTopicId : '';
    setQrSubjectId(validSubj);
    setQrChapterId(validChap);
    setQrTopicId(validTopic);
    setQrStage('picker');
    setQrFlipped(false);
    setQrIndex(0);
    setQrReviewedCount(0);
    setQrOpen(true);
  };

  const startQuickRevisionDeck = (subjectIdStr: string, chapterIdStr: string, topicIdStr = '') => {
    const matching = flashcards.filter((fc) => {
      if (topicIdStr) {
        return String(fc.topic_id || '') === topicIdStr;
      }
      if (chapterIdStr && chapterIdStr !== '__all__') {
        return String(fc.chapter_id || '') === chapterIdStr;
      }
      if (subjectIdStr) {
        return String(fc.subject_id || '') === subjectIdStr;
      }
      return false;
    });

    if (matching.length === 0) {
      showActionFeedback(
        isBn ? 'নির্বাচিত অংশে কোনো ফ্ল্যাশকার্ড পাওয়া যায়নি।' : 'No flashcards found in this selection.',
        'error'
      );
      return;
    }
    const cards = [5, 4, 3, 2, 1, 0].flatMap((starTier) =>
      shuffleArray(
        matching.filter(
          (fc) => Math.max(0, Math.min(5, Math.round(Number(fc.stars ?? 0)))) === starTier
        )
      )
    );
    setQrDeck(cards);
    setQrIndex(0);
    setQrFlipped(false);
    setQrDirection(1);
    setQrReviewedCount(0);
    setQrStage('deck');
  };

  const handleQuickRevFlip = async () => {
    const card = qrDeck[qrIndex];
    if (!card) return;
    const nextFlipped = !qrFlipped;
    setQrFlipped(nextFlipped);
    if (nextFlipped) {
      setQrReviewedCount((c) => c + 1);
      await apiFetch(`/api/flashcards/${card.id}/review`, { method: 'PUT' });
      setFlashcards((cur) =>
        cur.map((item) =>
          item.id === card.id ? { ...item, review_count: (item.review_count || 0) + 1 } : item
        )
      );
    }
  };

  const handleQuickRevStep = (delta: 1 | -1) => {
    if (delta === -1 && qrIndex === 0) return;
    setQrDirection(delta);
    if (delta === 1 && qrIndex >= qrDeck.length - 1) {
      setQrStage('done');
      bumpDataVersion();
      return;
    }
    setQrFlipped(false);
    setQrIndex((idx) => Math.max(0, Math.min(qrDeck.length - 1, idx + delta)));
  };

  const handleSuggestFlashcards = async () => {
    if (!fcSourceMaterial.trim() && fcNoteImages.length === 0) return;
    setRecallLoading(true);
    setAiError('');
    try {
      const topicObj = allTopics.find((tp) => tp.id === Number(fcTopicId));
      const chapObj = allChapters.find((c) => c.id === Number(fcChapterId));
      const targetName = topicObj?.name || chapObj?.name || 'Study Chapter';
      const parsedCount = Number(fcSuggestCount);
      const hasCount = Number.isFinite(parsedCount) && parsedCount > 0;

      let res: Response;
      if (fcNoteImages.length > 0) {
        const fd = new FormData();
        fd.append('topicName', targetName);
        fd.append('material', fcSourceMaterial);
        if (hasCount) fd.append('count', String(Math.round(parsedCount)));
        for (const item of fcNoteImages) {
          fd.append('images', item.file);
        }
        res = await apiFetch('/api/ai/suggest-flashcards', {
          method: 'POST',
          body: fd,
        });
      } else {
        res = await apiFetch('/api/ai/suggest-flashcards', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topicName: targetName,
            material: fcSourceMaterial,
            ...(hasCount ? { count: Math.round(parsedCount) } : {}),
          }),
        });
      }
      const data = await safeReadJson<{ cards?: Array<{ question: string; answer: string; difficulty: string }>; error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Failed');
      const cardsList: Array<{ question: string; answer: string; difficulty: string }> = data.cards || [];
      setSuggestedCards(cardsList);
      setSelectedSuggestedIdxs(new Set(cardsList.map((_, idx) => idx)));
      showActionFeedback(
        isBn
          ? `${cardsList.length}টি ফ্ল্যাশকার্ড প্রস্তাব করা হয়েছে — দরকারি কার্ডগুলো সিলেক্ট করে সেভ করুন।`
          : `Suggested ${cardsList.length} flashcards — select which ones to save.`
      );
    } catch (err) {
      const msg = (err as Error).message;
      setAiError(msg);
      showActionFeedback(msg, 'error');
    } finally {
      setRecallLoading(false);
    }
  };

  const handleSaveEditedFlashcard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCard) return;
    if (!editingCard.question.trim() || !editingCard.answer.trim()) {
      showActionFeedback(isBn ? 'প্রশ্ন এবং উত্তর দুটোই লিখুন।' : 'Enter both question and answer.', 'error');
      return;
    }
    setSavingEditCard(true);
    try {
      const res = await apiFetch(`/api/flashcards/${editingCard.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject_id: editingCard.subject_id ? Number(editingCard.subject_id) : null,
          chapter_id: editingCard.chapter_id ? Number(editingCard.chapter_id) : null,
          topic_id: editingCard.topic_id ? Number(editingCard.topic_id) : null,
          question: editingCard.question.trim(),
          answer: editingCard.answer.trim(),
          difficulty: editingCard.difficulty || 'medium',
          stars: editingCard.stars,
        }),
      });
      if (!res.ok) throw new Error('Update failed');
      setEditingCard(null);
      bumpDataVersion();
      showActionFeedback(isBn ? 'ফ্ল্যাশকার্ড আপডেট হয়েছে।' : 'Flashcard updated.');
    } catch {
      showActionFeedback(isBn ? 'ফ্ল্যাশকার্ড আপডেট করা যায়নি।' : 'Could not update flashcard.', 'error');
    } finally {
      setSavingEditCard(false);
    }
  };

  const prepareNoteImage = async (file: File): Promise<File> => {
    if (!file.type.startsWith('image/') || file.size <= 1.5 * 1024 * 1024) return file;
    try {
      const bitmap = await createImageBitmap(file);
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        bitmap.close();
        return file;
      }
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      if (!blob) return file;
      const cleanName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
      return new File([blob], cleanName, { type: 'image/jpeg' });
    } catch {
      return file;
    }
  };

  const handleAttachNoteImages = async (
    files: FileList | null,
    target: 'recall' | 'dump' | 'flashcard'
  ) => {
    if (!files || files.length === 0) return;
    const current = target === 'recall' ? recallNoteImages : target === 'dump' ? dumpNoteImages : fcNoteImages;
    const remainingSlots = Math.max(0, 4 - current.length);
    if (remainingSlots === 0) {
      showActionFeedback(
        isBn ? 'সর্বোচ্চ ৪টি নোটের ছবি যুক্ত করা যাবে।' : 'Maximum 4 note images can be attached.',
        'info'
      );
      return;
    }
    const picked = Array.from(files)
      .filter((f) => f.type.startsWith('image/'))
      .slice(0, remainingSlots);
    const prepared = await Promise.all(
      picked.map(async (f) => {
        const processed = await prepareNoteImage(f);
        return { file: processed, previewUrl: URL.createObjectURL(processed) };
      })
    );
    if (target === 'recall') {
      setRecallNoteImages((prev) => [...prev, ...prepared].slice(0, 4));
    } else if (target === 'dump') {
      setDumpNoteImages((prev) => [...prev, ...prepared].slice(0, 4));
    } else {
      setFcNoteImages((prev) => [...prev, ...prepared].slice(0, 4));
    }
    if (prepared.length > 0) {
      showActionFeedback(
        isBn
          ? `${prepared.length}টি নোটের ছবি যুক্ত হয়েছে — AI সরাসরি ছবি পড়ে বিশ্লেষণ করবে।`
          : `Attached ${prepared.length} note photo(s) for Gemini Vision.`
      );
    }
  };

  const removeAttachedNoteImage = (index: number, target: 'recall' | 'dump' | 'flashcard') => {
    const updater = (prev: Array<{ file: File; previewUrl: string }>) => {
      const item = prev[index];
      if (item) URL.revokeObjectURL(item.previewUrl);
      return prev.filter((_, i) => i !== index);
    };
    if (target === 'recall') {
      setRecallNoteImages(updater);
    } else if (target === 'dump') {
      setDumpNoteImages(updater);
    } else {
      setFcNoteImages(updater);
    }
  };

  const handleTopicRecall = async (isAnswer: boolean) => {
    const chapterObj = allChapters.find((c) => c.id === Number(recallChapterId));
    const topicObj = allTopics.find((tp) => tp.id === Number(recallTopicId));
    if (!chapterObj && !topicObj) return;
    const effectiveSubjectName = topicObj?.subjectName || chapterObj?.subjectName || '';
    const effectiveChapterName = topicObj?.chapterName || chapterObj?.name || '';
    const effectiveTopicName = topicObj?.name || '';
    const submittedAnswer =
      isAnswer && recallQuestionType === 'mcq_with_option' && recallSelectedOptIdx !== null && recallOptions[recallSelectedOptIdx]
        ? `${['A', 'B', 'C', 'D'][recallSelectedOptIdx]}. ${recallOptions[recallSelectedOptIdx]}`
        : recallUserAns;

    setRecallLoading(true);
    setAiError('');
    try {
      let res: Response;
      if (recallNoteImages.length > 0) {
        const fd = new FormData();
        fd.append('subjectName', effectiveSubjectName);
        fd.append('chapterName', effectiveChapterName);
        fd.append('topicName', effectiveTopicName);
        fd.append('questionType', recallQuestionType);
        fd.append('notes', recallNotes);
        if (isAnswer && recallCurQ) fd.append('previousQuestion', recallCurQ);
        if (isAnswer && submittedAnswer) fd.append('userAnswer', submittedAnswer);
        for (const img of recallNoteImages) {
          fd.append('images', img.file);
        }
        res = await apiFetch('/api/ai/topic-recall', { method: 'POST', body: fd });
      } else {
        res = await apiFetch('/api/ai/topic-recall', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subjectName: effectiveSubjectName,
            chapterName: effectiveChapterName,
            topicName: effectiveTopicName,
            questionType: recallQuestionType,
            notes: recallNotes,
            previousQuestion: isAnswer ? recallCurQ : undefined,
            userAnswer: isAnswer ? submittedAnswer : undefined,
          }),
        });
      }
      const data = await safeReadJson<{
        evaluation: string;
        missingConcepts: string[];
        correction: string;
        weakConceptSummary: string;
        nextQuestion: string;
        options?: string[];
        correctOptionIndex?: number;
        error?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Failed');
      setRecallFeedback({
        evaluation: data.evaluation || '',
        missingConcepts: Array.isArray(data.missingConcepts) ? data.missingConcepts : [],
        correction: data.correction || '',
        weakConceptSummary: data.weakConceptSummary || '',
        nextQuestion: data.nextQuestion || '',
        options: Array.isArray(data.options) ? data.options.map(String) : undefined,
        correctOptionIndex: data.correctOptionIndex,
      });
      setRecallCurQ(data.nextQuestion || '');
      setRecallOptions(Array.isArray(data.options) ? data.options.map(String) : []);
      setRecallSelectedOptIdx(null);
      setRecallUserAns('');
      showActionFeedback(
        isAnswer
          ? isBn ? 'উত্তর মূল্যায়ন সম্পন্ন এবং নতুন প্রশ্ন তৈরি হয়েছে।' : 'Answer evaluated & next question ready.'
          : isBn ? 'প্রথম রিকল প্রশ্ন তৈরি হয়েছে।' : 'First recall question generated.'
      );
    } catch (err) {
      const msg = (err as Error).message;
      setAiError(msg);
      showActionFeedback(msg, 'error');
    } finally {
      setRecallLoading(false);
    }
  };

  const handleEvaluateDumpOrTeach = async (mode: 'brain_dump' | 'teach_back') => {
    if (!dumpText.trim()) return;
    setRecallLoading(true);
    setAiError('');
    try {
      const chapterObj = allChapters.find((c) => c.id === Number(recallChapterId));
      const topicObj = allTopics.find((tp) => tp.id === Number(recallTopicId));
      const effectiveSubjectName = topicObj?.subjectName || chapterObj?.subjectName || '';
      const effectiveChapterName = topicObj?.chapterName || chapterObj?.name || 'Selected Chapter';
      const effectiveTopicName = topicObj?.name || '';

      let res: Response;
      if (dumpNoteImages.length > 0) {
        const fd = new FormData();
        fd.append('mode', mode);
        fd.append('subjectName', effectiveSubjectName);
        fd.append('chapterName', effectiveChapterName);
        fd.append('topicName', effectiveTopicName);
        fd.append('referenceNotes', dumpReference);
        fd.append('userText', dumpText);
        for (const img of dumpNoteImages) {
          fd.append('images', img.file);
        }
        res = await apiFetch('/api/ai/evaluate-recall', { method: 'POST', body: fd });
      } else {
        res = await apiFetch('/api/ai/evaluate-recall', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            subjectName: effectiveSubjectName,
            chapterName: effectiveChapterName,
            topicName: effectiveTopicName,
            referenceNotes: dumpReference,
            userText: dumpText,
          }),
        });
      }
      const data = await safeReadJson<{
        correctlyRecalled: string[];
        missingConcepts: string[];
        incorrectStatements: string[];
        needsFurtherReview: string[];
        summaryFeedback: string;
        error?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Failed');
      setDumpEval({
        correctlyRecalled: Array.isArray(data.correctlyRecalled) ? data.correctlyRecalled : [],
        missingConcepts: Array.isArray(data.missingConcepts) ? data.missingConcepts : [],
        incorrectStatements: Array.isArray(data.incorrectStatements) ? data.incorrectStatements : [],
        needsFurtherReview: Array.isArray(data.needsFurtherReview) ? data.needsFurtherReview : [],
        summaryFeedback: data.summaryFeedback || '',
      });
      await apiFetch('/api/recall/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic_id: topicObj?.id || null,
          mode,
          prompt_or_notes: [
            chapterObj ? `[Chapter: ${chapterObj.subjectName} — ${chapterObj.name}]` : '',
            dumpReference.trim(),
            dumpNoteImages.length > 0 ? `[${dumpNoteImages.length} note photo(s) attached]` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          user_response: dumpText,
          ai_feedback: data,
        }),
      });
      bumpDataVersion();
      showActionFeedback(
        isBn ? 'রিকল বিশ্লেষণ সম্পন্ন ও সেশন সেভ হয়েছে (+১৫ XP)।' : 'Recall analyzed & session saved (+15 XP).'
      );
    } catch (err) {
      const msg = (err as Error).message;
      setAiError(msg);
      showActionFeedback(msg, 'error');
    } finally {
      setRecallLoading(false);
    }
  };

  const handleSelectMistakeFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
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
      showActionFeedback(
        isBn
          ? `সর্বোচ্চ ৫০০ MB পর্যন্ত ফাইল আপলোড করা যাবে (${oversized[0]})।`
          : `Max file size is 500 MB (${oversized[0]}).`,
        'error'
      );
    }

    if (nextItems.length > 0) {
      setMAttachments((prev) => [...prev, ...nextItems]);
    }
  };

  const removeMistakeAttachment = (id: string) => {
    setMAttachments((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const addMistake = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mQuestion.trim()) {
      showActionFeedback(isBn ? 'অনুগ্রহ করে প্রশ্ন বা সমস্যা লিখুন।' : 'Please enter the question or mistake.', 'error');
      return;
    }
    try {
      let imagePath: string | null = null;
      if (mAttachments.length > 0) {
        const imageCount = mAttachments.filter((att) => att.kind === 'image').length;
        const metadataOverhead = mAttachments.length * 220 + 250;
        const perImageBudget =
          imageCount > 0 ? Math.floor(Math.max(0, 355000 - metadataOverhead) / imageCount) : 0;
        const uploaded: MediaAttachment[] = [];
        for (let i = 0; i < mAttachments.length; i++) {
          const item = mAttachments[i];
          const fd = new FormData();
          fd.append('file', item.file);
          fd.append('maxInlineChars', String(item.kind === 'image' ? perImageBudget : 0));
          const up = await apiFetch('/api/upload', { method: 'POST', body: fd });
          const uData = await safeReadJson<{ url: string; error?: string }>(up);
          if (!up.ok) {
            throw new Error(uData.error || (isBn ? 'ফাইল আপলোড ব্যর্থ হয়েছে' : 'File upload failed'));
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
        imagePath = serializeMediaAttachments(uploaded);
      }
      const res = await apiFetch('/api/mistakes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject_id: mSubjectId ? Number(mSubjectId) : null,
          chapter_id: mChapterId ? Number(mChapterId) : null,
          topic_id: mTopicId ? Number(mTopicId) : null,
          question_text: mQuestion,
          image_path: imagePath,
          attempted_solution: mAttempted,
          correct_solution: mCorrect,
          category: mCategory,
          personal_explanation: mExplain,
        }),
      });
      if (!res.ok) throw new Error('Failed');
      mAttachments.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
      setMQuestion('');
      setMAttempted('');
      setMCorrect('');
      setMExplain('');
      setMAttachments([]);
      bumpDataVersion();
      showActionFeedback(isBn ? 'ভুলের খাতায় রেকর্ড সংরক্ষিত হয়েছে।' : 'Mistake recorded in notebook.');
    } catch (err) {
      showActionFeedback(
        (err as Error).message || (isBn ? 'ভুলের রেকর্ড সংরক্ষণ করা যায়নি।' : 'Could not save mistake record.'),
        'error'
      );
    }
  };

  const MISTAKE_CATEGORIES = [
    ['conceptual', isBn ? 'ধারণাগত ভুল (Conceptual)' : 'Conceptual Misunderstanding'],
    ['formula', isBn ? 'সূত্র নির্বাচনে ভুল (Formula)' : 'Formula Selection Error'],
    ['calculation', isBn ? 'হিসাবে ভুল (Calculation)' : 'Calculation Error'],
    ['reading', isBn ? 'প্রশ্ন পড়ায় ভুল (Reading)' : 'Reading Error'],
    ['logical', isBn ? 'যুক্তিতে ভুল (Logical)' : 'Logical Reasoning Error'],
    ['recall', isBn ? 'স্মৃতিভ্রংশ (Recall)' : 'Memory / Recall Error'],
    ['careless', isBn ? 'অসতর্কতা (Careless)' : 'Careless Mistake'],
    ['time_management', isBn ? 'সময় ব্যবস্থাপনা (Time)' : 'Time Management'],
  ];

  return (
    <div className="space-y-6 min-w-0 w-full">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4 min-w-0">
        <h1 className="text-xl sm:text-2xl font-bold">{t('navRevision')}</h1>
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 overflow-x-auto max-w-full">
          {(['inbox', 'recall', 'mistakes'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSubTab(tab)}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                subTab === tab ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {tab === 'inbox' ? t('tabRevisionInbox') : tab === 'recall' ? t('tabActiveRecall') : t('tabMistakes')}
            </button>
          ))}
        </div>
      </div>

      {aiError && (
        <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
          {aiError}
        </div>
      )}

      {/* TAB 1: REVISION INBOX */}
      {subTab === 'inbox' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {(['due', 'overdue', 'upcoming', 'completed'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setInboxFilter(f)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium cursor-pointer ${
                    inboxFilter === f ? 'bg-teal-600 text-white' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {f === 'due' ? t('dueToday') : f === 'overdue' ? t('overdue') : f === 'upcoming' ? t('upcoming') : t('completed')}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowSchedForm((v) => !v)}
              className="min-h-[40px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>{isBn ? 'তারিখসহ রিভিশন যোগ করুন' : 'Schedule Topic & Date'}</span>
            </button>
          </div>

          {showSchedForm && (
            <form
              onSubmit={handleScheduleRevision}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  {isBn ? 'নতুন রিভিশন বিষয় ও তারিখ নির্ধারণ করুন' : 'Schedule Revision Topic & Date'}
                </h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    [0, isBn ? 'আজ' : 'Today'],
                    [3, isBn ? '+৩ দিন' : '+3d'],
                    [7, isBn ? '+৭ দিন' : '+7d'],
                    [14, isBn ? '+১৪ দিন' : '+14d'],
                    [30, isBn ? '+৩০ দিন' : '+30d'],
                  ].map(([days, label]) => (
                    <button
                      key={String(days)}
                      type="button"
                      onClick={() => setSchedDate(addOffsetDays(Number(days)))}
                      className={`min-h-[30px] px-2.5 rounded-lg border text-xs font-medium cursor-pointer ${
                        schedDate === addOffsetDays(Number(days))
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {allTopics.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {isBn
                    ? 'প্রথমে অ্যাকাডেমিক্স (সিলেবাস) থেকে অন্তত একটি বিষয় ও টপিক যোগ করুন।'
                    : 'Add at least one subject and topic in Academics first.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 min-w-0">
                  <select
                    value={schedSubjectId}
                    onChange={(e) => {
                      setSchedSubjectId(e.target.value);
                      setSchedTopicId('');
                    }}
                    className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                  >
                    <option value="">{isBn ? 'সব বিষয় (ফিল্টার)' : 'All Subjects (Filter)'}</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>

                  <select
                    required
                    value={schedTopicId}
                    onChange={(e) => setSchedTopicId(e.target.value)}
                    className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                  >
                    <option value="">{isBn ? 'টপিক নির্বাচন করুন *' : 'Select Topic *'}</option>
                    {allTopics
                      .filter((tp) => !schedSubjectId || tp.subjectId === Number(schedSubjectId))
                      .map((tp) => (
                        <option key={tp.id} value={tp.id}>{tp.subjectName} — {tp.name}</option>
                      ))}
                  </select>

                  <input
                    type="date"
                    required
                    value={schedDate}
                    onChange={(e) => setSchedDate(e.target.value)}
                    className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                  />

                  <div className="flex gap-2">
                    <AssistiveInput
                      wrapperClassName="flex-1 min-w-0"
                      type="text"
                      value={schedNotes}
                      onValueChange={setSchedNotes}
                      placeholder={isBn ? 'নোট (ঐচ্ছিক)' : 'Note (optional)'}
                      className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={!schedTopicId || !schedDate}
                      className="min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t('save')}</span>
                    </button>
                  </div>
                </div>
              )}

              {schedNotice && (
                <p className="text-xs text-teal-600 dark:text-teal-400 font-medium">{schedNotice}</p>
              )}
            </form>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
            {filteredRevisions.length === 0 ? (
              <p className="text-sm text-slate-500 py-10 text-center">{t('noData')}</p>
            ) : (
              filteredRevisions.map((item) => (
                <div key={item.id} className="p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold leading-snug break-words">{item.topic_name}</h3>
                      <p className="text-xs text-slate-500 font-mono tabular-nums break-words mt-0.5">
                        {item.subject_name} · {item.chapter_name} · {item.scheduled_date} · {t('mastery')} {item.mastery_level}%
                      </p>
                      {item.notes && (
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 break-words">{item.notes}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 self-start">
                      {item.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => setEvaluatingRevId(evaluatingRevId === item.id ? null : item.id)}
                          className="min-h-[38px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{isBn ? 'রিভিশন মূল্যায়ন' : 'Complete & Rate Recall'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/revisions/${item.id}`, { method: 'DELETE' });
                          bumpDataVersion();
                          showActionFeedback(isBn ? 'রিভিশনটি মুছে ফেলা হয়েছে।' : 'Revision item deleted.', 'info');
                        }}
                        title={t('delete')}
                        className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {evaluatingRevId === item.id && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <p className="text-xs font-medium">
                        {isBn ? 'স্মরণ করার অভিজ্ঞতা কেমন ছিল? (পরবর্তী ব্যবধান নির্ধারিত হবে):' : 'How was your recall? (Adaptive next interval):'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {[
                          ['very_easy', isBn ? 'খুব সহজ (+14d)' : 'Very Easy'],
                          ['easy', isBn ? 'সহজ (+7d)' : 'Easy'],
                          ['moderate', isBn ? 'মাঝারি (+7d)' : 'Moderate'],
                          ['difficult', isBn ? 'কঠিন (+3d)' : 'Difficult'],
                          ['could_not_recall', isBn ? 'মনে আসেনি (+1d)' : 'Could Not Recall'],
                        ].map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => completeRevision(item.id, val)}
                            className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:border-teal-500 cursor-pointer"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <label className="flex flex-wrap items-center gap-2 text-xs text-slate-500 pt-1">
                        <span>{isBn ? 'ইচ্ছে করলে পরবর্তী তারিখ পরিবর্তন করুন (ঐচ্ছিক):' : 'Override next date (optional):'}</span>
                        <input
                          type="date"
                          value={overrideDate}
                          onChange={(e) => setOverrideDate(e.target.value)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                        />
                      </label>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: ACTIVE RECALL TOOLKIT */}
      {subTab === 'recall' && (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-1.5">
            {[
              ['flashcards', isBn ? 'ফ্ল্যাশকার্ড' : 'Flashcards', FlipHorizontal],
              ['topic_recall', isBn ? 'AI রিকল' : 'AI Recall', MessageSquare],
              ['brain_dump', isBn ? 'ব্রেইন ডাম্প / ব্লার্টিং' : 'Brain Dump / Blurting', Brain],
              ['teach_back', isBn ? 'টিচ-ব্যাক (ব্যাখ্যা)' : 'Teach-Back Recall', BookMarked],
              ['concept_map', isBn ? 'কনসেপ্ট ম্যাপ' : 'Concept Map', GitBranch],
            ].map(([id, label, Icon]) => {
              const IconComp = Icon as React.ComponentType<{ className?: string }>;
              return (
                <button
                  key={String(id)}
                  type="button"
                  onClick={() => setRecallMode(id as typeof recallMode)}
                  className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    recallMode === id
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                  }`}
                >
                  <IconComp className="w-3.5 h-3.5" />
                  <span>{String(label)}</span>
                </button>
              );
            })}
          </div>

          {recallMode === 'flashcards' && (() => {
            const fcFormChapters = allChapters.filter((c) => !fcSubjectId || c.subjectId === Number(fcSubjectId));
            const fcFormTopics = allTopics.filter(
              (tp) =>
                (!fcSubjectId || tp.subjectId === Number(fcSubjectId)) &&
                (!fcChapterId || tp.chapterId === Number(fcChapterId))
            );
            const fcFilterChapters = allChapters.filter((c) => !fcFilterSubjectId || c.subjectId === Number(fcFilterSubjectId));
            const fcFilterTopics = allTopics.filter(
              (tp) =>
                (!fcFilterSubjectId || fcFilterSubjectId === '__unassigned__' || tp.subjectId === Number(fcFilterSubjectId)) &&
                (!fcFilterChapterId || fcFilterChapterId === '__unassigned__' || tp.chapterId === Number(fcFilterChapterId))
            );

            const scopedByFilters = flashcards
              .filter((fc) => {
                if (fcFilterSubjectId === '__unassigned__') {
                  if (fc.subject_id) return false;
                } else if (fcFilterSubjectId && String(fc.subject_id || '') !== fcFilterSubjectId) {
                  return false;
                }
                if (fcFilterChapterId === '__unassigned__') {
                  if (fc.chapter_id) return false;
                } else if (fcFilterChapterId && String(fc.chapter_id || '') !== fcFilterChapterId) {
                  return false;
                }
                if (fcFilterTopicId === '__unassigned__') {
                  if (fc.topic_id) return false;
                } else if (fcFilterTopicId && String(fc.topic_id || '') !== fcFilterTopicId) {
                  return false;
                }
                return true;
              })
              .sort(sortByStarsDesc);

            const normalizedQuery = normalizeSearchableStudyText(fcSearchQuery);
            const queryTerms = normalizedQuery ? normalizedQuery.split(' ').filter(Boolean) : [];
            const matchMap = new Map<
              number,
              { inQuestion: boolean; inAnswer: boolean; inMeta: boolean }
            >();

            const textMatchesQuery = (rawText: string | null | undefined) => {
              if (!normalizedQuery) return false;
              const hay = normalizeSearchableStudyText(rawText);
              if (!hay) return false;
              if (hay.includes(normalizedQuery)) return true;
              return queryTerms.length > 1 && queryTerms.every((term) => hay.includes(term));
            };

            const filteredFlashcards = normalizedQuery
              ? scopedByFilters.filter((fc) => {
                  const inQ = textMatchesQuery(fc.question);
                  const inA = textMatchesQuery(fc.answer);
                  const inMeta = textMatchesQuery(
                    [fc.topic_name, fc.chapter_name, fc.subject_name].filter(Boolean).join(' ')
                  );
                  let matched = false;
                  if (fcSearchScope === 'question') {
                    matched = inQ;
                  } else if (fcSearchScope === 'answer') {
                    matched = inA;
                  } else {
                    const combined = normalizeSearchableStudyText(
                      `${fc.question}\n${fc.answer}\n${fc.topic_name || ''}`
                    );
                    matched =
                      inQ ||
                      inA ||
                      inMeta ||
                      (queryTerms.length > 1 && queryTerms.every((term) => combined.includes(term)));
                  }
                  if (matched) {
                    matchMap.set(fc.id, { inQuestion: inQ, inAnswer: inA, inMeta });
                  }
                  return matched;
                })
              : scopedByFilters;

            // Group filteredFlashcards by Subject -> Chapter (cards inside each chapter sorted highest stars first)
            const subjectColorLookup = new Map(subjects.map((s) => [s.id, s.color]));
            const fcSubjectGroupsMap = new Map<
              string,
              {
                key: string;
                subjectId: number | null;
                subjectName: string;
                subjectColor: string;
                chapters: Map<string, { key: string; chapterName: string; items: Flashcard[] }>;
              }
            >();

            for (const fc of filteredFlashcards) {
              const sKey = fc.subject_id ? String(fc.subject_id) : '__none__';
              const sName = fc.subject_name || (isBn ? 'সাধারণ / অনির্ধারিত বিষয়' : 'General / Unassigned Subject');
              const sColor = fc.subject_id ? subjectColorLookup.get(fc.subject_id) || '#0d9488' : '#64748b';
              if (!fcSubjectGroupsMap.has(sKey)) {
                fcSubjectGroupsMap.set(sKey, {
                  key: sKey,
                  subjectId: fc.subject_id,
                  subjectName: sName,
                  subjectColor: sColor,
                  chapters: new Map(),
                });
              }
              const sGroup = fcSubjectGroupsMap.get(sKey)!;
              const cKey = fc.chapter_id ? String(fc.chapter_id) : '__none__';
              const cName = fc.chapter_name || (isBn ? 'অনির্ধারিত অধ্যায়' : 'General / Unassigned Chapter');
              if (!sGroup.chapters.has(cKey)) {
                sGroup.chapters.set(cKey, { key: cKey, chapterName: cName, items: [] });
              }
              sGroup.chapters.get(cKey)!.items.push(fc);
            }

            const fcSubjectGroups = Array.from(fcSubjectGroupsMap.values());

            return (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 min-w-0">
                <div className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3 h-fit">
                  <h3 className="text-sm font-semibold">{isBn ? 'ফ্ল্যাশকার্ড তৈরি করুন' : 'Create Flashcard'}</h3>

                  <select
                    value={fcSubjectId}
                    onChange={(e) => {
                      setFcSubjectId(e.target.value);
                      setFcChapterId('');
                      setFcTopicId('');
                    }}
                    className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                  >
                    <option value="">{isBn ? 'বিষয় নির্বাচন করুন' : 'Select Subject'}</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>

                  <select
                    value={fcChapterId}
                    onChange={(e) => {
                      const cid = e.target.value;
                      setFcChapterId(cid);
                      setFcTopicId('');
                      if (cid && !fcSubjectId) {
                        const found = allChapters.find((c) => c.id === Number(cid));
                        if (found) setFcSubjectId(String(found.subjectId));
                      }
                    }}
                    className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                  >
                    <option value="">{isBn ? 'অধ্যায় নির্বাচন করুন' : 'Select Chapter'}</option>
                    {fcFormChapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {!fcSubjectId ? `${c.subjectName} — ${c.name}` : c.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={fcTopicId}
                    onChange={(e) => {
                      const tid = e.target.value;
                      setFcTopicId(tid);
                      if (tid) {
                        const found = allTopics.find((tp) => tp.id === Number(tid));
                        if (found) {
                          setFcSubjectId(String(found.subjectId));
                          setFcChapterId(String(found.chapterId));
                        }
                      }
                    }}
                    className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                  >
                    <option value="">{isBn ? 'টপিক নির্বাচন (ঐচ্ছিক)' : 'Select Topic (Optional)'}</option>
                    {fcFormTopics.map((tp) => (
                      <option key={tp.id} value={tp.id}>
                        {!fcChapterId ? `${tp.subjectName} · ${tp.chapterName} — ${tp.name}` : tp.name}
                      </option>
                    ))}
                  </select>

                  <AssistiveTextarea
                    rows={3}
                    value={fcQuestion}
                    onValueChange={setFcQuestion}
                    assistLabel={isBn ? 'ফ্ল্যাশকার্ড প্রশ্ন' : 'Flashcard Question'}
                    placeholder={isBn ? 'প্রশ্ন বা প্রম্পট... (Enter চাপলে নতুন লাইন হবে)' : 'Question or prompt... (Enter for new line)'}
                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                  <AssistiveTextarea
                    rows={3}
                    value={fcAnswer}
                    onValueChange={setFcAnswer}
                    assistLabel={isBn ? 'ফ্ল্যাশকার্ড উত্তর' : 'Flashcard Answer'}
                    placeholder={isBn ? 'উত্তর... (Enter চাপলে নতুন লাইন হবে)' : 'Answer... (Enter for new line)'}
                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />

                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      {isBn ? 'গুরুত্ব / স্টার (ঐচ্ছিক):' : 'Priority Stars:'}
                    </span>
                    <div className="flex items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setFcStars(fcStars === n ? 0 : n)}
                          aria-label={`${n} stars`}
                          className="min-h-[34px] min-w-[30px] flex items-center justify-center rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                        >
                          <Star
                            className={`w-4 h-4 transition-colors ${
                              n <= fcStars
                                ? 'text-amber-500 fill-amber-400'
                                : 'text-slate-300 dark:text-slate-600'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={async () => {
                      if (!fcQuestion.trim() || !fcAnswer.trim()) {
                        showActionFeedback(isBn ? 'প্রশ্ন এবং উত্তর দুটোই লিখুন।' : 'Enter both question and answer.', 'error');
                        return;
                      }
                      try {
                        const res = await apiFetch('/api/flashcards', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            subject_id: fcSubjectId ? Number(fcSubjectId) : null,
                            chapter_id: fcChapterId ? Number(fcChapterId) : null,
                            topic_id: fcTopicId ? Number(fcTopicId) : null,
                            question: fcQuestion,
                            answer: fcAnswer,
                            stars: fcStars,
                          }),
                        });
                        if (!res.ok) throw new Error('Failed');
                        setFcQuestion('');
                        setFcAnswer('');
                        setFcStars(0);
                        bumpDataVersion();
                        showActionFeedback(isBn ? 'ফ্ল্যাশকার্ড সংরক্ষিত হয়েছে।' : 'Flashcard saved.');
                      } catch {
                        showActionFeedback(isBn ? 'ফ্ল্যাশকার্ড সংরক্ষণ করা যায়নি।' : 'Could not save flashcard.', 'error');
                      }
                    }}
                    className="w-full min-h-[40px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium cursor-pointer"
                  >
                    {t('save')}
                  </button>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                    <p className="text-xs font-medium text-teal-600 dark:text-teal-400">
                      {isBn ? 'নোট থেকে Gemini ফ্ল্যাশকার্ড প্রস্তাব (সেভ করার আগে যাচাই)' : 'Suggest Flashcards from Notes (Review First)'}
                    </p>
                    <AssistiveTextarea
                      rows={2}
                      value={fcSourceMaterial}
                      onValueChange={setFcSourceMaterial}
                      placeholder={isBn ? 'আপনার নোট পেস্ট করুন অথবা নিচে নোটের ছবি যুক্ত করুন...' : 'Paste notes or attach note photos below...'}
                      className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                    />

                    {/* Attach Note Photos for Flashcard AI */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="min-h-[34px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:border-teal-500">
                          <ImagePlus className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                          <span>
                            {isBn
                              ? `নোটের ছবি যুক্ত করুন (${fcNoteImages.length}/৪)`
                              : `Attach Photos (${fcNoteImages.length}/4)`}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            onChange={(e) => {
                              handleAttachNoteImages(e.target.files, 'flashcard');
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>

                      {fcNoteImages.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {fcNoteImages.map((img, idx) => (
                            <div
                              key={idx}
                              className="relative w-14 h-14 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 shrink-0"
                            >
                              <img src={img.previewUrl} alt={`Note ${idx + 1}`} className="w-full h-full object-cover" />
                              <button
                                type="button"
                                onClick={() => removeAttachedNoteImage(idx, 'flashcard')}
                                aria-label="Remove note photo"
                                className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-900/80 text-white flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Desired Flashcard Count */}
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] text-slate-600 dark:text-slate-300">
                        {isBn ? 'কয়টি ফ্ল্যাশকার্ড? (ঐচ্ছিক)' : 'Card count (optional):'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={25}
                        value={fcSuggestCount}
                        onChange={(e) => setFcSuggestCount(e.target.value)}
                        placeholder={isBn ? 'স্বয়ংক্রিয়' : 'Auto'}
                        className="w-24 min-h-[34px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono tabular-nums"
                      />
                    </div>
                    <p className="text-[10px] text-slate-400">
                      {isBn
                        ? 'নোটে পর্যাপ্ত ধারণা না থাকলে AI অযথা বাড়তি কার্ড বানাবে না।'
                        : 'AI will return fewer cards if the notes contain fewer distinct concepts.'}
                    </p>

                    <button
                      type="button"
                      disabled={recallLoading || (!fcSourceMaterial.trim() && fcNoteImages.length === 0)}
                      onClick={handleSuggestFlashcards}
                      className="w-full min-h-[38px] rounded-xl border border-teal-600 text-teal-700 dark:text-teal-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{recallLoading ? t('loading') : isBn ? 'কার্ড প্রস্তাব করুন' : 'Suggest Cards'}</span>
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-2 min-w-0 space-y-4">
                  {suggestedCards.length > 0 && (() => {
                    const allSelected = suggestedCards.every((_, idx) => selectedSuggestedIdxs.has(idx));
                    const selectedCount = suggestedCards.filter((_, idx) => selectedSuggestedIdxs.has(idx)).length;
                    return (
                      <div className="rounded-2xl border border-teal-300 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/20 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold">
                            {isBn
                              ? `প্রস্তাবিত ফ্ল্যাশকার্ড (${selectedCount}/${suggestedCards.length}টি নির্বাচিত)`
                              : `Proposed Cards (${selectedCount}/${suggestedCards.length} selected)`}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (allSelected) setSelectedSuggestedIdxs(new Set());
                                else setSelectedSuggestedIdxs(new Set(suggestedCards.map((_, i) => i)));
                              }}
                              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-medium cursor-pointer"
                            >
                              {allSelected
                                ? isBn ? 'সব বাদ' : 'Clear'
                                : isBn ? 'সব সিলেক্ট' : 'Select All'}
                            </button>
                            <button
                              type="button"
                              disabled={selectedCount === 0}
                              onClick={async () => {
                                const toSave = suggestedCards.filter((_, idx) => selectedSuggestedIdxs.has(idx));
                                if (toSave.length === 0) return;
                                try {
                                  const res = await apiFetch('/api/flashcards/batch', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      cards: toSave.map((c) => ({
                                        ...c,
                                        subject_id: fcSubjectId ? Number(fcSubjectId) : null,
                                        chapter_id: fcChapterId ? Number(fcChapterId) : null,
                                        topic_id: fcTopicId ? Number(fcTopicId) : null,
                                      })),
                                    }),
                                  });
                                  if (!res.ok) throw new Error('Failed');
                                  const count = toSave.length;
                                  setSuggestedCards([]);
                                  setSelectedSuggestedIdxs(new Set());
                                  bumpDataVersion();
                                  showActionFeedback(
                                    isBn ? `নির্বাচিত ${count}টি ফ্ল্যাশকার্ড সংরক্ষিত হয়েছে।` : `Saved ${count} selected flashcard(s).`
                                  );
                                } catch {
                                  showActionFeedback(isBn ? 'ফ্ল্যাশকার্ড সংরক্ষণ ব্যর্থ হয়েছে।' : 'Failed to save selected cards.', 'error');
                                }
                              }}
                              className="px-3 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                            >
                              {isBn ? `নির্বাচিত ${selectedCount}টি সেভ করুন` : `Save Selected (${selectedCount})`}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSuggestedCards([]);
                                setSelectedSuggestedIdxs(new Set());
                              }}
                              aria-label={t('cancel')}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        <div className="space-y-2">
                          {suggestedCards.map((sc, i) => {
                            const checked = selectedSuggestedIdxs.has(i);
                            return (
                              <label
                                key={i}
                                className={`flex items-start gap-2.5 text-xs p-2.5 rounded-xl border cursor-pointer transition-colors ${
                                  checked
                                    ? 'bg-white dark:bg-slate-900 border-teal-400 dark:border-teal-700'
                                    : 'bg-slate-50/70 dark:bg-slate-950/40 border-slate-200 dark:border-slate-800 opacity-65'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    setSelectedSuggestedIdxs((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(i)) next.delete(i);
                                      else next.add(i);
                                      return next;
                                    });
                                  }}
                                  className="mt-0.5 w-4 h-4 accent-teal-600 shrink-0"
                                />
                                <div className="min-w-0 flex-1 space-y-1">
                                  <p className="font-semibold">
                                    Q: <FormattedStudyText text={sc.question} />
                                  </p>
                                  <p className="text-slate-600 dark:text-slate-300">
                                    A: <FormattedStudyText text={sc.answer} />
                                  </p>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Subject & Chapter Filter Bar + Quick Revision + Detailed Search */}
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 min-w-0">
                    <div className="space-y-2.5 sm:space-y-0 sm:flex sm:flex-wrap sm:items-center sm:justify-between gap-2.5 min-w-0">
                      <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto sm:flex-1 min-w-0">
                        <select
                          value={fcFilterSubjectId}
                          onChange={(e) => {
                            setFcFilterSubjectId(e.target.value);
                            setFcFilterChapterId('');
                            setFcFilterTopicId('');
                          }}
                          className="w-full sm:w-auto sm:max-w-[180px] min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                        >
                          <option value="">{isBn ? 'সব বিষয়' : 'All Subjects'}</option>
                          {subjects.map((s) => (
                            <option key={s.id} value={String(s.id)}>{s.name}</option>
                          ))}
                          {flashcards.some((f) => !f.subject_id) && (
                            <option value="__unassigned__">{isBn ? 'সাধারণ / অনির্ধারিত' : 'General / Unassigned'}</option>
                          )}
                        </select>

                        <select
                          value={fcFilterChapterId}
                          onChange={(e) => {
                            setFcFilterChapterId(e.target.value);
                            setFcFilterTopicId('');
                          }}
                          className="w-full sm:w-auto sm:max-w-[190px] min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                        >
                          <option value="">{isBn ? 'সব অধ্যায়' : 'All Chapters'}</option>
                          {fcFilterChapters.map((c) => (
                            <option key={c.id} value={String(c.id)}>
                              {!fcFilterSubjectId ? `${c.subjectName} — ${c.name}` : c.name}
                            </option>
                          ))}
                          {flashcards.some((f) => !f.chapter_id) && (
                            <option value="__unassigned__">{isBn ? 'অনির্ধারিত অধ্যায়' : 'Unassigned Chapter'}</option>
                          )}
                        </select>

                        <select
                          value={fcFilterTopicId}
                          onChange={(e) => setFcFilterTopicId(e.target.value)}
                          className="w-full sm:w-auto sm:max-w-[190px] min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                        >
                          <option value="">{isBn ? 'সব টপিক (ঐচ্ছিক)' : 'All Topics (Optional)'}</option>
                          {fcFilterTopics.map((tp) => (
                            <option key={tp.id} value={String(tp.id)}>
                              {!fcFilterChapterId ? `${tp.chapterName} — ${tp.name}` : tp.name}
                            </option>
                          ))}
                          {flashcards.some((f) => !f.topic_id) && (
                            <option value="__unassigned__">{isBn ? 'অনির্ধারিত টপিক' : 'Unassigned Topic'}</option>
                          )}
                        </select>
                      </div>

                      <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5 shrink-0">
                        {(fcFilterSubjectId || fcFilterChapterId || fcFilterTopicId) && (
                          <button
                            type="button"
                            onClick={() => {
                              setFcFilterSubjectId('');
                              setFcFilterChapterId('');
                              setFcFilterTopicId('');
                            }}
                            className="text-xs text-teal-600 dark:text-teal-400 hover:underline cursor-pointer px-1"
                          >
                            {isBn ? 'ফিল্টার রিসেট' : 'Reset'}
                          </button>
                        )}
                        <span className="text-xs font-mono tabular-nums text-slate-500">
                          {normalizedQuery
                            ? `${filteredFlashcards.length}/${scopedByFilters.length} ${isBn ? 'টি কার্ড' : 'cards'}`
                            : `${filteredFlashcards.length} ${isBn ? 'টি কার্ড' : 'cards'}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setFcShareFilteredSnapshot(filteredFlashcards);
                            setFcShareOpen(true);
                          }}
                          className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                          <span>{isBn ? 'শেয়ার / ইমপোর্ট' : 'Share / Import'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={flashcards.length === 0}
                          onClick={openQuickRevisionModal}
                          className="min-h-[42px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Zap className="w-3.5 h-3.5" />
                          <span>{isBn ? 'কুইক রিভিশন' : 'Quick Revision'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Detailed Flashcard Search Bar (searches strictly inside active filters above) */}
                    <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
                        <div className="relative flex-1 min-w-0">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={fcSearchQuery}
                            onChange={(e) => setFcSearchQuery(e.target.value)}
                            placeholder={
                              isBn
                                ? 'প্রশ্ন বা উত্তরের যেকোনো অংশ দিয়ে ফ্ল্যাশকার্ড খুঁজুন...'
                                : 'Search flashcards by any word in question or answer...'
                            }
                            aria-label={isBn ? 'ফ্ল্যাশকার্ড সার্চ' : 'Search flashcards'}
                            className="w-full min-h-[42px] pl-9 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                          />
                          {fcSearchQuery && (
                            <button
                              type="button"
                              onClick={() => setFcSearchQuery('')}
                              aria-label={isBn ? 'সার্চ মুছুন' : 'Clear search'}
                              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0 overflow-x-auto">
                          {(
                            [
                              ['all', isBn ? 'প্রশ্ন ও উত্তর' : 'Q & A'],
                              ['question', isBn ? 'শুধু প্রশ্ন' : 'Question'],
                              ['answer', isBn ? 'শুধু উত্তর' : 'Answer'],
                            ] as const
                          ).map(([scopeVal, label]) => (
                            <button
                              key={scopeVal}
                              type="button"
                              onClick={() => setFcSearchScope(scopeVal)}
                              className={`min-h-[36px] px-2.5 rounded-lg border text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                                fcSearchScope === scopeVal
                                  ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300'
                                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {normalizedQuery && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>
                            {isBn
                              ? `${
                                  fcFilterSubjectId || fcFilterChapterId || fcFilterTopicId
                                    ? 'নির্বাচিত ফিল্টারের মধ্যে '
                                    : ''
                                }${filteredFlashcards.length}টি ফ্ল্যাশকার্ডে "${fcSearchQuery.trim()}" পাওয়া গেছে`
                              : `Found ${filteredFlashcards.length} card(s) matching "${fcSearchQuery.trim()}"${
                                  fcFilterSubjectId || fcFilterChapterId || fcFilterTopicId
                                    ? ' inside active filters'
                                    : ''
                                }`}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Grouped by Subject -> Chapter (higher-starred cards always appear first) */}
                  {fcSubjectGroups.length === 0 ? (
                    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-2.5">
                      <p className="text-sm text-slate-500">
                        {normalizedQuery
                          ? isBn
                            ? `বর্তমান ফিল্টারের মধ্যে "${fcSearchQuery.trim()}" এর সাথে মিল পাওয়া কোনো ফ্ল্যাশকার্ড নেই।`
                            : `No flashcards matched "${fcSearchQuery.trim()}" within the current filters.`
                          : t('noData')}
                      </p>
                      {normalizedQuery && (
                        <div className="flex flex-wrap justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => setFcSearchQuery('')}
                            className="min-h-[34px] px-3 rounded-lg border border-teal-600 text-teal-700 dark:text-teal-300 text-xs font-medium cursor-pointer"
                          >
                            {isBn ? 'সার্চ মুছুন' : 'Clear Search'}
                          </button>
                          {(fcFilterSubjectId || fcFilterChapterId || fcFilterTopicId) && (
                            <button
                              type="button"
                              onClick={() => {
                                setFcFilterSubjectId('');
                                setFcFilterChapterId('');
                                setFcFilterTopicId('');
                              }}
                              className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                            >
                              {isBn ? 'সব ফিল্টার সরিয়ে খুঁজুন' : 'Search Across All Filters'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-4 min-w-0">
                      {fcSubjectGroups.map((sGroup) => {
                        const chapterGroups = Array.from(sGroup.chapters.values());
                        const totalInSubject = chapterGroups.reduce((acc, c) => acc + c.items.length, 0);
                        return (
                          <div
                            key={sGroup.key}
                            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4 min-w-0 overflow-hidden"
                          >
                            <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5 min-w-0">
                              <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0 mt-1.5 sm:mt-0"
                                  style={{ backgroundColor: sGroup.subjectColor }}
                                />
                                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
                                  {sGroup.subjectName}
                                </h3>
                              </div>
                              <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0 whitespace-nowrap">
                                {chapterGroups.length} {isBn ? 'অধ্যায়' : 'ch'} · {totalInSubject} {isBn ? 'কার্ড' : 'cards'}
                              </span>
                            </div>

                            <div className="space-y-4 min-w-0">
                              {chapterGroups.map((cGroup) => {
                                const sortedItems = [...cGroup.items].sort(sortByStarsDesc);
                                return (
                                  <div key={cGroup.key} className="space-y-2.5 min-w-0">
                                    <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 min-w-0">
                                      <span className="font-semibold leading-snug break-words flex-1 min-w-0">{cGroup.chapterName}</span>
                                      <span className="font-mono tabular-nums text-slate-400 shrink-0 whitespace-nowrap">
                                        {sortedItems.length} {isBn ? 'টি' : 'cards'}
                                      </span>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
                                      {sortedItems.map((fc) => {
                                        const flipped = !!flippedCard[fc.id];
                                        const cardStars = Number(fc.stars ?? 0);
                                        const matchInfo = matchMap.get(fc.id);
                                        return (
                                          <div
                                            key={fc.id}
                                            className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 min-w-0 break-words ${
                                              cardStars > 0
                                                ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/30 dark:bg-amber-950/10'
                                                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60'
                                            }`}
                                          >
                                            <div
                                              onClick={async () => {
                                                setFlippedCard((p) => ({ ...p, [fc.id]: !flipped }));
                                                if (!flipped) {
                                                  await apiFetch(`/api/flashcards/${fc.id}/review`, { method: 'PUT' });
                                                }
                                              }}
                                              className="cursor-pointer min-h-[78px] min-w-0 space-y-1.5"
                                            >
                                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                                <span className="text-[11px] font-mono text-slate-400 leading-snug break-words">
                                                  {flipped ? (isBn ? 'উত্তর' : 'ANSWER') : (isBn ? 'প্রশ্ন (ট্যাপ করুন)' : 'QUESTION (TAP TO FLIP)')}
                                                  {fc.topic_name && ` · ${fc.topic_name}`}
                                                </span>
                                                {matchInfo && (
                                                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200">
                                                    {matchInfo.inQuestion && matchInfo.inAnswer
                                                      ? isBn ? 'প্রশ্ন + উত্তর' : 'Q + A'
                                                      : matchInfo.inAnswer
                                                      ? isBn ? 'উত্তরে মিল' : 'In Answer'
                                                      : matchInfo.inQuestion
                                                      ? isBn ? 'প্রশ্নে মিল' : 'In Question'
                                                      : isBn ? 'টপিকে মিল' : 'In Topic'}
                                                  </span>
                                                )}
                                              </div>
                                              <p className="text-sm font-medium leading-relaxed break-words">
                                                <FormattedStudyText
                                                  text={flipped ? fc.answer : fc.question}
                                                  highlightQuery={fcSearchQuery}
                                                />
                                              </p>
                                              {!flipped && matchInfo?.inAnswer && (
                                                <div className="mt-1.5 pt-1.5 border-t border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 leading-relaxed break-words">
                                                  <span className="text-[10px] font-semibold text-teal-700 dark:text-teal-300 mr-1">
                                                    {isBn ? 'উত্তর:' : 'Answer:'}
                                                  </span>
                                                  <FormattedStudyText text={fc.answer} highlightQuery={fcSearchQuery} />
                                                </div>
                                              )}
                                            </div>
                                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 border-t border-slate-200/70 dark:border-slate-800 pt-2">
                                              <div className="flex items-center gap-0.5">
                                                {[1, 2, 3, 4, 5].map((n) => (
                                                  <button
                                                    key={n}
                                                    type="button"
                                                    onClick={() => updateFlashcardStars(fc.id, cardStars === n ? 0 : n)}
                                                    aria-label={`${n} stars`}
                                                    className="min-h-[34px] min-w-[26px] flex items-center justify-center rounded-md hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                                                  >
                                                    <Star
                                                      className={`w-3.5 h-3.5 transition-colors ${
                                                        n <= cardStars
                                                          ? 'text-amber-500 fill-amber-400'
                                                          : 'text-slate-300 dark:text-slate-600'
                                                      }`}
                                                    />
                                                  </button>
                                                ))}
                                              </div>
                                              <div className="flex items-center gap-1 shrink-0 ml-auto">
                                                <span className="font-mono tabular-nums">Reviewed {fc.review_count}x</span>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setEditingCard({
                                                      id: fc.id,
                                                      subject_id: fc.subject_id ? String(fc.subject_id) : '',
                                                      chapter_id: fc.chapter_id ? String(fc.chapter_id) : '',
                                                      topic_id: fc.topic_id ? String(fc.topic_id) : '',
                                                      question: fc.question,
                                                      answer: fc.answer,
                                                      difficulty: fc.difficulty || 'medium',
                                                      stars: Number(fc.stars ?? 0),
                                                    })
                                                  }
                                                  aria-label={t('edit')}
                                                  title={isBn ? 'এডিট করুন' : 'Edit'}
                                                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 cursor-pointer"
                                                >
                                                  <Pencil className="w-3.5 h-3.5" />
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={async () => {
                                                    await apiFetch(`/api/flashcards/${fc.id}`, { method: 'DELETE' });
                                                    bumpDataVersion();
                                                    showActionFeedback(isBn ? 'ফ্ল্যাশকার্ড মুছে ফেলা হয়েছে।' : 'Flashcard deleted.', 'info');
                                                  }}
                                                  aria-label={t('delete')}
                                                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                                                >
                                                  <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                              </div>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {recallMode === 'topic_recall' && (() => {
            const rChapters = allChapters.filter((c) => !recallSubjectId || c.subjectId === Number(recallSubjectId));
            const rTopics = allTopics.filter((tp) => tp.chapterId === Number(recallChapterId));
            return (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 max-w-3xl min-w-0">
                <h3 className="text-base font-semibold">
                  {isBn ? 'AI রিকল (একবারে একটি প্রশ্ন)' : 'AI Recall (One Question at a Time)'}
                </h3>

                {/* Subject (filter) -> Chapter (primary) -> Topic (optional) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
                  <select
                    value={recallSubjectId}
                    onChange={(e) => {
                      setRecallSubjectId(e.target.value);
                      setRecallChapterId('');
                      setRecallTopicId('');
                    }}
                    className="w-full min-w-0 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm truncate"
                  >
                    <option value="">{isBn ? 'সব বিষয় (ফিল্টার)' : 'All Subjects (Filter)'}</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={String(s.id)}>{s.name}</option>
                    ))}
                  </select>

                  <select
                    value={recallChapterId}
                    onChange={(e) => {
                      const cid = e.target.value;
                      setRecallChapterId(cid);
                      setRecallTopicId('');
                      if (cid && !recallSubjectId) {
                        const found = allChapters.find((c) => c.id === Number(cid));
                        if (found) setRecallSubjectId(String(found.subjectId));
                      }
                    }}
                    className="w-full min-w-0 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm truncate"
                  >
                    <option value="">{isBn ? 'অধ্যায় নির্বাচন করুন *' : 'Select Chapter *'}</option>
                    {rChapters.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {!recallSubjectId ? `${c.subjectName} — ${c.name}` : c.name}
                      </option>
                    ))}
                  </select>

                  {rTopics.length > 0 && (
                    <select
                      value={recallTopicId}
                      onChange={(e) => setRecallTopicId(e.target.value)}
                      className="sm:col-span-2 w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                    >
                      <option value="">{isBn ? 'সম্পূর্ণ অধ্যায় (টপিক ঐচ্ছিক)' : 'Whole Chapter (Topic Optional)'}</option>
                      {rTopics.map((tp) => (
                        <option key={tp.id} value={String(tp.id)}>{tp.name}</option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Question Type Selector */}
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {isBn ? 'প্রশ্নের ধরন নির্বাচন করুন:' : 'Question Format:'}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {[
                      {
                        id: 'mcq_no_option' as const,
                        label: isBn ? 'MCQ (Without Option; উত্তর ইনপুট দিবো)' : 'MCQ (No Options; Type Answer)',
                      },
                      {
                        id: 'short_question' as const,
                        label: isBn ? 'Short Question' : 'Short Question',
                      },
                      {
                        id: 'mcq_with_option' as const,
                        label: isBn ? 'MCQ (With Option)' : 'MCQ (With Option)',
                      },
                    ].map((qt) => (
                      <button
                        key={qt.id}
                        type="button"
                        onClick={() => {
                          setRecallQuestionType(qt.id);
                          setRecallCurQ('');
                          setRecallOptions([]);
                          setRecallSelectedOptIdx(null);
                          setRecallUserAns('');
                          setRecallFeedback(null);
                        }}
                        className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-medium text-left transition-colors cursor-pointer ${
                          recallQuestionType === qt.id
                            ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {qt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <AssistiveTextarea
                    rows={2}
                    value={recallNotes}
                    onValueChange={setRecallNotes}
                    placeholder={isBn ? 'ঐচ্ছিক: আপনার নোট/মূল পয়েন্ট দিন...' : 'Optional: supply notes for grounded questioning...'}
                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                  <div className="space-y-2">
                    <label className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-2 text-xs cursor-pointer">
                      <span className="flex items-center gap-2 min-w-0 text-slate-700 dark:text-slate-200">
                        <ImagePlus className="w-4 h-4 text-teal-600 shrink-0" />
                        <span className="truncate">
                          {isBn
                            ? 'নোটের ছবি যোগ করুন (ঐচ্ছিক · সরাসরি AI পড়বে)'
                            : 'Attach Note Photos (Optional · read by Gemini)'}
                        </span>
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                        {recallNoteImages.length}/4
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          void handleAttachNoteImages(e.target.files, 'recall');
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {recallNoteImages.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {recallNoteImages.map((img, idx) => (
                          <div
                            key={img.previewUrl}
                            className="relative rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden"
                          >
                            <img
                              src={img.previewUrl}
                              alt={`Note ${idx + 1}`}
                              className="w-full h-24 object-cover"
                            />
                            <button
                              type="button"
                              onClick={() => removeAttachedNoteImage(idx, 'recall')}
                              aria-label={isBn ? 'ছবি সরান' : 'Remove photo'}
                              className="absolute top-1 right-1 min-h-[28px] min-w-[28px] rounded-full bg-slate-900/75 text-white flex items-center justify-center cursor-pointer hover:bg-rose-600"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                {!recallCurQ ? (
                  <button
                    type="button"
                    disabled={!recallChapterId || recallLoading}
                    onClick={() => handleTopicRecall(false)}
                    className="min-h-[44px] px-5 rounded-xl bg-teal-600 text-white text-sm font-medium cursor-pointer disabled:opacity-50"
                  >
                    {recallLoading ? t('loading') : isBn ? 'প্রথম প্রশ্ন জিজ্ঞাসা করুন' : 'Ask First Recall Question'}
                  </button>
                ) : (
                  <div className="space-y-3 pt-2">
                    {recallFeedback?.evaluation && (
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 text-xs space-y-1.5 border border-slate-200/80 dark:border-slate-800">
                        <p><strong>{isBn ? 'মূল্যায়ন:' : 'Evaluation:'}</strong> {recallFeedback.evaluation}</p>
                        {recallFeedback.correction && (
                          <p className="text-teal-700 dark:text-teal-300">
                            <strong>{isBn ? 'সংশোধন:' : 'Correction:'}</strong> {recallFeedback.correction}
                          </p>
                        )}
                      </div>
                    )}
                    <div className="p-4 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/20">
                      <p className="text-xs font-semibold text-teal-600 dark:text-teal-400">
                        {isBn ? 'বর্তমান প্রশ্ন' : 'Current Question'}
                      </p>
                      <p className="text-sm font-medium mt-1 leading-relaxed">{recallCurQ}</p>
                    </div>

                    {recallQuestionType === 'mcq_with_option' && recallOptions.length > 0 ? (
                      <div className="space-y-2">
                        {recallOptions.map((opt, idx) => {
                          const letter = ['A', 'B', 'C', 'D'][idx] || String(idx + 1);
                          const selected = recallSelectedOptIdx === idx;
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => {
                                setRecallSelectedOptIdx(idx);
                                setRecallUserAns(`${letter}. ${opt}`);
                              }}
                              className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border text-left text-sm flex items-start gap-2.5 transition-colors cursor-pointer ${
                                selected
                                  ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/50 text-teal-900 dark:text-teal-100 font-medium'
                                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 hover:border-teal-400'
                              }`}
                            >
                              <span
                                className={`w-6 h-6 rounded-lg text-xs font-mono font-bold flex items-center justify-center shrink-0 ${
                                  selected
                                    ? 'bg-teal-600 text-white'
                                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {letter}
                              </span>
                              <span className="flex-1 break-words leading-snug">{opt}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : recallQuestionType === 'mcq_no_option' ? (
                      <AssistiveInput
                        type="text"
                        value={recallUserAns}
                        onValueChange={setRecallUserAns}
                        placeholder={isBn ? 'অপশন ছাড়াই সংক্ষিপ্ত উত্তর লিখুন...' : 'Type your concise answer without options...'}
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                      />
                    ) : (
                      <AssistiveTextarea
                        rows={3}
                        value={recallUserAns}
                        onValueChange={setRecallUserAns}
                        placeholder={isBn ? 'আপনার উত্তর লিখুন...' : 'Type your recalled answer...'}
                        className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                      />
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={
                          recallLoading ||
                          (recallQuestionType === 'mcq_with_option' && recallOptions.length > 0
                            ? recallSelectedOptIdx === null
                            : !recallUserAns.trim())
                        }
                        onClick={() => handleTopicRecall(true)}
                        className="min-h-[44px] px-5 rounded-xl bg-teal-600 text-white text-sm font-medium cursor-pointer disabled:opacity-50"
                      >
                        {recallLoading ? t('loading') : isBn ? 'উত্তর যাচাই ও পরবর্তী প্রশ্ন' : 'Evaluate & Next Question'}
                      </button>
                      <button
                        type="button"
                        disabled={recallLoading || !recallChapterId}
                        onClick={() => {
                          setRecallSelectedOptIdx(null);
                          setRecallUserAns('');
                          void handleTopicRecall(false);
                        }}
                        className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        {isBn ? 'নতুন প্রশ্ন আনুন' : 'New Question'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {(recallMode === 'brain_dump' || recallMode === 'teach_back') && (() => {
            const dChapters = allChapters.filter((c) => !recallSubjectId || c.subjectId === Number(recallSubjectId));
            const dTopics = allTopics.filter((tp) => tp.chapterId === Number(recallChapterId));
            return (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 max-w-3xl min-w-0">
                <h3 className="text-base font-semibold">
                  {recallMode === 'brain_dump'
                    ? (isBn ? 'ব্রেইন ডাম্প / ব্লার্টিং ক্যানভাস' : 'Brain Dump / Blurting Canvas')
                    : (isBn ? 'টিচ-ব্যাক — সহজ ভাষায় ব্যাখ্যা করুন' : 'Teach-Back — Explain Clearly')}
                </h3>

                {/* Subject (filter) -> Chapter (primary) -> Topic (optional) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
                  <select
                    value={recallSubjectId}
                    onChange={(e) => {
                      setRecallSubjectId(e.target.value);
                      setRecallChapterId('');
                      setRecallTopicId('');
                    }}
                    className="w-full min-w-0 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm truncate"
                  >
                    <option value="">{isBn ? 'সব বিষয় (ফিল্টার)' : 'All Subjects (Filter)'}</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={String(s.id)}>{s.name}</option>
                    ))}
                  </select>

                  <select
                    value={recallChapterId}
                    onChange={(e) => {
                      const cid = e.target.value;
                      setRecallChapterId(cid);
                      setRecallTopicId('');
                      if (cid && !recallSubjectId) {
                        const found = allChapters.find((c) => c.id === Number(cid));
                        if (found) setRecallSubjectId(String(found.subjectId));
                      }
                    }}
                    className="w-full min-w-0 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm truncate"
                  >
                    <option value="">{isBn ? 'অধ্যায় নির্বাচন করুন *' : 'Select Chapter *'}</option>
                    {dChapters.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {!recallSubjectId ? `${c.subjectName} — ${c.name}` : c.name}
                      </option>
                    ))}
                  </select>

                  {dTopics.length > 0 && (
                    <select
                      value={recallTopicId}
                      onChange={(e) => setRecallTopicId(e.target.value)}
                      className="sm:col-span-2 w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                    >
                      <option value="">{isBn ? 'সম্পূর্ণ অধ্যায় (টপিক ঐচ্ছিক)' : 'Whole Chapter (Topic Optional)'}</option>
                      {dTopics.map((tp) => (
                        <option key={tp.id} value={String(tp.id)}>{tp.name}</option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="space-y-2.5">
                  <AssistiveTextarea
                    rows={3}
                    value={dumpReference}
                    onValueChange={setDumpReference}
                    placeholder={isBn ? 'তুলনার জন্য আপনার মূল নোট পেস্ট করুন (ঐচ্ছিক)...' : 'Reference notes to compare against (optional)...'}
                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                  <div className="space-y-2">
                    <label className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-2 text-xs cursor-pointer">
                      <span className="flex items-center gap-2 min-w-0 text-slate-700 dark:text-slate-200">
                        <ImagePlus className="w-4 h-4 text-teal-600 shrink-0" />
                        <span className="truncate">
                          {isBn
                            ? 'তুলনার জন্য নোটের ছবি যোগ করুন (ঐচ্ছিক · সরাসরি AI পড়বে)'
                            : 'Attach Reference Note Photos (Optional · read by Gemini)'}
                        </span>
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                        {dumpNoteImages.length}/4
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          void handleAttachNoteImages(e.target.files, 'dump');
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {dumpNoteImages.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {dumpNoteImages.map((img, idx) => (
                          <div
                            key={img.previewUrl}
                            className="relative rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden"
                          >
                            <img
                              src={img.previewUrl}
                              alt={`Reference note ${idx + 1}`}
                              className="w-full h-24 object-cover"
                            />
                            <button
                              type="button"
                              onClick={() => removeAttachedNoteImage(idx, 'dump')}
                              aria-label={isBn ? 'ছবি সরান' : 'Remove photo'}
                              className="absolute top-1 right-1 min-h-[28px] min-w-[28px] rounded-full bg-slate-900/75 text-white flex items-center justify-center cursor-pointer hover:bg-rose-600"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <AssistiveTextarea
                  rows={5}
                  value={dumpText}
                  onValueChange={setDumpText}
                  placeholder={
                    recallMode === 'brain_dump'
                      ? (isBn ? 'বই না দেখে যা মনে আছে সব এখানে লিখুন...' : 'Write everything you remember from memory...')
                      : (isBn ? 'এমনভাবে ব্যাখ্যা করুন যেন একজন বন্ধুকে বোঝাচ্ছেন...' : 'Explain the chapter as if teaching someone...')
                  }
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
                <button
                  type="button"
                  disabled={recallLoading || !dumpText.trim()}
                  onClick={() => handleEvaluateDumpOrTeach(recallMode)}
                  className="min-h-[44px] px-5 rounded-xl bg-teal-600 text-white text-sm font-medium cursor-pointer disabled:opacity-50"
                >
                  {recallLoading ? t('loading') : isBn ? 'Gemini দিয়ে বিশ্লেষণ করুন' : 'Analyze Recall with Gemini'}
                </button>

                {dumpEval && (
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 space-y-2 text-xs">
                    <p className="font-semibold text-sm">{dumpEval.summaryFeedback}</p>
                    <p className="text-emerald-600"><strong>{isBn ? 'সঠিক মনে এসেছে:' : 'Correctly Recalled:'}</strong> {dumpEval.correctlyRecalled.join(' · ')}</p>
                    <p className="text-amber-600"><strong>{isBn ? 'বাদ পড়েছে:' : 'Missing Concepts:'}</strong> {dumpEval.missingConcepts.join(' · ')}</p>
                    {dumpEval.incorrectStatements.length > 0 && (
                      <p className="text-rose-600"><strong>{isBn ? 'ভুল বক্তব্য:' : 'Incorrect:'}</strong> {dumpEval.incorrectStatements.join(' · ')}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {recallMode === 'concept_map' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 max-w-3xl">
              <h3 className="text-base font-semibold">{isBn ? 'হালকা কনসেপ্ট ম্যাপ নির্মাতা' : 'Lightweight Concept Map'}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <AssistiveInput value={cmNodeA} onValueChange={setCmNodeA} placeholder="Concept A" className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
                <AssistiveInput value={cmRelation} onValueChange={setCmRelation} placeholder="relation" className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
                <AssistiveInput value={cmNodeB} onValueChange={setCmNodeB} placeholder="Concept B" className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
                <button
                  type="button"
                  onClick={async () => {
                    if (!cmNodeA.trim() || !cmNodeB.trim()) return;
                    const next = [...cmLinks, { from: cmNodeA.trim(), rel: cmRelation.trim(), to: cmNodeB.trim() }];
                    setCmLinks(next);
                    setCmNodeA('');
                    setCmNodeB('');
                    await apiFetch('/api/recall/sessions', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ mode: 'concept_map', user_response: JSON.stringify(next) }),
                    });
                    showActionFeedback(isBn ? 'কনসেপ্ট ম্যাপ লিংক সংরক্ষিত হয়েছে।' : 'Concept map link saved.');
                  }}
                  className="min-h-[40px] rounded-xl bg-teal-600 text-white text-xs font-medium cursor-pointer"
                >
                  {t('add')}
                </button>
              </div>
              <div className="space-y-2">
                {cmLinks.map((lk, idx) => (
                  <div key={idx} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 text-xs">
                    <span><strong>{lk.from}</strong> → <em>{lk.rel}</em> → <strong>{lk.to}</strong></span>
                    <button type="button" onClick={() => setCmLinks(cmLinks.filter((_, i) => i !== idx))} className="text-slate-400 hover:text-rose-600 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MISTAKE INTELLIGENCE NOTEBOOK */}
      {subTab === 'mistakes' && (() => {
        const mFormChapters = allChapters.filter((c) => !mSubjectId || c.subjectId === Number(mSubjectId));
        const mFormTopics = allTopics.filter(
          (tp) =>
            (!mSubjectId || tp.subjectId === Number(mSubjectId)) &&
            (!mChapterId || tp.chapterId === Number(mChapterId))
        );
        const mFilterChapters = allChapters.filter((c) => !mFilterSubjectId || c.subjectId === Number(mFilterSubjectId));

        const filteredMistakes = mistakes.filter((m) => {
          if (mFilterSubjectId === '__unassigned__') return !m.subject_id;
          if (mFilterSubjectId && String(m.subject_id || '') !== mFilterSubjectId) return false;
          if (mFilterChapterId === '__unassigned__') return !m.chapter_id;
          if (mFilterChapterId && String(m.chapter_id || '') !== mFilterChapterId) return false;
          return true;
        });

        const subjectColorLookup = new Map(subjects.map((s) => [s.id, s.color]));
        const mSubjectGroupsMap = new Map<
          string,
          {
            key: string;
            subjectName: string;
            subjectColor: string;
            chapters: Map<string, { key: string; chapterName: string; items: MistakeRecord[] }>;
          }
        >();

        for (const m of filteredMistakes) {
          const sKey = m.subject_id ? String(m.subject_id) : '__none__';
          const sName = m.subject_name || (isBn ? 'সাধারণ / অনির্ধারিত বিষয়' : 'General / Unassigned Subject');
          const sColor = m.subject_id ? subjectColorLookup.get(m.subject_id) || '#e11d48' : '#64748b';
          if (!mSubjectGroupsMap.has(sKey)) {
            mSubjectGroupsMap.set(sKey, {
              key: sKey,
              subjectName: sName,
              subjectColor: sColor,
              chapters: new Map(),
            });
          }
          const sGroup = mSubjectGroupsMap.get(sKey)!;
          const cKey = m.chapter_id ? String(m.chapter_id) : '__none__';
          const cName = m.chapter_name || (isBn ? 'অনির্ধারিত অধ্যায়' : 'General / Unassigned Chapter');
          if (!sGroup.chapters.has(cKey)) {
            sGroup.chapters.set(cKey, { key: cKey, chapterName: cName, items: [] });
          }
          sGroup.chapters.get(cKey)!.items.push(m);
        }

        const mSubjectGroups = Array.from(mSubjectGroupsMap.values());

        return (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 min-w-0">
            <form onSubmit={addMistake} className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3 h-fit">
              <h2 className="text-base font-semibold flex items-center gap-2">
                <AlertOctagon className="w-4 h-4 text-rose-500 shrink-0" />
                <span>{isBn ? 'ভুল নথিভুক্ত করুন' : 'Log Mistake Record'}</span>
              </h2>
              <select
                value={mSubjectId}
                onChange={(e) => {
                  setMSubjectId(e.target.value);
                  setMChapterId('');
                  setMTopicId('');
                }}
                className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
              >
                <option value="">{isBn ? 'বিষয় নির্বাচন করুন' : 'Select Subject'}</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <select
                value={mChapterId}
                onChange={(e) => {
                  const cid = e.target.value;
                  setMChapterId(cid);
                  setMTopicId('');
                  if (cid && !mSubjectId) {
                    const found = allChapters.find((c) => c.id === Number(cid));
                    if (found) setMSubjectId(String(found.subjectId));
                  }
                }}
                className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
              >
                <option value="">{isBn ? 'অধ্যায় নির্বাচন করুন' : 'Select Chapter'}</option>
                {mFormChapters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {!mSubjectId ? `${c.subjectName} — ${c.name}` : c.name}
                  </option>
                ))}
              </select>
              <select
                value={mTopicId}
                onChange={(e) => {
                  const tid = e.target.value;
                  setMTopicId(tid);
                  if (tid) {
                    const found = allTopics.find((tp) => tp.id === Number(tid));
                    if (found) {
                      setMSubjectId(String(found.subjectId));
                      setMChapterId(String(found.chapterId));
                    }
                  }
                }}
                className="w-full min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
              >
                <option value="">{isBn ? 'টপিক নির্বাচন (ঐচ্ছিক)' : 'Select Topic (Optional)'}</option>
                {mFormTopics.map((tp) => (
                  <option key={tp.id} value={tp.id}>
                    {!mChapterId ? `${tp.subjectName} · ${tp.chapterName} — ${tp.name}` : tp.name}
                  </option>
                ))}
              </select>
              <AssistiveTextarea
                rows={2}
                value={mQuestion}
                onValueChange={setMQuestion}
                placeholder={isBn ? 'প্রশ্ন বা সমস্যা...' : 'Question or problem statement...'}
                className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <AssistiveTextarea
                rows={2}
                value={mAttempted}
                onValueChange={setMAttempted}
                placeholder={isBn ? 'আপনি যা করেছিলেন (ভুল সমাধান)...' : 'Your attempted solution...'}
                className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <AssistiveTextarea
                rows={2}
                value={mCorrect}
                onValueChange={setMCorrect}
                placeholder={isBn ? 'সঠিক সমাধান বা রেফারেন্স...' : 'Correct solution / reference...'}
                className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <div className="flex gap-2 min-w-0">
                <select
                  value={mCategory}
                  onChange={(e) => setMCategory(e.target.value)}
                  className="flex-1 min-w-0 min-h-[42px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                >
                  {MISTAKE_CATEGORIES.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    if (!mQuestion.trim()) {
                      showActionFeedback(isBn ? 'আগে প্রশ্ন বা সমস্যা লিখুন।' : 'Enter a question first.', 'error');
                      return;
                    }
                    try {
                      const res = await apiFetch('/api/ai/suggest-mistake-category', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ questionText: mQuestion, attempted: mAttempted, correct: mCorrect }),
                      });
                      const d = await safeReadJson<{ category?: string; explanation?: string; error?: string }>(res);
                      if (!res.ok) throw new Error(d.error || 'Failed');
                      if (d.category) setMCategory(d.category);
                      if (d.explanation && !mExplain) setMExplain(d.explanation);
                      showActionFeedback(isBn ? `AI ভুলের ধরন প্রস্তাব করেছে: ${d.category || mCategory}` : `AI suggested category: ${d.category || mCategory}`);
                    } catch {
                      showActionFeedback(isBn ? 'AI ক্যাটাগরি প্রস্তাব ব্যর্থ হয়েছে।' : 'AI category suggestion failed.', 'error');
                    }
                  }}
                  title="Suggest category with AI"
                  className="min-h-[40px] px-3 rounded-xl border border-teal-600 text-teal-600 text-xs font-medium cursor-pointer"
                >
                  AI
                </button>
              </div>
              <AssistiveInput
                value={mExplain}
                onValueChange={setMExplain}
                placeholder={isBn ? 'ব্যক্তিগত ব্যাখ্যা...' : 'Personal takeaway...'}
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <div className="space-y-2">
                <label className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 flex items-center justify-between gap-2 text-xs cursor-pointer">
                  <span className="flex items-center gap-2 min-w-0">
                    <Upload className="w-4 h-4 text-teal-600 shrink-0" />
                    <span className="truncate">
                      {mAttachments.length > 0
                        ? isBn
                          ? `${mAttachments.length}টি ফাইল যুক্ত — আরও ছবি / PDF যোগ করুন`
                          : `${mAttachments.length} attached — add more images / PDF`
                        : isBn
                          ? 'একাধিক ছবি বা PDF আপলোড করুন (সর্বোচ্চ ৫০০ MB)'
                          : 'Attach multiple images or PDFs (up to 500 MB)'}
                    </span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">≤500MB</span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,application/pdf,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      handleSelectMistakeFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>

                {mAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {mAttachments.map((item) =>
                      item.kind === 'image' && item.previewUrl ? (
                        <div
                          key={item.id}
                          className="relative w-16 h-16 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                        >
                          <img src={item.previewUrl} alt={item.file.name} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            onClick={() => removeMistakeAttachment(item.id)}
                            aria-label="Remove attachment"
                            className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-950/80 text-white flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      ) : (
                        <div
                          key={item.id}
                          className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-xs max-w-full"
                        >
                          <FileText className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                          <span className="truncate max-w-[130px]">{item.file.name}</span>
                          <span className="text-[10px] font-mono opacity-75 shrink-0">
                            {formatFileSize(item.file.size)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeMistakeAttachment(item.id)}
                            className="text-slate-500 hover:text-rose-600 cursor-pointer shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
              <button type="submit" className="w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer">
                <Plus className="w-4 h-4" />
                <span>{t('save')}</span>
              </button>
            </form>

            <div className="lg:col-span-2 min-w-0 space-y-4">
              {mistakeCats.length > 0 && (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 min-w-0">
                  <h3 className="text-xs font-semibold text-slate-500 mb-2">{isBn ? 'পুনরাবৃত্ত ভুলের ধরন' : 'Repeated Mistake Patterns'}</h3>
                  <div className="flex flex-wrap gap-4 text-xs font-mono tabular-nums">
                    {mistakeCats.map((mc) => (
                      <span key={mc.category}>
                        {mc.category}: <strong>{mc.count}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Subject & Chapter Filter Bar for Mistakes */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5 sm:space-y-0 sm:flex sm:flex-wrap sm:items-center sm:justify-between gap-2.5 min-w-0">
                <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto sm:flex-1 min-w-0">
                  <select
                    value={mFilterSubjectId}
                    onChange={(e) => {
                      setMFilterSubjectId(e.target.value);
                      setMFilterChapterId('');
                    }}
                    className="w-full sm:w-auto sm:max-w-[200px] min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                  >
                    <option value="">{isBn ? 'সব বিষয়' : 'All Subjects'}</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={String(s.id)}>{s.name}</option>
                    ))}
                    {mistakes.some((m) => !m.subject_id) && (
                      <option value="__unassigned__">{isBn ? 'সাধারণ / অনির্ধারিত' : 'General / Unassigned'}</option>
                    )}
                  </select>

                  <select
                    value={mFilterChapterId}
                    onChange={(e) => setMFilterChapterId(e.target.value)}
                    className="w-full sm:w-auto sm:max-w-[220px] min-w-0 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs truncate"
                  >
                    <option value="">{isBn ? 'সব অধ্যায়' : 'All Chapters'}</option>
                    {mFilterChapters.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {!mFilterSubjectId ? `${c.subjectName} — ${c.name}` : c.name}
                      </option>
                    ))}
                    {mistakes.some((m) => !m.chapter_id) && (
                      <option value="__unassigned__">{isBn ? 'অনির্ধারিত অধ্যায়' : 'Unassigned Chapter'}</option>
                    )}
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5 shrink-0">
                  {(mFilterSubjectId || mFilterChapterId) && (
                    <button
                      type="button"
                      onClick={() => {
                        setMFilterSubjectId('');
                        setMFilterChapterId('');
                      }}
                      className="text-xs text-teal-600 dark:text-teal-400 hover:underline cursor-pointer px-1"
                    >
                      {isBn ? 'ফিল্টার রিসেট' : 'Reset'}
                    </button>
                  )}
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {filteredMistakes.length} {isBn ? 'টি ভুল' : 'records'}
                  </span>
                  <button
                    type="button"
                    disabled={mistakes.length === 0}
                    onClick={() => setMQuizOpen(true)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>{isBn ? 'কুইজ মোড' : 'Quiz Mode'}</span>
                  </button>
                </div>
              </div>

              {/* Grouped by Subject -> Chapter */}
              <div className="space-y-4 min-w-0">
                {mSubjectGroups.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
                    {t('noData')}
                  </div>
                ) : (
                  mSubjectGroups.map((sGroup) => {
                    const chapterGroups = Array.from(sGroup.chapters.values());
                    const totalInSubject = chapterGroups.reduce((acc, c) => acc + c.items.length, 0);
                    return (
                      <div
                        key={sGroup.key}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4 min-w-0 overflow-hidden"
                      >
                        <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5 min-w-0">
                          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0 mt-1.5 sm:mt-0"
                              style={{ backgroundColor: sGroup.subjectColor }}
                            />
                            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
                              {sGroup.subjectName}
                            </h3>
                          </div>
                          <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0 whitespace-nowrap">
                            {chapterGroups.length} {isBn ? 'অধ্যায়' : 'ch'} · {totalInSubject} {isBn ? 'টি' : 'items'}
                          </span>
                        </div>

                        <div className="space-y-4 min-w-0">
                          {chapterGroups.map((cGroup) => (
                            <div key={cGroup.key} className="space-y-2.5 min-w-0">
                              <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 min-w-0">
                                <span className="font-semibold leading-snug break-words flex-1 min-w-0">{cGroup.chapterName}</span>
                                <span className="font-mono tabular-nums text-slate-400 shrink-0 whitespace-nowrap">
                                  {cGroup.items.length} {isBn ? 'টি' : 'items'}
                                </span>
                              </div>

                              <div className="space-y-2.5 min-w-0">
                                {cGroup.items.map((m) => {
                                  const mFiles = parseMediaAttachments(m.image_path, m.question_text);
                                  const mLinks = extractHttpUrlsFromText(
                                    [m.question_text, m.attempted_solution, m.correct_solution, m.personal_explanation]
                                      .filter(Boolean)
                                      .join('\n')
                                  );
                                  return (
                                    <div
                                      key={m.id}
                                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-2 min-w-0 break-words"
                                    >
                                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-1.5 sm:gap-2 min-w-0">
                                        <div className="min-w-0 flex-1">
                                          <p className="text-xs text-slate-500 font-mono tabular-nums leading-snug break-words">
                                            {[m.mistake_date, m.category, m.topic_name].filter(Boolean).join(' · ')}
                                          </p>
                                          <h4 className="text-sm font-semibold mt-0.5 break-words">
                                            <FormattedStudyText text={m.question_text} />
                                          </h4>
                                        </div>
                                        <span className={`text-xs font-medium shrink-0 self-start ${m.is_corrected ? 'text-emerald-600' : 'text-amber-600'}`}>
                                          {m.is_corrected ? (isBn ? 'সংশোধিত' : 'Corrected') : (isBn ? 'পুনরায় অনুশীলন প্রয়োজন' : 'Needs Practice')}
                                        </span>
                                      </div>
                                      {mFiles.length > 0 && (
                                        <AttachmentStrip
                                          attachments={mFiles}
                                          isBn={isBn}
                                          onOpenViewer={(index) =>
                                            setViewerState({
                                              open: true,
                                              title: m.question_text.slice(0, 60) || (isBn ? 'ভুলের খাতা ফাইল' : 'Mistake Attachment'),
                                              attachments: mFiles,
                                              index,
                                            })
                                          }
                                        />
                                      )}
                                      {m.attempted_solution && (
                                        <p className="text-xs text-rose-700 dark:text-rose-300 break-words">
                                          <strong>{isBn ? 'ভুল সমাধান:' : 'Attempted:'}</strong>{' '}
                                          <FormattedStudyText text={m.attempted_solution} />
                                        </p>
                                      )}
                                      {m.correct_solution && (
                                        <p className="text-xs text-emerald-700 dark:text-emerald-300 break-words">
                                          <strong>{isBn ? 'সঠিক সমাধান:' : 'Correct:'}</strong>{' '}
                                          <FormattedStudyText text={m.correct_solution} />
                                        </p>
                                      )}
                                      {m.personal_explanation && (
                                        <p className="text-xs text-slate-600 dark:text-slate-300 break-words">
                                          <FormattedStudyText text={m.personal_explanation} />
                                        </p>
                                      )}
                                      {mLinks.length > 0 && (
                                        <div className="flex flex-wrap gap-2 pt-0.5">
                                          {mLinks.map((lnk) => (
                                            <LinkActionButton key={lnk} url={lnk} isBn={isBn} />
                                          ))}
                                        </div>
                                      )}
                                    <div className="flex flex-wrap gap-2 pt-1">
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          const nextCorrected = !m.is_corrected;
                                          await apiFetch(`/api/mistakes/${m.id}`, {
                                            method: 'PUT',
                                            headers: { 'Content-Type': 'application/json' },
                                            body: JSON.stringify({ is_corrected: nextCorrected }),
                                          });
                                          bumpDataVersion();
                                          showActionFeedback(
                                            nextCorrected
                                              ? isBn ? 'ভুলটি সংশোধিত হিসেবে চিহ্নিত হয়েছে!' : 'Marked as corrected!'
                                              : isBn ? 'অসংশোধিত অবস্থায় ফেরানো হয়েছে।' : 'Marked as uncorrected.',
                                            nextCorrected ? 'success' : 'info'
                                          );
                                        }}
                                        className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs cursor-pointer"
                                      >
                                        {m.is_corrected ? (isBn ? 'অসংশোধিত করুন' : 'Mark Uncorrected') : (isBn ? 'সংশোধিত হিসেবে চিহ্নিত' : 'Mark Corrected')}
                                      </button>
                                      {m.topic_id && (
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            await apiFetch(`/api/mistakes/${m.id}`, {
                                              method: 'PUT',
                                              headers: { 'Content-Type': 'application/json' },
                                              body: JSON.stringify({ scheduleRevision: true }),
                                            });
                                            bumpDataVersion();
                                            showActionFeedback(
                                              isBn ? 'রিভিশন ইনবক্সে পুনরায় অনুশীলন পাঠানো হয়েছে।' : 'Scheduled re-practice in Revision Inbox.'
                                            );
                                          }}
                                          className="min-h-[34px] px-3 rounded-lg border border-teal-600 text-teal-600 text-xs inline-flex items-center gap-1 cursor-pointer"
                                        >
                                          <RotateCcw className="w-3 h-3" />
                                          <span>{isBn ? 'রিভিশন ইনবক্সে পাঠান' : 'Schedule Re-Practice'}</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          await apiFetch(`/api/mistakes/${m.id}`, { method: 'DELETE' });
                                          bumpDataVersion();
                                          showActionFeedback(isBn ? 'ভুলের রেকর্ড মুছে ফেলা হয়েছে।' : 'Mistake record deleted.', 'info');
                                        }}
                                        className="min-h-[34px] px-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  </div>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}
      {/* QUICK REVISION ANIMATED MODAL */}
      {qrOpen && (() => {
        const qrChapters = allChapters
          .filter((c) => !qrSubjectId || c.subjectId === Number(qrSubjectId))
          .map((c) => ({
            ...c,
            count: flashcards.filter((f) => f.chapter_id === c.id).length,
          }));
        const qrTopics = allTopics
          .filter((tp) => {
            if (qrChapterId && qrChapterId !== '__all__') return tp.chapterId === Number(qrChapterId);
            if (qrSubjectId) return tp.subjectId === Number(qrSubjectId);
            return true;
          })
          .map((tp) => ({
            ...tp,
            count: flashcards.filter((f) => f.topic_id === tp.id).length,
          }));
        const matchingCount = flashcards.filter((fc) => {
          if (qrTopicId) {
            return String(fc.topic_id || '') === qrTopicId;
          }
          if (qrChapterId && qrChapterId !== '__all__') {
            return String(fc.chapter_id || '') === qrChapterId;
          }
          if (qrSubjectId) {
            return String(fc.subject_id || '') === qrSubjectId;
          }
          return false;
        }).length;
        const currentCard = qrDeck[qrIndex];
        const currentStars = Number(currentCard?.stars ?? 0);
        const progressPct = qrDeck.length > 0 ? Math.round(((qrIndex + 1) / qrDeck.length) * 100) : 0;

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
            <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
              {/* Modal Header */}
              <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Zap className="w-4 h-4 text-teal-600 shrink-0" />
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                      {isBn ? 'কুইক রিভিশন' : 'Quick Revision'}
                    </h2>
                  </div>
                  {qrStage === 'deck' && currentCard && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {[currentCard.subject_name, currentCard.chapter_name, currentCard.topic_name].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {qrStage === 'deck' && qrDeck.length > 0 && (
                    <span className="text-xs font-mono tabular-nums font-semibold text-teal-600 dark:text-teal-400 px-2 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/50">
                      {qrIndex + 1} / {qrDeck.length}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setQrOpen(false)}
                    aria-label={t('cancel')}
                    className="min-h-[38px] min-w-[38px] rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {qrStage === 'picker' && (
                <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {isBn
                      ? 'বিষয়, অধ্যায় ও প্রয়োজনে টপিক (ঐচ্ছিক) নির্বাচন করুন। টপিক সিলেক্ট না করলে সম্পূর্ণ অধ্যায় বা বিষয়ের ওপর কুইজ হবে। স্টার (★) মার্ক করা কার্ডগুলো আগে দেখাবে।'
                      : 'Select Subject, Chapter, and optionally a Topic. Leave Topic empty to quiz the full Chapter or Subject. Star-marked (★) cards appear first.'}
                  </p>

                  <div className="space-y-2.5">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        {isBn ? 'বিষয় (Subject)' : 'Subject'}
                      </span>
                      <select
                        value={qrSubjectId}
                        onChange={(e) => {
                          setQrSubjectId(e.target.value);
                          setQrChapterId('');
                          setQrTopicId('');
                        }}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                      >
                        <option value="">{isBn ? 'সব বিষয় (ফিল্টার)' : 'All Subjects (Filter)'}</option>
                        {subjects.map((s) => {
                          const sCount = flashcards.filter((f) => f.subject_id === s.id).length;
                          return (
                            <option key={s.id} value={String(s.id)}>
                              {s.name} ({sCount})
                            </option>
                          );
                        })}
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        {isBn ? 'অধ্যায় (Chapter)' : 'Chapter'}
                      </span>
                      <select
                        value={qrChapterId}
                        onChange={(e) => {
                          const cid = e.target.value;
                          setQrChapterId(cid);
                          setQrTopicId('');
                          if (cid && cid !== '__all__' && !qrSubjectId) {
                            const found = allChapters.find((c) => c.id === Number(cid));
                            if (found) setQrSubjectId(String(found.subjectId));
                          }
                        }}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                      >
                        <option value="">{isBn ? 'অধ্যায় নির্বাচন করুন...' : 'Select Chapter...'}</option>
                        {qrSubjectId && (
                          <option value="__all__">
                            {isBn ? 'এই বিষয়ের সব অধ্যায়ের কার্ড' : 'All Chapters in Selected Subject'}
                          </option>
                        )}
                        {qrChapters.map((c) => (
                          <option key={c.id} value={String(c.id)}>
                            {!qrSubjectId ? `${c.subjectName} — ${c.name}` : c.name} ({c.count})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        {isBn ? 'টপিক (Topic — ঐচ্ছিক)' : 'Topic (Optional)'}
                      </span>
                      <select
                        value={qrTopicId}
                        onChange={(e) => {
                          const tid = e.target.value;
                          setQrTopicId(tid);
                          if (tid) {
                            const found = allTopics.find((tp) => tp.id === Number(tid));
                            if (found) {
                              setQrSubjectId(String(found.subjectId));
                              setQrChapterId(String(found.chapterId));
                            }
                          }
                        }}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                      >
                        <option value="">
                          {isBn ? 'সব টপিক / সম্পূর্ণ অধ্যায় (ঐচ্ছিক)' : 'All Topics / Full Chapter (Optional)'}
                        </option>
                        {qrTopics.map((tp) => (
                          <option key={tp.id} value={String(tp.id)}>
                            {!qrChapterId || qrChapterId === '__all__'
                              ? `${!qrSubjectId ? `${tp.subjectName} · ` : ''}${tp.chapterName} — ${tp.name}`
                              : tp.name}{' '}
                            ({tp.count})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <button
                    type="button"
                    disabled={matchingCount === 0}
                    onClick={() => startQuickRevisionDeck(qrSubjectId, qrChapterId, qrTopicId)}
                    className="w-full min-h-[48px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Zap className="w-4 h-4" />
                    <span>
                      {matchingCount > 0
                        ? isBn
                          ? `রিভিশন শুরু করুন (${matchingCount}টি কার্ড)`
                          : `Start Quick Revision (${matchingCount} cards)`
                        : isBn
                          ? 'নির্বাচিত অংশে কোনো কার্ড নেই'
                          : 'No cards in selection'}
                    </span>
                  </button>
                </div>
              )}

              {qrStage === 'deck' && currentCard && (
                <>
                  {/* Top progress bar */}
                  <div className="h-1.5 bg-slate-100 dark:bg-slate-800 w-full">
                    <div
                      className="h-full bg-teal-600 dark:bg-teal-500 transition-all duration-200"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>

                  {/* Animated Card Stage */}
                  <div className="p-4 sm:p-6 flex-1 overflow-y-auto space-y-4">
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={currentCard.id}
                        initial={{ opacity: 0, x: qrDirection * 32, scale: 0.98 }}
                        animate={{ opacity: 1, x: 0, scale: 1 }}
                        exit={{ opacity: 0, x: qrDirection * -32, scale: 0.98 }}
                        transition={{ duration: 0.2, ease: 'easeOut' }}
                        style={{ perspective: '1200px' }}
                      >
                        <motion.div
                          role="button"
                          tabIndex={0}
                          onClick={handleQuickRevFlip}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void handleQuickRevFlip();
                            }
                          }}
                          animate={{ rotateY: qrFlipped ? 180 : 0 }}
                          transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                          style={{ transformStyle: 'preserve-3d' }}
                          className="relative min-h-[230px] sm:min-h-[260px] w-full cursor-pointer select-none"
                        >
                          {/* Front Face (Question) */}
                          <div
                            style={{ backfaceVisibility: 'hidden' }}
                            className="w-full min-h-[230px] sm:min-h-[260px] rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-5 flex flex-col justify-between gap-4 shadow-sm"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
                              <span className="truncate">
                                {isBn ? 'প্রশ্ন' : 'QUESTION'}
                                {currentCard.topic_name ? ` · ${currentCard.topic_name}` : ''}
                              </span>
                              {currentStars > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-amber-500 font-semibold shrink-0">
                                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                                  {currentStars}
                                </span>
                              )}
                            </div>

                            <p
                              className={`text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 leading-relaxed break-words my-auto ${
                                currentCard.question.includes('\n') ? 'text-left' : 'text-center'
                              }`}
                            >
                              <FormattedStudyText text={currentCard.question} />
                            </p>

                            <div className="flex items-center justify-center gap-1.5 text-xs text-slate-400">
                              <FlipHorizontal className="w-3.5 h-3.5" />
                              <span>{isBn ? 'উত্তর দেখতে কার্ডে ট্যাপ করুন' : 'Tap card to reveal answer'}</span>
                            </div>
                          </div>

                          {/* Back Face (Answer) */}
                          <div
                            style={{ backfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}
                            className="absolute inset-0 w-full min-h-[230px] sm:min-h-[260px] rounded-2xl border border-teal-300 dark:border-teal-800 bg-teal-50/90 dark:bg-teal-950/60 p-5 flex flex-col justify-between gap-4 shadow-sm overflow-y-auto"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-teal-700 dark:text-teal-300">
                              <span>{isBn ? 'উত্তর' : 'ANSWER'}</span>
                              {currentStars > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-amber-500 font-semibold shrink-0">
                                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                                  {currentStars}
                                </span>
                              )}
                            </div>

                            <p
                              className={`text-base sm:text-lg font-medium text-slate-900 dark:text-slate-100 leading-relaxed break-words my-auto ${
                                currentCard.answer.includes('\n') ? 'text-left' : 'text-center'
                              }`}
                            >
                              <FormattedStudyText text={currentCard.answer} />
                            </p>

                            <div className="flex items-center justify-center gap-1.5 text-xs text-teal-700/80 dark:text-teal-300/80">
                              <FlipHorizontal className="w-3.5 h-3.5" />
                              <span>{isBn ? 'প্রশ্নে ফিরতে ট্যাপ করুন' : 'Tap card to view question'}</span>
                            </div>
                          </div>
                        </motion.div>
                      </motion.div>
                    </AnimatePresence>

                    {/* Star Rating & Quick Mistake Mark */}
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-slate-600 dark:text-slate-300 mr-1">
                          {isBn ? 'স্টার:' : 'Stars:'}
                        </span>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => updateFlashcardStars(currentCard.id, currentStars === n ? 0 : n)}
                            aria-label={`${n} stars`}
                            className="min-h-[36px] min-w-[30px] flex items-center justify-center rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                          >
                            <Star
                              className={`w-4 h-4 transition-colors ${
                                n <= currentStars
                                  ? 'text-amber-500 fill-amber-400'
                                  : 'text-slate-300 dark:text-slate-600'
                              }`}
                            />
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const next = Math.min(5, currentStars + 1);
                          void updateFlashcardStars(currentCard.id, next);
                          showActionFeedback(
                            isBn ? `গুরুত্ব বাড়ানো হয়েছে (${next} ★)` : `Star boosted to ${next} ★`,
                            'info'
                          );
                        }}
                        disabled={currentStars >= 5}
                        className="min-h-[38px] px-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                        <span>{isBn ? 'ভুল হয়েছে (+১ ★)' : 'Hard (+1 ★)'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Bottom Thumb Controls */}
                  <div className="p-3.5 sm:p-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={qrIndex === 0}
                      onClick={() => handleQuickRevStep(-1)}
                      className="min-h-[48px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>{isBn ? 'আগেরটি' : 'Prev'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleQuickRevFlip}
                      className="min-h-[48px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <FlipHorizontal className="w-4 h-4" />
                      <span>{isBn ? 'উল্টান' : 'Flip'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleQuickRevStep(1)}
                      className="min-h-[48px] px-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <span>
                        {qrIndex >= qrDeck.length - 1
                          ? isBn
                            ? 'সম্পন্ন'
                            : 'Finish'
                          : isBn
                            ? 'পরবর্তী'
                            : 'Next'}
                      </span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </>
              )}

              {qrStage === 'done' && (
                <div className="p-6 text-center space-y-4">
                  <div className="w-12 h-12 rounded-full bg-teal-100 dark:bg-teal-950 text-teal-600 dark:text-teal-400 flex items-center justify-center mx-auto">
                    <Check className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {qrTopicId
                        ? isBn
                          ? 'টপিকের সব ফ্ল্যাশকার্ড রিভিশন সম্পন্ন!'
                          : 'Topic Quick Revision Complete!'
                        : isBn
                          ? 'নির্বাচিত ফ্ল্যাশকার্ড রিভিশন সম্পন্ন!'
                          : 'Quick Revision Complete!'}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {isBn
                        ? `মোট ${qrDeck.length}টি কার্ড · ফ্লিপ করা হয়েছে ${qrReviewedCount} বার`
                        : `${qrDeck.length} cards · flipped ${qrReviewedCount} times`}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => startQuickRevisionDeck(qrSubjectId, qrChapterId, qrTopicId)}
                      className="min-h-[46px] px-4 rounded-xl border border-teal-600 text-teal-700 dark:text-teal-300 text-xs sm:text-sm font-medium cursor-pointer"
                    >
                      {isBn ? 'আবার শুরু করুন' : 'Restart Deck'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setQrOpen(false)}
                      className="min-h-[46px] px-4 rounded-xl bg-teal-600 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                    >
                      {isBn ? 'বন্ধ করুন' : 'Done'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Edit Flashcard Modal */}
      {editingCard && (() => {
        const editChapters = allChapters.filter((c) => !editingCard.subject_id || c.subjectId === Number(editingCard.subject_id));
        const editTopics = allTopics.filter((tp) => !editingCard.chapter_id || tp.chapterId === Number(editingCard.chapter_id));
        return (
          <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
            <form
              onSubmit={handleSaveEditedFlashcard}
              className="w-full max-w-lg rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3.5 shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {isBn ? 'ফ্ল্যাশকার্ড এডিট করুন' : 'Edit Flashcard'}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingCard(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={editingCard.subject_id}
                  onChange={(e) =>
                    setEditingCard((p) => (p ? { ...p, subject_id: e.target.value, chapter_id: '', topic_id: '' } : p))
                  }
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <option value="">{isBn ? 'সাধারণ / অনির্ধারিত' : 'Unassigned Subject'}</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={String(s.id)}>{s.name}</option>
                  ))}
                </select>

                <select
                  value={editingCard.chapter_id}
                  onChange={(e) => {
                    const cid = e.target.value;
                    const found = cid ? allChapters.find((c) => c.id === Number(cid)) : undefined;
                    setEditingCard((p) =>
                      p
                        ? {
                            ...p,
                            chapter_id: cid,
                            topic_id: '',
                            subject_id: found ? String(found.subjectId) : p.subject_id,
                          }
                        : p
                    );
                  }}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <option value="">{isBn ? 'অনির্ধারিত অধ্যায়' : 'Unassigned Chapter'}</option>
                  {editChapters.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {!editingCard.subject_id ? `${c.subjectName} — ${c.name}` : c.name}
                    </option>
                  ))}
                </select>
              </div>

              <select
                value={editingCard.topic_id}
                onChange={(e) => {
                  const tid = e.target.value;
                  const found = tid ? allTopics.find((tp) => tp.id === Number(tid)) : undefined;
                  setEditingCard((p) =>
                    p
                      ? {
                          ...p,
                          topic_id: tid,
                          subject_id: found ? String(found.subjectId) : p.subject_id,
                          chapter_id: found ? String(found.chapterId) : p.chapter_id,
                        }
                      : p
                  );
                }}
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="">{isBn ? 'টপিক (ঐচ্ছিক)' : 'Topic (Optional)'}</option>
                {editTopics.map((tp) => (
                  <option key={tp.id} value={String(tp.id)}>
                    {!editingCard.chapter_id ? `${tp.subjectName} · ${tp.chapterName} — ${tp.name}` : tp.name}
                  </option>
                ))}
              </select>

              <div>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1">
                  {isBn ? 'প্রশ্ন' : 'Question'}
                </label>
                <AssistiveTextarea
                  rows={2}
                  value={editingCard.question}
                  onValueChange={(val) => setEditingCard((p) => (p ? { ...p, question: val } : p))}
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1">
                  {isBn ? 'উত্তর' : 'Answer'}
                </label>
                <AssistiveTextarea
                  rows={3}
                  value={editingCard.answer}
                  onValueChange={(val) => setEditingCard((p) => (p ? { ...p, answer: val } : p))}
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <select
                  value={editingCard.difficulty}
                  onChange={(e) => setEditingCard((p) => (p ? { ...p, difficulty: e.target.value } : p))}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <option value="easy">{isBn ? 'সহজ' : 'Easy'}</option>
                  <option value="medium">{isBn ? 'মাঝারি' : 'Medium'}</option>
                  <option value="hard">{isBn ? 'কঠিন' : 'Hard'}</option>
                </select>

                <div className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() =>
                        setEditingCard((p) => (p ? { ...p, stars: p.stars === n ? 0 : n } : p))
                      }
                      aria-label={`${n} stars`}
                      className="min-h-[34px] min-w-[28px] flex items-center justify-center rounded-md cursor-pointer"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          n <= editingCard.stars
                            ? 'text-amber-500 fill-amber-400'
                            : 'text-slate-300 dark:text-slate-600'
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingCard(null)}
                  className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingEditCard}
                  className="min-h-[40px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingEditCard ? t('loading') : t('save')}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      <FlashcardShareModal
        open={fcShareOpen}
        onClose={() => setFcShareOpen(false)}
        allCards={flashcards}
        filteredCards={fcShareFilteredSnapshot}
        hasActiveFilter={Boolean(
          fcFilterSubjectId || fcFilterChapterId || fcFilterTopicId || fcSearchQuery.trim()
        )}
        subjects={subjects}
        chapters={allChapters}
        topics={allTopics}
        isBn={isBn}
        onImported={bumpDataVersion}
        showFeedback={showActionFeedback}
      />

      <MistakeQuizModal
        open={mQuizOpen}
        onClose={() => setMQuizOpen(false)}
        mistakes={mistakes}
        subjects={subjects}
        chapters={allChapters}
        initialSubjectId={mFilterSubjectId}
        initialChapterId={mFilterChapterId}
        isBn={isBn}
        onOpenViewer={(title, attachments, index) =>
          setViewerState({ open: true, title, attachments, index })
        }
        onRefresh={bumpDataVersion}
        showFeedback={showActionFeedback}
      />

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
