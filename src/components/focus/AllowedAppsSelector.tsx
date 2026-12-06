import React, { useMemo, useState } from 'react';
import { Check, Loader2, Plus, Search, Smartphone, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getInstalledAndroidApps, type InstalledAppItem } from '../../native/studyOsNative';

const PRESET_CLASS_ALLOWED_APPS = [
  'YouTube',
  'Zoom',
  'Google Meet',
  'Google Classroom',
  'Chrome',
  'Google Drive',
  'Telegram',
  'PDF',
  'Phone',
  'Clock',
  'Calculator',
  'Dictionary',
];

const MAX_ALLOWED_APPS = 40;

interface AllowedAppsSelectorProps {
  compact?: boolean;
  darkSurface?: boolean;
}

function formatInstalledEntry(app: InstalledAppItem): string {
  const cleanName = app.appName.trim().slice(0, 50);
  const pkg = app.packageName.trim();
  const combined = `${cleanName} (${pkg})`;
  return combined.length <= 120 ? combined : pkg.slice(0, 120);
}

function isSameAppEntry(entry: string, target: string): boolean {
  const e = entry.trim().toLowerCase();
  const t = target.trim().toLowerCase();
  if (e === t) return true;
  const ePkgMatch = e.match(/\(([^)]+)\)$/);
  const tPkgMatch = t.match(/\(([^)]+)\)$/);
  if (ePkgMatch && tPkgMatch && ePkgMatch[1] === tPkgMatch[1]) return true;
  if (ePkgMatch && ePkgMatch[1] === t) return true;
  if (tPkgMatch && tPkgMatch[1] === e) return true;
  return false;
}

