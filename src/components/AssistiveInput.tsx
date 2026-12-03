import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, Mic, Sigma, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useInputAssist } from '../context/InputAssistContext';
import {
  addNativeSpeechListeners,
  cancelNativeSpeechRecognition,
  isNativeAndroid,
  startNativeSpeechRecognition,
  stopNativeSpeechRecognition,
} from '../native/studyOsNative';

interface BaseAssistProps {
  value?: string;
  onValueChange?: (next: string) => void;
  disableMath?: boolean;
  disableMic?: boolean;
  assistLabel?: string;
  wrapperClassName?: string;
}

export type AssistiveInputProps = React.InputHTMLAttributes<HTMLInputElement> & BaseAssistProps;
export type AssistiveTextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & BaseAssistProps;

type VoiceStage = 'idle' | 'listening';
export type VoiceLocale = 'bn-BD' | 'en-US';

const VOICE_LANG_STORAGE_KEY = 'studyos_voice_lang';

interface BrowserSpeechRecognitionAlternative {
  transcript?: string;
  confidence?: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal?: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent extends Event {
  resultIndex?: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent extends Event {
  error?: string;
  message?: string;
}

interface BrowserSpeechRecognitionInstance extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: ((ev: Event) => void) | null;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: ((ev: Event) => void) | null;
  onspeechstart?: ((ev: Event) => void) | null;
  onsoundstart?: ((ev: Event) => void) | null;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function getInitialVoiceLocale(appLang: string): VoiceLocale {
  try {
    const saved = localStorage.getItem(VOICE_LANG_STORAGE_KEY);
    if (saved === 'bn-BD' || saved === 'en-US') return saved;
  } catch {
    // ignore storage errors
  }
  return appLang === 'en' ? 'en-US' : 'bn-BD';
}

function appendSpokenSegment(base: string, chunk: string): string {
  const b = base.trim();
  const c = chunk.trim();
  if (!c) return b;
  if (!b) return c;
  if (b.endsWith(c)) return b;
  return `${b} ${c}`;
}

function useVoiceDictation(params: {
  getValue: () => string;
  emitValue: (next: string) => void;
  getElement: () => HTMLInputElement | HTMLTextAreaElement | null;
  selectionRef: React.MutableRefObject<{ start: number; end: number }>;
}) {
  const { language, showActionFeedback, refreshNativeCaps } = useApp();
  const isBn = language === 'bn';

  const [voiceStage, setVoiceStage] = useState<VoiceStage>('idle');
  const [voiceLocale, setVoiceLocale] = useState<VoiceLocale>(() => getInitialVoiceLocale(language));
  const [elapsedSec, setElapsedSec] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const sessionActiveRef = useRef<boolean>(false);
  const voiceLocaleRef = useRef<VoiceLocale>(voiceLocale);
  voiceLocaleRef.current = voiceLocale;

  const baseBeforeRef = useRef<string>('');
  const baseAfterRef = useRef<string>('');
  const committedTextRef = useRef<string>('');
  const interimTextRef = useRef<string>('');
  const lastActivityMsRef = useRef<number>(0);
  const liveRmsRef = useRef<number>(0.08);
  const barsHistoryRef = useRef<number[]>(new Array(32).fill(0.08));
  const lastSampleMsRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  // Web Speech API refs
  const webRecRef = useRef<BrowserSpeechRecognitionInstance | null>(null);
  const webRestartTimerRef = useRef<number | null>(null);
  const webSwitchingRef = useRef<boolean>(false);

  // Native Android listener cleanup ref
  const nativeUnlistenRef = useRef<(() => void) | null>(null);
  const nativeStopTimerRef = useRef<number | null>(null);

  const stopWaveformAndTimer = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (webRestartTimerRef.current) {
      window.clearTimeout(webRestartTimerRef.current);
      webRestartTimerRef.current = null;
    }
    if (nativeStopTimerRef.current) {
      window.clearTimeout(nativeStopTimerRef.current);
      nativeStopTimerRef.current = null;
    }
  }, []);

