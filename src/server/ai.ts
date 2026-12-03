import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { db } from './db.ts';
import {
  computeDailyMetrics,
  computeRangeMetrics,
  computeSyllabusOverview,
  computeTimelineFeasibility,
} from './metrics.ts';

const ALLOWED_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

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

function getAiSettings(override?: ClientAiSettings) {
  let row: Record<string, unknown> | undefined;
  try {
    row = db.prepare('SELECT * FROM user_settings WHERE id = 1').get() as Record<string, unknown> | undefined;
  } catch {
    row = undefined;
  }
  const modelRaw = String(override?.model ?? override?.ai_model ?? row?.ai_model ?? 'gemini-4-hydrogen');
  const model = (ALLOWED_MODELS as readonly string[]).includes(modelRaw) ? modelRaw : 'gemini-4-hydrogen';
  const toBool = (val: unknown, fallback: boolean) => {
    if (val === undefined) return fallback;
    if (typeof val === 'boolean') return val;
    return Number(val) === 1;
  };
  return {
    model,
    language: String(override?.language ?? row?.language ?? 'bn'),
    dailyLimit: Number(override?.dailyLimit ?? override?.ai_daily_limit ?? row?.ai_daily_limit ?? 60),
    shareSyllabus: toBool(override?.shareSyllabus ?? override?.ai_share_syllabus, Number(row?.ai_share_syllabus ?? 1) === 1),
    shareTimeline: toBool(override?.shareTimeline ?? override?.ai_share_timeline, Number(row?.ai_share_timeline ?? 1) === 1),
    sharePlans: toBool(override?.sharePlans ?? override?.ai_share_plans, Number(row?.ai_share_plans ?? 1) === 1),
    shareRevisions: toBool(override?.shareRevisions ?? override?.ai_share_revisions, Number(row?.ai_share_revisions ?? 1) === 1),
    shareMistakes: toBool(override?.shareMistakes ?? override?.ai_share_mistakes, Number(row?.ai_share_mistakes ?? 1) === 1),
    shareAnalytics: toBool(override?.shareAnalytics ?? override?.ai_share_analytics, Number(row?.ai_share_analytics ?? 1) === 1),
  };
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '' || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets. Please set GEMINI_API_KEY in Settings -> Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 22000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function checkAndLogQuota(endpoint: string, model: string, override?: ClientAiSettings): void {
  const settings = getAiSettings(override);
  const today = new Date().toISOString().slice(0, 10);
  try {
    const countRow = db
      .prepare("SELECT COUNT(*) as c FROM ai_request_logs WHERE request_date = ? AND status = 'success'")
      .get(today) as { c: number };
    if (countRow.c >= settings.dailyLimit) {
      throw new Error(`Daily AI request limit (${settings.dailyLimit}) reached. Adjust the limit in Settings -> AI Configuration if needed.`);
    }
    db.prepare(`
      INSERT INTO ai_request_logs (request_date, endpoint, model, status, tokens_estimate)
      VALUES (?, ?, ?, 'pending', 0)
    `).run(today, endpoint, model);
  } catch (err) {
    if (err instanceof Error && err.message.includes('Daily AI request limit')) {
      throw err;
    }
  }
}

function logOutcome(endpoint: string, model: string, status: string, tokens = 0): void {
  const today = new Date().toISOString().slice(0, 10);
  try {
    db.prepare(`
      INSERT INTO ai_request_logs (request_date, endpoint, model, status, tokens_estimate)
      VALUES (?, ?, ?, ?, ?)
    `).run(today, endpoint, model, status, tokens);
  } catch {
    // Ignore SQLite log failure in stateless mode
  }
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
    /not found|unsupported|unavailable|high demand|quota|resource_exhausted|overloaded|timed out|timeout|abort|etimedout|econnreset|network/i.test(msg)
  );
}

