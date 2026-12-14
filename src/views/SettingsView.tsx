import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BatteryCharging,
  Bell,
  CheckCircle2,
  Database,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { AllowedAppsSelector } from '../components/focus/AllowedAppsSelector';
import { TrashBinPanel } from '../components/TrashBinPanel';
import {
  openAccessibilitySettings,
  openBatteryOptimizationSettings,
  openMiuiPermissionsSettings,
  openOverlayPermissionSettings,
  openUsageAccessSettings,
} from '../native/studyOsNative';
import { apiFetch } from '../utils/apiClient';
import { getStoredGeminiApiKey, setStoredGeminiApiKey } from '../services/clientAi';
import { getLocalBlobStats } from '../utils/localBlobStore';
import { safeFetch, safeReadJson } from '../utils/safeFetch';

interface NotifPref {
  id: number;
  category: string;
  enabled: number;
  custom_time: string;
  priority: string;
  quiet_start: string;
  quiet_end: string;
  frequency: string;
}

interface AiStatus {
  keyConfigured: boolean;
  error?: string;
  model: string;
  dailyLimit: number;
  usedToday: number;
  logs: Array<{ id: number; endpoint: string; model: string; status: string; tokens_estimate: number; created_at: string }>;
}

interface FirebaseStorageStats {
  totalBytes: number;
  quotaBytes: number;
  remainingBytes: number;
  usedPercent: number;
  totalDocs: number;
  breakdown: Array<{
    key: string;
    labelBn: string;
    labelEn: string;
    bytes: number;
    docs: number;
  }>;
}

function formatStorageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(3)} GB`;
}

const PRESET_BLOCKED_APPS = [
  'YouTube',
  'Facebook',
  'Instagram',
  'TikTok',
  'WhatsApp',
  'X / Twitter',
  'Games',
  'Netflix',
  'Discord',
  'Reddit',
];

export const SettingsView: React.FC = () => {
  const {
    user,
    signOutUser,
    settings,
    language,
    t,
    updateSettings,
    bumpDataVersion,
    dataVersion,
    notifPermission,
    requestNotificationPermission,
    triggerCustomNotification,
    nativeCaps,
    refreshNativeCaps,
    syncNativeAppUsage,
    showActionFeedback,
    trashCount,
  } = useApp();
  const isBn = language === 'bn';

  const [notifications, setNotifications] = useState<NotifPref[]>([]);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState('');
  const [aiTestOk, setAiTestOk] = useState<boolean | null>(null);
  const [backupMsg, setBackupMsg] = useState('');
  const [confirmClear, setConfirmClear] = useState<'none' | 'usage' | 'all'>('none');
  const [syncingNativeUsage, setSyncingNativeUsage] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState<string>(() => getStoredGeminiApiKey());
  const [showApiKey, setShowApiKey] = useState(false);
  const [storageStats, setStorageStats] = useState<FirebaseStorageStats | null>(null);
  const [localBlobStats, setLocalBlobStats] = useState<{ count: number; totalBytes: number }>({ count: 0, totalBytes: 0 });
  const [loadingStorage, setLoadingStorage] = useState(false);

  // App Blocker Inputs
  const [customBlockedApp, setCustomBlockedApp] = useState('');

  const blockedApps: string[] = (() => {
    try {
      const p = JSON.parse(settings.blocked_apps_json || '[]');
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  })();

  const loadStorageStats = useCallback(async () => {
    setLoadingStorage(true);
    try {
      const [stRes, idbStats] = await Promise.all([
        safeFetch('/api/storage/stats'),
        getLocalBlobStats(),
      ]);
      setLocalBlobStats(idbStats);
      if (stRes?.ok) {
        const sJson = await safeReadJson<FirebaseStorageStats | null>(stRes, null);
        if (sJson) setStorageStats(sJson);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoadingStorage(false);
    }
  }, []);

  const loadExtra = useCallback(async () => {
    try {
      const [setRes, aiRes] = await Promise.all([
        safeFetch('/api/settings'),
        safeFetch('/api/ai/status'),
      ]);
      if (setRes?.ok) {
        const sData = await safeReadJson<{ notifications?: NotifPref[] }>(setRes, {});
        setNotifications(sData.notifications || []);
      }
      if (aiRes?.ok) {
        const aData = await safeReadJson<AiStatus | null>(aiRes, null);
        if (aData) setAiStatus(aData);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    loadExtra();
  }, [loadExtra]);

  useEffect(() => {
    void loadStorageStats();
  }, [loadStorageStats, dataVersion]);

  const toggleBlockedApp = (app: string) => {
    const exists = blockedApps.some((a) => a.toLowerCase() === app.toLowerCase());
    const next = exists ? blockedApps.filter((a) => a.toLowerCase() !== app.toLowerCase()) : [...blockedApps, app];
    updateSettings({ blocked_apps_json: JSON.stringify(next) });
    showActionFeedback(
      exists
        ? isBn ? `${app} ব্লক তালিকা থেকে সরানো হয়েছে।` : `Removed ${app} from blocked list.`
        : isBn ? `${app} ফোকাস লক তালিকায় যোগ হয়েছে।` : `Added ${app} to blocked list.`,
      exists ? 'info' : 'success'
    );
  };

  const addCustomBlockedApp = (e: React.FormEvent) => {
    e.preventDefault();
    const val = customBlockedApp.trim();
    if (!val) return;
    if (!blockedApps.some((a) => a.toLowerCase() === val.toLowerCase())) {
      updateSettings({ blocked_apps_json: JSON.stringify([...blockedApps, val]) });
      showActionFeedback(isBn ? `${val} ব্লক তালিকায় যোগ হয়েছে।` : `Added ${val} to blocked list.`);
    }
    setCustomBlockedApp('');
  };

  const handleSaveApiKey = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const saved = setStoredGeminiApiKey(apiKeyInput);
    setApiKeyInput(saved);
    setAiTestMsg('');
    setAiTestOk(null);
    showActionFeedback(
      saved
        ? isBn
          ? 'Gemini API Key আপনার ডিভাইসে (localStorage) সংরক্ষিত হয়েছে ✓'
          : 'Gemini API Key saved locally in device storage ✓'
        : isBn
        ? 'Gemini API Key মুছে ফেলা হয়েছে।'
        : 'Gemini API Key cleared.',
      saved ? 'success' : 'info'
    );
    void loadExtra();
  };

  const handleClearApiKey = () => {
    setStoredGeminiApiKey('');
    setApiKeyInput('');
    setAiTestMsg('');
    setAiTestOk(null);
    showActionFeedback(isBn ? 'Gemini API Key মুছে ফেলা হয়েছে।' : 'Gemini API Key removed.', 'info');
    void loadExtra();
  };

  const testConnection = async () => {
    setTestingAi(true);
    setAiTestMsg('');
    setAiTestOk(null);
    try {
      const res = await apiFetch('/api/ai/test', { method: 'POST' });
      const data = await safeReadJson<{ model?: string; responseText?: string; error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Connection failed');
      const msg = `${isBn ? 'সংযুক্ত' : 'Connected'} (${data.model}): ${data.responseText}`;
      setAiTestOk(true);
      setAiTestMsg(msg);
      showActionFeedback(isBn ? `Gemini সংযুক্ত আছে (${data.model})।` : `Gemini connected (${data.model}).`);
      void loadExtra();
    } catch (err) {
      const msg = (err as Error).message;
      setAiTestOk(false);
      setAiTestMsg(msg);
      showActionFeedback(msg, 'error');
    } finally {
      setTestingAi(false);
    }
  };

  const handleExportBackup = async () => {
    setBackupMsg('');
    try {
      const res = await apiFetch('/api/backup/export');
      if (!res.ok) throw new Error('Export failed');
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `study-os-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      const msg = isBn ? 'JSON ব্যাকআপ ডাউনলোড শুরু হয়েছে।' : 'JSON backup download started.';
      setBackupMsg(msg);
      showActionFeedback(msg);
    } catch (err) {
      const msg = (err as Error).message;
      setBackupMsg(msg);
      showActionFeedback(msg, 'error');
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupMsg('');
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const res = await apiFetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(json),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Restore failed');
      const msg = isBn ? 'ব্যাকআপ সফলভাবে পুনরুদ্ধার হয়েছে।' : 'Backup restored successfully.';
      setBackupMsg(msg);
      showActionFeedback(msg);
      bumpDataVersion();
    } catch (err) {
      const msg = (err as Error).message;
      setBackupMsg(msg);
      showActionFeedback(msg, 'error');
    }
  };

  const saveNotifs = async (next: NotifPref[]) => {
    setNotifications(next);
    try {
      await safeFetch('/api/notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notifications: next }),
      });
      showActionFeedback(isBn ? 'নোটিফিকেশন সেটিংস সংরক্ষিত হয়েছে।' : 'Notification settings saved.');
    } catch {
      // ignore offline
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <h1 className="text-xl sm:text-2xl font-bold">{t('settings')}</h1>
        <PWAInstallButton label={t('installApp')} />
      </div>

      {/* Firebase Account & Cloud Sync */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
            <UserIcon className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold truncate text-slate-900 dark:text-slate-100">
              {user.displayName || user.email?.split('@')[0] || 'Student Account'}
            </h2>
            <p className="text-xs text-slate-500 font-mono truncate">{user.email}</p>
            <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">
              {isBn ? 'Firebase ক্লাউড সিঙ্ক সক্রিয় ✓' : 'Firebase Cloud Sync Active ✓'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={signOutUser}
          className="min-h-[40px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{isBn ? 'সাইন আউট' : 'Sign Out'}</span>
        </button>
      </section>

      {/* Firebase Cloud Storage & Remaining Space */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-teal-600 shrink-0" />
              <span>{isBn ? 'Firebase স্টোরেজ ও খালি জায়গা' : 'Firebase Storage & Remaining Space'}</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isBn
                ? 'Firebase Firestore ফ্রি প্ল্যানে (১ GB / ১,০২৪ MB) আপনার কতটুকু জায়গা ব্যবহার হয়েছে এবং কতটুকু খালি আছে।'
                : 'Live estimate of used and remaining space in your 1 GB (1,024 MB) Firebase Firestore free tier.'}
            </p>
          </div>
          <button
            type="button"
            disabled={loadingStorage}
            onClick={() => void loadStorageStats()}
            className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStorage ? 'animate-spin' : ''}`} />
            <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
          </button>
        </div>

        {storageStats ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/70">
                <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  {isBn ? 'খালি জায়গা (বাকি আছে)' : 'Remaining Free Space'}
                </p>
                <p className="text-lg font-bold font-mono tabular-nums text-emerald-800 dark:text-emerald-200 mt-0.5">
                  {formatStorageSize(storageStats.remainingBytes)}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] font-medium text-slate-500">
                  {isBn ? 'ব্যবহৃত Firebase স্টোরেজ' : 'Used in Firebase'}
                </p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {formatStorageSize(storageStats.totalBytes)}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] font-medium text-slate-500">
                  {isBn ? 'মোট সীমা ও ডকুমেন্ট' : 'Free Tier Quota & Docs'}
                </p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  1 GB <span className="text-xs font-normal text-slate-500">({storageStats.totalDocs} docs)</span>
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-300 font-medium">
                  {isBn
                    ? `ব্যবহার: ${storageStats.usedPercent < 0.01 ? '< 0.01' : storageStats.usedPercent}%`
                    : `Used: ${storageStats.usedPercent < 0.01 ? '< 0.01' : storageStats.usedPercent}%`}
                </span>
                <span className="font-mono tabular-nums text-slate-500">
                  {formatStorageSize(storageStats.totalBytes)} / 1,024 MB
                </span>
              </div>
              <progress
                value={Math.min(100, Math.max(0.4, storageStats.usedPercent))}
                max={100}
                className="w-full h-2.5 rounded-full overflow-hidden [&::-webkit-progress-bar]:bg-slate-200 dark:[&::-webkit-progress-bar]:bg-slate-800 [&::-webkit-progress-value]:bg-teal-600 [&::-moz-progress-bar]:bg-teal-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {storageStats.breakdown.map((item) => (
                <div
                  key={item.key}
                  className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-700 dark:text-slate-200 truncate">
                      {isBn ? item.labelBn : item.labelEn}
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                      {item.docs} {isBn ? 'টি ডকুমেন্ট' : 'docs'}
                    </p>
                  </div>
                  <span className="font-mono font-semibold tabular-nums text-teal-700 dark:text-teal-300 shrink-0">
                    {formatStorageSize(item.bytes)}
                  </span>
                </div>
              ))}
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="font-medium text-slate-700 dark:text-slate-200">
                  {isBn ? 'এই ডিভাইসের লোকাল মিডিয়া (PDF / বড় ফাইল)' : 'This Device Local Media (PDFs / Large Files)'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {isBn
                    ? 'PDF বা অত্যন্ত বড় ফাইল Firebase-এর জায়গা বাঁচাতে আপনার ডিভাইসের IndexedDB-তে থাকে (রিসাইকেল বিন খালি করলে ডিলিট হওয়া আইটেমের জায়গাও খালি হয়)।'
                    : 'PDFs and oversized attachments stay in device IndexedDB to save Firebase space.'}
                </p>
              </div>
              <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200 shrink-0">
                {formatStorageSize(localBlobStats.totalBytes)} ({localBlobStats.count} {isBn ? 'টি ফাইল' : 'files'})
              </span>
            </div>
          </>
        ) : (
          <p className="text-xs text-slate-500">
            {isBn ? 'স্টোরেজ তথ্য লোড হচ্ছে...' : 'Loading Firebase storage metrics...'}
          </p>
        )}
      </section>

      {/* General */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h2 className="text-base font-semibold">{isBn ? 'সাধারণ সেটিংস' : 'General Settings'}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm min-w-0">
          <label className="space-y-1.5 min-w-0">
            <span className="text-xs text-slate-500">{t('languageLabel')}</span>
            <select
              value={settings.language}
              onChange={(e) => updateSettings({ language: e.target.value as 'bn' | 'en' })}
              className="w-full min-w-0 max-w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 truncate"
            >
              <option value="bn">বাংলা (Bengali — Default)</option>
              <option value="en">English</option>
            </select>
          </label>
          <label className="space-y-1.5 min-w-0">
            <span className="text-xs text-slate-500">{t('themeLabel')}</span>
            <select
              value={settings.theme}
              onChange={(e) => updateSettings({ theme: e.target.value as 'light' | 'dark' | 'system' })}
              className="w-full min-w-0 max-w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 truncate"
            >
              <option value="system">{t('system')}</option>
              <option value="light">{t('light')}</option>
              <option value="dark">{t('dark')}</option>
            </select>
          </label>
          <label className="space-y-1.5 min-w-0">
            <span className="text-xs text-slate-500">{isBn ? 'সময় ফরম্যাট' : 'Time Format'}</span>
            <select
              value={settings.time_format}
              onChange={(e) => updateSettings({ time_format: e.target.value })}
              className="w-full min-w-0 max-w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 truncate"
            >
              <option value="12h">12-Hour (AM/PM)</option>
              <option value="24h">24-Hour</option>
            </select>
          </label>
          <label className="space-y-1.5 min-w-0">
            <span className="text-xs text-slate-500">{isBn ? 'রাতের প্ল্যানিং রিমাইন্ডার' : 'Nightly Planning Reminder'}</span>
            <input
              type="time"
              value={settings.nightly_plan_reminder_time}
              onChange={(e) => updateSettings({ nightly_plan_reminder_time: e.target.value })}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums"
            />
          </label>
        </div>
      </section>

      {/* Focus & Well-being + Session App Blocker Profile */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Lock className="w-4 h-4 text-teal-600" />
            <span>{isBn ? 'ফোকাস, সুস্থতা ও অ্যাপ লকার প্রোফাইল' : 'Focus, Well-Being & App Lock Profile'}</span>
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
          <label className="space-y-1.5">
            <span className="text-xs text-slate-500">{isBn ? 'ডিফল্ট ফোকাস (মি.)' : 'Default Focus (min)'}</span>
            <input
              type="number"
              min={10}
              max={180}
              value={settings.default_focus_mins}
              onChange={(e) => updateSettings({ default_focus_mins: Number(e.target.value) })}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums"
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs text-slate-500">{isBn ? 'ছোট বিরতি (মি.)' : 'Short Break (min)'}</span>
            <input
              type="number"
              min={3}
              max={30}
              value={settings.default_break_mins}
              onChange={(e) => updateSettings({ default_break_mins: Number(e.target.value) })}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums"
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs text-slate-500">{isBn ? 'দীর্ঘ বিরতি (মি.)' : 'Long Break (min)'}</span>
            <input
              type="number"
              min={10}
              max={60}
              value={settings.long_break_mins}
              onChange={(e) => updateSettings({ long_break_mins: Number(e.target.value) })}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm min-w-0">
          <label className="space-y-1.5 min-w-0">
            <span className="text-xs text-slate-500">{isBn ? 'ফোকাস এনফোর্সমেন্ট লেভেল' : 'Focus Enforcement Level'}</span>
            <select
              value={settings.focus_enforcement_level}
              onChange={(e) => updateSettings({ focus_enforcement_level: Number(e.target.value) })}
              className="w-full min-w-0 max-w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 truncate"
            >
              <option value={1}>{isBn ? 'লেভেল ১ — বেসিক ফোকাস (ব্যাকগ্রাউন্ড টাইমার, কোনো অ্যালার্ট নেই)' : 'Level 1 — Basic Focus (Background timer, no alerts)'}</option>
              <option value={2}>{isBn ? 'লেভেল ২ — ব্যালেন্সড ফোকাস (ক্লাস অ্যাপ সুইচে অ্যালার্ট দেবে না)' : 'Level 2 — Balanced Focus (Silent on app switch)'}</option>
              <option value={3}>{isBn ? 'লেভেল ৩ — কঠোর সেশন লক ও অ্যালার্ট (অ্যাপ ব্লকার)' : 'Level 3 — Strict Session Lock & Switch Alerts'}</option>
            </select>
          </label>

          <div className="space-y-2 flex flex-col justify-end pb-1 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.strict_focus_lock === 1}
                onChange={(e) => updateSettings({ strict_focus_lock: e.target.checked ? 1 : 0 })}
                className="w-4 h-4 accent-teal-600"
              />
              <span>{isBn ? 'সেশন শেষ না হওয়া পর্যন্ত কঠোর অ্যাপ লক চালু রাখুন' : 'Strict lock until focus session completes'}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.unlock_during_breaks === 1}
                onChange={(e) => updateSettings({ unlock_during_breaks: e.target.checked ? 1 : 0 })}
                className="w-4 h-4 accent-teal-600"
              />
              <span>{isBn ? 'বিরতির সময় অ্যাপ লক সাময়িকভাবে খুলুন' : 'Temporarily unlock blocked apps during breaks'}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.wellbeing_breaks_enabled === 1}
                onChange={(e) => updateSettings({ wellbeing_breaks_enabled: e.target.checked ? 1 : 0 })}
                className="w-4 h-4 accent-teal-600"
              />
              <span>{isBn ? 'পানি ও চোখের বিশ্রামের রিমাইন্ডার চালু রাখুন' : 'Enable water & eye-rest reminders'}</span>
            </label>
          </div>
        </div>

        {/* Blocked Apps Selector */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {isBn ? 'ফোকাস মোডে যেসব অ্যাপ স্বয়ংক্রিয়ভাবে লক হবে' : 'Apps Automatically Locked During Focus Mode'}
              </p>
              <p className="text-xs text-slate-500">
                {isBn ? 'সিলেক্ট করা অ্যাপগুলো সেশন চলাকালীন লক থাকবে।' : 'Selected apps remain locked until the focus session finishes.'}
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-teal-600 dark:text-teal-400">
              {blockedApps.length} {isBn ? 'টি নির্বাচিত' : 'selected'}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {Array.from(new Set([...PRESET_BLOCKED_APPS, ...blockedApps])).map((app) => {
              const selected = blockedApps.some((a) => a.toLowerCase() === app.toLowerCase());
              return (
                <button
                  key={app}
                  type="button"
                  onClick={() => toggleBlockedApp(app)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {selected ? `× ${app}` : `+ ${app}`}
                </button>
              );
            })}
          </div>

          <form onSubmit={addCustomBlockedApp} className="flex gap-2">
            <input
              value={customBlockedApp}
              onChange={(e) => setCustomBlockedApp(e.target.value)}
              placeholder={isBn ? 'অন্য অ্যাপ বা প্যাকেজ নাম যোগ করুন (যেমন: Telegram)' : 'Add custom app or package name (e.g. Telegram)'}
              className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <button
              type="submit"
              className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('add')}</span>
            </button>
          </form>
        </div>

        {/* Always Allowed & Class Mode Apps */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
          <div>
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {isBn
                ? 'ক্লাস মোড ও সর্বদা অনুমোদিত অ্যাপ (Allowlist)'
                : 'Class Mode & Always Allowed Apps (Allowlist)'}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              {isBn
                ? 'ক্লাস মোড অন করলে শুধুমাত্র এখানে সিলেক্ট করা অ্যাপগুলোই খোলা যাবে, বাকি সব অ্যাপ স্বয়ংক্রিয়ভাবে ব্লক থাকবে।'
                : 'When Class Mode is ON, ONLY the apps selected here can open; all other apps are blocked.'}
            </p>
          </div>
          <AllowedAppsSelector />
        </div>
      </section>

      {/* Native Android App Usage & Focus App Blocker */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-teal-600" />
              <span>{isBn ? 'অ্যান্ড্রয়েড নেটিভ অ্যাপ ট্র্যাকিং ও ফোকাস ব্লকার' : 'Android Native App Usage & Focus Blocker'}</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {nativeCaps.isNativeAndroid
                ? isBn
                  ? 'নিচের দুটি সিস্টেম অনুমতি চালু থাকলে Study OS স্বয়ংক্রিয়ভাবে ফোনের স্ক্রিন টাইম পড়বে এবং ফোকাস মোডে ব্লক করা অ্যাপ খুললে হোম স্ক্রিনে ফিরিয়ে দেবে।'
                  : 'Enable both Android system permissions below so Study OS can read daily UsageStats screen time and enforce Focus Mode app blocking.'
                : isBn
                ? 'এই ডিভাইসটি বর্তমানে ওয়েব ব্রাউজারে চলছে। Capacitor Android APK ইনস্টল করলে নিচের নেটিভ UsageStatsManager ও AccessibilityService সরাসরি কাজ করবে।'
                : 'Currently running in a web browser. When installed as the Android APK, native UsageStatsManager and AccessibilityService controls activate here.'}
            </p>
          </div>
          {nativeCaps.isNativeAndroid && (
            <button
              type="button"
              onClick={() => refreshNativeCaps()}
              className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isBn ? 'স্ট্যাটাস রিফ্রেশ' : 'Refresh Status'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {/* 1. Usage Access */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                {isBn ? '১. Usage Access (স্ক্রিন টাইম)' : '1. Usage Access (UsageStatsManager)'}
              </p>
              {nativeCaps.isNativeAndroid && (
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    nativeCaps.usageAccessGranted ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {nativeCaps.usageAccessGranted ? (isBn ? 'চালু ✓' : 'Granted ✓') : (isBn ? 'বন্ধ' : 'Required')}
                </span>
              )}
            </div>
            <p className="text-slate-500">
              {isBn
                ? 'আজ ফোনের অন্যান্য অ্যাপ কত মিনিট ব্যবহার হয়েছে তা অ্যানালিটিক্সে আনে।'
                : 'Reads today’s foreground screen time (in minutes) of installed apps.'}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!nativeCaps.isNativeAndroid}
                onClick={() => openUsageAccessSettings()}
                className="min-h-[36px] px-3 rounded-lg bg-slate-900 dark:bg-teal-600 disabled:opacity-40 text-white font-medium cursor-pointer"
              >
                {isBn ? 'Usage Access সেটিংস খুলুন' : 'Open Usage Access Settings'}
              </button>
              {nativeCaps.isNativeAndroid && (
                <button
                  type="button"
                  disabled={syncingNativeUsage}
                  onClick={async () => {
                    setSyncingNativeUsage(true);
                    await syncNativeAppUsage();
                    setSyncingNativeUsage(false);
                  }}
                  className="min-h-[36px] px-3 rounded-lg border border-teal-600 text-teal-700 dark:text-teal-300 font-medium cursor-pointer disabled:opacity-50"
                >
                  {syncingNativeUsage ? t('loading') : isBn ? 'এখনই সিঙ্ক করুন' : 'Sync Usage Now'}
                </button>
              )}
            </div>
          </div>

          {/* 2. Accessibility Service */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                {isBn ? '২. Focus App Blocker (ডুয়েল লক)' : '2. Focus App Blocker (Dual-Layer Lock)'}
              </p>
              {nativeCaps.isNativeAndroid && (
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    nativeCaps.accessibilityEnabled
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : nativeCaps.focusGuardReady
                      ? 'text-teal-600 dark:text-teal-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {nativeCaps.accessibilityEnabled
                    ? isBn ? 'চালু ✓' : 'Enabled ✓'
                    : nativeCaps.focusGuardReady
                    ? isBn ? 'Usage গার্ড চালু ✓' : 'Usage Guard ✓'
                    : isBn ? 'বন্ধ' : 'Required'}
                </span>
              )}
            </div>
            <p className="text-slate-500">
              {isBn
                ? 'ফোকাস মোডে ব্লক করা অ্যাপ খুললেই হোম স্ক্রিনে পাঠিয়ে দেয়। Xiaomi/Redmi ফোনে Accessibility বন্ধ হয়ে গেলেও Usage Access + Overlay গার্ড ব্লক চালু রাখবে।'
                : 'Blocks distracting apps during Focus Mode. On Xiaomi/Redmi devices, Usage Guard + Overlay keeps blocking active even if MIUI pauses Accessibility.'}
            </p>
            <button
              type="button"
              disabled={!nativeCaps.isNativeAndroid}
              onClick={() => openAccessibilitySettings()}
              className="min-h-[36px] px-3 rounded-lg bg-slate-900 dark:bg-teal-600 disabled:opacity-40 text-white font-medium cursor-pointer"
            >
              {isBn ? 'Accessibility সেটিংস খুলুন' : 'Open Accessibility Settings'}
            </button>
          </div>

          {/* 3. Display Over Other Apps (Overlay / MIUI Background Start Backup) */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                {isBn ? '৩. অন্য অ্যাপের উপর প্রদর্শন (Overlay গার্ড)' : '3. Display Over Other Apps (Backup Guard)'}
              </p>
              {nativeCaps.isNativeAndroid && (
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    nativeCaps.overlayPermissionGranted ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {nativeCaps.overlayPermissionGranted ? (isBn ? 'চালু ✓' : 'Granted ✓') : (isBn ? 'বন্ধ' : 'Recommended')}
                </span>
              )}
            </div>
            <p className="text-slate-500">
              {isBn
                ? 'Redmi/MIUI ফোনে Accessibility হঠাৎ বন্ধ হলেও UsageStats ব্যাকগ্রাউন্ড গার্ড যেন সাথে সাথে হোম স্ক্রিনে পাঠাতে পারে সেজন্য এটি চালু করুন।'
                : 'Allows Study OS Foreground Guard to redirect blocked apps to Home Screen reliably on Android 10+/MIUI even if Accessibility drops.'}
            </p>
            <button
              type="button"
              disabled={!nativeCaps.isNativeAndroid}
              onClick={() => openOverlayPermissionSettings()}
              className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40 font-medium cursor-pointer"
            >
              {isBn ? 'Overlay অনুমতি খুলুন' : 'Open Overlay Settings'}
            </button>
          </div>

          {/* 4. Battery Optimization & Xiaomi/MIUI Autostart */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <BatteryCharging className="w-4 h-4 text-teal-600 shrink-0" />
                <p className="font-semibold text-slate-800 dark:text-slate-100">
                  {isBn ? '৪. ব্যাকগ্রাউন্ড ও MIUI সুরক্ষা' : '4. Battery & MIUI Persistence'}
                </p>
              </div>
              {nativeCaps.isNativeAndroid && (
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    nativeCaps.batteryOptimizationIgnored ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {nativeCaps.batteryOptimizationIgnored ? (isBn ? 'সুরক্ষিত ✓' : 'Unrestricted ✓') : (isBn ? 'সীমিত' : 'Restricted')}
                </span>
              )}
            </div>
            <p className="text-slate-500">
              {isBn
                ? 'Xiaomi/Redmi Note 9S ফোনে "No Restrictions", "Autostart" এবং "Display pop-up windows while running in the background" চালু রাখুন।'
                : 'On Xiaomi/Redmi devices, keep Battery on "No Restrictions", enable Autostart, and allow Background Pop-up windows.'}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!nativeCaps.isNativeAndroid}
                onClick={() => openBatteryOptimizationSettings()}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40 font-medium cursor-pointer"
              >
                {isBn ? 'Battery সেটিংস' : 'Battery Settings'}
              </button>
              <button
                type="button"
                disabled={!nativeCaps.isNativeAndroid}
                onClick={() => openMiuiPermissionsSettings()}
                className="min-h-[36px] px-3 rounded-lg border border-teal-600 text-teal-700 dark:text-teal-300 bg-white dark:bg-slate-900 disabled:opacity-40 font-medium cursor-pointer"
              >
                {isBn ? 'MIUI Autostart ও Pop-up' : 'MIUI Autostart & Pop-up'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* AI Configuration */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-teal-600" />
            <span>{isBn ? 'AI কনফিগারেশন (Google Gemini)' : 'AI Configuration (Google Gemini)'}</span>
          </h2>
          <button
            type="button"
            disabled={testingAi}
            onClick={testConnection}
            className="min-h-[38px] px-3.5 rounded-xl border border-teal-600 text-teal-700 dark:text-teal-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${testingAi ? 'animate-spin' : ''}`} />
            <span>{isBn ? 'কানেকশন টেস্ট' : 'Test Connection'}</span>
          </button>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <ShieldCheck
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                aiStatus?.keyConfigured ? 'text-emerald-600' : aiStatus === null ? 'text-slate-400' : 'text-amber-500'
              }`}
            />
            <span>
              {aiStatus === null
                ? isBn
                  ? 'AI কনফিগারেশন যাচাই হচ্ছে...'
                  : 'Checking local AI configuration...'
                : aiStatus.keyConfigured
                ? isBn
                  ? 'লোকাল ডিভাইসে Gemini API Key সংযুক্ত আছে ✓'
                  : 'Gemini API Key configured locally ✓'
                : isBn
                ? 'API Key সেট করা নেই — নিচে আপনার Gemini API Key দিয়ে সংরক্ষণ করুন।'
                : 'Gemini API Key is not set — enter and save your key below.'}
            </span>
          </div>
          {aiStatus && (
            <span className="font-mono tabular-nums text-slate-500">
              {isBn ? `আজকের ব্যবহার: ${aiStatus.usedToday}/${aiStatus.dailyLimit}` : `Today: ${aiStatus.usedToday}/${aiStatus.dailyLimit} requests`}
            </span>
          )}
        </div>

        <form
          onSubmit={handleSaveApiKey}
          className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs"
        >
          <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
            <KeyRound className="w-3.5 h-3.5 text-teal-600 shrink-0" />
            <span>
              {isBn
                ? 'Gemini API Key (শুধুমাত্র আপনার ডিভাইসের localStorage-এ সংরক্ষিত)'
                : 'Gemini API Key (Stored locally in this device only)'}
            </span>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <div className="relative flex-1 min-w-0 w-full">
              <input
                type={showApiKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="AIzaSy... / AQ...."
                className="w-full min-w-0 min-h-[42px] pl-3 pr-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                aria-label={showApiKey ? 'Hide API Key' : 'Show API Key'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                className="min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-medium whitespace-nowrap cursor-pointer"
              >
                {isBn ? 'সংরক্ষণ' : 'Save Key'}
              </button>
              {apiKeyInput.trim() && (
                <button
                  type="button"
                  onClick={handleClearApiKey}
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                >
                  {isBn ? 'মুছুন' : 'Clear'}
                </button>
              )}
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            {isBn
              ? 'কোনো বাহ্যিক সার্ভার ছাড়াই সরাসরি আপনার ডিভাইস/APK থেকে Gemini-তে কাজ করবে (শুধু আপনার ব্যক্তিগত ডিভাইসে Key ব্যবহার করুন)।'
              : 'Runs directly from your device/APK without an external server (only use your key on trusted personal devices).'}
          </p>
        </form>

        {aiTestMsg && (
          <p
            className={`text-xs font-medium flex items-center gap-1.5 ${
              aiTestOk === false ? 'text-rose-600 dark:text-rose-400' : 'text-teal-700 dark:text-teal-300'
            }`}
          >
            {aiTestOk === false ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{aiTestMsg}</span>
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm min-w-0">
          <label className="space-y-1.5 min-w-0">
            <span className="text-xs text-slate-500">{isBn ? 'মডেল নির্বাচন' : 'Active Model'}</span>
            <select
              value={settings.ai_model}
              onChange={(e) => updateSettings({ ai_model: e.target.value })}
              className="w-full min-w-0 max-w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs truncate"
            >
              <option value="gemini-4-hydrogen">gemini-4-hydrogen (Balanced Default)</option>
              <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Fast Lite)</option>
            </select>
          </label>
          <label className="space-y-1.5">
            <span className="text-xs text-slate-500">{isBn ? 'দৈনিক সর্বোচ্চ AI অনুরোধ' : 'Daily Request Limit'}</span>
            <input
              type="number"
              min={5}
              max={500}
              value={settings.ai_daily_limit}
              onChange={(e) => updateSettings({ ai_daily_limit: Number(e.target.value) })}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums"
            />
          </label>
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            {isBn ? 'AI ডেটা শেয়ারিং অনুমতি' : 'AI Data-Sharing Permissions'}
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            {[
              ['ai_share_syllabus', isBn ? 'মূল সিলেবাস' : 'Master Syllabus'],
              ['ai_share_timeline', isBn ? 'টাইমলাইন ও পরীক্ষা' : 'Timeline & Exams'],
              ['ai_share_plans', isBn ? 'দৈনিক/সাপ্তাহিক প্ল্যান' : 'Study Plans'],
              ['ai_share_revisions', isBn ? 'রিভিশন' : 'Revisions'],
              ['ai_share_mistakes', isBn ? 'ভুলের খাতা' : 'Mistake Notebook'],
              ['ai_share_analytics', isBn ? 'পারফরম্যান্স ডেটা' : 'Analytics'],
            ].map(([field, label]) => (
              <label key={field} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Number(settings[field as keyof typeof settings]) === 1}
                  onChange={(e) => updateSettings({ [field]: e.target.checked ? 1 : 0 })}
                  className="accent-teal-600"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
      </section>

      {/* Notification Preferences */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Bell className="w-4 h-4 text-teal-600" />
            <span>{isBn ? 'অ্যাপ ও নিজস্ব নোটিফিকেশন এবং নীরব সময়' : 'App & Device Notifications & Quiet Hours'}</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={requestNotificationPermission}
              className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-teal-600 dark:text-teal-400 cursor-pointer"
            >
              {notifPermission === 'granted'
                ? isBn
                  ? 'ডিভাইস নোটিফিকেশন চালু ✓'
                  : 'Device Alerts Active ✓'
                : notifPermission === 'denied'
                ? nativeCaps.isNativeAndroid
                  ? isBn
                    ? 'অ্যাপ সেটিংস থেকে চালু করুন'
                    : 'Enable in App Settings'
                  : isBn
                  ? 'ব্রাউজারে ব্লক করা'
                  : 'Blocked in Browser'
                : isBn
                ? 'ডিভাইস নোটিফিকেশন অনুমতি দিন'
                : 'Enable Device Alerts'}
            </button>
            <button
              type="button"
              onClick={() =>
                triggerCustomNotification({
                  category: 'focus_session',
                  title: isBn ? 'টেস্ট নোটিফিকেশন সফল' : 'Study OS Test Notification',
                  body: isBn
                    ? 'অ্যাপ ইনবক্স, সাউন্ড ও ব্রাউজার অ্যালার্ট সঠিকভাবে কাজ করছে।'
                    : 'In-app inbox, sound chime & device notifications are active.',
                  actionTab: 'settings',
                  bypassQuiet: true,
                  soundType: 'complete',
                })
              }
              className="min-h-[36px] px-3 rounded-xl bg-teal-600 text-white text-xs font-medium cursor-pointer"
            >
              {isBn ? 'টেস্ট নোটিফিকেশন পাঠান' : 'Send Test Alert'}
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.notification_sound_enabled === 1}
            onChange={(e) => updateSettings({ notification_sound_enabled: e.target.checked ? 1 : 0 })}
            className="w-4 h-4 accent-teal-600"
          />
          <span>{isBn ? 'নোটিফিকেশন ও ফোকাস শেষ হলে সাউন্ড অ্যালার্ট বাজান' : 'Play sound chimes for notifications & focus transitions'}</span>
        </label>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {notifications.map((n, idx) => (
            <div key={n.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={n.enabled === 1}
                  onChange={(e) => {
                    const next = [...notifications];
                    next[idx] = { ...n, enabled: e.target.checked ? 1 : 0 };
                    saveNotifs(next);
                  }}
                  className="accent-teal-600"
                />
                <span className="font-medium capitalize">{n.category.replace('_', ' ')}</span>
              </label>
              <div className="flex items-center gap-2 font-mono tabular-nums">
                <input
                  type="time"
                  value={n.custom_time}
                  onChange={(e) => {
                    const next = [...notifications];
                    next[idx] = { ...n, custom_time: e.target.value };
                    saveNotifs(next);
                  }}
                  className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <span className="text-slate-400">Quiet: {n.quiet_start}–{n.quiet_end}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 24-Hour Recycle Bin / Trash Folder */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-teal-600" />
            <span>{isBn ? 'রিসাইকেল বিন (২৪ ঘণ্টা ব্যাকআপ ফোল্ডার)' : 'Recycle Bin (24-Hour Trash Folder)'}</span>
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {trashCount} {isBn ? 'টি আইটেম' : 'item(s)'}
          </span>
        </div>
        <TrashBinPanel compact />
      </section>

      {/* Data Ownership, Backup & Restore */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Database className="w-4 h-4 text-teal-600" />
          <span>{isBn ? 'ডেটা ব্যাকআপ, পুনরুদ্ধার ও প্রাইভেসি' : 'Backup, Restore & Data Ownership'}</span>
        </h2>
        <p className="text-xs text-slate-500">
          {isBn
            ? 'ব্যাকআপ JSON ফাইলে আপনার সম্পূর্ণ সিলেবাস, প্ল্যান, পরীক্ষা, রিভিশন এবং ভুলের খাতা সংরক্ষিত থাকবে (কোনো API কী যুক্ত থাকে না)।'
            : 'Export or restore your full academic database as structured JSON. API secrets are never included.'}
        </p>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleExportBackup}
            className="min-h-[44px] px-4 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{isBn ? 'JSON ব্যাকআপ ডাউনলোড' : 'Export JSON Backup'}</span>
          </button>

          <label className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>{isBn ? 'ব্যাকআপ পুনরুদ্ধার (Restore)' : 'Restore JSON Backup'}</span>
            <input type="file" accept="application/json,.json" className="hidden" onChange={handleRestoreFile} />
          </label>
        </div>

        {backupMsg && <p className="text-xs font-medium text-teal-600 dark:text-teal-400">{backupMsg}</p>}

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-3">
          {confirmClear === 'none' ? (
            <>
              <button
                type="button"
                onClick={() => setConfirmClear('usage')}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                {isBn ? 'স্ক্রিন ইউসেজ ডেটা মুছুন' : 'Delete Usage History'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear('all')}
                className="min-h-[40px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-900 text-xs text-rose-600 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isBn ? 'সব অ্যাপ ডেটা রিসেট করুন' : 'Clear All Study Data'}</span>
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-rose-600 font-semibold">
                {confirmClear === 'all'
                  ? isBn ? 'সকল একাডেমিক ডেটা স্থায়ীভাবে মুছে ফেলতে চান?' : 'Permanently delete all academic data?'
                  : isBn ? 'ব্যবহার ইতিহাস মুছতে চান?' : 'Delete usage history?'}
              </span>
              <button
                type="button"
                onClick={async () => {
                  const scope = confirmClear;
                  await apiFetch('/api/data/clear', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ scope }),
                  });
                  setConfirmClear('none');
                  bumpDataVersion();
                  showActionFeedback(
                    scope === 'all'
                      ? isBn ? 'সকল অ্যাপ ডেটা রিসেট করা হয়েছে।' : 'All study data cleared.'
                      : isBn ? 'স্ক্রিন ইউসেজ ইতিহাস মুছে ফেলা হয়েছে।' : 'Usage history deleted.',
                    'info'
                  );
                }}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-medium cursor-pointer"
              >
                {t('confirm')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear('none')}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer"
              >
                {t('cancel')}
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