  const cleanupAllListeners = useCallback(() => {
    stopWaveformAndTimer();
    if (webRecRef.current) {
      try {
        webRecRef.current.onresult = null;
        webRecRef.current.onerror = null;
        webRecRef.current.onend = null;
        webRecRef.current.abort();
      } catch {
        // ignore
      }
      webRecRef.current = null;
    }
    if (nativeUnlistenRef.current) {
      try {
        nativeUnlistenRef.current();
      } catch {
        // ignore
      }
      nativeUnlistenRef.current = null;
    }
  }, [stopWaveformAndTimer]);

  useEffect(() => {
    return () => {
      sessionActiveRef.current = false;
      cleanupAllListeners();
      if (isNativeAndroid()) {
        void cancelNativeSpeechRecognition();
      }
    };
  }, [cleanupAllListeners]);

  const applyComposedValue = useCallback(
    (committed: string, interim: string, focusCursor = false) => {
      const spoken = [committed.trim(), interim.trim()].filter(Boolean).join(' ');
      const before = baseBeforeRef.current;
      const after = baseAfterRef.current;

      let nextVal = before + after;
      let nextCaret = before.length;

      if (spoken) {
        const needLead = before.length > 0 && !/\s$/.test(before);
        const needTrail = after.length > 0 && !/^\s/.test(after);
        const insertion = `${needLead ? ' ' : ''}${spoken}${needTrail ? ' ' : ''}`;
        nextVal = before + insertion + after;
        nextCaret = before.length + (needLead ? 1 : 0) + spoken.length;
      }

      params.selectionRef.current = { start: nextCaret, end: nextCaret };
      params.emitValue(nextVal);

      if (focusCursor) {
        requestAnimationFrame(() => {
          const target = params.getElement();
          if (target) {
            target.focus({ preventScroll: true });
            try {
              target.setSelectionRange(nextCaret, nextCaret);
            } catch {
              // ignore unsupported input type
            }
          }
        });
      }
    },
    [params]
  );

  const drawWaveform = useCallback(() => {
    if (!sessionActiveRef.current) return;
    const canvas = canvasRef.current;
    const now = performance.now();

    if (now - lastSampleMsRef.current >= 65) {
      lastSampleMsRef.current = now;
      let level: number;
      if (isNativeAndroid()) {
        // Map Android RMS (-2..12 dB) cleanly to 0.08..1.0
        const rms = liveRmsRef.current;
        level = Math.min(1, Math.max(0.08, rms));
      } else {
        const recentlyActive = Date.now() - lastActivityMsRef.current < 450;
        const pulse = recentlyActive ? 0.38 + Math.random() * 0.56 : 0.08 + Math.random() * 0.08;
        level = Math.min(1, Math.max(0.08, pulse));
      }
      barsHistoryRef.current = [...barsHistoryRef.current.slice(1), level];
    }

    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const cssW = canvas.clientWidth || 120;
        const cssH = canvas.clientHeight || 26;
        if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
        }
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, cssW, cssH);

        const bars = barsHistoryRef.current;
        const step = cssW / bars.length;
        const barW = Math.max(2, Math.min(3, step * 0.52));
        const midY = cssH / 2;
        const maxH = cssH - 4;

