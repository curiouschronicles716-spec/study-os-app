import { GoogleGenAI, Type } from '@google/genai';

export interface ClientAiSettings {
  model?: string;
  language?: string;
  dailyLimit?: number;
  shareSyllabus?: boolean;
  shareTimeline?: boolean;
  sharePlans?: boolean;
  shareRevisions?: boolean;
  shareMistakes?: boolean;
  shareAnalytics?: boolean;
  ai_model?: string;
  ai_daily_limit?: number;
  ai_share_syllabus?: number | boolean;
  ai_share_timeline?: number | boolean;
  ai_share_plans?: number | boolean;
  ai_share_revisions?: number | boolean;
  ai_share_mistakes?: number | boolean;
  ai_share_analytics?: number | boolean;
}

const GEMINI_KEY_STORAGE = 'study_os_gemini_api_key';
const AI_LOG_STORAGE_PREFIX = 'study_os_ai_logs_';
const ALLOWED_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

export function getStoredGeminiApiKey(): string {
  try {
    return (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function setStoredGeminiApiKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (trimmed) {
      localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearStoredGeminiApiKey(): void {
  try {
    localStorage.removeItem(GEMINI_KEY_STORAGE);
  } catch {
    // ignore
  }
}

interface LocalAiLog {
  id: number;
  request_date: string;
  endpoint: string;
  model: string;
  status: string;
  tokens_estimate: number;
  created_at: string;
}

function getTodayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function getLocalAiUsageStats(): { usedToday: number; logs: LocalAiLog[] } {
  const today = getTodayStr();
  try {
    const raw = localStorage.getItem(`${AI_LOG_STORAGE_PREFIX}${today}`);
    const parsed = raw ? (JSON.parse(raw) as LocalAiLog[]) : [];
    const logs = Array.isArray(parsed) ? parsed : [];
    const usedToday = logs.filter((l) => l.status === 'success').length;
    return { usedToday, logs: logs.slice(0, 20) };
  } catch {
    return { usedToday: 0, logs: [] };
  }
}

function recordLocalAiLog(endpoint: string, model: string, status: string, tokens = 0): void {
  const today = getTodayStr();
  try {
    const { logs } = getLocalAiUsageStats();
    const next: LocalAiLog[] = [
      {
        id: Date.now(),
        request_date: today,
        endpoint,
        model,
        status,
        tokens_estimate: tokens,
        created_at: new Date().toISOString(),
      },
      ...logs,
    ].slice(0, 40);
    localStorage.setItem(`${AI_LOG_STORAGE_PREFIX}${today}`, JSON.stringify(next));
  } catch {
    // ignore
  }
}

function normalizeSettings(override?: ClientAiSettings) {
  const modelRaw = String(override?.model ?? override?.ai_model ?? 'gemini-4-hydrogen');
  const model = (ALLOWED_MODELS as readonly string[]).includes(modelRaw) ? modelRaw : 'gemini-4-hydrogen';
  const toBool = (val: unknown, fallback: boolean) => {
    if (val === undefined) return fallback;
    if (typeof val === 'boolean') return val;
    return Number(val) === 1;
  };
  return {
    model,
    language: String(override?.language ?? 'bn'),
    dailyLimit: Number(override?.dailyLimit ?? override?.ai_daily_limit ?? 60),
    shareSyllabus: toBool(override?.shareSyllabus ?? override?.ai_share_syllabus, true),
    shareTimeline: toBool(override?.shareTimeline ?? override?.ai_share_timeline, true),
    sharePlans: toBool(override?.sharePlans ?? override?.ai_share_plans, true),
    shareRevisions: toBool(override?.shareRevisions ?? override?.ai_share_revisions, true),
    shareMistakes: toBool(override?.shareMistakes ?? override?.ai_share_mistakes, true),
    shareAnalytics: toBool(override?.shareAnalytics ?? override?.ai_share_analytics, true),
  };
}

function langDirective(lang: string): string {
  return lang === 'bn'
    ? 'Respond primarily in natural, clear Bengali (বাংলা), keeping technical/subject terms clear where helpful.'
    : 'Respond in clear, concise English.';
}

function getClient(language = 'bn'): GoogleGenAI {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      language === 'bn'
        ? 'Gemini API Key সেট করা নেই। অনুগ্রহ করে Settings -> AI কনফিগারেশন থেকে আপনার Gemini API Key সেভ করুন।'
        : 'Gemini API Key is not set. Please enter and save your Gemini API Key in Settings -> AI Configuration.'
    );
  }
  return new GoogleGenAI({ apiKey });
}

function enforceDailyLimit(dailyLimit: number, language = 'bn') {
  const { usedToday } = getLocalAiUsageStats();
  if (usedToday >= dailyLimit) {
    throw new Error(
      language === 'bn'
        ? `আজকের AI লিমিট (${dailyLimit}) পূর্ণ হয়েছে। প্রয়োজনে Settings থেকে লিমিট বাড়ান।`
        : `Daily AI request limit (${dailyLimit}) reached. Adjust the limit in Settings -> AI Configuration.`
    );
  }
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function runClientAiEndpoint(
  pathname: string,
  bodyObj: Record<string, unknown>,
  formData?: FormData
): Promise<{ status: number; body: unknown }> {
  let rawSettings: ClientAiSettings | undefined = bodyObj.clientSettings as ClientAiSettings | undefined;
  if (!rawSettings && formData) {
    const cs = formData.get('clientSettings');
    if (typeof cs === 'string') {
      try {
        rawSettings = JSON.parse(cs) as ClientAiSettings;
      } catch {
        rawSettings = undefined;
      }
    }
  }
  const settings = normalizeSettings(rawSettings);

  try {
    if (pathname === '/api/ai/test') {
      const ai = getClient(settings.language);
      const res = await ai.models.generateContent({
        model: settings.model,
        contents: 'Reply with OK in one word.',
      });
      recordLocalAiLog('test_connection', settings.model, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return {
        status: 200,
        body: {
          connected: true,
          model: settings.model,
          responseText: (res.text ?? 'OK').trim(),
        },
      };
    }

    if (pathname === '/api/ai/extract-syllabus') {
      enforceDailyLimit(settings.dailyLimit, settings.language);
      const ai = getClient(settings.language);
      let combinedText = typeof (formData ? formData.get('text') : bodyObj.text) === 'string'
        ? String(formData ? formData.get('text') : bodyObj.text).trim()
        : '';
      let fileBase64: string | undefined;
      let mimeType: string | undefined;

      const uploaded = formData?.get('file');
      if (uploaded instanceof File && uploaded.size > 0) {
        const lower = uploaded.name.toLowerCase();
        const isText =
          uploaded.type === 'application/json' ||
          uploaded.type.startsWith('text/') ||
          lower.endsWith('.json') ||
          lower.endsWith('.txt') ||
          lower.endsWith('.md') ||
          lower.endsWith('.csv');
        if (isText) {
          const txt = await uploaded.text();
          combinedText = [combinedText, `Uploaded file (${uploaded.name}):\n${txt}`].filter(Boolean).join('\n\n');
        } else {
          fileBase64 = await fileToBase64(uploaded);
          mimeType = uploaded.type || (lower.endsWith('.pdf') ? 'application/pdf' : 'image/png');
        }
      }

      const parts: Array<Record<string, unknown>> = [];
      if (fileBase64 && mimeType) {
        parts.push({ inlineData: { mimeType, data: fileBase64 } });
      }
      parts.push({
        text: `Extract a clean hierarchical academic syllabus (Subject -> Chapter -> optional Topics) from the provided material.
Subject and Chapters are important; Topics are OPTIONAL — if the material only lists Subject and Chapters (without sub-topics), leave topics as an empty array [].
Estimate chapter size_level ('small'|'medium'|'large') and difficulty ('easy'|'medium'|'hard') if clear, and if topics exist estimate duration in minutes (default 60-150), difficulty, and importance ('low'|'medium'|'high'|'critical').
Do NOT invent chapters or topics that are not present in the provided input.
${combinedText ? `\nProvided text:\n${combinedText}` : ''}`,
      });

      const res = await ai.models.generateContent({
        model: settings.model,
        contents: { parts },
        config: {
          systemInstruction: 'You are a strict syllabus parser. Extract only subjects, chapters, and optional topics clearly evidenced in the user material.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subjects: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    code: { type: Type.STRING },
                    chapters: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          name: { type: Type.STRING },
                          size_level: { type: Type.STRING },
                          difficulty: { type: Type.STRING },
                          topics: {
                            type: Type.ARRAY,
                            items: {
                              type: Type.OBJECT,
                              properties: {
                                name: { type: Type.STRING },
                                estimatedMinutes: { type: Type.INTEGER },
                                difficulty: { type: Type.STRING },
                                importance: { type: Type.STRING },
                              },
                              required: ['name'],
                            },
                          },
                        },
                        required: ['name'],
                      },
                    },
                  },
                  required: ['name', 'chapters'],
                },
              },
            },
            required: ['subjects'],
          },
        },
      });
      recordLocalAiLog('extract_syllabus', settings.model, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return { status: 200, body: JSON.parse((res.text ?? '{"subjects":[]}').trim()) };
    }

    if (pathname === '/api/ai/audit') {
      const auditType = (bodyObj.auditType || 'daily') as 'daily' | 'weekly' | 'monthly' | 'timeline';
      const targetKey = String(bodyObj.targetKey || getTodayStr());
      if (!settings.sharePlans && auditType !== 'timeline') {
        return { status: 400, body: { error: 'Plan data sharing with AI is disabled in Settings -> AI Configuration.' } };
      }
      if (!settings.shareTimeline && auditType === 'timeline') {
        return { status: 400, body: { error: 'Timeline data sharing with AI is disabled in Settings -> AI Configuration.' } };
      }
      enforceDailyLimit(settings.dailyLimit, settings.language);
      const ai = getClient(settings.language);
      const deterministicData = (bodyObj.clientContext && typeof bodyObj.clientContext === 'object'
        ? bodyObj.clientContext
        : {}) as Record<string, unknown>;

      const prompt = `Audit the student's ${auditType} plan/timeline strictly using the verified metrics below.
Never invent numbers, topics, or deadlines. If tasks or data are missing, state clearly that the plan is incomplete.
Check workload realism, break balance, subject diversity, unfinished carryover, and exam deadline feasibility.
${langDirective(settings.language)}

Verified deterministic metrics JSON:
${JSON.stringify(deterministicData)}`;

      const res = await ai.models.generateContent({
        model: settings.model,
        contents: prompt,
        config: {
          systemInstruction:
            'You are the Study OS Plan Auditor. You NEVER replace or generate timetables automatically. You evaluate the user plan fairly, spot risks, and return structured approval-gated suggestions.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallAssessment: { type: Type.STRING },
              whatLooksGood: { type: Type.ARRAY, items: { type: Type.STRING } },
              problemsDetected: { type: Type.ARRAY, items: { type: Type.STRING } },
              workloadAnalysis: { type: Type.STRING },
              deadlineFeasibility: { type: Type.STRING },
              riskLevel: { type: Type.STRING },
              recommendedChanges: { type: Type.ARRAY, items: { type: Type.STRING } },
              expectedResultIfNoChanges: { type: Type.STRING },
              proposedActions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    actionType: { type: Type.STRING },
                    title: { type: Type.STRING },
                    reason: { type: Type.STRING },
                    targetTaskId: { type: Type.INTEGER },
                    suggestedMinutes: { type: Type.INTEGER },
                  },
                  required: ['actionType', 'title', 'reason'],
                },
              },
            },
            required: [
              'overallAssessment',
              'whatLooksGood',
              'problemsDetected',
              'workloadAnalysis',
              'deadlineFeasibility',
              'riskLevel',
              'recommendedChanges',
              'expectedResultIfNoChanges',
              'proposedActions',
            ],
          },
        },
      });
      const summary = JSON.parse((res.text ?? '{}').trim());
      recordLocalAiLog(`audit_${auditType}`, settings.model, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return {
        status: 200,
        body: {
          id: Date.now(),
          reportType: `audit_${auditType}`,
          targetKey,
          riskLevel: summary.riskLevel,
          summary,
          metrics: deterministicData,
        },
      };
    }

    if (pathname === '/api/ai/performance') {
      const periodType = (bodyObj.periodType || 'daily') as 'daily' | 'weekly' | 'monthly';
      const targetKey = String(bodyObj.targetKey || getTodayStr());
      if (!settings.shareAnalytics) {
        return { status: 400, body: { error: 'Analytics data sharing with AI is disabled in Settings -> AI Configuration.' } };
      }
      enforceDailyLimit(settings.dailyLimit, settings.language);
      const ai = getClient(settings.language);
      const metrics = (bodyObj.clientContext && typeof bodyObj.clientContext === 'object'
        ? bodyObj.clientContext
        : {}) as Record<string, unknown>;

      const prompt = `Analyze the student's ${periodType} academic performance using ONLY the recorded metrics below.
Clearly separate recorded facts from AI interpretations. Do not draw strong long-term conclusions if there are only 1-2 days of data.
${langDirective(settings.language)}

Recorded metrics JSON:
${JSON.stringify(metrics)}`;

      const res = await ai.models.generateContent({
        model: settings.model,
        contents: prompt,
        config: {
          systemInstruction: 'You are an objective, supportive Study OS Performance Analyst. Separate facts from interpretation.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recordedFacts: { type: Type.ARRAY, items: { type: Type.STRING } },
              aiInterpretations: { type: Type.ARRAY, items: { type: Type.STRING } },
              whatWentWell: { type: Type.ARRAY, items: { type: Type.STRING } },
              whatDidNotGoAsPlanned: { type: Type.ARRAY, items: { type: Type.STRING } },
              whatCausedDifference: { type: Type.STRING },
              whatShouldBeImproved: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'recordedFacts',
              'aiInterpretations',
              'whatWentWell',
              'whatDidNotGoAsPlanned',
              'whatCausedDifference',
              'whatShouldBeImproved',
            ],
          },
        },
      });
      const summary = JSON.parse((res.text ?? '{}').trim());
      recordLocalAiLog(`perf_${periodType}`, settings.model, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return {
        status: 200,
        body: {
          id: Date.now(),
          reportType: `perf_${periodType}`,
          targetKey,
          summary,
          metrics,
        },
      };
    }

    if (pathname === '/api/ai/topic-recall') {
      enforceDailyLimit(settings.dailyLimit, settings.language);
      const ai = getClient(settings.language);
      const chapterName = String((formData ? formData.get('chapterName') : bodyObj.chapterName) || '');
      const topicName = String((formData ? formData.get('topicName') : bodyObj.topicName) || '');
      const subjectName = String((formData ? formData.get('subjectName') : bodyObj.subjectName) || '');
      const questionTypeRaw = String((formData ? formData.get('questionType') : bodyObj.questionType) || 'short_question');
      const questionType =
        questionTypeRaw === 'mcq_with_option' || questionTypeRaw === 'mcq_no_option'
          ? questionTypeRaw
          : 'short_question';
      const notes = String((formData ? formData.get('notes') : bodyObj.notes) || '');
      const previousQuestion = String((formData ? formData.get('previousQuestion') : bodyObj.previousQuestion) || '');
      const userAnswer = String((formData ? formData.get('userAnswer') : bodyObj.userAnswer) || '');
      const targetLabel = [chapterName, topicName].filter(Boolean).join(' — ') || 'Selected Chapter';

      const noteImages: Array<{ base64: string; mimeType: string }> = [];
      if (formData) {
        const files = formData.getAll('images');
        for (const f of files) {
          if (f instanceof File && f.type.startsWith('image/')) {
            noteImages.push({ base64: await fileToBase64(f), mimeType: f.type || 'image/jpeg' });
          }
        }
      } else if (Array.isArray(bodyObj.noteImages)) {
        for (const img of bodyObj.noteImages as Array<{ base64?: string; mimeType?: string }>) {
          if (img?.base64) noteImages.push({ base64: img.base64, mimeType: img.mimeType || 'image/jpeg' });
        }
      }

      const questionStyleInstruction =
        questionType === 'mcq_with_option'
          ? 'Question format MUST be MCQ (With Option): generate ONE focused multiple-choice question in "nextQuestion" and provide EXACTLY 4 distinct answer choices in "options" (without A/B/C/D prefixes), plus set "correctOptionIndex" to 0, 1, 2, or 3.'
          : questionType === 'mcq_no_option'
          ? 'Question format MUST be MCQ-style WITHOUT options (the student will type the exact short answer): generate ONE crisp factual/conceptual question in "nextQuestion" that has a concise 1-word/phrase/formula answer, do NOT reveal options, set "options" to [] and "correctOptionIndex" to -1.'
          : 'Question format MUST be Short Question: generate ONE focused short conceptual/analytical question in "nextQuestion" requiring a 1-3 sentence explanation. Set "options" to [] and "correctOptionIndex" to -1.';

      const hasImages = noteImages.length > 0;
      const isEvaluating = Boolean(previousQuestion && userAnswer);
      const prompt = isEvaluating
        ? `Subject: ${subjectName} | Chapter/Topic: ${targetLabel}
Question asked: ${previousQuestion}
Student's answer: ${userAnswer}
${notes ? `Student notes: ${notes}` : ''}
${hasImages ? `The student attached ${noteImages.length} note image(s). Read all handwritten/printed text, formulas, and diagrams in the attached image(s) carefully.` : ''}
Evaluate the student's answer concisely, identify missing concepts, provide a brief correction, suggest a weak concept summary if needed, and ask ONE next recall question.
${questionStyleInstruction}
${langDirective(settings.language)}`
        : `Subject: ${subjectName} | Chapter/Topic: ${targetLabel}
${notes ? `Student notes: ${notes}` : ''}
${hasImages ? `The student attached ${noteImages.length} note image(s). Read all handwritten/printed text, formulas, and diagrams in the attached image(s) carefully and base your recall question on them.` : ''}
Ask ONE focused active-recall question to test understanding of this chapter/topic. Do not ask multiple questions at once.
${questionStyleInstruction}
${langDirective(settings.language)}`;

      const contents = hasImages
        ? {
            parts: [
              ...noteImages.map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.base64 } })),
              { text: prompt },
            ],
          }
        : prompt;

      const res = await ai.models.generateContent({
        model: settings.model,
        contents,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              evaluation: { type: Type.STRING },
              missingConcepts: { type: Type.ARRAY, items: { type: Type.STRING } },
              correction: { type: Type.STRING },
              weakConceptSummary: { type: Type.STRING },
              nextQuestion: { type: Type.STRING },
              options: { type: Type.ARRAY, items: { type: Type.STRING } },
              correctOptionIndex: { type: Type.INTEGER },
            },
            required: ['evaluation', 'missingConcepts', 'correction', 'weakConceptSummary', 'nextQuestion', 'options', 'correctOptionIndex'],
          },
        },
      });
      recordLocalAiLog('topic_recall', settings.model, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return { status: 200, body: JSON.parse((res.text ?? '{}').trim()) };
    }

    if (pathname === '/api/ai/evaluate-recall') {
      enforceDailyLimit(settings.dailyLimit, settings.language);
      const ai = getClient(settings.language);
      const modeRaw = String((formData ? formData.get('mode') : bodyObj.mode) || 'brain_dump');
      const mode = modeRaw === 'teach_back' ? 'teach_back' : 'brain_dump';
      const subjectName = String((formData ? formData.get('subjectName') : bodyObj.subjectName) || '');
      const chapterName = String((formData ? formData.get('chapterName') : bodyObj.chapterName) || '');
      const topicName = String((formData ? formData.get('topicName') : bodyObj.topicName) || '');
      const targetLabel = [subjectName, chapterName, topicName].filter(Boolean).join(' — ') || 'Selected Chapter';
      const referenceNotes = String((formData ? formData.get('referenceNotes') : bodyObj.referenceNotes) || '');
      const userText = String((formData ? formData.get('userText') : bodyObj.userText) || '');

      const noteImages: Array<{ base64: string; mimeType: string }> = [];
      if (formData) {
        const files = formData.getAll('images');
        for (const f of files) {
          if (f instanceof File && f.type.startsWith('image/')) {
            noteImages.push({ base64: await fileToBase64(f), mimeType: f.type || 'image/jpeg' });
          }
        }
      } else if (Array.isArray(bodyObj.noteImages)) {
        for (const img of bodyObj.noteImages as Array<{ base64?: string; mimeType?: string }>) {
          if (img?.base64) noteImages.push({ base64: img.base64, mimeType: img.mimeType || 'image/jpeg' });
        }
      }

      const hasImages = noteImages.length > 0;
      const referenceBlock = referenceNotes
        ? referenceNotes
        : hasImages
        ? `(See the ${noteImages.length} attached reference note image(s) for the student's source material.)`
        : '(No reference notes supplied; evaluate general conceptual clarity honestly without pretending to read a specific textbook.)';

      const prompt = `Mode: ${mode === 'brain_dump' ? 'Brain Dump / Blurting' : 'Teach-Back Oral/Text Recall'}
Subject / Chapter / Topic: ${targetLabel}
Reference learning material provided by student:
${referenceBlock}
${hasImages ? `Also read every concept, formula, definition, and diagram from the ${noteImages.length} attached note image(s) and compare the student's recall against them accurately.` : ''}

Student's recall/explanation:
${userText}

Identify: correctly recalled concepts, missing concepts (based on supplied material/images or core fundamentals), incorrect/confusing statements, and concepts needing review.
${langDirective(settings.language)}`;

      const contents = hasImages
        ? {
            parts: [
              ...noteImages.map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.base64 } })),
              { text: prompt },
            ],
          }
        : prompt;

      const res = await ai.models.generateContent({
        model: settings.model,
        contents,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              correctlyRecalled: { type: Type.ARRAY, items: { type: Type.STRING } },
              missingConcepts: { type: Type.ARRAY, items: { type: Type.STRING } },
              incorrectStatements: { type: Type.ARRAY, items: { type: Type.STRING } },
              needsFurtherReview: { type: Type.ARRAY, items: { type: Type.STRING } },
              summaryFeedback: { type: Type.STRING },
            },
            required: ['correctlyRecalled', 'missingConcepts', 'incorrectStatements', 'needsFurtherReview', 'summaryFeedback'],
          },
        },
      });
      recordLocalAiLog(mode, settings.model, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return { status: 200, body: JSON.parse((res.text ?? '{}').trim()) };
    }

    if (pathname === '/api/ai/suggest-flashcards') {
      enforceDailyLimit(settings.dailyLimit, settings.language);
      const ai = getClient(settings.language);
      const topicName = String((formData ? formData.get('topicName') : bodyObj.topicName) || '');
      const material = String((formData ? formData.get('material') : bodyObj.material) || '');
      const rawCount = Number((formData ? formData.get('count') : bodyObj.count) || 0);
      const desiredCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.min(25, Math.max(1, Math.round(rawCount))) : 0;

      const noteImages: Array<{ base64: string; mimeType: string }> = [];
      if (formData) {
        const files = formData.getAll('images');
        for (const f of files) {
          if (f instanceof File && f.type.startsWith('image/')) {
            noteImages.push({ base64: await fileToBase64(f), mimeType: f.type || 'image/jpeg' });
          }
        }
      } else if (Array.isArray(bodyObj.noteImages)) {
        for (const img of bodyObj.noteImages as Array<{ base64?: string; mimeType?: string }>) {
          if (img?.base64) noteImages.push({ base64: img.base64, mimeType: img.mimeType || 'image/jpeg' });
        }
      }

      const hasImages = noteImages.length > 0;
      const countInstruction =
        desiredCount > 0
          ? `Target up to ${desiredCount} concise, distinct active-recall flashcards ONLY if the provided notes/images contain enough distinct concepts. If the supplied material supports fewer than ${desiredCount} genuine cards, return fewer cards instead of forcing, repeating, or inventing filler questions.`
          : 'Generate concise, distinct active-recall flashcards (typically 4 to 8, or fewer if the material is short) strictly from the distinct concepts in the provided material/images.';

      const prompt = `Topic / Chapter: "${topicName}"
${countInstruction}
${material ? `Student notes:\n${material}\n` : ''}${
        hasImages
          ? `The student attached ${noteImages.length} note image(s). Read every handwritten/printed concept, formula, definition, and diagram carefully and build flashcards strictly from them and any notes above.\n`
          : ''
      }${langDirective(settings.language)}`;

      const contents = hasImages
        ? {
            parts: [
              ...noteImages.map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.base64 } })),
              { text: prompt },
            ],
          }
        : prompt;

      const res = await ai.models.generateContent({
        model: settings.model,
        contents,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              cards: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    answer: { type: Type.STRING },
                    difficulty: { type: Type.STRING },
                  },
                  required: ['question', 'answer', 'difficulty'],
                },
              },
            },
            required: ['cards'],
          },
        },
      });
      recordLocalAiLog('suggest_flashcards', settings.model, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return { status: 200, body: JSON.parse((res.text ?? '{"cards":[]}').trim()) };
    }

    if (pathname === '/api/ai/suggest-mistake-category') {
      enforceDailyLimit(settings.dailyLimit, settings.language);
      const ai = getClient(settings.language);
      const res = await ai.models.generateContent({
        model: settings.model,
        contents: `Classify this student mistake into one of: conceptual, formula, calculation, reading, logical, recall, careless, time_management.
Question: ${String(bodyObj.questionText || '')}
Attempted: ${String(bodyObj.attempted || '')}
Correct: ${String(bodyObj.correct || '')}
Provide a short diagnostic explanation. ${langDirective(settings.language)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              category: { type: Type.STRING },
              explanation: { type: Type.STRING },
            },
            required: ['category', 'explanation'],
          },
        },
      });
      recordLocalAiLog('mistake_category', settings.model, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return { status: 200, body: JSON.parse((res.text ?? '{}').trim()) };
    }

    if (pathname === '/api/ai/chat') {
      enforceDailyLimit(settings.dailyLimit, settings.language);
      const ai = getClient(settings.language);
      const contextPacket = (bodyObj.clientContext && typeof bodyObj.clientContext === 'object' ? bodyObj.clientContext : {}) as Record<string, unknown>;
      const history = Array.isArray(bodyObj.history) ? (bodyObj.history as Array<{ role: string; content: string }>).slice(-8) : [];
      const message = String(bodyObj.message || '');

      const prompt = `Selected user context (ONLY data explicitly shared for this query):
${JSON.stringify(contextPacket)}

Conversation history:
${history.map((h) => `${String(h.role || 'user').toUpperCase()}: ${String(h.content || '')}`).join('\n')}

Latest student message: ${message}

Rules:
- Use all subjects and chapters present in "masterSyllabus", "incompleteChapters", and "syllabusOverview" (many subjects track progress at the chapter level without sub-topics, so check chapter names and chapter completion percentages across every subject).
- Never invent syllabus topics, exam dates, study hours, or completion percentages not present in the context above.
- If needed data is not in the shared context, inform the student which scope toggle to enable.
- You may propose optional actions (e.g., schedule revision, adjust task) which the student must explicitly confirm before saving.
- ${langDirective(settings.language)}`;

      const res = await ai.models.generateContent({
        model: settings.model,
        contents: prompt,
        config: {
          systemInstruction: 'You are Study OS Assistant — a disciplined, accurate academic coach.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              proposedActions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    actionType: { type: Type.STRING },
                    title: { type: Type.STRING },
                    reason: { type: Type.STRING },
                    topicId: { type: Type.INTEGER },
                    daysOffset: { type: Type.INTEGER },
                  },
                  required: ['actionType', 'title', 'reason'],
                },
              },
            },
            required: ['reply', 'proposedActions'],
          },
        },
      });
      const parsed = JSON.parse((res.text ?? '{"reply":"","proposedActions":[]}').trim());
      const tokens = res.usageMetadata?.totalTokenCount ?? 0;
      recordLocalAiLog('assistant_chat', settings.model, 'success', tokens);
      return {
        status: 200,
        body: {
          reply: parsed.reply,
          proposedActions: parsed.proposedActions || [],
          tokensUsed: tokens,
        },
      };
    }

    return { status: 404, body: { error: `Unknown AI endpoint: ${pathname}` } };
  } catch (err) {
    recordLocalAiLog(pathname.replace('/api/ai/', ''), settings.model, 'error', 0);
    return { status: 502, body: { error: (err as Error)?.message || 'Gemini AI request failed' } };
  }
}
