import { Capacitor, registerPlugin } from '@capacitor/core';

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
}

interface StudyOSNativePluginInterface {
  hasUsageAccessPermission(): Promise<{ granted: boolean }>;
  openUsageAccessSettings(): Promise<{ opened: boolean }>;
  getTodayAppUsage(): Promise<{ granted: boolean; apps: NativeAppUsageItem[] }>;
  isAccessibilityServiceEnabled(): Promise<{ enabled: boolean }>;
  openAccessibilitySettings(): Promise<{ opened: boolean }>;
  setFocusLockState(options: {
    active: boolean;
    blockedApps: string[];
    allowedApps: string[];
    taskTitle?: string;
  }): Promise<{ ok: boolean }>;
  getFocusLockState(): Promise<{ active: boolean; blockedApps: string[]; allowedApps: string[] }>;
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
    };
  }
  try {
    return await StudyOSNativePlugin.getNativeCapabilities();
  } catch {
    return {
      isNativeAndroid: true,
      usageAccessGranted: false,
      accessibilityEnabled: false,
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

export async function pushFocusLockToNative(params: {
  active: boolean;
  blockedApps: string[];
  allowedApps: string[];
  taskTitle?: string;
}): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await StudyOSNativePlugin.setFocusLockState(params);
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}