        for (let i = 0; i < bars.length; i++) {
          const amp = bars[i];
          const barH = amp <= 0.12 ? 3 : Math.max(3.5, amp * maxH);
          const x = i * step + (step - barW) / 2;
          const y = midY - barH / 2;
          ctx.fillStyle = amp <= 0.12 ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.95)';
          ctx.beginPath();
          const r = Math.min(barW / 2, barH / 2);
          ctx.roundRect(x, y, barW, barH, r);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    rafRef.current = requestAnimationFrame(drawWaveform);
  }, []);

  const finishSession = useCallback(
    (restoreOriginal = false) => {
      sessionActiveRef.current = false;
      cleanupAllListeners();
      if (restoreOriginal) {
        applyComposedValue('', '', true);
      } else {
        const finalCommitted = appendSpokenSegment(committedTextRef.current, interimTextRef.current);
        committedTextRef.current = finalCommitted;
        interimTextRef.current = '';
        applyComposedValue(finalCommitted, '', true);
      }
      setVoiceStage('idle');
    },
    [applyComposedValue, cleanupAllListeners]
  );

  const startWebRecognitionInstance = useCallback(
    (lang: VoiceLocale) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) return;
      if (!sessionActiveRef.current) return;

      if (webRecRef.current) {
        try {
          webRecRef.current.onresult = null;
          webRecRef.current.onerror = null;
          webRecRef.current.onend = null;
          webRecRef.current.abort();
        } catch {
          // ignore
        }
      }

      const rec = new Ctor();
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      webRecRef.current = rec;

      let processedFinalIdx = -1;

      rec.onstart = () => {
        webSwitchingRef.current = false;
        lastActivityMsRef.current = Date.now();
      };

      rec.onspeechstart = () => {
        lastActivityMsRef.current = Date.now();
      };

      rec.onsoundstart = () => {
        lastActivityMsRef.current = Date.now();
      };

      rec.onresult = (ev: BrowserSpeechRecognitionEvent) => {
        if (!sessionActiveRef.current) return;
        lastActivityMsRef.current = Date.now();

        let interimJoin = '';
        const startIdx = typeof ev.resultIndex === 'number' ? Math.max(0, ev.resultIndex) : 0;

        for (let i = startIdx; i < ev.results.length; i++) {
          const item = ev.results[i];
          const transcript = String(item?.[0]?.transcript || '');
          if (!transcript) continue;
          if (item.isFinal) {
            if (i > processedFinalIdx) {
              processedFinalIdx = i;
              committedTextRef.current = appendSpokenSegment(committedTextRef.current, transcript);
            }
          } else {
            interimJoin = appendSpokenSegment(interimJoin, transcript);
          }
        }

        interimTextRef.current = interimJoin;
        applyComposedValue(committedTextRef.current, interimTextRef.current, false);
      };

      rec.onerror = (ev: BrowserSpeechRecognitionErrorEvent) => {
        const code = String(ev?.error || '');
        if (!sessionActiveRef.current) return;

        if (code === 'no-speech' || code === 'aborted') {
          return;
        }
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          showActionFeedback(
            isBn
              ? 'ব্রাউজারে মাইক্রোফোন অনুমতি দেওয়া হয়নি — সাইট পারমিশনে Allow করুন।'
              : 'Microphone blocked in browser — allow microphone permission.',
            'error'
          );
          finishSession(false);
          return;
        }
        if (code === 'audio-capture') {
          showActionFeedback(
            isBn ? 'মাইক্রোফোন পাওয়া যায়নি বা অন্য অ্যাপ ব্যবহার করছে।' : 'Microphone unavailable or busy.',
            'error'
          );
          finishSession(false);
          return;
        }
        if (code === 'network') {
          showActionFeedback(
            isBn ? 'স্পিচ সার্ভিসের জন্য ইন্টারনেট সংযোগ প্রয়োজন।' : 'Internet connection required for speech recognition.',
            'error'
          );
          finishSession(false);
        }
      };

      rec.onend = () => {
        if (!sessionActiveRef.current || webSwitchingRef.current) return;
        if (interimTextRef.current.trim()) {
          committedTextRef.current = appendSpokenSegment(committedTextRef.current, interimTextRef.current);
          interimTextRef.current = '';
          applyComposedValue(committedTextRef.current, '', false);
        }
        // Keep continuous listening alive across browser pauses until user stops
        webRestartTimerRef.current = window.setTimeout(() => {
          if (sessionActiveRef.current) {
            startWebRecognitionInstance(voiceLocaleRef.current);
          }
        }, 160);
      };

      try {
        rec.start();
      } catch {
        // Ignore duplicate start race
      }
    },
    [applyComposedValue, finishSession, isBn, showActionFeedback]
  );

  const startNativeSession = useCallback(
    async (lang: VoiceLocale) => {
      if (nativeUnlistenRef.current) {
        nativeUnlistenRef.current();
        nativeUnlistenRef.current = null;
      }

      const unlisten = await addNativeSpeechListeners({
        onPartial: (text) => {
          if (!sessionActiveRef.current) return;
          lastActivityMsRef.current = Date.now();
          interimTextRef.current = text;
          applyComposedValue(committedTextRef.current, interimTextRef.current, false);
        },
        onResult: (text) => {
          if (!sessionActiveRef.current) return;
          lastActivityMsRef.current = Date.now();
          committedTextRef.current = appendSpokenSegment(committedTextRef.current, text);
          interimTextRef.current = '';
          applyComposedValue(committedTextRef.current, '', false);
        },
        onRms: (rmsDb) => {
          // Android RMS is typically around -2 to 10 dB
          const norm = Math.max(0.08, Math.min(1, (rmsDb + 1.5) / 11));
          liveRmsRef.current = norm;
        },
        onState: (state) => {
          if (!sessionActiveRef.current) return;
          if (state.error) {
            const msg =
              state.error === 'permission_denied'
                ? isBn
                  ? 'মাইক্রোফোন অনুমতি দেওয়া হয়নি — Settings থেকে পারমিশন দিন।'
                  : 'Microphone permission denied — grant permission in Settings.'
                : state.error === 'service_unavailable'
                ? isBn
                  ? 'ডিভাইসে Google Speech Recognition সার্ভিস পাওয়া যায়নি।'
                  : 'Android Speech Recognition service is unavailable on this device.'
                : state.error === 'network_error'
                ? isBn
                  ? 'নেটওয়ার্ক সংযোগ বা অফলাইন বাংলা/ইংরেজি ভয়েস প্যাক প্রয়োজন।'
                  : 'Network connection or offline speech pack needed.'
                : isBn
                ? 'ভয়েস ইনপুট থেমে গেছে — আবার চেষ্টা করুন।'
                : 'Voice recognition stopped — please try again.';
            showActionFeedback(msg, 'error');
            finishSession(false);
          } else if (!state.listening) {
            finishSession(false);
          }
        },
      });
      nativeUnlistenRef.current = unlisten;

      const res = await startNativeSpeechRecognition(lang);
      void refreshNativeCaps();
      if (!res.started) {
        unlisten();
        nativeUnlistenRef.current = null;
        sessionActiveRef.current = false;
        stopWaveformAndTimer();
        setVoiceStage('idle');
        if (res.permissionDenied) {
          showActionFeedback(
            isBn
              ? 'মাইক্রোফোন অনুমতি দেওয়া হয়নি — Settings থেকে মাইক্রোফোন পারমিশন দিন।'
              : 'Microphone permission denied — please allow in Settings.',
            'error'
          );
        } else {
          showActionFeedback(
            res.error ||
              (isBn
                ? 'ডিভাইসে নেটিভ ভয়েস রিকগনিশন চালু করা যায়নি।'
                : 'Could not start native Android speech recognition.'),
            'error'
          );
        }
        return false;
      }
      return true;
    },
    [applyComposedValue, finishSession, isBn, refreshNativeCaps, showActionFeedback, stopWaveformAndTimer]
  );

  const startRecording = useCallback(async () => {
    if (voiceStage !== 'idle') return;

    const nativeMode = isNativeAndroid();
    const webCtor = nativeMode ? null : getSpeechRecognitionCtor();

    if (!nativeMode && !webCtor) {
      showActionFeedback(
        isBn
          ? 'এই ব্রাউজারে Web Speech API সমর্থিত নয় — অনুগ্রহ করে Google Chrome ব্যবহার করুন।'
          : 'Web Speech API is not supported in this browser — please use Google Chrome.',
        'error'
      );
      return;
    }

    const current = params.getValue() || '';
    const el = params.getElement();
    const rawStart =
      el && typeof el.selectionStart === 'number' && document.activeElement === el
        ? el.selectionStart
        : params.selectionRef.current.start ?? current.length;
    const rawEnd =
      el && typeof el.selectionEnd === 'number' && document.activeElement === el
        ? el.selectionEnd
        : params.selectionRef.current.end ?? rawStart;

    const start = Math.max(0, Math.min(current.length, rawStart));
    const end = Math.max(start, Math.min(current.length, rawEnd));

    baseBeforeRef.current = current.slice(0, start);
    baseAfterRef.current = current.slice(end);
    committedTextRef.current = '';
    interimTextRef.current = '';
    barsHistoryRef.current = new Array(32).fill(0.08);
    liveRmsRef.current = 0.08;
    lastActivityMsRef.current = Date.now();
    sessionActiveRef.current = true;
    setElapsedSec(0);
    setVoiceStage('listening');

    timerRef.current = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    rafRef.current = requestAnimationFrame(drawWaveform);

    if (nativeMode) {
      await startNativeSession(voiceLocaleRef.current);
    } else {
      startWebRecognitionInstance(voiceLocaleRef.current);
    }
  }, [drawWaveform, isBn, params, showActionFeedback, startNativeSession, startWebRecognitionInstance, voiceStage]);

  const toggleVoiceLocale = useCallback(async () => {
    const nextLocale: VoiceLocale = voiceLocaleRef.current === 'bn-BD' ? 'en-US' : 'bn-BD';
    setVoiceLocale(nextLocale);
    voiceLocaleRef.current = nextLocale;
    try {
      localStorage.setItem(VOICE_LANG_STORAGE_KEY, nextLocale);
    } catch {
      // ignore storage errors
    }

    if (!sessionActiveRef.current) return;

    // Commit current interim phrase before restarting in the new language
    if (interimTextRef.current.trim()) {
      committedTextRef.current = appendSpokenSegment(committedTextRef.current, interimTextRef.current);
      interimTextRef.current = '';
      applyComposedValue(committedTextRef.current, '', false);
    }

    if (isNativeAndroid()) {
      await stopNativeSpeechRecognition();
      if (sessionActiveRef.current) {
        await startNativeSession(nextLocale);
      }
    } else {
      webSwitchingRef.current = true;
      if (webRestartTimerRef.current) {
        window.clearTimeout(webRestartTimerRef.current);
        webRestartTimerRef.current = null;
      }
      if (webRecRef.current) {
        try {
          webRecRef.current.abort();
        } catch {
          // ignore
        }
      }
      window.setTimeout(() => {
        if (sessionActiveRef.current) {
          startWebRecognitionInstance(nextLocale);
        }
      }, 120);
    }
  }, [applyComposedValue, startNativeSession, startWebRecognitionInstance]);

  const cancelRecording = useCallback(() => {
    if (!sessionActiveRef.current) return;
    if (isNativeAndroid()) {
      void cancelNativeSpeechRecognition();
    }
    finishSession(true);
  }, [finishSession]);

  const stopAndFinish = useCallback(() => {
    if (!sessionActiveRef.current) return;
    if (isNativeAndroid()) {
      // Give native SpeechRecognizer ~250ms to flush last partial into final result
      const committedSnapshot = appendSpokenSegment(committedTextRef.current, interimTextRef.current);
      committedTextRef.current = committedSnapshot;
      interimTextRef.current = '';
      void stopNativeSpeechRecognition();
      finishSession(false);
    } else {
      if (webRecRef.current) {
        try {
          webRecRef.current.onend = null;
          webRecRef.current.stop();
        } catch {
          // ignore
        }
      }
      finishSession(false);
    }
  }, [finishSession]);

  return {
    voiceStage,
    voiceLocale,
    elapsedSec,
    canvasRef,
    startRecording,
    cancelRecording,
    stopAndFinish,
    toggleVoiceLocale,
  };
}