export const AllowedAppsSelector: React.FC<AllowedAppsSelectorProps> = ({
  compact = false,
  darkSurface = false,
}) => {
  const { settings, updateSettings, nativeCaps, language, showActionFeedback } = useApp();
  const isBn = language === 'bn';

  const [customInput, setCustomInput] = useState('');
  const [showInstalled, setShowInstalled] = useState(false);
  const [loadingInstalled, setLoadingInstalled] = useState(false);
  const [installedApps, setInstalledApps] = useState<InstalledAppItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  const allowedApps: string[] = useMemo(() => {
    try {
      const parsed = JSON.parse(settings.allowed_apps_json || '[]');
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x.trim()) : [];
    } catch {
      return [];
    }
  }, [settings.allowed_apps_json]);

  const saveAllowedList = (next: string[]) => {
    updateSettings({ allowed_apps_json: JSON.stringify(next.slice(0, MAX_ALLOWED_APPS)) });
  };

  const toggleAllowedEntry = (entry: string, displayName?: string) => {
    const clean = entry.trim().slice(0, 120);
    if (!clean) return;
    const exists = allowedApps.some((a) => isSameAppEntry(a, clean));
    if (exists) {
      const next = allowedApps.filter((a) => !isSameAppEntry(a, clean));
      saveAllowedList(next);
      showActionFeedback(
        isBn
          ? `${displayName || clean} অনুমোদিত তালিকা থেকে সরানো হয়েছে।`
          : `Removed ${displayName || clean} from allowlist.`,
        'info'
      );
      return;
    }
    if (allowedApps.length >= MAX_ALLOWED_APPS) {
      showActionFeedback(
        isBn ? `সর্বোচ্চ ${MAX_ALLOWED_APPS}টি অ্যাপ যোগ করা যাবে।` : `Maximum ${MAX_ALLOWED_APPS} apps allowed.`,
        'error'
      );
      return;
    }
    saveAllowedList([...allowedApps, clean]);
    showActionFeedback(
      isBn ? `${displayName || clean} অনুমোদিত তালিকায় যোগ হয়েছে।` : `Added ${displayName || clean} to allowlist.`
    );
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const val = customInput.trim().slice(0, 120);
    if (!val) return;
    if (!allowedApps.some((a) => isSameAppEntry(a, val))) {
      if (allowedApps.length >= MAX_ALLOWED_APPS) {
        showActionFeedback(
          isBn ? `সর্বোচ্চ ${MAX_ALLOWED_APPS}টি অ্যাপ যোগ করা যাবে।` : `Maximum ${MAX_ALLOWED_APPS} apps allowed.`,
          'error'
        );
        return;
      }
      saveAllowedList([...allowedApps, val]);
      showActionFeedback(isBn ? `${val} অনুমোদিত তালিকায় যোগ হয়েছে।` : `Added ${val} to allowlist.`);
    }
    setCustomInput('');
  };

  const handleToggleInstalledPicker = async () => {
    if (showInstalled) {
      setShowInstalled(false);
      return;
    }
    setShowInstalled(true);
    if (installedApps.length === 0 && nativeCaps.isNativeAndroid) {
      setLoadingInstalled(true);
      try {
        const list = await getInstalledAndroidApps();
        setInstalledApps(list);
      } finally {
        setLoadingInstalled(false);
      }
    }
  };

  const filteredInstalled = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return installedApps;
    return installedApps.filter(
      (a) => a.appName.toLowerCase().includes(q) || a.packageName.toLowerCase().includes(q)
    );
  }, [installedApps, searchQuery]);

  const inputCls = darkSurface
    ? 'bg-slate-950 border-slate-700 text-slate-100 placeholder:text-slate-500'
    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100';

  return (
    <div className="space-y-2.5">
      {/* Currently Selected Allowed Apps */}
      {allowedApps.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {allowedApps.map((app) => (
            <span
              key={app}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs ${
                darkSurface
                  ? 'border-emerald-700/70 bg-emerald-950/50 text-emerald-300'
                  : 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              <span className="truncate max-w-[200px]">{app}</span>
              <button
                type="button"
                onClick={() => toggleAllowedEntry(app)}
                aria-label={`Remove ${app}`}
                className="hover:text-rose-400 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-amber-500">
          {isBn
            ? 'কোনো অনুমোদিত অ্যাপ নির্বাচিত নেই — ক্লাস মোড চালু থাকলে Study OS ছাড়া অন্য সব অ্যাপ ব্লক হবে।'
            : 'No allowed apps selected — during Class Mode, all other apps will be blocked.'}
        </p>
      )}

      {/* Quick Study/Class App Presets */}
      <div className="space-y-1">
        <p className={`text-[11px] font-medium ${darkSurface ? 'text-slate-400' : 'text-slate-500'}`}>
          {isBn ? 'দ্রুত বাছাই (ক্লাস ও জরুরি অ্যাপ):' : 'Quick Class & Utility Presets:'}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {PRESET_CLASS_ALLOWED_APPS.map((preset) => {
            const selected = allowedApps.some((a) => isSameAppEntry(a, preset));
            return (
              <button
                key={preset}
                type="button"
                onClick={() => toggleAllowedEntry(preset)}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  selected
                    ? darkSurface
                      ? 'bg-teal-600/30 border-teal-500 text-teal-200'
                      : 'bg-teal-50 dark:bg-teal-950/50 border-teal-400 dark:border-teal-700 text-teal-700 dark:text-teal-300'
                    : darkSurface
                      ? 'bg-slate-800/80 border-slate-700 text-slate-300 hover:border-slate-500'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {selected ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3 opacity-70" />}
                <span>{preset}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Input + Installed Apps Button */}
      <div className={`flex flex-wrap items-center gap-2 ${compact ? 'pt-0.5' : ''}`}>
        <form onSubmit={handleAddCustom} className="flex flex-1 min-w-[200px] gap-1.5">
          <input
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            placeholder={
              isBn
                ? 'অ্যাপ বা প্যাকেজ নাম লিখুন (যেমন: Udvash, Zoom)'
                : 'Type app or package name (e.g. Zoom)'
            }
            className={`flex-1 min-w-0 min-h-[38px] px-3 rounded-xl border text-xs ${inputCls}`}
          />
          <button
            type="submit"
            className={`min-h-[38px] px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 ${
              darkSurface
                ? 'bg-teal-600 hover:bg-teal-700 text-white'
                : 'border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isBn ? 'যোগ করুন' : 'Add'}</span>
          </button>
        </form>

        {nativeCaps.isNativeAndroid && (
          <button
            type="button"
            onClick={handleToggleInstalledPicker}
            className={`min-h-[38px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
              showInstalled
                ? 'bg-teal-600 border-teal-600 text-white'
                : darkSurface
                  ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                  : 'bg-white dark:bg-slate-900 border-teal-600 text-teal-700 dark:text-teal-300'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>{isBn ? 'ফোনের অ্যাপ বাছুন' : 'Pick Phone Apps'}</span>
          </button>
        )}
      </div>

      {/* Installed Phone Apps Picker */}
      {showInstalled && nativeCaps.isNativeAndroid && (
        <div
          className={`rounded-xl border p-2.5 space-y-2 ${
            darkSurface
              ? 'border-slate-700 bg-slate-950/90'
              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950'
          }`}
        >
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isBn ? 'ইনস্টল করা অ্যাপ খুঁজুন...' : 'Search installed apps...'}
              className={`w-full min-h-[34px] pl-8 pr-3 rounded-lg border text-xs ${inputCls}`}
            />
          </div>

          {loadingInstalled ? (
            <div className="py-4 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{isBn ? 'ফোনের অ্যাপ লোড হচ্ছে...' : 'Loading installed apps...'}</span>
            </div>
          ) : filteredInstalled.length === 0 ? (
            <p className="py-3 text-center text-xs text-slate-400">
              {isBn ? 'কোনো অ্যাপ পাওয়া যায়নি' : 'No matching apps found'}
            </p>
          ) : (
            <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
              {filteredInstalled.map((app) => {
                const entry = formatInstalledEntry(app);
                const selected = allowedApps.some(
                  (a) => isSameAppEntry(a, entry) || isSameAppEntry(a, app.packageName) || isSameAppEntry(a, app.appName)
                );
                return (
                  <button
                    key={app.packageName}
                    type="button"
                    onClick={() => toggleAllowedEntry(entry, app.appName)}
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      selected
                        ? darkSurface
                          ? 'bg-emerald-950/60 border-emerald-600 text-emerald-200'
                          : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-800 dark:text-emerald-200'
                        : darkSurface
                          ? 'bg-slate-900 border-slate-800 text-slate-200 hover:border-slate-600'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-medium truncate">{app.appName}</p>
                      <p className="text-[10px] text-slate-400 truncate font-mono">{app.packageName}</p>
                    </div>
                    {selected ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <Plus className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
