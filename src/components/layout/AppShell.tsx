import React, { useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  CalendarDays,
  CheckCheck,
  CheckCircle2,
  Home,
  Info,
  Languages,
  LogOut,
  Play,
  RotateCcw,
  Settings,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { NavTab } from '../../types/study';
import { PWAInstallButton } from '../PWAInstallButton';
import { OfflineIndicator } from '../OfflineIndicator';
import { TrashBinPanel } from '../TrashBinPanel';

interface Props {
  children: React.ReactNode;
}

export const AppShell: React.FC<Props> = ({ children }) => {
  const {
    user,
    signOutUser,
    activeTab,
    setActiveTab,
    language,
    updateSettings,
    t,
    activeFocus,
    setFocusOverlayOpen,
    startFocusSession,
    notifications,
    unreadNotifCount,
    activeToast,
    dismissToast,
    notifPermission,
    requestNotificationPermission,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    actionFeedback,
    dismissActionFeedback,
    showActionFeedback,
    trashCount,
    trashOpen,
    setTrashOpen,
  } = useApp();

  const [notifOpen, setNotifOpen] = useState(false);
  const isBn = language === 'bn';

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'home', label: t('navHome'), icon: Home },
    { id: 'planner', label: t('navPlanner'), icon: CalendarDays },
    { id: 'academics', label: t('navAcademics'), icon: BookOpen },
    { id: 'revision', label: t('navRevision'), icon: RotateCcw },
    { id: 'analytics', label: t('navAnalytics'), icon: BarChart3 },
    { id: 'assistant', label: t('navAssistant'), icon: Bot },
  ];

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row">
      {/* Desktop Sidebar Rail */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div className="h-16 px-6 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Study OS
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          {activeFocus ? (
            <button
              type="button"
              onClick={() => setFocusOverlayOpen(true)}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-teal-600 text-white text-sm font-medium flex items-center justify-between hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 truncate">
                <Timer className="w-4 h-4 shrink-0" />
                <span className="truncate">{t('focusActive')}</span>
              </span>
              <span className="font-mono tabular-nums text-xs">{formatTimer(activeFocus.elapsedSeconds)}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                startFocusSession({
                  taskTitle: isBn ? 'স্বতন্ত্র ফোকাস সেশন' : 'Quick Focus Session',
                })
              }
              className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium flex items-center justify-center gap-2 hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <Play className="w-4 h-4" />
              <span>{t('focusStart')}</span>
            </button>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = language === 'bn' ? 'en' : 'bn';
                updateSettings({ language: next });
                showActionFeedback(next === 'bn' ? 'ভাষা বাংলায় পরিবর্তন করা হয়েছে।' : 'Language switched to English.');
              }}
              className="flex-1 min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5" />
              <span>{language === 'bn' ? 'EN' : 'বাংলা'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              aria-label={t('settings')}
              className={`min-h-[40px] min-w-[40px] rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                activeTab === 'settings'
                  ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
          <PWAInstallButton label={t('installApp')} />

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate text-slate-800 dark:text-slate-100">
                {user.displayName || user.email?.split('@')[0] || 'Student'}
              </p>
              <p className="text-[11px] text-slate-400 truncate">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={signOutUser}
              title={isBn ? 'সাইন আউট' : 'Sign Out'}
              className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 w-full lg:pl-64 flex flex-col min-h-screen">
        {/* Compact Top Bar (Mobile + Tablet + Desktop Contextual) */}
        <header className="sticky top-0 z-20 w-full min-w-0 h-[52px] bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              Study OS
            </span>
            <span className="hidden lg:inline text-sm font-semibold text-slate-700 dark:text-slate-200 truncate">
              {activeTab === 'settings' ? t('settings') : navItems.find((n) => n.id === activeTab)?.label}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="lg:hidden">
              <PWAInstallButton label={t('installApp')} compact />
            </div>
            {activeFocus && (
              <button
                type="button"
                onClick={() => setFocusOverlayOpen(true)}
                className="lg:hidden min-h-[40px] px-2.5 rounded-lg bg-teal-600 text-white text-xs font-mono tabular-nums font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Timer className="w-3.5 h-3.5" />
                <span>{formatTimer(activeFocus.elapsedSeconds)}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const next = language === 'bn' ? 'en' : 'bn';
                updateSettings({ language: next });
                showActionFeedback(next === 'bn' ? 'ভাষা বাংলায় পরিবর্তন করা হয়েছে।' : 'Language switched to English.');
              }}
              className="lg:hidden min-h-[40px] min-w-[44px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
            >
              {language === 'bn' ? 'EN' : 'বাং'}
            </button>

            {/* 24-Hour Recycle Bin */}
            <button
              type="button"
              onClick={() => {
                setNotifOpen(false);
                setTrashOpen(!trashOpen);
              }}
              aria-label={isBn ? 'রিসাইকেল বিন (২৪ ঘণ্টা)' : 'Recycle Bin (24h)'}
              title={isBn ? 'রিসাইকেল বিন (২৪ ঘণ্টা)' : 'Recycle Bin (24h)'}
              className={`relative min-h-[40px] min-w-[44px] rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                trashOpen
                  ? 'bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Trash2 className="w-5 h-5" />
              {trashCount > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-600 text-white text-[10px] font-mono tabular-nums font-bold flex items-center justify-center leading-none">
                  {trashCount > 9 ? '9+' : trashCount}
                </span>
              )}
            </button>

            {/* Notification Bell */}
            <button
              type="button"
              onClick={() => {
                setTrashOpen(false);
                setNotifOpen((prev) => !prev);
              }}
              aria-label={isBn ? 'নোটিফিকেশন' : 'Notifications'}
              className={`relative min-h-[40px] min-w-[44px] rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                notifOpen
                  ? 'bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Bell className="w-5 h-5" />
              {unreadNotifCount > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono tabular-nums font-bold flex items-center justify-center leading-none">
                  {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              aria-label={t('settings')}
              className={`min-h-[40px] min-w-[44px] rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Settings className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Scrollable Content Viewport */}
        <main className="flex-1 min-w-0 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 pb-24 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Notification Center Drawer / Modal */}
      {notifOpen && (
        <div className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[1px]" onClick={() => setNotifOpen(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="fixed bottom-0 left-0 right-0 sm:bottom-auto sm:top-14 sm:left-auto sm:right-6 sm:w-[400px] max-h-[80vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl shadow-xl overflow-hidden"
          >
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-teal-600" />
                <span className="text-sm font-semibold">
                  {isBn ? 'নোটিফিকেশন ইনবক্স' : 'Notifications'}
                </span>
                {unreadNotifCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    ({unreadNotifCount})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {unreadNotifCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllNotificationsRead}
                    className="text-xs text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>{isBn ? 'সব পঠিত' : 'Mark all read'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setNotifOpen(false)}
                  aria-label="Close"
                  className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {notifPermission === 'default' && (
              <div className="px-4 py-2.5 bg-teal-50/70 dark:bg-teal-950/40 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-700 dark:text-slate-200">
                  {isBn ? 'ফোনের নিজস্ব নোটিফিকেশন চালু করুন' : 'Enable browser/PWA alerts on this device'}
                </span>
                <button
                  type="button"
                  onClick={requestNotificationPermission}
                  className="px-2.5 py-1.5 rounded-lg bg-teal-600 text-white font-medium shrink-0 cursor-pointer"
                >
                  {isBn ? 'চালু করুন' : 'Enable'}
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {notifications.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">
                  {isBn ? 'এখনো কোনো নোটিফিকেশন নেই' : 'No notifications yet'}
                </p>
              ) : (
                notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`px-4 py-3 flex items-start justify-between gap-3 transition-colors ${
                      n.is_read === 0 ? 'bg-teal-50/40 dark:bg-teal-950/20' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        markNotificationRead(n.id);
                        setActiveTab(n.action_tab || 'home');
                        setNotifOpen(false);
                      }}
                      className="text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        {n.is_read === 0 && <span className="w-2 h-2 rounded-full bg-teal-600 shrink-0" />}
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {n.title}
                        </p>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                        {n.body}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-1">
                        {n.category.replace('_', ' ')} · {String(n.created_at).slice(0, 16).replace('T', ' ')}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteNotification(n.id)}
                      aria-label={t('delete')}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 24-Hour Recycle Bin Drawer / Modal */}
      {trashOpen && (
        <div className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[1px]" onClick={() => setTrashOpen(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="fixed bottom-0 left-0 right-0 sm:bottom-auto sm:top-14 sm:left-auto sm:right-6 sm:w-[460px] max-h-[82vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl shadow-xl overflow-hidden"
          >
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-teal-600" />
                <span className="text-sm font-semibold">
                  {isBn ? 'রিসাইকেল বিন (২৪ ঘণ্টা)' : 'Recycle Bin (24h)'}
                </span>
                {trashCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    ({trashCount})
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setTrashOpen(false)}
                aria-label="Close"
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex-1 overflow-y-auto">
              <TrashBinPanel />
            </div>
          </div>
        </div>
      )}

      {/* Non-intrusive In-App Toast Banner */}
      {activeToast && (
        <div className="fixed bottom-16 lg:bottom-6 right-4 left-4 sm:left-auto sm:w-96 z-50 rounded-2xl border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 shadow-lg p-3.5 flex items-start gap-3">
          <Bell className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
          <button
            type="button"
            onClick={() => {
              markNotificationRead(activeToast.id);
              setActiveTab(activeToast.action_tab || 'home');
              dismissToast();
            }}
            className="text-left flex-1 min-w-0 cursor-pointer"
          >
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{activeToast.title}</p>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2">{activeToast.body}</p>
          </button>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Dismiss"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Global Action Execution Feedback Toast */}
      {actionFeedback && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-16 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md rounded-2xl border shadow-lg px-4 py-3 flex items-center gap-3 transition-all ${
            actionFeedback.type === 'error'
              ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/95 text-rose-800 dark:text-rose-200'
              : actionFeedback.type === 'info'
              ? 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100'
              : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/95 text-emerald-900 dark:text-emerald-100'
          }`}
        >
          {actionFeedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          ) : actionFeedback.type === 'info' ? (
            <Info className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          )}
          <span className="text-xs font-medium flex-1 leading-snug">{actionFeedback.message}</span>
          <button
            type="button"
            onClick={dismissActionFeedback}
            aria-label="Dismiss"
            className="p-1 rounded-lg opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Mobile Fixed Bottom Navigation (6 primary destinations, <= 60px height) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe">
        <div className="grid grid-cols-6 h-[58px]">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center min-h-[44px] px-1 transition-colors ${
                  active ? 'text-teal-600 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5 shrink-0" />
                <span className="text-[10px] font-medium mt-0.5 truncate max-w-full leading-tight">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator message={t('offlineNotice')} />
    </div>
  );
};