const VoiceRecordingPill: React.FC<{
  elapsedSec: number;
  voiceLocale: VoiceLocale;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  onCancel: () => void;
  onStop: () => void;
  onToggleLang: () => void;
  isBn: boolean;
}> = ({ elapsedSec, voiceLocale, canvasRef, onCancel, onStop, onToggleLang, isBn }) => {
  const mins = Math.floor(elapsedSec / 60);
  const secs = String(elapsedSec % 60).padStart(2, '0');
  const isBanglaVoice = voiceLocale === 'bn-BD';

  return (
    <div className="w-full min-h-[44px] px-2 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 border border-slate-700 text-white flex items-center gap-2 shadow-sm">
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onCancel}
        aria-label={isBn ? 'ভয়েস বাতিল' : 'Cancel voice'}
        title={isBn ? 'বাতিল করুন' : 'Cancel'}
        className="w-9 h-9 rounded-full bg-slate-800 dark:bg-slate-700 hover:bg-rose-600 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
      >
        <X className="w-4 h-4" />
      </button>

      <div className="flex-1 min-w-0 flex items-center gap-2 px-1">
        <canvas ref={canvasRef} className="flex-1 min-w-0 h-7 block" />
        <span className="text-[11px] font-mono tabular-nums text-slate-300 shrink-0 whitespace-nowrap">
          {mins}:{secs}
        </span>
      </div>

      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onToggleLang}
        title={isBn ? 'ভয়েস ভাষা পরিবর্তন (বাংলা / English)' : 'Switch voice language (Bengali / English)'}
        aria-label={isBn ? 'ভয়েস ভাষা পরিবর্তন' : 'Switch voice language'}
        className={`h-9 px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors border ${
          isBanglaVoice
            ? 'bg-teal-600 border-teal-500 text-white hover:bg-teal-500'
            : 'bg-slate-800 border-slate-600 text-slate-100 hover:bg-slate-700'
        }`}
      >
        {isBanglaVoice ? 'বাং' : 'EN'}
      </button>

      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onStop}
        aria-label={isBn ? 'ভয়েস সম্পন্ন' : 'Done'}
        title={isBn ? 'সম্পন্ন' : 'Done'}
        className="w-9 h-9 rounded-full bg-white text-slate-900 hover:bg-teal-400 hover:text-slate-950 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
      >
        <Check className="w-4 h-4 stroke-[2.5]" />
      </button>
    </div>
  );
};

