import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface NativeAppUsageItem {
  appName: string;
  packageName: string;
  minutes: number;
  lastTimeUsed: number;
}

export interface NativeCapabilities {
  isNativeAndroid: boolean;
  usageAccessGranted: boolean;
  accessibilityEnabled: boolean;
  overlayPermissionGranted?: boolean;
  focusGuardReady?: boolean;
  focusGuardRunning?: boolean;
  isXiaomiDevice?: boolean;
  notificationsGranted: boolean;
  microphoneGranted?: boolean;
  batteryOptimizationIgnored: boolean;
}

interface StudyOSNativePluginInterface {
  hasUsageAccessPermission(): Promise<{ granted: boolean }>;
  openUsageAccessSettings(): Promise<{ opened: boolean }>;
  getTodayAppUsage(): Promise<{ granted: boolean; apps: NativeAppUsageItem[] }>;
  getAppUsageRange(options: { days: number }): Promise<{ granted: boolean; days: number; apps: NativeAppUsageItem[] }>;
  isAccessibilityServiceEnabled(): Promise<{ enabled: boolean }>;
  openAccessibilitySettings(): Promise<{ opened: boolean }>;
  openBatteryOptimizationSettings(): Promise<{ opened: boolean }>;
  openOverlayPermissionSettings(): Promise<{ opened: boolean }>;
  openMiuiPermissionsSettings(): Promise<{ opened: boolean }>;
  hasNotificationPermission(): Promise<{ granted: boolean }>;
  requestNotificationPermission(): Promise<{ granted: boolean }>;
  hasMicrophonePermission(): Promise<{ granted: boolean }>;
  requestMicrophonePermission(): Promise<{ granted: boolean }>;
  isSpeechRecognitionAvailable(): Promise<{ available: boolean }>;
  startSpeechRecognition(options: { language: string }): Promise<{
    started: boolean;
    available?: boolean;
    permissionDenied?: boolean;
    error?: string;
  }>;
  stopSpeechRecognition(): Promise<{ ok: boolean }>;
  cancelSpeechRecognition(): Promise<{ ok: boolean }>;
  addListener(eventName: 'speechPartial', listenerFunc: (data: { text: string }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'speechResult', listenerFunc: (data: { text: string }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'speechRms', listenerFunc: (data: { rmsDb: number }) => void): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'speechState',
    listenerFunc: (data: { listening: boolean; ready?: boolean; error?: string; cancelled?: boolean }) => void
  ): Promise<PluginListenerHandle>;
  beginOpenLocalFile(options: { fileName: string; mimeType: string }): Promise<{ token: string }>;
  appendLocalFileChunk(options: { token: string; base64Chunk: string }): Promise<{ ok: boolean }>;
  finishOpenLocalFile(options: { token: string; mimeType: string }): Promise<{ ok: boolean }>;
  showLocalNotification(options: {
    id: number;
    title: string;
    body: string;
    actionTab?: string;
  }): Promise<{ ok: boolean }>;
  scheduleLocalNotification(options: {
    id: number;
    title: string;
    body: string;
    triggerAtMs: number;
    actionTab?: string;
    kind?: string;
  }): Promise<{ ok: boolean }>;
  cancelLocalNotification(options: { id: number }): Promise<{ ok: boolean }>;
  showFocusOngoingNotification(options: { title: string; body: string }): Promise<{ ok: boolean }>;
  cancelFocusOngoingNotification(): Promise<{ ok: boolean }>;
  consumePendingActionTab(): Promise<{ tab: string }>;
  setFocusLockState(options: {
    active: boolean;
    blockedApps: string[];
    allowedApps: string[];
    taskTitle?: string;
    unlockUntilMs?: number;
  }): Promise<{ ok: boolean }>;
  getFocusLockState(): Promise<{ active: boolean; unlockUntilMs?: number; blockedApps: string[]; allowedApps: string[] }>;
  getNativeCapabilities(): Promise<NativeCapabilities>;
}

const StudyOSNativePlugin = registerPlugin<StudyOSNativePluginInterface>('StudyOSNative');

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function getNativeCapabilities(): Promise<NativeCapabilities> {
  if (!isNativeAndroid()) {
    return {
      isNativeAndroid: false,
      usageAccessGranted: false,
      accessibilityEnabled: false,
      overlayPermissionGranted: false,
      focusGuardReady: false,
      focusGuardRunning: false,
      isXiaomiDevice: false,
      notificationsGranted: false,
      microphoneGranted: false,
      batteryOptimizationIgnored: true,
    };
  }
  try {
    return await StudyOSNativePlugin.getNativeCapabilities();
  } catch {
    return {
      isNativeAndroid: true,
      usageAccessGranted: false,
      accessibilityEnabled: false,
      overlayPermissionGranted: false,
      focusGuardReady: false,
      focusGuardRunning: false,
      isXiaomiDevice: false,
      notificationsGranted: false,
      microphoneGranted: false,
      batteryOptimizationIgnored: false,
    };
  }
}

export async function openUsageAccessSettings(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.openUsageAccessSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function openAccessibilitySettings(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.openAccessibilitySettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function openBatteryOptimizationSettings(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.openBatteryOptimizationSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function openOverlayPermissionSettings(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.openOverlayPermissionSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function openMiuiPermissionsSettings(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.openMiuiPermissionsSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function getTodayNativeAppUsage(): Promise<{ granted: boolean; apps: NativeAppUsageItem[] }> {
  if (!isNativeAndroid()) {
    return { granted: false, apps: [] };
  }
  try {
    return await StudyOSNativePlugin.getTodayAppUsage();
  } catch {
    return { granted: false, apps: [] };
  }
}

export async function getNativeAppUsageRange(
  days: number
): Promise<{ granted: boolean; days: number; apps: NativeAppUsageItem[] }> {
  if (!isNativeAndroid()) {
    return { granted: false, days, apps: [] };
  }
  try {
    return await StudyOSNativePlugin.getAppUsageRange({ days });
  } catch {
    return { granted: false, days, apps: [] };
  }
}

export async function pushFocusLockToNative(params: {
  active: boolean;
  blockedApps: string[];
  allowedApps: string[];
  taskTitle?: string;
  unlockUntilMs?: number;
}): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.setFocusLockState(params);
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function requestNativeNotificationPermission(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.requestNotificationPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function hasNativeMicrophonePermission(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.hasMicrophonePermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function requestNativeMicrophonePermission(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.requestMicrophonePermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function isNativeSpeechAvailable(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.isSpeechRecognitionAvailable();
    return Boolean(res?.available);
  } catch {
    return false;
  }
}

export async function startNativeSpeechRecognition(language: string): Promise<{
  started: boolean;
  available?: boolean;
  permissionDenied?: boolean;
  error?: string;
}> {
  if (!isNativeAndroid()) return { started: false, available: false };
  try {
    return await StudyOSNativePlugin.startSpeechRecognition({ language });
  } catch (err) {
    return { started: false, error: (err as Error)?.message || 'Native speech error' };
  }
}

export async function stopNativeSpeechRecognition(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.stopSpeechRecognition();
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function cancelNativeSpeechRecognition(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.cancelSpeechRecognition();
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function addNativeSpeechListeners(handlers: {
  onPartial?: (text: string) => void;
  onResult?: (text: string) => void;
  onRms?: (rmsDb: number) => void;
  onState?: (state: { listening: boolean; ready?: boolean; error?: string; cancelled?: boolean }) => void;
}): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};
  const handles: PluginListenerHandle[] = [];
  if (handlers.onPartial) {
    handles.push(await StudyOSNativePlugin.addListener('speechPartial', (d) => handlers.onPartial?.(String(d?.text || ''))));
  }
  if (handlers.onResult) {
    handles.push(await StudyOSNativePlugin.addListener('speechResult', (d) => handlers.onResult?.(String(d?.text || ''))));
  }
  if (handlers.onRms) {
    handles.push(await StudyOSNativePlugin.addListener('speechRms', (d) => handlers.onRms?.(Number(d?.rmsDb ?? 0))));
  }
  if (handlers.onState) {
    handles.push(await StudyOSNativePlugin.addListener('speechState', (d) => handlers.onState?.(d)));
  }
  return () => {
    for (const h of handles) {
      void h.remove().catch(() => {});
    }
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function openNativeCachedFile(
  blob: Blob,
  fileName: string,
  mimeType: string
): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const { token } = await StudyOSNativePlugin.beginOpenLocalFile({ fileName, mimeType });
    if (!token) return false;
    const sliceBytes = 512 * 1024;
    for (let offset = 0; offset < blob.size; offset += sliceBytes) {
      const slice = blob.slice(offset, Math.min(blob.size, offset + sliceBytes));
      const b64 = arrayBufferToBase64(await slice.arrayBuffer());
      await StudyOSNativePlugin.appendLocalFileChunk({ token, base64Chunk: b64 });
    }
    const res = await StudyOSNativePlugin.finishOpenLocalFile({ token, mimeType });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function showNativeNotification(params: {
  id: number;
  title: string;
  body: string;
  actionTab?: string;
}): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.showLocalNotification(params);
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function scheduleNativeNotification(params: {
  id: number;
  title: string;
  body: string;
  triggerAtMs: number;
  actionTab?: string;
  kind?: string;
}): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.scheduleLocalNotification(params);
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function cancelNativeNotification(id: number): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await StudyOSNativePlugin.cancelLocalNotification({ id });
  } catch {
    // ignore
  }
}

export async function showNativeFocusOngoingNotification(title: string, body: string): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await StudyOSNativePlugin.showFocusOngoingNotification({ title, body });
  } catch {
    // ignore
  }
}

export async function cancelNativeFocusOngoingNotification(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await StudyOSNativePlugin.cancelFocusOngoingNotification();
  } catch {
    // ignore
  }
}

export async function consumePendingNativeActionTab(): Promise<string> {
  if (!isNativeAndroid()) return '';
  try {
    const res = await StudyOSNativePlugin.consumePendingActionTab();
    return String(res?.tab || '');
  } catch {
    return '';
  }
}

export function classifyAndroidAppCategory(appName: string, packageName: string): string {
  const s = `${appName} ${packageName}`.toLowerCase();
  if (/youtube|netflix|twitch|hotstar|primevideo|vimeo|mxplayer|spotify/.test(s)) return 'Entertainment';
  if (/facebook|instagram|tiktok|musically|trill|snapchat|twitter|reddit|threads|pinterest/.test(s)) return 'Social Media';
  if (/whatsapp|telegram|messenger|discord|viber|imo|signal/.test(s)) return 'Communication';
  if (/game|pubg|freefire|cod|clash|roblox|minecraft|ludo|mobilelegends/.test(s)) return 'Gaming';
  if (/study|khan|coursera|udemy|duolingo|anki|notion|docs|drive|classroom|acrobat|pdf/.test(s)) return 'Study';
  return 'Other';
}

