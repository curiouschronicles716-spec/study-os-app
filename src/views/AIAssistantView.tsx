import React, { useCallback, useEffect, useState } from 'react';
import { Bot, Check, Plus, Send, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiFetch } from '../utils/apiClient';
import { safeFetch, safeReadJson } from '../utils/safeFetch';
import { AssistiveInput } from '../components/AssistiveInput';

interface Conversation {
  id: number;
  title: string;
  context_scopes_json: string;
}

interface ProposedAction {
  actionType: string;
  title: string;
  reason: string;
  topicId?: number;
  daysOffset?: number;
}

interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  proposed_actions_json: string;
}

const SCOPES = [
  { id: 'syllabus', bn: 'মূল সিলেবাস', en: 'Master Syllabus' },
  { id: 'timeline', bn: 'টাইমলাইন ও পরীক্ষা', en: 'Timeline & Exams' },
  { id: 'plans', bn: 'দৈনিক/সাপ্তাহিক প্ল্যান', en: 'Plans & Tasks' },
  { id: 'revisions', bn: 'রিভিশন', en: 'Revisions' },
  { id: 'mistakes', bn: 'ভুলের খাতা', en: 'Mistakes' },
  { id: 'analytics', bn: 'পারফরম্যান্স', en: 'Analytics' },
];