export const AssistiveInput: React.FC<AssistiveInputProps> = ({
  value,
  onChange,
  onValueChange,
  disableMath = false,
  disableMic = false,
  assistLabel,
  wrapperClassName = '',
  className = '',
  onSelect,
  onKeyUp,
  onClick,
  ...rest
}) => {
  const { language } = useApp();
  const isBn = language === 'bn';
  const showMic = !disableMic;
  const assist = useInputAssist();
  const fieldId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const valStr = value !== undefined && value !== null ? String(value) : '';
  const valueRef = useRef<string>(valStr);
  valueRef.current = valStr;
  const selectionRef = useRef<{ start: number; end: number }>({ start: valStr.length, end: valStr.length });

  const emitValue = useCallback(
    (next: string) => {
      if (onValueChange) {
        onValueChange(next);
        return;
      }
      if (onChange) {
        const synthetic = {
          target: { value: next, name: rest.name || '' } as HTMLInputElement,
          currentTarget: { value: next, name: rest.name || '' } as HTMLInputElement,
        } as React.ChangeEvent<HTMLInputElement>;
        onChange(synthetic);
      }
    },
    [onChange, onValueChange, rest.name]
  );

  const fieldDescriptor = {
    fieldId,
    label: assistLabel || rest.placeholder || '',
    getValue: () => valueRef.current,
    setValue: emitValue,
    getElement: () => inputRef.current,
    selectionRef,
  };

  useEffect(() => {
    assist?.updateActiveField(fieldDescriptor);
  });

  const {
    voiceStage,
    voiceLocale,
    elapsedSec,
    canvasRef,
    startRecording,
    cancelRecording,
    stopAndFinish,
    toggleVoiceLocale,
  } = useVoiceDictation({
    getValue: () => valueRef.current,
    emitValue,
    getElement: () => inputRef.current,
    selectionRef,
  });

  const syncSelection = () => {
    const el = inputRef.current;
    if (el && typeof el.selectionStart === 'number') {
      selectionRef.current = {
        start: el.selectionStart ?? valueRef.current.length,
        end: el.selectionEnd ?? valueRef.current.length,
      };
    }
  };

  const hasRightTools = !disableMath || showMic;
  const paddingRightClass = !disableMath && showMic ? 'pr-[4.5rem]' : hasRightTools ? 'pr-10' : '';
  const isKeyboardTarget = assist?.activeFieldId === fieldId;

  return (
    <div className={`w-full min-w-0 space-y-1.5 ${wrapperClassName}`}>
      <div className="relative w-full min-w-0 flex items-center">
        <input
          ref={inputRef}
          {...(value !== undefined ? { value } : {})}
          onChange={(e) => {
            syncSelection();
            onChange?.(e);
            onValueChange?.(e.target.value);
          }}
          onSelect={(e) => {
            syncSelection();
            onSelect?.(e);
          }}
          onKeyUp={(e) => {
            syncSelection();
            onKeyUp?.(e);
          }}
          onClick={(e) => {
            syncSelection();
            onClick?.(e);
          }}
          className={`${className} ${paddingRightClass}`}
          {...rest}
        />
        {hasRightTools && voiceStage === 'idle' && (
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5 shrink-0">
            {!disableMath && (
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  syncSelection();
                  assist?.toggleKeyboardFor(fieldDescriptor);
                  inputRef.current?.focus();
                }}
                title={isBn ? 'গণিত ও রসায়ন কীবোর্ড' : 'Math & Chemistry Keyboard'}
                aria-label={isBn ? 'গণিত ও রসায়ন কীবোর্ড' : 'Math & Chemistry Keyboard'}
                className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                  isKeyboardTarget
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-400 hover:text-teal-600 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <Sigma className="w-3.5 h-3.5" />
              </button>
            )}
            {showMic && (
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  syncSelection();
                  void startRecording();
                }}
                title={isBn ? 'লাইভ ভয়েস টাইপিং (Mic)' : 'Live Voice Typing (Mic)'}
                aria-label={isBn ? 'লাইভ ভয়েস টাইপিং (Mic)' : 'Live Voice Typing (Mic)'}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-teal-600 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer transition-colors"
              >
                <Mic className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {voiceStage === 'listening' && (
        <VoiceRecordingPill
          elapsedSec={elapsedSec}
          voiceLocale={voiceLocale}
          canvasRef={canvasRef}
          onCancel={cancelRecording}
          onStop={stopAndFinish}
          onToggleLang={toggleVoiceLocale}
          isBn={isBn}
        />
      )}
    </div>
  );
};

