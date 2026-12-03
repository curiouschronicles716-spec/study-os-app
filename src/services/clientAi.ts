import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { FirestoreStore } from './firestoreStore';

const API_KEY_STORAGE_KEY = 'studyos_gemini_api_key';
const USAGE_LOGS_STORAGE_KEY = 'studyos_ai_usage_logs';
const ALLOWED_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

export interface AiUsageLogEntry {
  id: number;
  request_date: string;
  endpoint: string;
  model: string;
  status: string;
  tokens_estimate: number;
  created_at: string;
}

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

export function getStoredGeminiApiKey(): string {
  try {
    return (localStorage.getItem(API_KEY_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setStoredGeminiApiKey(rawKey: string): string {
  const cleaned = rawKey.trim();
  try {
    if (cleaned) {
      localStorage.setItem(API_KEY_STORAGE_KEY, cleaned);
    } else {
      localStorage.removeItem(API_KEY_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return cleaned;
}

export function hasStoredGeminiApiKey(): boolean {
  return getStoredGeminiApiKey().length > 0;
}

function readUsageLogs(): AiUsageLogEntry[] {
  try {
    const raw = localStorage.getItem(USAGE_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AiUsageLogEntry[]) : [];
  } catch {
    return [];
  }
}

function writeUsageLogs(logs: AiUsageLogEntry[]): void {
  try {
    localStorage.setItem(USAGE_LOGS_STORAGE_KEY, JSON.stringify(logs.slice(0, 60)));
  } catch {
    // ignore storage errors
  }
}

function getTodayUsageCount(logs: AiUsageLogEntry[]): number {
  const today = new Date().toISOString().slice(0, 10);
  return logs.filter((l) => l.request_date === today && l.status === 'success').length;
}

function logOutcome(endpoint: string, model: string, status: string, tokens = 0): void {
  const now = new Date();
  const entry: AiUsageLogEntry = {
    id: Date.now(),
    request_date: now.toISOString().slice(0, 10),
    endpoint,
    model,
    status,
    tokens_estimate: tokens,
    created_at: now.toISOString().replace('T', ' ').slice(0, 19),
  };
  const existing = readUsageLogs();
  writeUsageLogs([entry, ...existing]);
}

function resolveSettings(override?: ClientAiSettings) {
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

function checkQuota(override?: ClientAiSettings): void {
  const settings = resolveSettings(override);
  const logs = readUsageLogs();
  const used = getTodayUsageCount(logs);
  if (used >= settings.dailyLimit) {
    throw new Error(
      `Daily AI request limit (${settings.dailyLimit}) reached. Increase the limit in Settings -> AI Configuration.`
    );
  }
}

function getClient(lang = 'bn'): GoogleGenAI {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      lang === 'bn'
        ? 'Gemini API Key সেট করা নেই — Settings -> AI কনফিগারেশন থেকে আপনার API Key সংরক্ষণ করুন।'
        : 'Gemini API Key is not set — save your API key in Settings -> AI Configuration.'
    );
  }
  return new GoogleGenAI({ apiKey });
}

function langDirective(lang: string): string {
  return lang === 'bn'
    ? 'Respond primarily in natural, clear Bengali (বাংলা), keeping technical/subject terms clear where helpful.'
    : 'Respond in clear, concise English.';
}

function isTransientAiError(err: unknown): boolean {
  const errObj = err as { name?: string; message?: string; status?: number };
  const msg = `${errObj?.name || ''} ${errObj?.message || ''}`;
  const statusCode = errObj?.status;
  return (
    statusCode === 404 ||
    statusCode === 429 ||
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    /not found|unsupported|unavailable|high demand|quota|resource_exhausted|overloaded|timed out|timeout|abort|etimedout|econnreset|network/i.test(
      msg
    )
  );
}

function formatGeminiError(err: unknown): Error {
  const raw = (err as Error)?.message || String(err || 'Gemini AI request failed');
  let cleanMsg = raw.trim();
  if (cleanMsg.startsWith('{')) {
    try {
      const parsed = JSON.parse(cleanMsg) as { error?: { message?: string } };
      if (parsed?.error?.message) {
        cleanMsg = parsed.error.message;
      }
    } catch {
      // keep raw message
    }
  }
  if (/API key not valid|API_KEY_INVALID|invalid api key|PERMISSION_DENIED/i.test(cleanMsg)) {
    return new Error('Gemini API Key সঠিক নয় বা অনুমতি নেই। Settings -> AI Configuration থেকে সঠিক Key দিন।');
  }
  if (/high demand|overloaded|UNAVAILABLE/i.test(cleanMsg)) {
    return new Error('Gemini model is temporarily busy (high demand). Please try again in a few seconds.');
  }
  return new Error(cleanMsg || 'Gemini AI request failed');
}

function parseJsonSafe<T>(rawText: string | undefined, fallback: T): T {
  let s = (rawText ?? '').trim();
  if (!s) return fallback;
  if (s.startsWith('```')) {
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  }
  try {
    return JSON.parse(s) as T;
  } catch {
    const startIdx = s.indexOf('{');
    const endIdx = s.lastIndexOf('}');
    if (startIdx >= 0 && endIdx > startIdx) {
      return JSON.parse(s.slice(startIdx, endIdx + 1)) as T;
    }
    throw new Error('AI returned an invalid JSON format. Please try again.');
  }
}

async function generateWithFallback(
  ai: GoogleGenAI,
  primaryModel: string,
  buildParams: (model: string) => Parameters<GoogleGenAI['models']['generateContent']>[0],
  preferredOrder?: string[]
) {
  const candidates = Array.from(new Set([...(preferredOrder ?? []), primaryModel, ...ALLOWED_MODELS]));
  let lastErr: unknown = null;

  for (let i = 0; i < candidates.length; i++) {
    const candidateModel = candidates[i];
    try {
      const baseParams = buildParams(candidateModel);
      const existingConfig = (baseParams.config ?? {}) as Record<string, unknown>;
      const needsDefaultLowThinking = candidateModel === 'gemini-4-hydrogen' && !existingConfig.thinkingConfig;
      const response = await ai.models.generateContent({
        ...baseParams,
        config: {
          ...existingConfig,
          ...(needsDefaultLowThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          abortSignal:
            typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
              ? AbortSignal.timeout(20000)
              : undefined,
        },
      });
      return { response, modelUsed: candidateModel };
    } catch (err) {
      lastErr = err;
      if (!isTransientAiError(err)) {
        throw formatGeminiError(err);
      }
      if (i < candidates.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }

  throw formatGeminiError(lastErr);
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function handleClientAiRequest(
  pathname: string,
  init: RequestInit | undefined,
  store: FirestoreStore | null
): Promise<{ status: number; body: unknown }> {
  const clientSettings = (store?.getAiClientSettings() ?? undefined) as ClientAiSettings | undefined;
  const settings = resolveSettings(clientSettings);

  if (pathname === '/api/ai/status') {
    const logs = readUsageLogs();
    const s = store?.getSettingsDto();
    return {
      status: 200,
      body: {
        keyConfigured: hasStoredGeminiApiKey(),
        source: 'local',
        model: s?.ai_model || settings.model,
        dailyLimit: s?.ai_daily_limit || settings.dailyLimit,
        usedToday: getTodayUsageCount(logs),
        logs: logs.slice(0, 20),
      },
    };
  }

  let parsedReqBody: Record<string, unknown> = {};
  let formData: FormData | undefined;
  if (init?.body instanceof FormData) {
    formData = init.body;
  } else if (typeof init?.body === 'string' && init.body.trim()) {
    try {
      parsedReqBody = JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      parsedReqBody = {};
    }
  }

  try {
    if (pathname === '/api/ai/test') {
      const ai = getClient(settings.language);
      const { response: res, modelUsed } = await generateWithFallback(
        ai,
        settings.model,
        (model) => ({
          model,
          contents: 'Reply with OK in one word.',
          config: model === 'gemini-4-hydrogen' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : undefined,
        }),
        settings.model === 'gemini-4-hydrogen'
          ? ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']
          : ['gemini-3.1-flash-lite', 'gemini-4-hydrogen']
      );
      logOutcome('test_connection', modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return {
        status: 200,
        body: {
          connected: true,
          model: modelUsed,
          responseText: (res.text ?? 'OK').trim(),
        },
      };
    }

    if (pathname === '/api/ai/extract-syllabus') {
      checkQuota(clientSettings);
      const ai = getClient(settings.language);
      let combinedText = formData ? String(formData.get('text') || '').trim() : String(parsedReqBody.text || '').trim();
      let fileBase64: string | undefined;
      let mimeType: string | undefined;

      const fileEntry = formData?.get('file');
      if (fileEntry instanceof File) {
        const nameLower = fileEntry.name.toLowerCase();
        const isTextOrJson =
          fileEntry.type === 'application/json' ||
          fileEntry.type.startsWith('text/') ||
          nameLower.endsWith('.json') ||
          nameLower.endsWith('.txt') ||
          nameLower.endsWith('.md') ||
          nameLower.endsWith('.csv');
        if (isTextOrJson) {
          const txt = await fileEntry.text();
          combinedText = [combinedText, `Uploaded file (${fileEntry.name}):\n${txt}`].filter(Boolean).join('\n\n');
        } else {
          fileBase64 = await fileToBase64(fileEntry);
          mimeType = fileEntry.type || (nameLower.endsWith('.pdf') ? 'application/pdf' : 'image/png');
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

      const { response: res, modelUsed } = await generateWithFallback(ai, settings.model, (model) => ({
        model,
        contents: { parts },
        config: {
          systemInstruction:
            'You are a strict syllabus parser. Extract only subjects, chapters, and optional topics clearly evidenced in the user material.',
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
      }));

      const parsed = parseJsonSafe(res.text, { subjects: [] });
      logOutcome('extract_syllabus', modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return { status: 200, body: parsed };
    }

    if (pathname === '/api/ai/audit') {
      const auditType = String(parsedReqBody.auditType || 'daily') as 'daily' | 'weekly' | 'monthly' | 'timeline';
      const targetKey = String(parsedReqBody.targetKey || new Date().toISOString().slice(0, 10));
      if (!settings.sharePlans && auditType !== 'timeline') {
        throw new Error('Plan data sharing with AI is disabled in Settings -> AI Configuration.');
      }
      if (!settings.shareTimeline && auditType === 'timeline') {
        throw new Error('Timeline data sharing with AI is disabled in Settings -> AI Configuration.');
      }
      checkQuota(clientSettings);
      const ai = getClient(settings.language);
      const ctxPayload = store ? store.buildAiContextForEndpoint(pathname, parsedReqBody) : {};
      const deterministicData = ctxPayload.clientContext || {};

      const prompt = `Audit the student's ${auditType} plan/timeline strictly using the verified metrics below.
Never invent numbers, topics, or deadlines. If tasks or data are missing, state clearly that the plan is incomplete.
Check workload realism, break balance, subject diversity, unfinished carryover, and exam deadline feasibility.
${langDirective(settings.language)}

Verified deterministic metrics JSON:
${JSON.stringify(deterministicData)}`;

      const { response: res, modelUsed } = await generateWithFallback(ai, settings.model, (model) => ({
        model,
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
              riskLevel: { type: Type.STRING, description: "Exactly one of: 'Good', 'Needs Attention', 'High Risk'" },
              recommendedChanges: { type: Type.ARRAY, items: { type: Type.STRING } },
              expectedResultIfNoChanges: { type: Type.STRING },
              proposedActions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    actionType: {
                      type: Type.STRING,
                      description: "One of: 'reduce_scope', 'add_break', 'add_revision', 'reschedule_task', 'prioritize_topic'",
                    },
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
      }));

      const summary = parseJsonSafe<Record<string, unknown>>(res.text, {});
      logOutcome(`audit_${auditType}`, modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      const out = {
        id: Date.now(),
        reportType: `audit_${auditType}`,
        targetKey,
        riskLevel: summary.riskLevel,
        summary,
        metrics: deterministicData,
      };
      if (store) await store.persistAiResult(pathname, parsedReqBody, out).catch(() => {});
      return { status: 200, body: out };
    }

    if (pathname === '/api/ai/performance') {
      if (!settings.shareAnalytics) {
        throw new Error('Analytics data sharing with AI is disabled in Settings -> AI Configuration.');
      }
      const periodType = String(parsedReqBody.periodType || 'daily') as 'daily' | 'weekly' | 'monthly';
      const targetKey = String(parsedReqBody.targetKey || new Date().toISOString().slice(0, 10));
      checkQuota(clientSettings);
      const ai = getClient(settings.language);
      const ctxPayload = store ? store.buildAiContextForEndpoint(pathname, parsedReqBody) : {};
      const metrics = ctxPayload.clientContext || {};

      const prompt = `Analyze the student's ${periodType} academic performance using ONLY the recorded metrics below.
Clearly separate recorded facts from AI interpretations. Do not draw strong long-term conclusions if there are only 1-2 days of data.
${langDirective(settings.language)}

Recorded metrics JSON:
${JSON.stringify(metrics)}`;

      const { response: res, modelUsed } = await generateWithFallback(ai, settings.model, (model) => ({
        model,
        contents: prompt,
        config: {
          systemInstruction:
            'You are an objective, supportive Study OS Performance Analyst. Separate facts from interpretation.',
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
      }));

      const summary = parseJsonSafe<Record<string, unknown>>(res.text, {});
      logOutcome(`perf_${periodType}`, modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      const out = {
        id: Date.now(),
        reportType: `perf_${periodType}`,
        targetKey,
        summary,
        metrics,
      };
      if (store) await store.persistAiResult(pathname, parsedReqBody, out).catch(() => {});
      return { status: 200, body: out };
    }

    if (pathname === '/api/ai/topic-recall') {
      checkQuota(clientSettings);
      const ai = getClient(settings.language);
      const noteImages: Array<{ base64: string; mimeType: string }> = [];
      if (formData) {
        const files = formData.getAll('images');
        for (const f of files) {
          if (f instanceof File) {
            noteImages.push({ base64: await fileToBase64(f), mimeType: f.type || 'image/jpeg' });
          }
        }
      } else if (Array.isArray(parsedReqBody.noteImages)) {
        for (const img of parsedReqBody.noteImages as Array<{ base64?: string; mimeType?: string }>) {
          if (img?.base64) noteImages.push({ base64: img.base64, mimeType: img.mimeType || 'image/jpeg' });
        }
      }

      const subjectName = formData ? String(formData.get('subjectName') || '') : String(parsedReqBody.subjectName || '');
      const chapterName = formData ? String(formData.get('chapterName') || '') : String(parsedReqBody.chapterName || '');
      const topicName = formData ? String(formData.get('topicName') || '') : String(parsedReqBody.topicName || '');
      const questionTypeRaw = formData ? String(formData.get('questionType') || '') : String(parsedReqBody.questionType || '');
      const notes = formData ? String(formData.get('notes') || '') : String(parsedReqBody.notes || '');
      const previousQuestion = formData
        ? String(formData.get('previousQuestion') || '')
        : String(parsedReqBody.previousQuestion || '');
      const userAnswer = formData ? String(formData.get('userAnswer') || '') : String(parsedReqBody.userAnswer || '');

      const hasImages = noteImages.length > 0;
      const questionType =
        questionTypeRaw === 'mcq_with_option' || questionTypeRaw === 'mcq_no_option'
          ? questionTypeRaw
          : 'short_question';
      const targetLabel = [chapterName, topicName].filter(Boolean).join(' — ') || 'Selected Chapter';

      const questionStyleInstruction =
        questionType === 'mcq_with_option'
          ? 'Question format MUST be MCQ (With Option): generate ONE focused multiple-choice question in "nextQuestion" and provide EXACTLY 4 distinct answer choices in "options" (without A/B/C/D prefixes), plus set "correctOptionIndex" to 0, 1, 2, or 3.'
          : questionType === 'mcq_no_option'
          ? 'Question format MUST be MCQ-style WITHOUT options (the student will type the exact short answer): generate ONE crisp factual/conceptual question in "nextQuestion" that has a concise 1-word/phrase/formula answer, do NOT reveal options, set "options" to [] and "correctOptionIndex" to -1.'
          : 'Question format MUST be Short Question: generate ONE focused short conceptual/analytical question in "nextQuestion" requiring a 1-3 sentence explanation. Set "options" to [] and "correctOptionIndex" to -1.';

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

      const { response: res, modelUsed } = await generateWithFallback(ai, settings.model, (model) => ({
        model,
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
            required: [
              'evaluation',
              'missingConcepts',
              'correction',
              'weakConceptSummary',
              'nextQuestion',
              'options',
              'correctOptionIndex',
            ],
          },
        },
      }));
      logOutcome('topic_recall', modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return { status: 200, body: parseJsonSafe<Record<string, unknown>>(res.text, {}) };
    }

    if (pathname === '/api/ai/evaluate-recall') {
      checkQuota(clientSettings);
      const ai = getClient(settings.language);
      const noteImages: Array<{ base64: string; mimeType: string }> = [];
      if (formData) {
        const files = formData.getAll('images');
        for (const f of files) {
          if (f instanceof File) {
            noteImages.push({ base64: await fileToBase64(f), mimeType: f.type || 'image/jpeg' });
          }
        }
      } else if (Array.isArray(parsedReqBody.noteImages)) {
        for (const img of parsedReqBody.noteImages as Array<{ base64?: string; mimeType?: string }>) {
          if (img?.base64) noteImages.push({ base64: img.base64, mimeType: img.mimeType || 'image/jpeg' });
        }
      }

      const mode = (formData ? String(formData.get('mode') || '') : String(parsedReqBody.mode || '')) === 'teach_back'
        ? 'teach_back'
        : 'brain_dump';
      const subjectName = formData ? String(formData.get('subjectName') || '') : String(parsedReqBody.subjectName || '');
      const chapterName = formData ? String(formData.get('chapterName') || '') : String(parsedReqBody.chapterName || '');
      const topicName = formData ? String(formData.get('topicName') || '') : String(parsedReqBody.topicName || '');
      const referenceNotes = formData
        ? String(formData.get('referenceNotes') || '')
        : String(parsedReqBody.referenceNotes || '');
      const userText = formData ? String(formData.get('userText') || '') : String(parsedReqBody.userText || '');

      const hasImages = noteImages.length > 0;
      const targetLabel = [subjectName, chapterName, topicName].filter(Boolean).join(' — ') || 'Selected Chapter';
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

      const { response: res, modelUsed } = await generateWithFallback(ai, settings.model, (model) => ({
        model,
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
      }));
      logOutcome(mode, modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return { status: 200, body: parseJsonSafe<Record<string, unknown>>(res.text, {}) };
    }

    if (pathname === '/api/ai/suggest-flashcards') {
      checkQuota(clientSettings);
      const ai = getClient(settings.language);
      const noteImages: Array<{ base64: string; mimeType: string }> = [];
      if (formData) {
        const files = formData.getAll('images');
        for (const f of files) {
          if (f instanceof File) {
            noteImages.push({ base64: await fileToBase64(f), mimeType: f.type || 'image/jpeg' });
          }
        }
      } else if (Array.isArray(parsedReqBody.noteImages)) {
        for (const img of parsedReqBody.noteImages as Array<{ base64?: string; mimeType?: string }>) {
          if (img?.base64) noteImages.push({ base64: img.base64, mimeType: img.mimeType || 'image/jpeg' });
        }
      }

      const topicName = formData ? String(formData.get('topicName') || '') : String(parsedReqBody.topicName || '');
      const material = formData ? String(formData.get('material') || '') : String(parsedReqBody.material || '');
      const rawCount = formData ? formData.get('count') : parsedReqBody.count;
      const count = rawCount !== null && rawCount !== undefined ? Number(rawCount) : undefined;
      const desiredCount =
        count !== undefined && Number.isFinite(count) && count > 0 ? Math.min(25, Math.max(1, Math.round(count))) : 0;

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

      const { response: res, modelUsed } = await generateWithFallback(ai, settings.model, (model) => ({
        model,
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
      }));
      logOutcome('suggest_flashcards', modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return { status: 200, body: parseJsonSafe(res.text, { cards: [] }) };
    }

    if (pathname === '/api/ai/suggest-mistake-category') {
      checkQuota(clientSettings);
      const ai = getClient(settings.language);
      const questionText = String(parsedReqBody.questionText || '');
      const attempted = String(parsedReqBody.attempted || '');
      const correct = String(parsedReqBody.correct || '');

      const { response: res, modelUsed } = await generateWithFallback(ai, settings.model, (model) => ({
        model,
        contents: `Classify this student mistake into one of: conceptual, formula, calculation, reading, logical, recall, careless, time_management.
Question: ${questionText}
Attempted: ${attempted}
Correct: ${correct}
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
      }));
      logOutcome('mistake_category', modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
      return { status: 200, body: parseJsonSafe<Record<string, unknown>>(res.text, {}) };
    }

    if (pathname === '/api/ai/chat') {
      const conversationId = Number(parsedReqBody.conversationId);
      const message = String(parsedReqBody.message || '').trim();
      if (!conversationId || !message) {
        return { status: 400, body: { error: 'conversationId and message required' } };
      }
      checkQuota(clientSettings);
      const ai = getClient(settings.language);
      const ctxPayload = store ? store.buildAiContextForEndpoint(pathname, parsedReqBody) : {};
      const contextPacket = ctxPayload.clientContext || {};
      const history = Array.isArray(ctxPayload.history) ? ctxPayload.history.slice(-8) : [];

      const prompt = `Selected user context (ONLY data explicitly shared for this query):
${JSON.stringify(contextPacket)}

Conversation history:
${history.map((h) => `${h.role.toUpperCase()}: ${h.content}`).join('\n')}

Latest student message: ${message}

Rules:
- Use all subjects and chapters present in "masterSyllabus", "incompleteChapters", and "syllabusOverview" (many subjects track progress at the chapter level without sub-topics, so check chapter names and chapter completion percentages across every subject).
- Never invent syllabus topics, exam dates, study hours, or completion percentages not present in the context above.
- If needed data is not in the shared context, inform the student which scope toggle to enable.
- You may propose optional actions (e.g., schedule revision, adjust task) which the student must explicitly confirm before saving.
- ${langDirective(settings.language)}`;

      const { response: res, modelUsed } = await generateWithFallback(ai, settings.model, (model) => ({
        model,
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
      }));

      const parsed = parseJsonSafe<{ reply: string; proposedActions: Array<Record<string, unknown>> }>(res.text, {
        reply: '',
        proposedActions: [],
      });
      const tokens = res.usageMetadata?.totalTokenCount ?? 0;
      logOutcome('assistant_chat', modelUsed, 'success', tokens);

      const out = {
        reply: parsed.reply,
        proposedActions: parsed.proposedActions || [],
        tokensUsed: tokens,
      };
      if (store) await store.persistAiResult(pathname, parsedReqBody, out).catch(() => {});
      return { status: 200, body: out };
    }

    return { status: 404, body: { error: `Unknown AI endpoint: ${pathname}` } };
  } catch (err) {
    const cleanErr = formatGeminiError(err);
    logOutcome(pathname.replace(/^\/api\/ai\//, ''), settings.model, 'error', 0);
    return { status: 400, body: { error: cleanErr.message } };
  }
}
