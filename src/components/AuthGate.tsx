import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { BookOpen, CheckCircle2, Eye, EyeOff, LogIn, Mail, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import { auth, googleProvider } from '../firebase';

interface AuthGateProps {
  children: (user: User) => React.ReactNode;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const AuthGate: React.FC<AuthGateProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [lang, setLang] = useState<'bn' | 'en'>(() => {
    try {
      return localStorage.getItem('studyos_lang') === 'en' ? 'en' : 'bn';
    } catch {
      return 'bn';
    }
  });
  const isBn = lang === 'bn';

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [, setReloadTick] = useState(0);

  // Sync persisted theme before user logs in so light/dark input contrast never breaks
  useEffect(() => {
    const syncPreAuthTheme = () => {
      try {
        const stored = localStorage.getItem('studyos_theme');
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        const shouldDark = stored === 'dark' || (stored !== 'light' && prefersDark);
        document.documentElement.classList.toggle('dark', shouldDark);
        document.documentElement.style.colorScheme = shouldDark ? 'dark' : 'light';
        const meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) {
          meta.setAttribute('content', shouldDark ? 'dark' : 'light');
        }
      } catch {
        // ignore storage errors
      }
    };
    syncPreAuthTheme();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', syncPreAuthTheme);
    return () => mq.removeEventListener('change', syncPreAuthTheme);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setChecking(false);
    });
    return () => unsub();
  }, []);

  const formatAuthError = (err: unknown): string => {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/email-already-in-use') {
      return isBn ? 'এই ইমেইল দিয়ে ইতিমধ্যেই অ্যাকাউন্ট তৈরি করা আছে। লগইন করুন।' : 'This email is already registered. Please sign in.';
    }
    if (code === 'auth/invalid-email') {
      return isBn ? 'সঠিক ইমেইল ঠিকানা লিখুন।' : 'Please enter a valid email address.';
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return isBn ? 'ইমেইল বা পাসওয়ার্ড সঠিক নয়।' : 'Invalid email or password.';
    }
    if (code === 'auth/weak-password') {
      return isBn ? 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' : 'Password must be at least 6 characters.';
    }
    if (code === 'auth/too-many-requests') {
      return isBn
        ? 'অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।'
        : 'Too many attempts. Please wait a moment and try again.';
    }
    if (code === 'auth/network-request-failed') {
      return isBn
        ? 'ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না। নেটওয়ার্ক চেক করে আবার চেষ্টা করুন।'
        : 'Network error. Check your internet connection and try again.';
    }
    if (code === 'auth/operation-not-allowed') {
      return isBn
        ? 'Firebase Console -> Authentication -> Sign-in method থেকে Email/Password চালু করুন অথবা Google দিয়ে লগইন করুন।'
        : 'Enable Email/Password in Firebase Console -> Authentication -> Sign-in method, or use Google Sign-In.';
    }
    if (code === 'auth/popup-blocked' || code === 'auth/popup-closed-by-user') {
      return isBn
        ? 'পপআপ লগইন সম্পন্ন হয়নি। মোবাইল অ্যাপে থাকলে ইমেইল ও পাসওয়ার্ড দিয়ে অ্যাকাউন্ট তৈরি/লগইন করুন।'
        : 'Popup did not complete. On mobile WebView, please use Email & Password sign-in.';
    }
    return (err as Error)?.message || (isBn ? 'অথেনটিকেশন ব্যর্থ হয়েছে।' : 'Authentication failed.');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError(isBn ? 'অনুগ্রহ করে আপনার ইমেইল লিখুন।' : 'Please enter your email address.');
      return;
    }
    if (!EMAIL_REGEX.test(cleanEmail)) {
      setError(isBn ? 'সঠিক ফরম্যাটে ইমেইল লিখুন (যেমন: name@gmail.com)।' : 'Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError(isBn ? 'অনুগ্রহ করে পাসওয়ার্ড দিন।' : 'Please enter your password.');
      return;
    }
    if (mode === 'signup' && password.length < 6) {
      setError(isBn ? 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' : 'Password must be at least 6 characters.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signup') {
        const name = displayName.trim() || cleanEmail.split('@')[0];
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        try {
          await updateProfile(cred.user, { displayName: name });
        } catch {
          // non-blocking profile update
        }
        try {
          await sendEmailVerification(cred.user);
          setInfoMsg(
            isBn
              ? 'অ্যাকাউন্ট তৈরি হয়েছে! আপনার ইমেইলে পাঠানো ভেরিফিকেশন লিংকে ক্লিক করুন।'
              : 'Account created! Please click the verification link sent to your email.'
          );
        } catch {
          setInfoMsg(
            isBn
              ? 'অ্যাকাউন্ট তৈরি হয়েছে! ভেরিফিকেশন ইমেইল পেতে নিচের পুনরায় পাঠান বাটনে চাপ দিন।'
              : 'Account created! Tap Resend Verification Email below to get your link.'
          );
        }
      } else {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    setError('');
    setInfoMsg('');
    const cleanEmail = email.trim();
    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      setError(
        isBn
          ? 'পাসওয়ার্ড রিসেট করতে আগে উপরের বক্সে সঠিক ইমেইল লিখুন।'
          : 'Enter your valid email above first to reset your password.'
      );
      return;
    }
    setBusy(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setInfoMsg(
        isBn
          ? 'পাসওয়ার্ড রিসেট লিংক আপনার ইমেইলে পাঠানো হয়েছে (ইনবক্স ও স্প্যাম ফোল্ডার দেখুন)।'
          : 'Password reset link sent to your email (check inbox & spam).'
      );
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError('');
    setInfoMsg('');
    setBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshVerification = async () => {
    if (!auth.currentUser) return;
    setBusy(true);
    setError('');
    try {
      await auth.currentUser.reload();
      setReloadTick((x) => x + 1);
      if (!auth.currentUser.emailVerified) {
        setInfoMsg(
          isBn
            ? 'এখনো ইমেইল ভেরিফাই সম্পন্ন হয়নি। ইনবক্স বা স্প্যাম ফোল্ডার চেক করে লিংকে ক্লিক করুন।'
            : 'Email not verified yet. Check your inbox or spam folder and click the link.'
        );
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (!auth.currentUser) return;
    setBusy(true);
    setError('');
    try {
      await sendEmailVerification(auth.currentUser);
      setInfoMsg(isBn ? 'ভেরিফিকেশন ইমেইল আবার পাঠানো হয়েছে।' : 'Verification email resent.');
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  if (checking) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-6">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center mx-auto animate-pulse">
            <BookOpen className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            {isBn ? 'Study OS লোড হচ্ছে...' : 'Loading Study OS...'}
          </p>
        </div>
      </div>
    );
  }

  if (user && !user.emailVerified) {
    return (
      <div className="min-h-[100dvh] w-full overflow-y-auto bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-4 py-6 flex flex-col">
        <div className="max-w-md w-full mx-auto my-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950 text-teal-600 flex items-center justify-center shrink-0">
              <Mail className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {isBn ? 'ইমেইল ভেরিফিকেশন প্রয়োজন' : 'Verify Your Email'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">{user.email}</p>
            </div>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {isBn
              ? 'আপনার পড়াশোনার ডেটা নিরাপদ রাখতে ইমেইলে পাঠানো ভেরিফিকেশন লিংকে ক্লিক করে নিচের বাটনে চাপ দিন।'
              : 'To protect your synced study database, please click the verification link sent to your email and tap the button below.'}
          </p>

          {error && <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 p-2.5 rounded-xl">{error}</p>}
          {infoMsg && <p className="text-xs text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 p-2.5 rounded-xl">{infoMsg}</p>}

          <div className="space-y-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleRefreshVerification}
              className="w-full min-h-[44px] rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              <span>{isBn ? 'ভেরিফাই সম্পন্ন হয়েছে — এগিয়ে যান' : 'I Verified My Email — Continue'}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleResendVerification}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {isBn ? 'ভেরিফিকেশন ইমেইল আবার পাঠান' : 'Resend Verification Email'}
            </button>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="w-full min-h-[44px] text-xs text-slate-500 dark:text-slate-400 hover:text-rose-600 cursor-pointer"
            >
              {isBn ? 'অন্য অ্যাকাউন্ট দিয়ে লগইন করুন' : 'Sign out & switch account'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-[100dvh] w-full overflow-y-auto bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-4 py-6 flex flex-col">
        <div className="max-w-md w-full mx-auto my-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0">
                <BookOpen className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">Study OS</h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {isBn ? 'ক্লাউড সিঙ্ক ও একাডেমিক ডিসিপ্লিন' : 'Cloud-Synced Academic OS'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = lang === 'bn' ? 'en' : 'bn';
                setLang(next);
                try {
                  localStorage.setItem('studyos_lang', next);
                } catch {
                  // ignore
                }
              }}
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer shrink-0"
            >
              {lang === 'bn' ? 'EN' : 'বাংলা'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
                setInfoMsg('');
              }}
              className={`min-h-[44px] rounded-lg cursor-pointer inline-flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-900 shadow-sm text-teal-600 dark:text-teal-400'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{isBn ? 'লগইন' : 'Sign In'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError('');
                setInfoMsg('');
              }}
              className={`min-h-[44px] rounded-lg cursor-pointer inline-flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'signup'
                  ? 'bg-white dark:bg-slate-900 shadow-sm text-teal-600 dark:text-teal-400'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{isBn ? 'নতুন অ্যাকাউন্ট' : 'Create Account'}</span>
            </button>
          </div>

          <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
            {mode === 'signup' && (
              <div className="space-y-1">
                <label htmlFor="auth-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  {isBn ? 'আপনার নাম' : 'Full Name'}
                </label>
                <input
                  id="auth-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  autoCapitalize="words"
                  enterKeyHint="next"
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder={isBn ? 'যেমন: রাফি আহমেদ' : 'e.g. Rafi Ahmed'}
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 caret-teal-600 text-base focus:outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20"
                />
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                {isBn ? 'ইমেইল' : 'Email Address'}
              </label>
              <input
                id="auth-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError('');
                }}
                onBlur={() => setEmail((prev) => prev.trim())}
                placeholder="student@example.com"
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 caret-teal-600 text-base focus:outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  {isBn ? 'পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর)' : 'Password (min 6 chars)'}
                </label>
                {mode === 'login' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleForgotPassword}
                    className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline py-1 cursor-pointer disabled:opacity-50"
                  >
                    {isBn ? 'পাসওয়ার্ড ভুলে গেছেন?' : 'Forgot password?'}
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="••••••••"
                  className="w-full min-h-[46px] pl-3.5 pr-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 caret-teal-600 text-base focus:outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? (isBn ? 'পাসওয়ার্ড লুকান' : 'Hide password') : (isBn ? 'পাসওয়ার্ড দেখুন' : 'Show password')}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 p-3 rounded-xl leading-relaxed">
                {error}
              </p>
            )}
            {infoMsg && (
              <p className="text-xs text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 p-3 rounded-xl flex items-start gap-2 leading-relaxed">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{infoMsg}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[48px] rounded-xl bg-teal-600 hover:bg-teal-700 active:scale-[0.99] text-white text-sm font-semibold cursor-pointer disabled:opacity-50 transition-all"
            >
              {busy
                ? isBn
                  ? 'অপেক্ষা করুন...'
                  : 'Please wait...'
                : mode === 'signup'
                ? isBn
                  ? 'অ্যাকাউন্ট তৈরি করুন'
                  : 'Create Account'
                : isBn
                ? 'লগইন করুন'
                : 'Sign In'}
            </button>
          </form>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
            <span className="mx-3 text-[11px] text-slate-400 dark:text-slate-500">{isBn ? 'অথবা' : 'OR'}</span>
            <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleGoogleLogin}
            className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>{isBn ? 'Google দিয়ে লগইন করুন' : 'Continue with Google'}</span>
          </button>
        </div>
      </div>
    );
  }

  return <>{children(user)}</>;
};