export const AssistiveTextarea: React.FC<AssistiveTextareaProps> = ({
  value,
  onChange,
  onValueChange,
  disableMath = false,
  disableMic = false,
  assistLabel,
  wrapperClassName = '',
  className = '',
  onSelect,
  onKeyUp,
  onClick,
  ...rest
}) => {
  const { language } = useApp();
  const isBn = language === 'bn';
  const showMic = !disableMic;
  const assist = useInputAssist();
  const fieldId = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const valStr = value !== undefined && value !== null ? String(value) : '';
  const valueRef = useRef<string>(valStr);
  valueRef.current = valStr;
  const selectionRef = useRef<{ start: number; end: number }>({ start: valStr.length, end: valStr.length });

  const emitValue = useCallback(
    (next: string) => {
      if (onValueChange) {
        onValueChange(next);
        return;
      }
      if (onChange) {
        const synthetic = {
          target: { value: next, name: rest.name || '' } as HTMLTextAreaElement,
          currentTarget: { value: next, name: rest.name || '' } as HTMLTextAreaElement,
        } as React.ChangeEvent<HTMLTextAreaElement>;
        onChange(synthetic);
      }
    },
    [onChange, onValueChange, rest.name]
  );

  const fieldDescriptor = {
    fieldId,
    label: assistLabel || rest.placeholder || '',
    getValue: () => valueRef.current,
    setValue: emitValue,
    getElement: () => textareaRef.current,
    selectionRef,
  };

  useEffect(() => {
    assist?.updateActiveField(fieldDescriptor);
  });

  const {
    voiceStage,
    voiceLocale,
    elapsedSec,
    canvasRef,
    startRecording,
    cancelRecording,
    stopAndFinish,
    toggleVoiceLocale,
  } = useVoiceDictation({
    getValue: () => valueRef.current,
    emitValue,
    getElement: () => textareaRef.current,
    selectionRef,
  });

  const syncSelection = () => {
    const el = textareaRef.current;
    if (el && typeof el.selectionStart === 'number') {
      selectionRef.current = {
        start: el.selectionStart ?? valueRef.current.length,
        end: el.selectionEnd ?? valueRef.current.length,
      };
    }
  };

  const hasTools = !disableMath || showMic;
  const isKeyboardTarget = assist?.activeFieldId === fieldId;

  return (
    <div className={`w-full min-w-0 space-y-1.5 ${wrapperClassName}`}>
      <div className="relative w-full min-w-0">
        <textarea
          ref={textareaRef}
          {...(value !== undefined ? { value } : {})}
          onChange={(e) => {
            syncSelection();
            onChange?.(e);
            onValueChange?.(e.target.value);
          }}
          onSelect={(e) => {
            syncSelection();
            onSelect?.(e);
          }}
          onKeyUp={(e) => {
            syncSelection();
            onKeyUp?.(e);
          }}
          onClick={(e) => {
            syncSelection();
            onClick?.(e);
          }}
          className={className}
          {...rest}
        />
      </div>

      {voiceStage === 'listening' ? (
        <VoiceRecordingPill
          elapsedSec={elapsedSec}
          voiceLocale={voiceLocale}
          canvasRef={canvasRef}
          onCancel={cancelRecording}
          onStop={stopAndFinish}
          onToggleLang={toggleVoiceLocale}
          isBn={isBn}
        />
      ) : (
        hasTools && (
          <div className="flex items-center justify-end gap-1.5">
            {!disableMath && (
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  syncSelection();
                  assist?.toggleKeyboardFor(fieldDescriptor);
                  textareaRef.current?.focus();
                }}
                className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  isKeyboardTarget
                    ? 'border-teal-600 bg-teal-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-teal-500 hover:text-teal-600'
                }`}
              >
                <Sigma className="w-3.5 h-3.5 shrink-0" />
                <span>{isBn ? 'গণিত / রসায়ন' : 'Math / Chem'}</span>
              </button>
            )}
            {showMic && (
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  syncSelection();
                  void startRecording();
                }}
                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-teal-500 hover:text-teal-600 text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Mic className="w-3.5 h-3.5 shrink-0" />
                <span>{isBn ? 'ভয়েস' : 'Voice'}</span>
              </button>
            )}
          </div>
        )
      )}
    </div>
  );
};
