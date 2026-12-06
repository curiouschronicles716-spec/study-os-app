import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { signOut, type User } from 'firebase/auth';
import { BookOpen } from 'lucide-react';
import { auth } from '../firebase';
import { translate } from '../i18n/translations';
import {
  cancelNativeFocusOngoingNotification,
  cancelNativeNotification,
  consumePendingNativeActionTab,
  getNativeCapabilities,
  getTodayNativeAppUsage,
  isNativeAndroid,
  pushFocusLockToNative,
  requestNativeNotificationPermission,
  scheduleNativeNotification,
  showNativeFocusOngoingNotification,
  showNativeNotification,
  type NativeCapabilities,
} from '../native/studyOsNative';
import { FirestoreStore } from '../services/firestoreStore';
import type { ActiveFocusState, AppLanguage, AppTheme, NavTab, NotificationItem, UserSettings } from '../types/study';
import { apiFetch, getActiveFirestoreStore, setActiveFirestoreStore } from '../utils/apiClient';

const DEFAULT_SETTINGS: UserSettings = {
  id: 1,
  language: 'bn',
  theme: 'system',
  date_format: 'DD/MM/YYYY',
  time_format: '12h',
  default_focus_mins: 50,
  default_break_mins: 10,
  long_break_mins: 25,
  focus_enforcement_level: 2,
  allowed_apps_json: '["Phone","Clock","Calculator","Dictionary"]',
  default_revision_intervals_json: '[3,7,30]',
  nightly_plan_reminder_time: '21:30',
  ai_model: 'gemini-4-hydrogen',
  ai_daily_limit: 60,
  ai_share_syllabus: 1,
  ai_share_timeline: 1,
  ai_share_plans: 1,
  ai_share_revisions: 1,
  ai_share_mistakes: 1,
  ai_share_analytics: 1,
  wellbeing_breaks_enabled: 1,
  wellbeing_interval_mins: 60,
  blocked_apps_json: '["YouTube","Facebook","Instagram","TikTok","Games","Netflix"]',
  strict_focus_lock: 1,
  unlock_during_breaks: 1,
  notification_sound_enabled: 1,
};

interface StartFocusParams {
  taskId?: number | null;
  subjectId?: number | null;
  topicId?: number | null;
  taskTitle: string;
  subjectName?: string;
  topicName?: string;
  plannedMinutes?: number;
  enforcementLevel?: number;
  classMode?: boolean;
}

interface FinishFocusOpts {
  outcome: 'completed' | 'partial' | 'cancelled';
  notes?: string;
  markTaskCompleted?: boolean;
  markTaskPartial?: boolean;
}

interface TriggerCustomNotifParams {
  category?: string;
  title: string;
  body: string;
  actionTab?: NavTab;
  bypassQuiet?: boolean;
  soundType?: 'reminder' | 'warning' | 'complete';
}

interface AppContextValue {
  user: User;
  signOutUser: () => Promise<void>;
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  settings: UserSettings;
  language: AppLanguage;
  t: (key: string) => string;
  updateSettings: (patch: Partial<UserSettings>) => Promise<void>;
  dataVersion: number;
  bumpDataVersion: () => void;
  activeFocus: ActiveFocusState | null;
  focusOverlayOpen: boolean;
  setFocusOverlayOpen: (open: boolean) => void;
  wellbeingPromptVisible: boolean;
  dismissWellbeingPrompt: () => void;
  startFocusSession: (params: StartFocusParams) => Promise<void>;
  togglePauseFocus: () => void;
  toggleClassModeFocus: () => void;
  startBreakFocus: (isLong?: boolean) => void;
  endBreakFocus: () => void;
  finishFocusSession: (opts: FinishFocusOpts) => Promise<void>;
  notifications: NotificationItem[];
  unreadNotifCount: number;
  activeToast: NotificationItem | null;
  dismissToast: () => void;
  notifPermission: NotificationPermission | 'unsupported';
  requestNotificationPermission: () => Promise<NotificationPermission | 'unsupported'>;
  evaluateNotifications: () => Promise<void>;
  triggerCustomNotification: (params: TriggerCustomNotifParams) => Promise<void>;
  markNotificationRead: (id: number) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  deleteNotification: (id: number) => Promise<void>;
  nativeCaps: NativeCapabilities;
  refreshNativeCaps: () => Promise<NativeCapabilities>;
  syncNativeAppUsage: (silent?: boolean) => Promise<{ granted: boolean; imported: number }>;
  actionFeedback: { id: number; message: string; type: 'success' | 'error' | 'info' } | null;
  showActionFeedback: (message: string, type?: 'success' | 'error' | 'info') => void;
  dismissActionFeedback: () => void;
  trashCount: number;
  trashOpen: boolean;
  setTrashOpen: (open: boolean) => void;
  refreshTrashCount: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function playWebAudioChime(type: 'reminder' | 'warning' | 'complete') {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes =
      type === 'complete'
        ? [523.25, 659.25, 783.99]
        : type === 'warning'
        ? [392, 311.13]
        : [587.33, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type === 'warning' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.26);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1000);
  } catch {
    // ignore audio restrictions
  }
}

