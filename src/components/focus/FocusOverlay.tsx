import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coffee,
  GraduationCap,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  ShieldAlert,
  Unlock,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { AllowedAppsSelector } from './AllowedAppsSelector';

export const FocusOverlay: React.FC = () => {
  const {
    activeFocus,
    focusOverlayOpen,
    setFocusOverlayOpen,
    togglePauseFocus,
    toggleClassModeFocus,
    startBreakFocus,
    endBreakFocus,
    finishFocusSession,
    wellbeingPromptVisible,
    dismissWellbeingPrompt,
    settings,
    language,
  } = useApp();

  const [notes, setNotes] = useState('');
  const [confirmExit, setConfirmExit] = useState(false);
  const [exitCooldown, setExitCooldown] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showAllowlistEditor, setShowAllowlistEditor] = useState(false);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    if (!confirmExit || exitCooldown <= 0) return;
    const t = window.setTimeout(() => setExitCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [confirmExit, exitCooldown]);

  if (!activeFocus || !focusOverlayOpen) return null;

  const isBn = language === 'bn';
  const formatTime = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const progress = Math.min(100, Math.round((activeFocus.elapsedSeconds / Math.max(1, activeFocus.plannedSeconds)) * 100));
  const remaining = Math.max(0, activeFocus.plannedSeconds - activeFocus.elapsedSeconds);
  const allowedApps: string[] = (() => {
    try {
      return JSON.parse(settings.allowed_apps_json || '[]');
    } catch {
      return [];
    }
  })();
  const blockedApps: string[] = (() => {
    try {
      return JSON.parse(settings.blocked_apps_json || '[]');
    } catch {
      return [];
    }
  })();

  const isStrict = settings.strict_focus_lock === 1;
  const unlockDuringBreak = settings.unlock_during_breaks === 1;
  const isClassMode = Boolean(activeFocus.classMode);
  const appsCurrentlyLocked =
    activeFocus.isRunning &&
    !(activeFocus.isBreak && unlockDuringBreak) &&
    (isClassMode || activeFocus.enforcementLevel >= 2 || isStrict);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // ignore browser fullscreen restrictions
    }
  };

  const levelLabel = isClassMode
    ? isBn
      ? 'ক্লাস মোড — শুধুমাত্র নির্বাচিত অ্যাপ অনুমোদিত (বাকি সব ব্লকড)'
      : 'Class Mode — Only Selected Allowed Apps Permitted'
    : activeFocus.enforcementLevel === 1
    ? isBn
      ? 'লেভেল ১ — বেসিক ফোকাস'
      : 'Level 1 — Basic Focus'
    : activeFocus.enforcementLevel === 2
    ? isBn
      ? 'লেভেল ২ — ব্যালেন্সড ফোকাস (ব্যাকগ্রাউন্ডে টাইম চলে)'
      : 'Level 2 — Balanced Focus (Background Timer)'
    : isBn
    ? 'লেভেল ৩ — কঠোর ফোকাস লক (অ্যাপ ব্লকার)'
    : 'Level 3 — Strict Focus Lock (App Blocker)';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 text-slate-100 flex flex-col justify-between p-5 sm:p-8 overflow-y-auto">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3 max-w-3xl w-full mx-auto">
        <div className="text-xs text-slate-400">
          <span>{levelLabel}</span>
          {activeFocus.distractionCount > 0 && (
            <>
              <span className="mx-2">·</span>
              <span className="text-amber-400 font-medium">
                {isBn ? `মনোযোগ বিচ্যুতি: ${activeFocus.distractionCount}` : `Distractions: ${activeFocus.distractionCount}`}
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleFullscreen}
            className="min-h-[44px] px-3 rounded-xl border border-slate-800 text-slate-300 hover:bg-slate-900 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
            <span className="hidden sm:inline">{isFullscreen ? (isBn ? 'ফুলস্ক্রিন বন্ধ' : 'Exit Fullscreen') : (isBn ? 'ফুলস্ক্রিন' : 'Fullscreen')}</span>
          </button>
          <button
            type="button"
            onClick={() => setFocusOverlayOpen(false)}
            className="min-h-[44px] px-3 rounded-xl border border-slate-800 text-slate-300 hover:bg-slate-900 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Minimize2 className="w-4 h-4" />
            <span>{isBn ? 'মিনিমাইজ' : 'Minimize'}</span>
          </button>
        </div>
      </div>

      {/* Main Timer Center */}
      <div className="max-w-xl w-full mx-auto my-6 text-center space-y-6">
        <div>
          {(activeFocus.subjectName || activeFocus.topicName) && (
            <p className="text-sm text-teal-400 font-medium mb-1">
              {[activeFocus.subjectName, activeFocus.topicName].filter(Boolean).join(' · ')}
            </p>
          )}
          <h2 className="text-xl sm:text-2xl font-bold text-white leading-snug">{activeFocus.taskTitle}</h2>
        </div>

        {activeFocus.isBreak ? (
          <div className="p-8 rounded-3xl border border-teal-800/60 bg-teal-950/30 space-y-4">
            <Coffee className="w-10 h-10 text-teal-400 mx-auto" />
            <div className="text-sm font-medium text-teal-300">
              {isBn ? 'বিরতি চলছে — এই সময় পড়ার সময়ে যোগ হবে না' : 'Break Active — Not Counted in Study Time'}
            </div>
            <div className="text-5xl font-mono tabular-nums font-bold text-white">
              {formatTime(activeFocus.breakRemainingSeconds)}
            </div>
            <p className="text-xs text-slate-300">
              {isBn
                ? 'বিরতি শেষ হলে ফোকাস টাইমার ও অ্যাপ লক স্বয়ংক্রিয়ভাবে আবার চালু হবে।'
                : 'Focus timer and App Lock will automatically resume when break ends.'}
            </p>
            <button
              type="button"
              onClick={endBreakFocus}
              className="min-h-[44px] px-6 rounded-xl bg-teal-600 text-white text-sm font-medium hover:bg-teal-700 cursor-pointer"
            >
              {isBn ? 'বিরতি শেষ করে পড়ায় ফিরুন' : 'Resume Study Session'}
            </button>
          </div>
        ) : (
          <div className="relative flex flex-col items-center justify-center py-4">
            <svg className="w-56 h-56 -rotate-90" viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="6" />
              <circle
                cx="60"
                cy="60"
                r="52"
                fill="none"
                stroke="#14B8A6"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 52}
                strokeDashoffset={2 * Math.PI * 52 * (1 - progress / 100)}
                className="transition-all duration-300"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-4xl sm:text-5xl font-mono tabular-nums font-bold text-white">
                {formatTime(remaining)}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-400 mt-1">
                {isBn ? `অতিবাহিত: ${formatTime(activeFocus.elapsedSeconds)} (${progress}%)` : `Elapsed: ${formatTime(activeFocus.elapsedSeconds)} (${progress}%)`}
              </span>
            </div>
          </div>
        )}

        {/* Live App Lock & Class Mode Box */}
        <div className="p-3.5 rounded-2xl border border-slate-800 bg-slate-900/70 text-left space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-200 inline-flex items-center gap-1.5">
              {isClassMode ? (
                <GraduationCap className="w-4 h-4 text-teal-400" />
              ) : appsCurrentlyLocked ? (
                <Lock className="w-3.5 h-3.5 text-teal-400" />
              ) : (
                <Unlock className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>
                {isClassMode
                  ? isBn
                    ? `ক্লাস মোড চালু — শুধু ${allowedApps.length}টি অনুমোদিত অ্যাপ চলবে, বাকি সব ব্লকড`
                    : `Class Mode ON — Only ${allowedApps.length} selected apps allowed; all others blocked`
                  : appsCurrentlyLocked
                  ? isBn
                    ? `অ্যাপ লক সক্রিয় (${blockedApps.length}টি অ্যাপ ব্লকড)`
                    : `App Lock Active (${blockedApps.length} apps blocked)`
                  : isBn
                  ? 'বিরতি/পজ — অ্যাপ লক সাময়িক শিথিল'
                  : 'Paused/Break — App Lock Temporarily Relaxed'}
              </span>
            </span>
            <button
              type="button"
              onClick={toggleClassModeFocus}
              className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                isClassMode
                  ? 'bg-teal-600 border-teal-500 text-white'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <GraduationCap className="w-3.5 h-3.5" />
              <span>
                {isClassMode
                  ? isBn
                    ? 'ক্লাস মোড চালু ✓'
                    : 'Class Mode ON ✓'
                  : isBn
                  ? 'ক্লাস মোড (Class Mode)'
                  : 'Enable Class Mode'}
              </span>
            </button>
          </div>
          {isClassMode && (
            <div className="space-y-2 pt-1 border-t border-slate-800/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-emerald-300/90 leading-relaxed">
                  <span className="font-semibold">{isBn ? 'অনুমোদিত অ্যাপ: ' : 'Allowed: '}</span>
                  {allowedApps.length > 0
                    ? allowedApps.join(' · ')
                    : isBn
                    ? 'কোনোটিই নির্বাচন করা হয়নি (শুধু Study OS খোলা থাকবে)'
                    : 'None selected (only Study OS remains accessible)'}
                </p>
                <button
                  type="button"
                  onClick={() => setShowAllowlistEditor((v) => !v)}
                  className="min-h-[30px] px-2.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-teal-300 inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <span>{isBn ? 'অনুমোদিত অ্যাপ বাছুন' : 'Select Allowed Apps'}</span>
                  {showAllowlistEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
              </div>
              {showAllowlistEditor && (
                <div className="pt-2 border-t border-slate-800/60">
                  <AllowedAppsSelector compact darkSurface />
                </div>
              )}
            </div>
          )}
          {!isClassMode && blockedApps.length > 0 && (
            <p className="text-xs text-slate-400 leading-relaxed">
              <span className="text-rose-300 font-medium">{isBn ? 'লকড অ্যাপ: ' : 'Locked: '}</span>
              {blockedApps.join(' · ')}
            </p>
          )}
        </div>

        {wellbeingPromptVisible && !activeFocus.isBreak && (
          <div className="p-4 rounded-2xl border border-amber-700/60 bg-amber-950/40 text-left flex items-start justify-between gap-3">
            <div className="text-xs text-amber-200 leading-relaxed">
              <strong className="block text-sm text-amber-100 mb-0.5">
                {isBn ? 'স্বাস্থ্য ও বিরতির সময় হয়েছে' : 'Well-Being Reminder'}
              </strong>
              {isBn
                ? 'একটু পানি পান করুন, ২০ ফুট দূরে তাকিয়ে চোখ বিশ্রাম দিন অথবা ছোট বিরতি নিন।'
                : 'Drink water, rest your eyes (20-20-20 rule), or take a short mindful break.'}
            </div>
            <div className="flex gap-2 shrink-0">
              <button
                type="button"
                onClick={() => startBreakFocus(false)}
                className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium cursor-pointer"
              >
                {isBn ? 'বিরতি' : 'Break'}
              </button>
              <button
                type="button"
                onClick={dismissWellbeingPrompt}
                className="px-2 py-1.5 rounded-lg border border-amber-700 text-amber-200 text-xs cursor-pointer"
              >
                {isBn ? 'ঠিক আছে' : 'OK'}
              </button>
            </div>
          </div>
        )}

        {/* Controls */}
        {!activeFocus.isBreak && (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={togglePauseFocus}
              className="min-h-[48px] px-6 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              {activeFocus.isRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span>{activeFocus.isRunning ? (isBn ? 'পজ করুন (Pause)' : 'Pause') : (isBn ? 'চালু করুন (Resume)' : 'Resume')}</span>
            </button>
            <button
              type="button"
              onClick={() => startBreakFocus(false)}
              className="min-h-[48px] px-4 rounded-xl border border-slate-700 text-slate-200 hover:bg-slate-900 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <Coffee className="w-4 h-4" />
              <span>{isBn ? `ছোট বিরতি (${settings.default_break_mins}মি.)` : `Short Break (${settings.default_break_mins}m)`}</span>
            </button>
            <button
              type="button"
              onClick={() => startBreakFocus(true)}
              className="min-h-[48px] px-4 rounded-xl border border-slate-700 text-slate-200 hover:bg-slate-900 text-sm font-medium cursor-pointer"
            >
              <span>{isBn ? `দীর্ঘ বিরতি (${settings.long_break_mins}মি.)` : `Long Break (${settings.long_break_mins}m)`}</span>
            </button>
          </div>
        )}

        {/* Session Notes & Completion */}
        <div className="text-left space-y-3 pt-2 border-t border-slate-800/80">
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder={isBn ? 'সেশনের নোট বা কী কী পড়া হলো লিখুন...' : 'Session notes or key takeaways...'}
            className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-teal-500"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => finishFocusSession({ outcome: 'completed', notes, markTaskCompleted: true })}
              className="min-h-[48px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isBn ? 'সেশন ও কাজ সম্পন্ন করুন' : 'Finish & Complete Task'}</span>
            </button>
            <button
              type="button"
              onClick={() => finishFocusSession({ outcome: 'partial', notes, markTaskPartial: true })}
              className="min-h-[48px] px-4 rounded-xl border border-slate-700 hover:bg-slate-900 text-slate-200 text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <XCircle className="w-4 h-4" />
              <span>{isBn ? 'আংশিক সম্পন্ন হিসেবে শেষ করুন' : 'Save Progress & Finish'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Emergency Exit & Honest Web Limitation Notice */}
      <div className="max-w-3xl w-full mx-auto border-t border-slate-800 pt-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-400">
        <div className="flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
          <span>
            {isClassMode
              ? isBn
                ? `ক্লাস মোড চলাকালীন শুধুমাত্র অনুমোদিত অ্যাপ (${allowedApps.length > 0 ? allowedApps.join(', ') : 'Study OS'}) খোলা থাকবে; বাকি যেকোনো অ্যাপ খুললে স্বয়ংক্রিয়ভাবে ব্লক হবে।`
                : `During Class Mode, ONLY your allowlist (${allowedApps.length > 0 ? allowedApps.join(', ') : 'Study OS'}) stays open; every other app is blocked.`
              : isBn
              ? `জরুরি কল ও অনুমোদিত অ্যাপ (${allowedApps.join(', ')}) সর্বদা খোলা। ফোকাস মোড চলাকালীন অ্যান্ড্রয়েড অ্যাপ ব্লকার নির্বাচিত অ্যাপ খুললে স্বয়ংক্রিয়ভাবে হোম স্ক্রিনে ফিরিয়ে দেবে।`
              : `Emergency calls & allowlist (${allowedApps.join(', ')}) stay unlocked. The Android Focus Blocker returns you to Home Screen if a blocked app is opened.`}
          </span>
        </div>

        {!confirmExit ? (
          <button
            type="button"
            onClick={() => {
              setConfirmExit(true);
              setExitCooldown(isStrict ? 5 : 0);
            }}
            className="text-rose-400 hover:text-rose-300 font-medium whitespace-nowrap shrink-0 cursor-pointer py-1"
          >
            {isBn ? 'জরুরি নিরাপদ প্রস্থান (Emergency Exit)' : 'Emergency Safe Exit'}
          </button>
        ) : (
          <div className="flex items-center gap-2 shrink-0">
            <AlertTriangle className="w-4 h-4 text-rose-400" />
            <button
              type="button"
              disabled={exitCooldown > 0}
              onClick={() => finishFocusSession({ outcome: 'cancelled', notes: notes || 'Emergency exit' })}
              className="px-3 py-1.5 rounded-lg bg-rose-600 disabled:opacity-50 text-white font-medium cursor-pointer font-mono tabular-nums"
            >
              {exitCooldown > 0
                ? isBn
                  ? `অপেক্ষা করুন (${exitCooldown}s)`
                  : `Wait (${exitCooldown}s)`
                : isBn
                ? 'নিশ্চিত প্রস্থান'
                : 'Confirm Exit'}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmExit(false);
                setExitCooldown(0);
              }}
              className="px-2 py-1.5 rounded-lg border border-slate-700 text-slate-300 cursor-pointer"
            >
              {isBn ? 'না' : 'Cancel'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