function formatGeminiError(err: unknown): Error {
  const raw = (err as Error)?.message || String(err || 'Gemini AI request failed');
  let cleanMsg = raw.trim();
  if (cleanMsg.startsWith('{')) {
    try {
      const parsed = JSON.parse(cleanMsg) as { error?: { message?: string; status?: string; code?: number } };
      if (parsed?.error?.message) {
        cleanMsg = parsed.error.message;
      }
    } catch {
      // keep raw message
    }
  }
  if (/API key not valid|API_KEY_INVALID|invalid api key/i.test(cleanMsg)) {
    return new Error('Server GEMINI_API_KEY is invalid or revoked. Update GEMINI_API_KEY in AI Studio Settings -> Secrets.');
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
  const candidates = Array.from(
    new Set([...(preferredOrder ?? []), primaryModel, ...ALLOWED_MODELS])
  );
  let lastErr: unknown = null;

  for (let i = 0; i < candidates.length; i++) {
    const candidateModel = candidates[i];
    try {
      const baseParams = buildParams(candidateModel);
      const timeoutMs = candidateModel.includes('transcribe') ? 15000 : 16000;
      const existingConfig = (baseParams.config ?? {}) as Record<string, unknown>;
      const needsDefaultLowThinking =
        candidateModel === 'gemini-4-hydrogen' && !existingConfig.thinkingConfig;
      const response = await ai.models.generateContent({
        ...baseParams,
        config: {
          ...existingConfig,
          ...(needsDefaultLowThinking
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          abortSignal:
            typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
              ? AbortSignal.timeout(timeoutMs)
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

export async function testAiConnection(clientSettings?: ClientAiSettings) {
  const settings = getAiSettings(clientSettings);
  const ai = getClient();
  try {
    const { response: res, modelUsed } = await generateWithFallback(
      ai,
      settings.model,
      (model) => ({
        model,
        contents: 'Reply with OK in one word.',
        config:
          model === 'gemini-4-hydrogen'
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : undefined,
      }),
      settings.model === 'gemini-4-hydrogen'
        ? ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']
        : ['gemini-3.1-flash-lite', 'gemini-4-hydrogen']
    );
    logOutcome('test_connection', modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
    return {
      connected: true,
      model: modelUsed,
      responseText: (res.text ?? 'OK').trim(),
    };
  } catch (err) {
    logOutcome('test_connection', settings.model, 'error', 0);
    throw formatGeminiError(err);
  }
}

export async function extractSyllabusWithGemini(input: {
  text?: string;
  fileBase64?: string;
  mimeType?: string;
  clientSettings?: ClientAiSettings;
}) {
  const settings = getAiSettings(input.clientSettings);
  checkAndLogQuota('extract_syllabus', settings.model, input.clientSettings);
  const ai = getClient();

  const parts: Array<Record<string, unknown>> = [];
  if (input.fileBase64 && input.mimeType) {
    parts.push({
      inlineData: {
        mimeType: input.mimeType,
        data: input.fileBase64,
      },
    });
  }
  parts.push({
    text: `Extract a clean hierarchical academic syllabus (Subject -> Chapter -> optional Topics) from the provided material.
Subject and Chapters are important; Topics are OPTIONAL — if the material only lists Subject and Chapters (without sub-topics), leave topics as an empty array [].
Estimate chapter size_level ('small'|'medium'|'large') and difficulty ('easy'|'medium'|'hard') if clear, and if topics exist estimate duration in minutes (default 60-150), difficulty, and importance ('low'|'medium'|'high'|'critical').
Do NOT invent chapters or topics that are not present in the provided input.
${input.text ? `\nProvided text:\n${input.text}` : ''}`,
  });

  try {
    const { response: res, modelUsed } = await generateWithFallback(ai, settings.model, (model) => ({
      model,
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
    }));

    const parsed = parseJsonSafe(res.text, { subjects: [] });
    logOutcome('extract_syllabus', modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
    return parsed;
  } catch (err) {
    logOutcome('extract_syllabus', settings.model, 'error', 0);
    throw formatGeminiError(err);
  }
}

export async function auditPlanWithGemini(
  auditType: 'daily' | 'weekly' | 'monthly' | 'timeline',
  targetKey: string,
  clientContext?: Record<string, unknown>,
  clientSettings?: ClientAiSettings
) {
  const settings = getAiSettings(clientSettings);
  if (!settings.sharePlans && auditType !== 'timeline') {
    throw new Error('Plan data sharing with AI is disabled in Settings -> AI Configuration.');
  }
  if (!settings.shareTimeline && auditType === 'timeline') {
    throw new Error('Timeline data sharing with AI is disabled in Settings -> AI Configuration.');
  }
  checkAndLogQuota(`audit_${auditType}`, settings.model, clientSettings);
  const ai = getClient();

  let deterministicData: Record<string, unknown> = {};
  if (clientContext && typeof clientContext === 'object') {
    deterministicData = clientContext;
  } else if (auditType === 'daily') {
    deterministicData = computeDailyMetrics(targetKey);
  } else if (auditType === 'weekly') {
    const start = new Date(targetKey);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    deterministicData = {
      range: computeRangeMetrics(targetKey, end.toISOString().slice(0, 10)),
      upcomingExams: computeTimelineFeasibility().exams,
    };
  } else if (auditType === 'monthly') {
    const start = `${targetKey}-01`;
    const dt = new Date(`${targetKey}-01`);
    dt.setMonth(dt.getMonth() + 1);
    dt.setDate(0);
    const end = dt.toISOString().slice(0, 10);
    const plan = db.prepare("SELECT * FROM study_plans WHERE plan_type = 'monthly' AND period_key = ?").get(targetKey);
    deterministicData = {
      monthlyPlan: plan ?? null,
      range: computeRangeMetrics(start, end),
      timeline: computeTimelineFeasibility(),
    };
  } else {
    deterministicData = computeTimelineFeasibility();
  }

  const prompt = `Audit the student's ${auditType} plan/timeline strictly using the verified metrics below.
Never invent numbers, topics, or deadlines. If tasks or data are missing, state clearly that the plan is incomplete.
Check workload realism, break balance, subject diversity, unfinished carryover, and exam deadline feasibility.
${langDirective(settings.language)}

Verified deterministic metrics JSON:
${JSON.stringify(deterministicData)}`;

  try {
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
                  actionType: { type: Type.STRING, description: "One of: 'reduce_scope', 'add_break', 'add_revision', 'reschedule_task', 'prioritize_topic'" },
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
    const tokens = res.usageMetadata?.totalTokenCount ?? 0;
    logOutcome(`audit_${auditType}`, modelUsed, 'success', tokens);

    let reportId = Date.now();
    if (!clientContext) {
      const saved = db.prepare(`
        INSERT INTO ai_analysis_reports (report_type, target_key, risk_level, summary_json, metrics_json)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        `audit_${auditType}`,
        targetKey,
        String(summary.riskLevel || 'Needs Attention'),
        JSON.stringify(summary),
        JSON.stringify(deterministicData)
      );
      reportId = Number(saved.lastInsertRowid);
    }

    return {
      id: reportId,
      reportType: `audit_${auditType}`,
      targetKey,
      riskLevel: summary.riskLevel,
      summary,
      metrics: deterministicData,
    };
  } catch (err) {
    logOutcome(`audit_${auditType}`, settings.model, 'error', 0);
    throw formatGeminiError(err);
  }
}

export async function analyzePerformanceWithGemini(
  periodType: 'daily' | 'weekly' | 'monthly',
  targetKey: string,
  clientContext?: Record<string, unknown>,
  clientSettings?: ClientAiSettings
) {
  const settings = getAiSettings(clientSettings);
  if (!settings.shareAnalytics) {
    throw new Error('Analytics data sharing with AI is disabled in Settings -> AI Configuration.');
  }
  checkAndLogQuota(`perf_${periodType}`, settings.model, clientSettings);
  const ai = getClient();

  let metrics: Record<string, unknown> = {};
  if (clientContext && typeof clientContext === 'object') {
    metrics = clientContext;
  } else if (periodType === 'daily') {
    metrics = computeDailyMetrics(targetKey);
  } else if (periodType === 'weekly') {
    const d = new Date(targetKey);
    const end = new Date(d);
    end.setDate(end.getDate() + 6);
    metrics = {
      range: computeRangeMetrics(targetKey, end.toISOString().slice(0, 10)),
      syllabus: computeSyllabusOverview(),
    };
  } else {
    const start = `${targetKey}-01`;
    const dt = new Date(start);
    dt.setMonth(dt.getMonth() + 1);
    dt.setDate(0);
    metrics = {
      range: computeRangeMetrics(start, dt.toISOString().slice(0, 10)),
      timeline: computeTimelineFeasibility(),
    };
  }

  const prompt = `Analyze the student's ${periodType} academic performance using ONLY the recorded metrics below.
Clearly separate recorded facts from AI interpretations. Do not draw strong long-term conclusions if there are only 1-2 days of data.
${langDirective(settings.language)}

Recorded metrics JSON:
${JSON.stringify(metrics)}`;

  try {
    const { response: res, modelUsed } = await generateWithFallback(ai, settings.model, (model) => ({
      model,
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
    }));

    const summary = parseJsonSafe<Record<string, unknown>>(res.text, {});
    logOutcome(`perf_${periodType}`, modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);

    let reportId = Date.now();
    if (!clientContext) {
      const saved = db.prepare(`
        INSERT INTO ai_analysis_reports (report_type, target_key, risk_level, summary_json, metrics_json)
        VALUES (?, ?, 'info', ?, ?)
      `).run(`perf_${periodType}`, targetKey, JSON.stringify(summary), JSON.stringify(metrics));
      reportId = Number(saved.lastInsertRowid);
    }

    return {
      id: reportId,
      reportType: `perf_${periodType}`,
      targetKey,
      summary,
      metrics,
    };
  } catch (err) {
    logOutcome(`perf_${periodType}`, settings.model, 'error', 0);
    throw formatGeminiError(err);
  }
}

export async function runTopicRecallTurn(input: {
  chapterName?: string;
  topicName: string;
  subjectName: string;
  questionType?: 'short_question' | 'mcq_with_option' | 'mcq_no_option' | string;
  notes?: string;
  previousQuestion?: string;
  userAnswer?: string;
  noteImages?: Array<{ base64: string; mimeType: string }>;
  clientSettings?: ClientAiSettings;
}) {
  const settings = getAiSettings(input.clientSettings);
  checkAndLogQuota('topic_recall', settings.model, input.clientSettings);
  const ai = getClient();

  const noteImages = Array.isArray(input.noteImages) ? input.noteImages : [];
  const hasImages = noteImages.length > 0;
  const questionType =
    input.questionType === 'mcq_with_option' || input.questionType === 'mcq_no_option'
      ? input.questionType
      : 'short_question';
  const targetLabel = [input.chapterName, input.topicName].filter(Boolean).join(' — ') || 'Selected Chapter';

  const questionStyleInstruction =
    questionType === 'mcq_with_option'
      ? 'Question format MUST be MCQ (With Option): generate ONE focused multiple-choice question in "nextQuestion" and provide EXACTLY 4 distinct answer choices in "options" (without A/B/C/D prefixes), plus set "correctOptionIndex" to 0, 1, 2, or 3.'
      : questionType === 'mcq_no_option'
      ? 'Question format MUST be MCQ-style WITHOUT options (the student will type the exact short answer): generate ONE crisp factual/conceptual question in "nextQuestion" that has a concise 1-word/phrase/formula answer, do NOT reveal options, set "options" to [] and "correctOptionIndex" to -1.'
      : 'Question format MUST be Short Question: generate ONE focused short conceptual/analytical question in "nextQuestion" requiring a 1-3 sentence explanation. Set "options" to [] and "correctOptionIndex" to -1.';

  const isEvaluating = Boolean(input.previousQuestion && input.userAnswer);
  const prompt = isEvaluating
    ? `Subject: ${input.subjectName} | Chapter/Topic: ${targetLabel}
Question asked: ${input.previousQuestion}
Student's answer: ${input.userAnswer}
${input.notes ? `Student notes: ${input.notes}` : ''}
${hasImages ? `The student attached ${noteImages.length} note image(s). Read all handwritten/printed text, formulas, and diagrams in the attached image(s) carefully.` : ''}
Evaluate the student's answer concisely, identify missing concepts, provide a brief correction, suggest a weak concept summary if needed, and ask ONE next recall question.
${questionStyleInstruction}
${langDirective(settings.language)}`
    : `Subject: ${input.subjectName} | Chapter/Topic: ${targetLabel}
${input.notes ? `Student notes: ${input.notes}` : ''}
${hasImages ? `The student attached ${noteImages.length} note image(s). Read all handwritten/printed text, formulas, and diagrams in the attached image(s) carefully and base your recall question on them.` : ''}
Ask ONE focused active-recall question to test understanding of this chapter/topic. Do not ask multiple questions at once.
${questionStyleInstruction}
${langDirective(settings.language)}`;

  const contents = hasImages
    ? {
        parts: [
          ...noteImages.map((img) => ({
            inlineData: {
              mimeType: img.mimeType || 'image/jpeg',
              data: img.base64,
            },
          })),
          { text: prompt },
        ],
      }
    : prompt;

  try {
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
    return parseJsonSafe<Record<string, unknown>>(res.text, {});
  } catch (err) {
    logOutcome('topic_recall', settings.model, 'error', 0);
    throw formatGeminiError(err);
  }
}

export async function evaluateBrainDumpOrTeachBack(input: {
  mode: 'brain_dump' | 'teach_back';
  subjectName?: string;
  chapterName?: string;
  topicName: string;
  referenceNotes: string;
  userText: string;
  noteImages?: Array<{ base64: string; mimeType: string }>;
  clientSettings?: ClientAiSettings;
}) {
  const settings = getAiSettings(input.clientSettings);
  checkAndLogQuota(input.mode, settings.model, input.clientSettings);
  const ai = getClient();

  const noteImages = Array.isArray(input.noteImages) ? input.noteImages : [];
  const hasImages = noteImages.length > 0;
  const targetLabel =
    [input.subjectName, input.chapterName, input.topicName].filter(Boolean).join(' — ') || 'Selected Chapter';

  const referenceBlock = input.referenceNotes
    ? input.referenceNotes
    : hasImages
    ? `(See the ${noteImages.length} attached reference note image(s) for the student's source material.)`
    : '(No reference notes supplied; evaluate general conceptual clarity honestly without pretending to read a specific textbook.)';

  const prompt = `Mode: ${input.mode === 'brain_dump' ? 'Brain Dump / Blurting' : 'Teach-Back Oral/Text Recall'}
Subject / Chapter / Topic: ${targetLabel}
Reference learning material provided by student:
${referenceBlock}
${hasImages ? `Also read every concept, formula, definition, and diagram from the ${noteImages.length} attached note image(s) and compare the student's recall against them accurately.` : ''}

Student's recall/explanation:
${input.userText}

Identify: correctly recalled concepts, missing concepts (based on supplied material/images or core fundamentals), incorrect/confusing statements, and concepts needing review.
${langDirective(settings.language)}`;

  const contents = hasImages
    ? {
        parts: [
          ...noteImages.map((img) => ({
            inlineData: {
              mimeType: img.mimeType || 'image/jpeg',
              data: img.base64,
            },
          })),
          { text: prompt },
        ],
      }
    : prompt;

  try {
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
    logOutcome(input.mode, modelUsed, 'success', res.usageMetadata?.totalTokenCount ?? 0);
    return parseJsonSafe<Record<string, unknown>>(res.text, {});
  } catch (err) {
    logOutcome(input.mode, settings.model, 'error', 0);
    throw formatGeminiError(err);
  }
}

export async function suggestFlashcardsWithGemini(
  topicName: string,
  material: string,
  clientSettings?: ClientAiSettings,
  count?: number,
  noteImages?: Array<{ base64: string; mimeType: string }>
) {
  const settings = getAiSettings(clientSettings);
  checkAndLogQuota('suggest_flashcards', settings.model, clientSettings);
  const ai = getClient();

  const desiredCount = Number.isFinite(count) && Number(count) > 0 ? Math.min(25, Math.max(1, Math.round(Number(count)))) : 0;
  const imgs = Array.isArray(noteImages) ? noteImages.filter((i) => Boolean(i?.base64)) : [];
  const hasImages = imgs.length > 0;
  const countInstruction =
    desiredCount > 0
      ? `Target up to ${desiredCount} concise, distinct active-recall flashcards ONLY if the provided notes/images contain enough distinct concepts. If the supplied material supports fewer than ${desiredCount} genuine cards, return fewer cards instead of forcing, repeating, or inventing filler questions.`
      : 'Generate concise, distinct active-recall flashcards (typically 4 to 8, or fewer if the material is short) strictly from the distinct concepts in the provided material/images.';

  const prompt = `Topic / Chapter: "${topicName}"
${countInstruction}
${material ? `Student notes:\n${material}\n` : ''}${
    hasImages
      ? `The student attached ${imgs.length} note image(s). Read every handwritten/printed concept, formula, definition, and diagram carefully and build flashcards strictly from them and any notes above.\n`
      : ''
  }${langDirective(settings.language)}`;

  const contents = hasImages
    ? {
        parts: [
          ...imgs.map((img) => ({ inlineData: { mimeType: img.mimeType || 'image/jpeg', data: img.base64 } })),
          { text: prompt },
        ],
      }
    : prompt;

  try {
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
    return parseJsonSafe(res.text, { cards: [] });
  } catch (err) {
    logOutcome('suggest_flashcards', settings.model, 'error', 0);
    throw formatGeminiError(err);
  }
}

export async function suggestMistakeCategoryWithGemini(
  questionText: string,
  attempted: string,
  correct: string,
  clientSettings?: ClientAiSettings
) {
  const settings = getAiSettings(clientSettings);
  checkAndLogQuota('mistake_category', settings.model, clientSettings);
  const ai = getClient();

  try {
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
    return parseJsonSafe<Record<string, unknown>>(res.text, {});
  } catch (err) {
    logOutcome('mistake_category', settings.model, 'error', 0);
    throw formatGeminiError(err);
  }
}

export async function assistantChatWithContext(input: {
  conversationId: number;
  message: string;
  selectedScopes: string[];
  clientContext?: Record<string, unknown>;
  history?: Array<{ role: string; content: string }>;
  clientSettings?: ClientAiSettings;
}) {
  const settings = getAiSettings(input.clientSettings);
  checkAndLogQuota('assistant_chat', settings.model, input.clientSettings);
  const ai = getClient();

  const useClientState = Boolean(input.clientContext && typeof input.clientContext === 'object');
  let contextPacket: Record<string, unknown> = {};
  const today = new Date().toISOString().slice(0, 10);

  if (useClientState) {
    contextPacket = input.clientContext!;
  } else {
    if (input.selectedScopes.includes('syllabus') && settings.shareSyllabus) {
      contextPacket.syllabusOverview = computeSyllabusOverview();
      contextPacket.incompleteTopicsSample = db.prepare(`
        SELECT t.id, t.name, t.status, t.completion_percent, t.mastery_level, s.name as subject_name, c.name as chapter_name
        FROM topics t JOIN chapters c ON t.chapter_id = c.id JOIN subjects s ON c.subject_id = s.id
        WHERE t.status != 'completed' LIMIT 30
      `).all();
    }
    if (input.selectedScopes.includes('timeline') && settings.shareTimeline) {
      contextPacket.timeline = computeTimelineFeasibility();
    }
    if (input.selectedScopes.includes('plans') && settings.sharePlans) {
      contextPacket.todayPlan = computeDailyMetrics(today);
      contextPacket.unfinishedTasks = db.prepare(`
        SELECT id, task_date, title, estimated_minutes, priority FROM study_tasks
        WHERE status IN ('unfinished', 'pending') AND task_date <= ? ORDER BY task_date DESC LIMIT 15
      `).all(today);
    }
    if (input.selectedScopes.includes('revisions') && settings.shareRevisions) {
      contextPacket.dueRevisions = db.prepare(`
        SELECT r.id, r.scheduled_date, r.interval_days, t.name as topic_name, s.name as subject_name
        FROM revision_items r
        JOIN topics t ON r.topic_id = t.id
        JOIN chapters c ON t.chapter_id = c.id
        JOIN subjects s ON c.subject_id = s.id
        WHERE r.status = 'pending' ORDER BY r.scheduled_date ASC LIMIT 20
      `).all();
    }
    if (input.selectedScopes.includes('mistakes') && settings.shareMistakes) {
      contextPacket.recentMistakes = db.prepare(`
        SELECT m.id, m.category, m.mistake_date, m.is_corrected, t.name as topic_name, s.name as subject_name
        FROM mistake_records m
        LEFT JOIN topics t ON m.topic_id = t.id
        LEFT JOIN subjects s ON m.subject_id = s.id
        ORDER BY m.mistake_date DESC LIMIT 20
      `).all();
    }
    if (input.selectedScopes.includes('analytics') && settings.shareAnalytics) {
      const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
      contextPacket.last7Days = computeRangeMetrics(weekAgo, today);
    }
  }

  let history: Array<{ role: string; content: string }>;
  if (Array.isArray(input.history)) {
    history = input.history.slice(-8);
  } else {
    const historyRows = db.prepare(`
      SELECT role, content FROM ai_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 8
    `).all(input.conversationId) as Array<{ role: string; content: string }>;
    history = historyRows.reverse();
  }

  if (!useClientState) {
    db.prepare(`
      INSERT INTO ai_messages (conversation_id, role, content) VALUES (?, 'user', ?)
    `).run(input.conversationId, input.message);
  }

  const prompt = `Selected user context (ONLY data explicitly shared for this query):
${JSON.stringify(contextPacket)}

Conversation history:
${history.map((h) => `${h.role.toUpperCase()}: ${h.content}`).join('\n')}

Latest student message: ${input.message}

Rules:
- Use all subjects and chapters present in "masterSyllabus", "incompleteChapters", and "syllabusOverview" (many subjects track progress at the chapter level without sub-topics, so check chapter names and chapter completion percentages across every subject).
- Never invent syllabus topics, exam dates, study hours, or completion percentages not present in the context above.
- If needed data is not in the shared context, inform the student which scope toggle to enable.
- You may propose optional actions (e.g., schedule revision, adjust task) which the student must explicitly confirm before saving.
- ${langDirective(settings.language)}`;

  try {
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

    if (!useClientState) {
      db.prepare(`
        INSERT INTO ai_messages (conversation_id, role, content, proposed_actions_json, tokens_used)
        VALUES (?, 'assistant', ?, ?, ?)
      `).run(input.conversationId, parsed.reply, JSON.stringify(parsed.proposedActions || []), tokens);

      db.prepare(`UPDATE ai_conversations SET updated_at = datetime('now') WHERE id = ?`).run(input.conversationId);
    }

    return {
      reply: parsed.reply,
      proposedActions: parsed.proposedActions || [],
      tokensUsed: tokens,
    };
  } catch (err) {
    logOutcome('assistant_chat', settings.model, 'error', 0);
    throw formatGeminiError(err);
  }
}

export async function transcribeAudioWithGemini(input: {
  audioBase64: string;
  mimeType: string;
  clientSettings?: ClientAiSettings;
}) {
  const settings = getAiSettings(input.clientSettings);
  checkAndLogQuota('transcribe', 'gemini-3.5-transcribe', input.clientSettings);
  const ai = getClient();

  const audioPart = {
    inlineData: {
      mimeType: (input.mimeType || 'audio/webm').split(';')[0],
      data: input.audioBase64,
    },
  };
  const prompt =
    'Transcribe the spoken speech accurately word-for-word in its spoken language (Bengali / বাংলা, English, or mixed scientific/academic terms). Use proper punctuation (such as ।, ?, ,). Return ONLY the exact transcribed text with no commentary, quotes, or extra labels.';

  try {
    const { response: res, modelUsed } = await generateWithFallback(
      ai,
      settings.model,
      (model) => ({
        model,
        contents: { parts: [audioPart, { text: prompt }] },
      }),
      ['gemini-3.5-transcribe']
    );
    const text = (res.text ?? '').trim();
    const tokens = res.usageMetadata?.totalTokenCount ?? 0;
    logOutcome('transcribe', modelUsed, 'success', tokens);
    return { text, model: modelUsed };
  } catch (err) {
    logOutcome('transcribe', 'gemini-3.5-transcribe', 'error', 0);
    throw formatGeminiError(err);
  }
}