export const AIAssistantView: React.FC = () => {
  const { language, t, bumpDataVersion, showActionFeedback } = useApp();
  const isBn = language === 'bn';

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['syllabus', 'timeline', 'plans', 'revisions']);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [appliedMap, setAppliedMap] = useState<Record<string, boolean>>({});

  const loadConversations = useCallback(async () => {
    try {
      const res = await safeFetch('/api/ai/conversations');
      if (res?.ok) {
        const list = (await res.json()).conversations || [];
        setConversations(list);
        if (!activeConvId && list.length > 0) setActiveConvId(list[0].id);
      }
    } catch {
      // ignore transient network error
    }
  }, [activeConvId]);

  const loadMessages = useCallback(async (convId: number) => {
    try {
      const res = await safeFetch(`/api/ai/conversations/${convId}/messages`);
      if (res?.ok) {
        setMessages((await res.json()).messages || []);
      }
    } catch {
      // ignore transient network error
    }
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (activeConvId) loadMessages(activeConvId);
    else setMessages([]);
  }, [activeConvId, loadMessages]);

  const createConversation = async () => {
    try {
      const res = await apiFetch('/api/ai/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: isBn ? `স্টাডি পরামর্শ (${new Date().toLocaleDateString()})` : `Study Consultation (${new Date().toLocaleDateString()})`,
          scopes: selectedScopes,
        }),
      });
      if (!res.ok) throw new Error('Failed');
      const d = await res.json();
      setActiveConvId(d.id);
      loadConversations();
      showActionFeedback(isBn ? 'নতুন আলোচনা শুরু হয়েছে।' : 'New consultation started.');
    } catch {
      showActionFeedback(isBn ? 'নতুন আলোচনা শুরু করা যায়নি।' : 'Could not start consultation.', 'error');
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const msg = (textOverride ?? input).trim();
    if (!msg) return;
    setError('');
    setSending(true);
    try {
      let convId = activeConvId;
      if (!convId) {
        const created = await apiFetch('/api/ai/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: msg.slice(0, 40), scopes: selectedScopes }),
        });
        const cd = await safeReadJson<{ id: number }>(created);
        convId = cd.id;
        setActiveConvId(convId);
        await loadConversations();
      }
      setInput('');
      setMessages((prev) => [...prev, { id: Date.now(), role: 'user', content: msg, proposed_actions_json: '[]' }]);

      const res = await apiFetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: convId, message: msg, selectedScopes }),
      });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'AI request failed');
      await loadMessages(convId!);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const approveAction = async (msgId: number, idx: number, action: ProposedAction) => {
    try {
      const res = await apiFetch('/api/ai/apply-audit-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action),
      });
      if (res.ok) {
        setAppliedMap((p) => ({ ...p, [`${msgId}-${idx}`]: true }));
        bumpDataVersion();
        showActionFeedback(isBn ? `প্রস্তাবিত কাজ প্রয়োগ হয়েছে: ${action.title}` : `Applied: ${action.title}`);
      } else {
        showActionFeedback(isBn ? 'প্রস্তাবিত কাজ প্রয়োগ করা যায়নি।' : 'Could not apply action.', 'error');
      }
    } catch {
      showActionFeedback(isBn ? 'প্রস্তাবিত কাজ প্রয়োগ করা যায়নি।' : 'Could not apply action.', 'error');
    }
  };

  const starterPrompts = isBn
    ? [
        'কোন কোন অধ্যায় এখনো অসম্পূর্ণ?',
        'আমার পরবর্তী পরীক্ষার আগে কতটুকু সিলেবাস বাকি?',
        'কোন রিভিশনগুলো এখন বাকি আছে?',
        'আমার একাডেমিক টাইমলাইন বিশ্লেষণ করো।',
      ]
    : [
        'Which chapters are still incomplete?',
        'How much syllabus remains before my next examination?',
        'Which revisions are currently due?',
        'Analyze my academic timeline feasibility.',
      ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-4 gap-5 min-h-[70vh]">
      {/* Left Sidebar: Conversations & Selective Context Scopes */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-5 h-fit">
        <div className="space-y-2">
          <button
            type="button"
            onClick={createConversation}
            className="w-full min-h-[44px] px-3 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{isBn ? 'নতুন আলোচনা' : 'New Consultation'}</span>
          </button>

          <div className="space-y-1 max-h-48 overflow-y-auto pt-1">
            {conversations.map((c) => (
              <div
                key={c.id}
                className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-xs cursor-pointer ${
                  activeConvId === c.id ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 font-semibold' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span onClick={() => setActiveConvId(c.id)} className="truncate flex-1">{c.title}</span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await apiFetch(`/api/ai/conversations/${c.id}`, { method: 'DELETE' });
                      if (!res.ok) throw new Error('Delete failed');
                      if (activeConvId === c.id) setActiveConvId(null);
                      loadConversations();
                      showActionFeedback(isBn ? 'আলোচনা মুছে ফেলা হয়েছে।' : 'Conversation deleted.', 'info');
                    } catch {
                      showActionFeedback(isBn ? 'আলোচনা মুছে ফেলা যায়নি।' : 'Could not delete conversation.', 'error');
                    }
                  }}
                  className="text-slate-400 hover:text-rose-600 ml-2 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            {isBn ? 'অনুমোদিত কনটেক্সট স্কোপ' : 'Consented Context Scopes'}
          </p>
          <p className="text-[11px] text-slate-500">
            {isBn ? 'শুধু নির্বাচিত তথ্যই Gemini-তে পাঠানো হবে।' : 'Only selected slices are shared with Gemini.'}
          </p>
          <div className="space-y-1.5">
            {SCOPES.map((sc) => {
              const checked = selectedScopes.includes(sc.id);
              return (
                <label key={sc.id} className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelectedScopes((prev) => (checked ? prev.filter((x) => x !== sc.id) : [...prev, sc.id]))
                    }
                    className="accent-teal-600"
                  />
                  <span>{isBn ? sc.bn : sc.en}</span>
                </label>
              );
            })}
          </div>
        </div>
      </div>

      {/* Chat Area */}
      <div className="lg:col-span-3 min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between min-h-[540px]">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
          <Bot className="w-5 h-5 text-teal-600" />
          <h1 className="text-base font-bold">{t('navAssistant')}</h1>
        </div>

        <div className="flex-1 p-4 space-y-4 overflow-y-auto max-h-[60vh]">
          {messages.length === 0 ? (
            <div className="py-8 space-y-4 text-center max-w-lg mx-auto">
              <p className="text-sm text-slate-500">
                {isBn
                  ? 'আপনার প্রকৃত সিলেবাস, প্ল্যান, পরীক্ষা ও ভুলের ডেটার ওপর ভিত্তি করে প্রশ্ন করুন।'
                  : 'Ask grounded questions using your selected syllabus, exam, and planner context.'}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left">
                {starterPrompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => sendMessage(p)}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-teal-500 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => {
              let actions: ProposedAction[] = [];
              try {
                actions = JSON.parse(m.proposed_actions_json || '[]');
              } catch {
                actions = [];
              }
              return (
                <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-teal-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {m.content}
                  </div>
                  {actions.length > 0 && (
                    <div className="mt-2 space-y-1.5 max-w-[88%]">
                      {actions.map((act, idx) => {
                        const applied = appliedMap[`${m.id}-${idx}`];
                        return (
                          <div key={idx} className="p-3 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/20 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold leading-snug break-words">{act.title}</p>
                              <p className="text-slate-500 break-words mt-0.5">{act.reason}</p>
                            </div>
                            <button
                              type="button"
                              disabled={applied}
                              onClick={() => approveAction(m.id, idx, act)}
                              className="min-h-[36px] px-3 rounded-lg bg-teal-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1 shrink-0 self-end sm:self-center cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{applied ? (isBn ? 'সম্পন্ন' : 'Applied') : t('approve')}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
          {error && <p className="text-xs text-rose-600">{error}</p>}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="flex gap-2"
          >
            <AssistiveInput
              wrapperClassName="flex-1 min-w-0"
              value={input}
              onValueChange={setInput}
              placeholder={isBn ? 'আপনার পড়াশোনা নিয়ে প্রশ্ন করুন...' : 'Ask about your syllabus, exams, or study plan...'}
              className="w-full min-w-0 min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="min-h-[44px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              <span>{sending ? '...' : isBn ? 'পাঠান' : 'Send'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