function classifyAndroidAppCategory(appName: string, packageName: string): string {
  const s = `${appName} ${packageName}`.toLowerCase();
  if (/youtube|netflix|twitch|hotstar|primevideo|vimeo|mxplayer|spotify/.test(s)) return 'Entertainment';
  if (/facebook|instagram|tiktok|musically|trill|snapchat|twitter|reddit|threads|pinterest/.test(s)) return 'Social Media';
  if (/whatsapp|telegram|messenger|discord|viber|imo|signal/.test(s)) return 'Communication';
  if (/game|pubg|freefire|cod|clash|roblox|minecraft|ludo|mobilelegends/.test(s)) return 'Gaming';
  if (/study|khan|coursera|udemy|duolingo|anki|notion|docs|drive|classroom|acrobat|pdf/.test(s)) return 'Study';
  return 'Other';
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function getFocusStorageKey(uid: string): string {
  return `study_os_active_focus_${uid}`;
}

function computeFocusSnapshot(state: ActiveFocusState, nowMs: number): ActiveFocusState {
  if (state.isBreak) {
    const breakEndsAtMs = state.breakEndsAtMs ?? nowMs + state.breakRemainingSeconds * 1000;
    const nextBreakRem = Math.max(0, Math.ceil((breakEndsAtMs - nowMs) / 1000));
    if (nextBreakRem === state.breakRemainingSeconds && state.breakEndsAtMs === breakEndsAtMs) {
      return state;
    }
    return {
      ...state,
      breakEndsAtMs,
      breakRemainingSeconds: nextBreakRem,
    };
  }

  if (state.isRunning) {
    const baseElapsedMs = state.accumulatedElapsedMs ?? state.elapsedSeconds * 1000;
    const segStart = state.segmentStartedAtMs ?? nowMs;
    const totalElapsedMs = baseElapsedMs + Math.max(0, nowMs - segStart);
    const nextElapsedSeconds = Math.floor(totalElapsedMs / 1000);
    if (
      nextElapsedSeconds === state.elapsedSeconds &&
      state.accumulatedElapsedMs === baseElapsedMs &&
      state.segmentStartedAtMs === segStart
    ) {
      return state;
    }
    return {
      ...state,
      accumulatedElapsedMs: baseElapsedMs,
      segmentStartedAtMs: segStart,
      elapsedSeconds: nextElapsedSeconds,
    };
  }

  const basePausedMs = state.accumulatedPausedMs ?? state.pausedSeconds * 1000;
  const pausedAt = state.pausedAtMs ?? nowMs;
  const totalPausedMs = basePausedMs + Math.max(0, nowMs - pausedAt);
  const nextPausedSeconds = Math.floor(totalPausedMs / 1000);
  if (
    nextPausedSeconds === state.pausedSeconds &&
    state.accumulatedPausedMs === basePausedMs &&
    state.pausedAtMs === pausedAt
  ) {
    return state;
  }
  return {
    ...state,
    accumulatedPausedMs: basePausedMs,
    pausedAtMs: pausedAt,
    pausedSeconds: nextPausedSeconds,
  };
}

export const AppProvider: React.FC<{ user: User; children: React.ReactNode }> = ({ user, children }) => {
  const [storeReady, setStoreReady] = useState(false);
  const [storeError, setStoreError] = useState('');
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [dataVersion, setDataVersion] = useState(0);
  const [activeFocus, setActiveFocus] = useState<ActiveFocusState | null>(null);
  const [focusOverlayOpen, setFocusOverlayOpen] = useState(false);
  const [wellbeingPromptVisible, setWellbeingPromptVisible] = useState(false);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [activeToast, setActiveToast] = useState<NotificationItem | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  );
  const [nativeCaps, setNativeCaps] = useState<NativeCapabilities>(() => ({
    isNativeAndroid: isNativeAndroid(),
    usageAccessGranted: false,
    accessibilityEnabled: false,
    notificationsGranted: false,
    batteryOptimizationIgnored: true,
  }));
  const [actionFeedback, setActionFeedback] = useState<{
    id: number;
    message: string;
    type: 'success' | 'error' | 'info';
  } | null>(null);
  const [trashCount, setTrashCount] = useState(0);
  const [trashOpen, setTrashOpen] = useState(false);

  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const hiddenAtRef = useRef<number | null>(null);
  const targetNotifiedSessionRef = useRef<number | null>(null);
  const breakDoneNotifiedRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);
  const actionFeedbackTimerRef = useRef<number | null>(null);
  const lastAutoUsageSyncRef = useRef<number>(0);

  const bumpDataVersion = useCallback(() => setDataVersion((v) => v + 1), []);

  const dismissActionFeedback = useCallback(() => {
    if (actionFeedbackTimerRef.current) {
      window.clearTimeout(actionFeedbackTimerRef.current);
      actionFeedbackTimerRef.current = null;
    }
    setActionFeedback(null);
  }, []);

  const showActionFeedback = useCallback((message: string, type: 'success' | 'error' | 'info' = 'success') => {
    if (actionFeedbackTimerRef.current) {
      window.clearTimeout(actionFeedbackTimerRef.current);
    }
    setActionFeedback({ id: Date.now(), message, type });
    actionFeedbackTimerRef.current = window.setTimeout(() => {
      setActionFeedback(null);
      actionFeedbackTimerRef.current = null;
    }, 3200);
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

  // Hydrate FirestoreStore for authenticated user
  useEffect(() => {
    let cancelled = false;
    setStoreReady(false);
    setStoreError('');
    const store = new FirestoreStore(user);
    setActiveFirestoreStore(store);

    store
      .init()
      .then(() => {
        if (cancelled) return;
        setSettings({ ...DEFAULT_SETTINGS, ...store.getSettingsDto() });
        setTrashCount(store.getActiveTrashCount());
        setStoreReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setStoreError((err as Error)?.message || 'Failed to sync cloud study database.');
      });

    return () => {
      cancelled = true;
      setActiveFirestoreStore(null);
    };
  }, [user]);

  const refreshTrashCount = useCallback(async () => {
    const store = getActiveFirestoreStore();
    if (!store) return;
    try {
      await store.purgeExpiredTrash();
      setTrashCount(store.getActiveTrashCount());
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    if (!storeReady) return;
    const onTrashUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ count?: number }>).detail;
      if (typeof detail?.count === 'number') {
        setTrashCount(detail.count);
      } else {
        void refreshTrashCount();
      }
    };
    const checkExpiry = () => {
      void refreshTrashCount();
    };
    window.addEventListener('studyos-trash-updated', onTrashUpdated);
    window.addEventListener('focus', checkExpiry);
    document.addEventListener('visibilitychange', checkExpiry);
    const interval = window.setInterval(checkExpiry, 60000);
    return () => {
      window.removeEventListener('studyos-trash-updated', onTrashUpdated);
      window.removeEventListener('focus', checkExpiry);
      document.removeEventListener('visibilitychange', checkExpiry);
      window.clearInterval(interval);
    };
  }, [storeReady, refreshTrashCount]);

  // Restore running focus session from localStorage if app was suspended/reloaded in background
  useEffect(() => {
    if (!storeReady) return;
    try {
      const raw = localStorage.getItem(getFocusStorageKey(user.uid));
      if (!raw) return;
      const parsed = JSON.parse(raw) as ActiveFocusState;
      if (parsed && typeof parsed.sessionId === 'number') {
        setActiveFocus(computeFocusSnapshot(parsed, Date.now()));
      }
    } catch {
      // ignore corrupted storage
    }
  }, [storeReady, user.uid]);

  // Persist activeFocus state so background OS eviction never loses timer progress
  useEffect(() => {
    if (!storeReady) return;
    try {
      const key = getFocusStorageKey(user.uid);
      if (activeFocus) {
        localStorage.setItem(key, JSON.stringify(activeFocus));
      } else {
        localStorage.removeItem(key);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [activeFocus, storeReady, user.uid]);

  const refreshNativeCaps = useCallback(async (): Promise<NativeCapabilities> => {
    const caps = await getNativeCapabilities();
    setNativeCaps(caps);
    if (caps.isNativeAndroid) {
      setNotifPermission(caps.notificationsGranted ? 'granted' : 'default');
    }
    return caps;
  }, []);

  useEffect(() => {
    refreshNativeCaps();

    const checkPendingTab = async () => {
      if (!isNativeAndroid()) return;
      const tab = await consumePendingNativeActionTab();
      if (tab && ['home', 'planner', 'academics', 'revision', 'analytics', 'assistant', 'settings'].includes(tab)) {
        setActiveTab(tab as NavTab);
      }
    };
    checkPendingTab();

    const onOpenTabEvent = (ev: Event) => {
      const tab = String((ev as CustomEvent<string>).detail || '');
      if (['home', 'planner', 'academics', 'revision', 'analytics', 'assistant', 'settings'].includes(tab)) {
        setActiveTab(tab as NavTab);
      }
    };

    const onFocusOrVisible = () => {
      if (!document.hidden) {
        refreshNativeCaps();
        checkPendingTab();
      }
    };

    window.addEventListener('studyos-open-tab', onOpenTabEvent);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('studyos-open-tab', onOpenTabEvent);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [refreshNativeCaps]);

  // Apply theme cleanly & lock color-scheme so mobile OS Dark Mode never overrides app Light Mode
  useEffect(() => {
    const applyTheme = (theme: AppTheme) => {
      try {
        localStorage.setItem('studyos_theme', theme);
      } catch {
        // ignore storage errors
      }
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldDark = theme === 'dark' || (theme === 'system' && prefersDark);
      document.documentElement.classList.toggle('dark', shouldDark);
      document.documentElement.style.colorScheme = shouldDark ? 'dark' : 'light';
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) {
        meta.setAttribute('content', shouldDark ? 'dark' : 'light');
      }
    };
    applyTheme(settings.theme);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme(settings.theme);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [settings.theme]);

  // Sync HTML lang attribute
  useEffect(() => {
    document.documentElement.lang = settings.language;
  }, [settings.language]);

  const updateSettings = useCallback(async (patch: Partial<UserSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.settings) setSettings({ ...DEFAULT_SETTINGS, ...data.settings });
      }
    } catch {
      // ignore if offline
    }
  }, []);

  const t = useCallback((key: string) => translate(settings.language, key), [settings.language]);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setActiveToast(null);
  }, []);

  const dispatchLocalNotification = useCallback(
    async (item: NotificationItem, soundType: 'reminder' | 'warning' | 'complete' = 'reminder') => {
      setActiveToast(item);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setActiveToast(null);
      }, 6500);

      if (settings.notification_sound_enabled === 1) {
        playWebAudioChime(soundType);
      }

      if (isNativeAndroid()) {
        await showNativeNotification({
          id: Number(item.id) || Date.now(),
          title: item.title,
          body: item.body,
          actionTab: item.action_tab,
        });
        return;
      }

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg?.showNotification) {
              await reg.showNotification(item.title, {
                body: item.body,
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
                tag: item.dedup_key || `study-os-${item.id}`,
                data: { actionTab: item.action_tab },
              });
              return;
            }
          }
          new Notification(item.title, {
            body: item.body,
            icon: '/pwa-192x192.png',
            tag: item.dedup_key || `study-os-${item.id}`,
          });
        } catch {
          // ignore browser notification block
        }
      }
    },
    [settings.notification_sound_enabled]
  );

  const requestNotificationPermission = useCallback(async (): Promise<NotificationPermission | 'unsupported'> => {
    if (isNativeAndroid()) {
      const granted = await requestNativeNotificationPermission();
      await refreshNativeCaps();
      const perm: NotificationPermission = granted ? 'granted' : 'denied';
      setNotifPermission(perm);
      showActionFeedback(
        granted
          ? settings.language === 'bn'
            ? 'অ্যান্ড্রয়েড সিস্টেম নোটিফিকেশন চালু হয়েছে।'
            : 'Android system notifications enabled.'
          : settings.language === 'bn'
          ? 'অ্যান্ড্রয়েড নোটিফিকেশন অনুমতি দেওয়া হয়নি — ফোনের App Settings থেকে চালু করুন।'
          : 'Android notification permission denied — allow in phone App Settings.',
        granted ? 'success' : 'info'
      );
      return perm;
    }

    if (typeof Notification === 'undefined') {
      setNotifPermission('unsupported');
      showActionFeedback(
        settings.language === 'bn' ? 'এই ডিভাইসে ব্রাউজার নোটিফিকেশন সমর্থিত নয়।' : 'Browser notifications are not supported here.',
        'info'
      );
      return 'unsupported';
    }
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
      showActionFeedback(
        perm === 'granted'
          ? settings.language === 'bn'
            ? 'ডিভাইস নোটিফিকেশন চালু হয়েছে।'
            : 'Device notifications enabled.'
          : settings.language === 'bn'
          ? 'ডিভাইস নোটিফিকেশন অনুমতি দেওয়া হয়নি।'
          : 'Device notification permission was not granted.',
        perm === 'granted' ? 'success' : 'info'
      );
      return perm;
    } catch {
      return Notification.permission;
    }
  }, [refreshNativeCaps, settings.language, showActionFeedback]);

  const loadNotificationFeed = useCallback(async () => {
    if (!storeReady) return;
    try {
      const res = await apiFetch('/api/notifications/feed');
      if (res.ok) {
        const data = await res.json();
        setNotifications(data.notifications || []);
        setUnreadNotifCount(Number(data.unreadCount || 0));
      }
    } catch {
      // ignore offline
    }
  }, [storeReady]);

  const activeFocusRunningRef = useRef(false);
  useEffect(() => {
    activeFocusRunningRef.current = Boolean(activeFocus && activeFocus.isRunning && !activeFocus.isBreak);
  }, [activeFocus]);

  const evaluateNotifications = useCallback(async () => {
    if (!storeReady) return;
    try {
      const now = new Date();
      const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const localTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const res = await apiFetch('/api/notifications/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localDate, localTime }),
      });
      if (res.ok) {
        const data = await res.json();
        setNotifications(data.notifications || []);
        setUnreadNotifCount(Number(data.unreadCount || 0));
        const createdList = Array.isArray(data.newlyCreated) ? (data.newlyCreated as NotificationItem[]) : [];
        if (createdList.length > 0 && !activeFocusRunningRef.current) {
          dispatchLocalNotification(createdList[0], 'reminder');
        }
      }
    } catch {
      // ignore offline
    }
  }, [dispatchLocalNotification, storeReady]);

  const triggerCustomNotification = useCallback(
    async (params: TriggerCustomNotifParams) => {
      const now = new Date();
      const localTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      try {
        const res = await apiFetch('/api/notifications/custom', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: params.category || 'focus_session',
            title: params.title,
            body: params.body,
            actionTab: params.actionTab || 'home',
            bypassQuiet: Boolean(params.bypassQuiet),
            localTime,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.created) {
            setNotifications((prev) => [data.created as NotificationItem, ...prev].slice(0, 40));
            setUnreadNotifCount(Number(data.unreadCount || 0));
            dispatchLocalNotification(data.created as NotificationItem, params.soundType || 'reminder');
          }
        }
      } catch {
        const fallback: NotificationItem = {
          id: Date.now(),
          category: params.category || 'focus_session',
          title: params.title,
          body: params.body,
          action_tab: params.actionTab || 'home',
          dedup_key: null,
          is_read: 0,
          created_at: new Date().toISOString(),
        };
        dispatchLocalNotification(fallback, params.soundType || 'reminder');
      }
    },
    [dispatchLocalNotification]
  );

  const markNotificationRead = useCallback(async (id: number) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
    try {
      const res = await apiFetch(`/api/notifications/${id}/read`, { method: 'PUT' });
      if (res.ok) {
        const data = await res.json();
        setUnreadNotifCount(Number(data.unreadCount || 0));
      }
    } catch {
      // ignore
    }
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    setUnreadNotifCount(0);
    try {
      await apiFetch('/api/notifications/read-all', { method: 'PUT' });
      showActionFeedback(settings.language === 'bn' ? 'সব নোটিফিকেশন পঠিত হয়েছে।' : 'All notifications marked read.');
    } catch {
      // ignore
    }
  }, [settings.language, showActionFeedback]);

  const deleteNotification = useCallback(
    async (id: number) => {
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      try {
        const res = await apiFetch(`/api/notifications/${id}`, { method: 'DELETE' });
        if (res.ok) {
          const data = await res.json();
          setUnreadNotifCount(Number(data.unreadCount || 0));
          showActionFeedback(settings.language === 'bn' ? 'নোটিফিকেশন মুছে ফেলা হয়েছে।' : 'Notification deleted.', 'info');
        }
      } catch {
        // ignore
      }
    },
    [settings.language, showActionFeedback]
  );

  useEffect(() => {
    if (!storeReady) return;
    loadNotificationFeed();
    evaluateNotifications();
    const interval = window.setInterval(() => {
      evaluateNotifications();
    }, 60000);
    return () => window.clearInterval(interval);
  }, [storeReady, loadNotificationFeed, evaluateNotifications]);

  // Keep native Android Focus Blocker AccessibilityService synced with live Focus State & break auto-relock window
  useEffect(() => {
    if (!isNativeAndroid()) return;
    const wantsLock = Boolean(
      activeFocus &&
        activeFocus.isRunning &&
        (activeFocus.classMode || activeFocus.enforcementLevel >= 2 || settings.strict_focus_lock === 1)
    );
    const inBreakWithUnlock = Boolean(activeFocus?.isBreak && settings.unlock_during_breaks === 1);
    const nativeActive = wantsLock && (!activeFocus?.isBreak || inBreakWithUnlock);
    const unlockUntilMs = inBreakWithUnlock ? (activeFocus?.breakEndsAtMs ?? 0) : 0;

    pushFocusLockToNative({
      active: nativeActive,
      classMode: Boolean(activeFocus?.classMode),
      blockedApps: parseJsonStringArray(settings.blocked_apps_json),
      allowedApps: parseJsonStringArray(settings.allowed_apps_json),
      taskTitle: activeFocus?.taskTitle || '',
      unlockUntilMs,
    });
  }, [
    activeFocus?.sessionId,
    activeFocus?.isRunning,
    activeFocus?.isBreak,
    activeFocus?.breakEndsAtMs,
    activeFocus?.classMode,
    activeFocus?.enforcementLevel,
    activeFocus?.taskTitle,
    settings.unlock_during_breaks,
    settings.strict_focus_lock,
    settings.blocked_apps_json,
    settings.allowed_apps_json,
  ]);

  // Keep native Android ongoing notification & AlarmManager alerts synced for Focus & Break transitions
  useEffect(() => {
    if (!isNativeAndroid()) return;
    const FOCUS_COMPLETE_ALARM_ID = 88001;
    const BREAK_OVER_ALARM_ID = 88002;

    if (!activeFocus) {
      cancelNativeFocusOngoingNotification();
      cancelNativeNotification(FOCUS_COMPLETE_ALARM_ID);
      cancelNativeNotification(BREAK_OVER_ALARM_ID);
      return;
    }

    const bodyText = activeFocus.isBreak
      ? settings.language === 'bn'
        ? 'বিরতি চলছে — সময় শেষ হলে অ্যাপ লক স্বয়ংক্রিয়ভাবে চালু হবে'
        : 'Break active — App Lock auto-resumes when break ends'
      : !activeFocus.isRunning
      ? settings.language === 'bn'
        ? 'ফোকাস সেশন পজ করা আছে'
        : 'Focus session paused'
      : activeFocus.classMode
      ? settings.language === 'bn'
        ? 'ক্লাস মোড চালু — শুধুমাত্র অনুমোদিত অ্যাপ চলবে'
        : 'Class Mode ON — Only selected allowed apps permitted'
      : settings.language === 'bn'
      ? 'ফোকাস মোড ও অ্যাপ লক চালু আছে'
      : 'Focus Mode & App Lock active';

    const wantsLock = Boolean(
      activeFocus.isRunning &&
        (activeFocus.classMode || activeFocus.enforcementLevel >= 2 || settings.strict_focus_lock === 1)
    );
    const inBreakWithUnlock = Boolean(activeFocus.isBreak && settings.unlock_during_breaks === 1);
    const nativeGuardActive = wantsLock && (!activeFocus.isBreak || inBreakWithUnlock);

    if (!nativeGuardActive) {
      showNativeFocusOngoingNotification(activeFocus.taskTitle, bodyText);
    }

    if (activeFocus.isBreak && activeFocus.breakEndsAtMs && activeFocus.breakEndsAtMs > Date.now() + 2000) {
      cancelNativeNotification(FOCUS_COMPLETE_ALARM_ID);
      scheduleNativeNotification({
        id: BREAK_OVER_ALARM_ID,
        title: settings.language === 'bn' ? 'বিরতির সময় শেষ! অ্যাপ লক চালু হয়েছে' : 'Break Over! App Lock Active',
        body:
          settings.language === 'bn'
            ? 'বিরতি শেষ হওয়ায় ফোকাস ও অ্যাপ লক আবার সক্রিয় হয়েছে — পড়ায় ফিরে আসুন।'
            : 'Your break has ended and App Lock is active again. Return to study.',
        triggerAtMs: activeFocus.breakEndsAtMs,
        actionTab: 'home',
        kind: 'break_over',
      });
    } else {
      cancelNativeNotification(BREAK_OVER_ALARM_ID);
      const remainingMs = Math.max(0, (activeFocus.plannedSeconds - activeFocus.elapsedSeconds) * 1000);
      if (activeFocus.isRunning && !activeFocus.isBreak && remainingMs > 5000) {
        scheduleNativeNotification({
          id: FOCUS_COMPLETE_ALARM_ID,
          title: settings.language === 'bn' ? 'ফোকাস লক্ষ্য সম্পন্ন!' : 'Focus Target Reached!',
          body:
            settings.language === 'bn'
              ? `${activeFocus.taskTitle} সেশনের নির্ধারিত সময় পূর্ণ হয়েছে।`
              : `Planned focus duration completed for ${activeFocus.taskTitle}.`,
          triggerAtMs: Date.now() + remainingMs,
          actionTab: 'home',
          kind: 'focus_complete',
        });
      } else {
        cancelNativeNotification(FOCUS_COMPLETE_ALARM_ID);
      }
    }
  }, [
    activeFocus?.sessionId,
    activeFocus?.isRunning,
    activeFocus?.isBreak,
    activeFocus?.breakEndsAtMs,
    activeFocus?.classMode,
    activeFocus?.taskTitle,
    settings.language,
  ]);

  const syncNativeAppUsage = useCallback(
    async (silent = false): Promise<{ granted: boolean; imported: number }> => {
      if (!isNativeAndroid()) {
        if (!silent) {
          showActionFeedback(
            settings.language === 'bn'
              ? 'অটোমেটিক UsageStatsManager সিঙ্ক শুধু Android APK অ্যাপে কাজ করে।'
              : 'Automatic UsageStatsManager sync works inside the Android APK.',
            'info'
          );
        }
        return { granted: false, imported: 0 };
      }

      const caps = await refreshNativeCaps();
      const res = await getTodayNativeAppUsage();
      if (!res.granted && !caps.usageAccessGranted) {
        if (!silent) {
          showActionFeedback(
            settings.language === 'bn'
              ? 'অ্যাপ ব্যবহার দেখতে সেটিংস থেকে Usage Access অনুমতি চালু করুন।'
              : 'Please enable Usage Access permission in Android Settings first.',
            'error'
          );
        }
        return { granted: false, imported: 0 };
      }

      const now = new Date();
      const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const items = (res.apps || [])
        .filter((a) => a.minutes > 0)
        .map((a) => ({
          app_name: a.appName || a.packageName,
          package_name: a.packageName,
          category: classifyAndroidAppCategory(a.appName, a.packageName),
          duration_minutes: Math.max(1, Math.round(a.minutes)),
          record_date: todayStr,
          open_count: 1,
          source: 'android_native',
        }));

      if (items.length === 0) {
        if (!silent) {
          showActionFeedback(
            settings.language === 'bn' ? 'আজকের কোনো অ্যাপ ব্যবহার পাওয়া যায়নি।' : 'No app usage recorded yet today.',
            'info'
          );
        }
        return { granted: true, imported: 0 };
      }

      try {
        const apiRes = await apiFetch('/api/usage/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items, source: 'android_native' }),
        });
        if (!apiRes.ok) throw new Error('Import failed');
        const out = await apiRes.json();
        lastAutoUsageSyncRef.current = Date.now();
        bumpDataVersion();
        if (!silent) {
          showActionFeedback(
            settings.language === 'bn'
              ? `ফোনের ${out.imported}টি অ্যাপের আজকের স্ক্রিন টাইম সিঙ্ক হয়েছে।`
              : `Synced today's screen time for ${out.imported} Android app(s).`
          );
        }
        return { granted: true, imported: Number(out.imported || items.length) };
      } catch {
        if (!silent) {
          showActionFeedback(
            settings.language === 'bn' ? 'স্ক্রিন টাইম সেভ করা যায়নি।' : 'Failed to save synced app usage.',
            'error'
          );
        }
        return { granted: true, imported: 0 };
      }
    },
    [bumpDataVersion, refreshNativeCaps, settings.language, showActionFeedback]
  );

  // Auto-sync today's Android UsageStats silently on startup & resume (every >= 2 mins)
  useEffect(() => {
    if (!storeReady || !isNativeAndroid()) return;
    const maybeAutoSync = () => {
      if (document.hidden) return;
      if (Date.now() - lastAutoUsageSyncRef.current < 120_000) return;
      lastAutoUsageSyncRef.current = Date.now();
      syncNativeAppUsage(true).catch(() => {});
    };
    maybeAutoSync();
    window.addEventListener('focus', maybeAutoSync);
    document.addEventListener('visibilitychange', maybeAutoSync);
    return () => {
      window.removeEventListener('focus', maybeAutoSync);
      document.removeEventListener('visibilitychange', maybeAutoSync);
    };
  }, [storeReady, syncNativeAppUsage]);

  // Focus Timer Tick (wall-clock anchored; break time never adds to study elapsed time and auto-resumes lock at 0)
  useEffect(() => {
    if (!activeFocus) return;
    const syncTick = () => {
      const nowMs = Date.now();
      setActiveFocus((prev) => {
        if (!prev) return null;
        const next = computeFocusSnapshot(prev, nowMs);

        if (next.isBreak) {
          if (next.breakRemainingSeconds === 0) {
            if (!breakDoneNotifiedRef.current) {
              breakDoneNotifiedRef.current = true;
              window.setTimeout(() => {
                triggerCustomNotification({
                  category: 'focus_session',
                  title: settings.language === 'bn' ? 'বিরতির সময় শেষ! অ্যাপ লক চালু হয়েছে' : 'Break Time Over! App Lock Resumed',
                  body:
                    settings.language === 'bn'
                      ? 'বিরতি শেষ হওয়ায় ফোকাস ও অ্যাপ লক স্বয়ংক্রিয়ভাবে চালু হয়েছে।'
                      : 'Your break ended and focus + App Lock resumed automatically.',
                  actionTab: 'home',
                  bypassQuiet: true,
                  soundType: 'complete',
                });
              }, 0);
            }
            return {
              ...next,
              isBreak: false,
              breakEndsAtMs: null,
              breakRemainingSeconds: 0,
              segmentStartedAtMs: next.isRunning ? nowMs : null,
              pausedAtMs: next.isRunning ? null : nowMs,
            };
          }
          return next;
        }

        if (!next.isRunning) {
          return next;
        }

        const intervalSec = Math.max(1, settings.wellbeing_interval_mins) * 60;
        const prevSlot = Math.floor(prev.elapsedSeconds / intervalSec);
        const nextSlot = Math.floor(next.elapsedSeconds / intervalSec);
        if (
          settings.wellbeing_breaks_enabled === 1 &&
          next.elapsedSeconds > 0 &&
          nextSlot > prevSlot
        ) {
          setWellbeingPromptVisible(true);
          if (!next.classMode && !document.hidden) {
            triggerCustomNotification({
              category: 'wellbeing',
              title: settings.language === 'bn' ? 'চোখ ও পানির বিরতির সময়' : 'Well-Being Break Reminder',
              body:
                settings.language === 'bn'
                  ? 'একটু পানি পান করুন এবং ২০ ফুট দূরে তাকিয়ে চোখ বিশ্রাম দিন।'
                  : 'Drink water and rest your eyes (20-20-20 rule).',
              actionTab: 'home',
              soundType: 'reminder',
            });
          }
        }

        if (next.elapsedSeconds >= next.plannedSeconds && targetNotifiedSessionRef.current !== next.sessionId) {
          targetNotifiedSessionRef.current = next.sessionId;
          triggerCustomNotification({
            category: 'focus_session',
            title: settings.language === 'bn' ? 'ফোকাস লক্ষ্য সম্পন্ন!' : 'Focus Target Reached!',
            body:
              settings.language === 'bn'
                ? `${next.taskTitle} সেশনের নির্ধারিত সময় পূর্ণ হয়েছে।`
                : `Planned focus duration completed for ${next.taskTitle}.`,
            actionTab: 'home',
            bypassQuiet: true,
            soundType: 'complete',
          });
        }
        return next;
      });
    };

    syncTick();
    const timer = window.setInterval(syncTick, 1000);
    const onResume = () => {
      if (!document.hidden) syncTick();
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', onResume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', onResume);
    };
  }, [
    activeFocus !== null,
    settings.wellbeing_breaks_enabled,
    settings.wellbeing_interval_mins,
    settings.language,
    triggerCustomNotification,
  ]);

  // Page Visibility distraction guard — ONLY active in Level 3 Strict Lock when Class Mode is OFF
  useEffect(() => {
    if (
      !activeFocus ||
      !activeFocus.isRunning ||
      activeFocus.isBreak ||
      activeFocus.classMode ||
      activeFocus.enforcementLevel < 3 ||
      settings.strict_focus_lock !== 1
    ) {
      return;
    }
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAtRef.current = Date.now();
        setActiveFocus((prev) => (prev ? { ...prev, distractionCount: prev.distractionCount + 1 } : null));
        if (settings.notification_sound_enabled === 1) {
          playWebAudioChime('warning');
        }
      } else if (hiddenAtRef.current) {
        const awaySec = Math.round((Date.now() - hiddenAtRef.current) / 1000);
        hiddenAtRef.current = null;
        if (awaySec >= 3) {
          const mins = Math.max(1, Math.round(awaySec / 60));
          apiFetch('/api/usage', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              app_name: 'External App / Tab Switch',
              category: 'Other',
              duration_minutes: mins,
              during_focus: true,
              open_count: 1,
              source: 'browser_guard',
            }),
          })
            .then(() => bumpDataVersion())
            .catch(() => {});

          triggerCustomNotification({
            category: 'focus_session',
            title: settings.language === 'bn' ? 'ফোকাস বিচ্যুতি রেকর্ড হয়েছে' : 'Focus Switch Logged',
            body:
              settings.language === 'bn'
                ? `আপনি ${awaySec} সেকেন্ড ফোকাস স্ক্রিনের বাইরে ছিলেন। সেশন এখনো চলমান।`
                : `You left the focus screen for ${awaySec}s. Focus lock remains active.`,
            actionTab: 'analytics',
            bypassQuiet: true,
            soundType: 'warning',
          });
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [
    activeFocus?.sessionId,
    activeFocus?.isRunning,
    activeFocus?.isBreak,
    activeFocus?.classMode,
    activeFocus?.enforcementLevel,
    settings.strict_focus_lock,
    settings.notification_sound_enabled,
    settings.language,
    bumpDataVersion,
    triggerCustomNotification,
  ]);

  const syncFocusLockServerState = useCallback(
    (sessionId: number, patch: { is_paused?: boolean; is_break?: boolean; remaining_seconds?: number }) => {
      apiFetch(`/api/focus/${sessionId}/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }).catch(() => {});
    },
    []
  );

  const startFocusSession = useCallback(
    async (params: StartFocusParams) => {
      const plannedSeconds = (params.plannedMinutes || settings.default_focus_mins) * 60;
      const enforcementLevel = params.enforcementLevel || settings.focus_enforcement_level;
      let sessionId = Date.now();
      targetNotifiedSessionRef.current = null;
      breakDoneNotifiedRef.current = false;

      try {
        const res = await apiFetch('/api/focus/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            study_task_id: params.taskId ?? null,
            subject_id: params.subjectId ?? null,
            topic_id: params.topicId ?? null,
            task_title: params.taskTitle,
            planned_seconds: plannedSeconds,
            enforcement_level: enforcementLevel,
            strict_mode: settings.strict_focus_lock === 1,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          sessionId = data.id;
        }
      } catch {
        // offline resilience
      }

      if (!isNativeAndroid() && (enforcementLevel >= 2 || settings.strict_focus_lock === 1)) {
        try {
          if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
            await document.documentElement.requestFullscreen().catch(() => {});
          }
          const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
          if (nav.wakeLock?.request) {
            wakeLockRef.current = await nav.wakeLock.request('screen').catch(() => null);
          }
        } catch {
          // ignore fullscreen/wakelock restrictions
        }
      }

      const startedAtMs = Date.now();
      setActiveFocus({
        sessionId,
        taskId: params.taskId ?? null,
        subjectId: params.subjectId ?? null,
        topicId: params.topicId ?? null,
        taskTitle: params.taskTitle,
        subjectName: params.subjectName || '',
        topicName: params.topicName || '',
        plannedSeconds,
        elapsedSeconds: 0,
        pausedSeconds: 0,
        isRunning: true,
        isBreak: false,
        breakRemainingSeconds: 0,
        distractionCount: 0,
        enforcementLevel,
        startedAtMs,
        classMode: Boolean(params.classMode),
        accumulatedElapsedMs: 0,
        segmentStartedAtMs: startedAtMs,
        accumulatedPausedMs: 0,
        pausedAtMs: null,
        breakEndsAtMs: null,
      });
      setFocusOverlayOpen(true);
      showActionFeedback(
        settings.language === 'bn'
          ? `ফোকাস সেশন শুরু হয়েছে: ${params.taskTitle}`
          : `Focus session started: ${params.taskTitle}`
      );
    },
    [
      settings.default_focus_mins,
      settings.focus_enforcement_level,
      settings.language,
      settings.strict_focus_lock,
      showActionFeedback,
    ]
  );

  const togglePauseFocus = useCallback(() => {
    if (!activeFocus) return;
    const nowMs = Date.now();
    const snap = computeFocusSnapshot(activeFocus, nowMs);
    const nextRunning = !snap.isRunning;
    syncFocusLockServerState(snap.sessionId, {
      is_paused: !nextRunning,
      remaining_seconds: Math.max(0, snap.plannedSeconds - snap.elapsedSeconds),
    });
    setActiveFocus((prev) => {
      if (!prev) return null;
      const cur = computeFocusSnapshot(prev, nowMs);
      if (nextRunning) {
        const pausedTotalMs = (cur.accumulatedPausedMs ?? cur.pausedSeconds * 1000) + (cur.pausedAtMs ? Math.max(0, nowMs - cur.pausedAtMs) : 0);
        return {
          ...cur,
          isRunning: true,
          accumulatedPausedMs: pausedTotalMs,
          pausedSeconds: Math.floor(pausedTotalMs / 1000),
          pausedAtMs: null,
          segmentStartedAtMs: nowMs,
        };
      } else {
        const elapsedTotalMs = (cur.accumulatedElapsedMs ?? cur.elapsedSeconds * 1000) + (cur.segmentStartedAtMs ? Math.max(0, nowMs - cur.segmentStartedAtMs) : 0);
        return {
          ...cur,
          isRunning: false,
          accumulatedElapsedMs: elapsedTotalMs,
          elapsedSeconds: Math.floor(elapsedTotalMs / 1000),
          segmentStartedAtMs: null,
          pausedAtMs: nowMs,
        };
      }
    });
    showActionFeedback(
      nextRunning
        ? settings.language === 'bn'
          ? 'ফোকাস সেশন পুনরায় চালু হয়েছে।'
          : 'Focus session resumed.'
        : settings.language === 'bn'
        ? 'ফোকাস সেশন বিরতিতে রাখা হয়েছে।'
        : 'Focus session paused.',
      'info'
    );
  }, [activeFocus, settings.language, showActionFeedback, syncFocusLockServerState]);

  const toggleClassModeFocus = useCallback(() => {
    if (!activeFocus) return;
    const nextClassMode = !activeFocus.classMode;
    hiddenAtRef.current = null;
    setActiveFocus((prev) => (prev ? { ...prev, classMode: nextClassMode } : null));
    showActionFeedback(
      nextClassMode
        ? settings.language === 'bn'
          ? 'ক্লাস মোড চালু — এখন শুধুমাত্র আপনার নির্বাচিত অনুমোদিত অ্যাপগুলোই চলবে, বাকি সব অ্যাপ ব্লক থাকবে।'
          : 'Class Mode ON — ONLY your selected allowed apps can open; all other apps are blocked.'
        : settings.language === 'bn'
        ? 'ক্লাস মোড বন্ধ — স্বাভাবিক ফোকাস লক সক্রিয় হয়েছে।'
        : 'Class Mode OFF — standard Focus Lock active.',
      'info'
    );
  }, [activeFocus, settings.language, showActionFeedback]);

  const startBreakFocus = useCallback(
    (isLong = false) => {
      if (!activeFocus) return;
      const nowMs = Date.now();
      const snap = computeFocusSnapshot(activeFocus, nowMs);
      const mins = isLong ? settings.long_break_mins : settings.default_break_mins;
      breakDoneNotifiedRef.current = false;
      syncFocusLockServerState(snap.sessionId, {
        is_break: true,
        is_paused: false,
        remaining_seconds: Math.max(0, snap.plannedSeconds - snap.elapsedSeconds),
      });
      setActiveFocus((prev) => {
        if (!prev) return null;
        const cur = computeFocusSnapshot(prev, nowMs);
        const elapsedTotalMs = cur.isRunning
          ? (cur.accumulatedElapsedMs ?? cur.elapsedSeconds * 1000) + (cur.segmentStartedAtMs ? Math.max(0, nowMs - cur.segmentStartedAtMs) : 0)
          : (cur.accumulatedElapsedMs ?? cur.elapsedSeconds * 1000);
        const pausedTotalMs = !cur.isRunning
          ? (cur.accumulatedPausedMs ?? cur.pausedSeconds * 1000) + (cur.pausedAtMs ? Math.max(0, nowMs - cur.pausedAtMs) : 0)
          : (cur.accumulatedPausedMs ?? cur.pausedSeconds * 1000);
        return {
          ...cur,
          isRunning: true,
          isBreak: true,
          accumulatedElapsedMs: elapsedTotalMs,
          elapsedSeconds: Math.floor(elapsedTotalMs / 1000),
          accumulatedPausedMs: pausedTotalMs,
          pausedSeconds: Math.floor(pausedTotalMs / 1000),
          segmentStartedAtMs: null,
          pausedAtMs: null,
          breakEndsAtMs: nowMs + mins * 60 * 1000,
          breakRemainingSeconds: mins * 60,
        };
      });
      setWellbeingPromptVisible(false);
      showActionFeedback(
        settings.language === 'bn' ? `${mins} মিনিটের বিরতি শুরু হয়েছে।` : `${mins}-minute break started.`,
        'info'
      );
    },
    [
      activeFocus,
      settings.default_break_mins,
      settings.language,
      settings.long_break_mins,
      showActionFeedback,
      syncFocusLockServerState,
    ]
  );

  const endBreakFocus = useCallback(() => {
    if (!activeFocus) return;
    const nowMs = Date.now();
    breakDoneNotifiedRef.current = false;
    syncFocusLockServerState(activeFocus.sessionId, {
      is_break: false,
      is_paused: !activeFocus.isRunning,
      remaining_seconds: Math.max(0, activeFocus.plannedSeconds - activeFocus.elapsedSeconds),
    });
    setActiveFocus((prev) =>
      prev
        ? {
            ...prev,
            isBreak: false,
            breakEndsAtMs: null,
            breakRemainingSeconds: 0,
            segmentStartedAtMs: prev.isRunning ? nowMs : null,
            pausedAtMs: prev.isRunning ? null : nowMs,
          }
        : null
    );
    showActionFeedback(
      settings.language === 'bn' ? 'বিরতি শেষ, ফোকাস আবার চালু হয়েছে।' : 'Break ended, focus resumed.'
    );
  }, [activeFocus, settings.language, showActionFeedback, syncFocusLockServerState]);

  const finishFocusSession = useCallback(
    async (opts: FinishFocusOpts) => {
      if (!activeFocus) return;
      const finalSnap = computeFocusSnapshot(activeFocus, Date.now());
      try {
        await apiFetch(`/api/focus/${finalSnap.sessionId}/finish`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actual_seconds: finalSnap.elapsedSeconds,
            paused_seconds: finalSnap.pausedSeconds,
            distraction_count: finalSnap.distractionCount,
            outcome: opts.outcome,
            notes: opts.notes || '',
            markTaskCompleted: Boolean(opts.markTaskCompleted),
            markTaskPartial: Boolean(opts.markTaskPartial),
          }),
        });
      } catch {
        // ignore network error
      }
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      try {
        localStorage.removeItem(getFocusStorageKey(user.uid));
      } catch {
        // ignore
      }
      hiddenAtRef.current = null;
      setActiveFocus(null);
      setFocusOverlayOpen(false);
      setWellbeingPromptVisible(false);
      bumpDataVersion();
      showActionFeedback(
        opts.outcome === 'completed'
          ? settings.language === 'bn'
            ? 'ফোকাস সেশন সফলভাবে সম্পন্ন ও সেভ হয়েছে!'
            : 'Focus session completed and saved!'
          : opts.outcome === 'partial'
          ? settings.language === 'bn'
            ? 'আংশিক ফোকাস সেশন সংরক্ষিত হয়েছে।'
            : 'Partial focus session saved.'
          : settings.language === 'bn'
          ? 'ফোকাস সেশন বাতিল করা হয়েছে।'
          : 'Focus session cancelled.',
        opts.outcome === 'cancelled' ? 'info' : 'success'
      );
    },
    [activeFocus, bumpDataVersion, settings.language, showActionFeedback, user.uid]
  );

  if (storeError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-md w-full rounded-2xl border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h2 className="text-base font-bold text-rose-600">Cloud Sync Error</h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 break-words">{storeError}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex-1 min-h-[42px] rounded-xl bg-teal-600 text-white text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={signOutUser}
              className="min-h-[42px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!storeReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center mx-auto animate-pulse">
            <BookOpen className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            {settings.language === 'bn' ? 'ক্লাউড সিলেবাস ও ডেটা লোড হচ্ছে...' : 'Syncing your cloud workspace...'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <AppContext.Provider
      value={{
        user,
        signOutUser,
        activeTab,
        setActiveTab,
        settings,
        language: settings.language,
        t,
        updateSettings,
        dataVersion,
        bumpDataVersion,
        activeFocus,
        focusOverlayOpen,
        setFocusOverlayOpen,
        wellbeingPromptVisible,
        dismissWellbeingPrompt: () => setWellbeingPromptVisible(false),
        startFocusSession,
        togglePauseFocus,
        toggleClassModeFocus,
        startBreakFocus,
        endBreakFocus,
        finishFocusSession,
        notifications,
        unreadNotifCount,
        activeToast,
        dismissToast,
        notifPermission,
        requestNotificationPermission,
        evaluateNotifications,
        triggerCustomNotification,
        markNotificationRead,
        markAllNotificationsRead,
        deleteNotification,
        nativeCaps,
        refreshNativeCaps,
        syncNativeAppUsage,
        actionFeedback,
        showActionFeedback,
        dismissActionFeedback,
        trashCount,
        trashOpen,
        setTrashOpen,
        refreshTrashCount,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
