'use client';

import ThemeToggle from '@/components/admin/theme-toggle';

import React, { useState, useRef, useEffect } from 'react';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import { useBrand } from '@/lib/brand-store';
import OverdueAlertWatcher from '@/components/admin/overdue-alert-watcher';

const CashierScreen = dynamic(() => import('@/components/cashier/cashier-screen'), { ssr: false });
const AdminPanel = dynamic(() => import('@/components/admin/admin-panel'), { ssr: false });
import type { RoleKey, StaffMember } from '@/components/staff/staff-data';
import { getStaffSnapshot, createFirstOwner, changeStaffPin } from '@/lib/staff-store';
import { signIn, signOut } from '@/lib/session-store';
import { clearTillDraft } from '@/types/unifiedOrderState';
import { verifyPin } from '@/lib/pin-security';
import { logActivity } from '@/lib/audit-store';

type TerminalRole = 'cashier' | 'manager' | 'admin';

/** The Staff role behind each terminal button — the login screen's "Admin" is a Staff `owner`. */
const ROLE_FOR_TERMINAL: Record<TerminalRole, RoleKey> = {
  cashier: 'cashier',
  manager: 'manager',
  admin: 'owner',
};

/**
 * Real authentication: the PIN a terminal accepts is the one saved on that
 * employee's Staff record *right now*, so changing a password in
 * Staff ▸ Employees takes effect on the very next login. Staff validates PINs as
 * exactly 6 digits and unique, so this is a one-to-one lookup — an inactive
 * account cannot sign in, and a wrong PIN simply fails.
 */
function findStaffFor(role: TerminalRole, pin: string): StaffMember | undefined {
  const wanted = ROLE_FOR_TERMINAL[role];
  return getStaffSnapshot().find(
    (s) => s.role === wanted && s.status !== 'inactive' && verifyPin(pin, s.pin),
  );
}

/* Login lockout persisted across reload/restart (was useState-only, so a
 * refresh reset the 3-strikes/30s lock). Residual: localStorage is editable
 * by anyone with console access to the till — this stops casual reset-by-
 * refresh, it is not a server lockout. */
const LOCKOUT_KEY = 'pos:login-lockout';
const LOCKOUT_MS = 30_000;
const MAX_LOGIN_ATTEMPTS = 3;

interface LoginLockout { attempts: number; lockedUntil: number }

function readLockout(): LoginLockout {
  if (typeof window === 'undefined') return { attempts: 0, lockedUntil: 0 };
  try {
    const raw = window.localStorage.getItem(LOCKOUT_KEY);
    if (!raw) return { attempts: 0, lockedUntil: 0 };
    const p = JSON.parse(raw) as Partial<LoginLockout>;
    return { attempts: Number(p.attempts) || 0, lockedUntil: Number(p.lockedUntil) || 0 };
  } catch {
    return { attempts: 0, lockedUntil: 0 };
  }
}

function writeLockout(v: LoginLockout) {
  try { window.localStorage.setItem(LOCKOUT_KEY, JSON.stringify(v)); } catch { /* storage unavailable */ }
}

function clearLockout() {
  try { window.localStorage.removeItem(LOCKOUT_KEY); } catch { /* storage unavailable */ }
}

export default function POSLogin() {
  const brand = useBrand();
  const [selectedRole, setSelectedRole] = useState<TerminalRole>('cashier');
  const [pin, setPin] = useState('');
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [loggedInRole, setLoggedInRole] = useState<TerminalRole | null>(null);
  const [error, setError] = useState('');
  const [errorType, setErrorType] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [loginAttempts, setLoginAttempts] = useState(0);
  const [isLocked, setIsLocked] = useState(false);
  const [lockoutTime, setLockoutTime] = useState(0);
  // First-run setup + forced PIN change (accounts still on a legacy default PIN).
  const [rosterEmpty, setRosterEmpty] = useState(false);
  const [ownerName, setOwnerName] = useState('');
  const [ownerPin, setOwnerPin] = useState('');
  const [ownerPinConfirm, setOwnerPinConfirm] = useState('');
  const [pinChangeStaff, setPinChangeStaff] = useState<StaffMember | null>(null);
  const [newPin, setNewPin] = useState('');
  const [newPinConfirm, setNewPinConfirm] = useState('');
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const lockoutTimerRef = useRef<NodeJS.Timeout | null>(null);

  // getStaffSnapshot() hydrates synchronously from storage, so this is a
  // reliable empty-roster check (no first-run flash on existing tills).
  useEffect(() => {
    setRosterEmpty(getStaffSnapshot().length === 0);
    // Restore a persisted lockout: honour remaining lock time across
    // reload/restart; an expired lock (or stale count) resets clean.
    const saved = readLockout();
    const now = Date.now();
    if (saved.lockedUntil > now) {
      setLoginAttempts(saved.attempts);
      setIsLocked(true);
      setLockoutTime(Math.ceil((saved.lockedUntil - now) / 1000));
      setError('Too many failed attempts. Account locked.');
      setErrorType('too_many_attempts');
    } else if (saved.lockedUntil > 0) {
      clearLockout();
      setLoginAttempts(0);
    } else if (saved.attempts > 0) {
      setLoginAttempts(saved.attempts);
    }
  }, []);

  // Network status monitoring
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setError('');
      setErrorType(null);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setError('No internet connection. Please check your network.');
      setErrorType('no_internet');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const offlineTimer = navigator.onLine ? null : window.setTimeout(handleOffline, 0);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (offlineTimer !== null) window.clearTimeout(offlineTimer);
    };
  }, []);

  // Lockout timer effect
  useEffect(() => {
    if (isLocked && lockoutTime > 0) {
      lockoutTimerRef.current = setTimeout(() => {
        const nextLockoutTime = lockoutTime - 1;
        setLockoutTime(nextLockoutTime);
        if (nextLockoutTime === 0) {
          setIsLocked(false);
          setLoginAttempts(0);
          clearLockout();
          setError('');
          setErrorType(null);
        }
      }, 1000);
    }
    return () => {
      if (lockoutTimerRef.current) clearTimeout(lockoutTimerRef.current);
    };
  }, [lockoutTime, isLocked]);

  const handlePinChange = (index: number, value: string) => {
    const digit = value.replace(/[^0-9]/g, '');
    if (digit) {
      const newPin = pin.slice(0, index) + digit + pin.slice(index + 1);
      setPin(newPin);
      if (index < 5) {
        inputRefs.current[index + 1]?.focus();
      }
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (pin[index]) {
        const newPin = pin.slice(0, index) + pin.slice(index + 1);
        setPin(newPin);
      } else if (index > 0) {
        inputRefs.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleLogin = async () => {
    if (!selectedRole || pin.length !== 6) {
      setError('Please select a role and enter complete PIN');
      setErrorType('invalid_pin');
      return;
    }
    if (isLocked) {
      setError(`Account locked. Try again in ${lockoutTime}s`);
      setErrorType('too_many_attempts');
      return;
    }
    if (!isOnline) {
      setError('No internet connection. Please check your network.');
      setErrorType('no_internet');
      return;
    }

    setIsLoading(true);
    setError('');
    setErrorType(null);

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const signedIn = await new Promise<boolean>((resolve, reject) => {
        setTimeout(() => {
          if (!navigator.onLine) {
            reject(new Error('DEVICE_OFFLINE'));
          }
          const member = findStaffFor(selectedRole, pin);
          if (member?.pinChangeRequired) {
            // Legacy default PIN: do not enter the till — force a PIN change first.
            setPinChangeStaff(member);
            resolve(false);
          } else if (member) {
            // Records who is on the terminal, and points the Staff module's
            // permission checks at them.
            signIn(member);
            resolve(true);
          } else {
            reject(new Error('INVALID_PIN'));
          }
        }, 500);
      });

      clearTimeout(timeoutId);
      if (!signedIn) return; // forced PIN-change screen is showing
      setIsLoggedIn(true);
      setLoggedInRole(selectedRole);
      setError('');
      setErrorType(null);
      setLoginAttempts(0);
      clearLockout();
      setPin('');
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'UNKNOWN_ERROR';
      if (errorMessage === 'INVALID_PIN') {
        const nextAttempts = loginAttempts + 1;
        setLoginAttempts(nextAttempts);
        if (nextAttempts >= MAX_LOGIN_ATTEMPTS) {
          writeLockout({ attempts: nextAttempts, lockedUntil: Date.now() + LOCKOUT_MS });
          logActivity('login_locked', `Login locked on the ${selectedRole} terminal after ${nextAttempts} failed PIN attempts`, { module: 'security', severity: 'critical' });
          setIsLocked(true);
          setLockoutTime(30);
          setError('Too many failed attempts. Account locked for 30s.');
          setErrorType('too_many_attempts');
        } else {
          writeLockout({ attempts: nextAttempts, lockedUntil: 0 });
          logActivity('login_failed', `Invalid PIN on the ${selectedRole} terminal (attempt ${nextAttempts})`, { module: 'security', severity: 'warning' });
          setError('You entered invalid credentials');
          setErrorType('invalid_pin');
        }
        setPin('');
      } else if (errorMessage === 'DEVICE_OFFLINE') {
        setError('Device went offline. Please reconnect and try again.');
        setErrorType('device_offline');
        setIsOnline(false);
      } else if (errorMessage.includes('abort')) {
        setError('Request timed out. Please try again.');
        setErrorType('timeout');
      } else {
        setError('Failed to authenticate. Please try again.');
        setErrorType('server_error');
      }
    } finally {
      setIsLoading(false);
    }
  };

  // Auto-login when PIN is complete and matches a saved staff credential
  useEffect(() => {
    if (pin.length === 6 && selectedRole && !isLoading && !pinChangeStaff && !rosterEmpty && findStaffFor(selectedRole, pin)) {
      const loginTimer = window.setTimeout(() => void handleLogin(), 0);
      return () => window.clearTimeout(loginTimer);
    }
  }, [pin, selectedRole, pinChangeStaff, rosterEmpty]);

  const handleCreateOwner = () => {
    setError('');
    setErrorType(null);
    if (!ownerName.trim()) {
      setError('Enter the owner name.');
      setErrorType('invalid_pin');
      return;
    }
    if (!/^\d{6}$/.test(ownerPin)) {
      setError('PIN must be exactly 6 digits.');
      setErrorType('invalid_pin');
      return;
    }
    if (ownerPin !== ownerPinConfirm) {
      setError('PINs do not match. Enter the same PIN twice.');
      setErrorType('invalid_pin');
      return;
    }
    try {
      const created = createFirstOwner({ name: ownerName.trim(), pin: ownerPin });
      signIn(created);
      clearLockout();
      setRosterEmpty(false);
      setOwnerName('');
      setOwnerPin('');
      setOwnerPinConfirm('');
      setLoggedInRole('admin');
      setIsLoggedIn(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the owner account.');
      setErrorType('invalid_pin');
    }
  };

  const handleChangePin = () => {
    if (!pinChangeStaff) return;
    setError('');
    setErrorType(null);
    if (!/^\d{6}$/.test(newPin)) {
      setError('PIN must be exactly 6 digits.');
      setErrorType('invalid_pin');
      return;
    }
    if (newPin !== newPinConfirm) {
      setError('PINs do not match. Enter the same PIN twice.');
      setErrorType('invalid_pin');
      return;
    }
    try {
      const updated = changeStaffPin(pinChangeStaff.id, newPin);
      signIn(updated);
      clearLockout();
      setLoginAttempts(0);
      setPinChangeStaff(null);
      setNewPin('');
      setNewPinConfirm('');
      setPin('');
      setLoggedInRole(selectedRole);
      setIsLoggedIn(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change your PIN.');
      setErrorType('invalid_pin');
    }
  };

  const handleLogout = () => {
    // Signing out ends the ticket on this terminal — the draft is what survives
    // a trip to the dashboard, not what survives a different operator.
    clearTillDraft();
    signOut();
    setIsLoggedIn(false);
    setLoggedInRole(null);
    setPinChangeStaff(null);
    setPin('');
    setError('');
    setErrorType(null);
    setSelectedRole('cashier');
    setLoginAttempts(0);
    setIsLocked(false);
    setLockoutTime(0);
  };

  const handleRetry = () => {
    setError('');
    setErrorType(null);
    setPin('');
  };

  if (isLoggedIn && loggedInRole === 'cashier') {
    return (
      <>
        <CashierScreen onLogout={handleLogout} />
        <OverdueAlertWatcher showPopup={false} />
      </>
    );
  }

  if (isLoggedIn && (loggedInRole === 'admin' || loggedInRole === 'manager')) {
    return (
      <>
        <AdminPanel onLogout={handleLogout} />
        <OverdueAlertWatcher showPopup={false} />
      </>
    );
  }

  // Forced PIN change: an account still on its legacy default PIN signs in
  // only as far as this screen; the till stays closed until the PIN changes.
  if (pinChangeStaff) {
    return (
      <main className="flex items-center justify-center min-h-svh bg-gray-50 py-6 dark:bg-background">
        <div className="flex w-full max-w-md flex-col gap-4 rounded-[8px] border border-gray-300 bg-white p-6 dark:border-border dark:bg-card">
          <h1 className="text-center text-xl font-bold">Change your PIN</h1>
          <p className="text-center text-sm text-gray-600">
            {`${pinChangeStaff.firstName} ${pinChangeStaff.lastName}`.trim() || 'This account'} still uses the old default PIN. Choose a new 6-digit PIN to continue.
          </p>
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            value={newPin}
            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="New PIN (6 digits)"
            aria-label="New PIN"
            className="h-12 w-full rounded-[8px] border border-gray-300 px-3 text-lg dark:border-border dark:bg-background"
          />
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            value={newPinConfirm}
            onChange={(e) => setNewPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="Confirm new PIN"
            aria-label="Confirm new PIN"
            className="h-12 w-full rounded-[8px] border border-gray-300 px-3 text-lg dark:border-border dark:bg-background"
          />
          {error && <p className="text-center text-sm font-medium text-red-500">{error}</p>}
          <button
            onClick={handleChangePin}
            className="w-full rounded-[8px] bg-black py-3 text-base font-semibold text-white transition-all hover:bg-gray-900"
          >
            Change PIN &amp; continue
          </button>
          <button
            onClick={() => { setPinChangeStaff(null); setPin(''); setError(''); setErrorType(null); }}
            className="w-full text-sm text-gray-600 hover:text-black"
          >
            Back to login
          </button>
        </div>
      </main>
    );
  }

  // First run on a till with no staff at all: create the owner account.
  // (No default PINs are seeded any more — this replaces them.)
  if (rosterEmpty) {
    return (
      <main className="flex items-center justify-center min-h-svh bg-gray-50 py-6 dark:bg-background">
        <div className="flex w-full max-w-md flex-col gap-4 rounded-[8px] border border-gray-300 bg-white p-6 dark:border-border dark:bg-card">
          <h1 className="text-center text-xl font-bold">Create owner account</h1>
          <p className="text-center text-sm text-gray-600">
            This till has no users yet. Create the owner account with your own 6-digit PIN — there are no default PINs any more.
          </p>
          <input
            type="text"
            autoComplete="off"
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
            placeholder="Owner name"
            aria-label="Owner name"
            className="h-12 w-full rounded-[8px] border border-gray-300 px-3 text-lg dark:border-border dark:bg-background"
          />
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            value={ownerPin}
            onChange={(e) => setOwnerPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="PIN (6 digits)"
            aria-label="PIN"
            className="h-12 w-full rounded-[8px] border border-gray-300 px-3 text-lg dark:border-border dark:bg-background"
          />
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            value={ownerPinConfirm}
            onChange={(e) => setOwnerPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="Confirm PIN"
            aria-label="Confirm PIN"
            className="h-12 w-full rounded-[8px] border border-gray-300 px-3 text-lg dark:border-border dark:bg-background"
          />
          {error && <p className="text-center text-sm font-medium text-red-500">{error}</p>}
          <button
            onClick={handleCreateOwner}
            className="w-full rounded-[8px] bg-black py-3 text-base font-semibold text-white transition-all hover:bg-gray-900"
          >
            Create &amp; sign in
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex items-center justify-center min-h-svh bg-gray-50 py-6 dark:bg-background">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <div className="flex flex-col items-center gap-[1.875rem]">
        {/* Storefront Awning */}
        <Image
          src="/awning.png"
          alt="Brothers Food striped awning"
          width={799}
          height={209}
          priority
          className="w-[630px] max-w-[85vw] h-auto -mt-4 drop-shadow-[0_14px_12px_rgba(0,0,0,0.3)]"
        />

        {/* Logo Section */}
        <div className="flex flex-col items-center gap-1 -mt-4">
          <h1 className="text-[1.6rem] font-bold text-black mt-4">{brand.name}</h1>
          <p className="text-[1.0625rem] text-gray-500 mt-1">&quot;{brand.tagline}&quot;</p>
        </div>

        {/* Role Selection */}
        <div className="flex gap-[24px]">
            {/* Cashier */}
            <div className="flex flex-col items-center gap-3">
              <Image
                src="/icons/role-cashier.png"
                alt="Cashier"
                width={51}
                height={51}
              />
              <button
                onClick={() => setSelectedRole('cashier')}
                className={`flex items-center justify-center w-[11.5rem] py-[0.8125rem] px-2 rounded-[8px] transition-all ${
                  selectedRole === 'cashier'
                    ? 'bg-black text-white'
                    : 'border border-gray-300 bg-white text-black hover:border-gray-400'
                }`}
              >
                <span className="text-[1.0625rem] font-semibold">Cashier</span>
              </button>
            </div>

            {/* Manager */}
            <div className="flex flex-col items-center gap-3">
              <Image
                src="/icons/role-manager.png"
                alt="Manager"
                width={51}
                height={51}
              />
              <button
                onClick={() => setSelectedRole('manager')}
                className={`flex items-center justify-center w-[11.5rem] py-[0.8125rem] px-2 rounded-[8px] transition-all ${
                  selectedRole === 'manager'
                    ? 'bg-black text-white'
                    : 'border border-gray-300 bg-white text-black hover:border-gray-400'
                }`}
              >
                <span className="text-[1.0625rem] font-semibold">Manager</span>
              </button>
            </div>

            {/* Admin */}
            <div className="flex flex-col items-center gap-3">
              <Image
                src="/icons/role-admin.png"
                alt="Admin"
                width={51}
                height={51}
              />
              <button
                onClick={() => setSelectedRole('admin')}
                className={`flex items-center justify-center w-[11.5rem] py-[0.8125rem] px-2 rounded-[8px] transition-all ${
                  selectedRole === 'admin'
                    ? 'bg-black text-white'
                    : 'border border-gray-300 bg-white text-black hover:border-gray-400'
                }`}
              >
                <span className="text-[1.0625rem] font-semibold">Admin</span>
              </button>
            </div>
          </div>

        {/* PIN Input */}
        <div className="flex flex-col items-center gap-3 w-full max-w-lg">
          <div className="flex gap-[0.8125rem]">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <input
                key={index}
                ref={(el) => {
                  inputRefs.current[index] = el;
                }}
                type="password"
                value={pin[index] || ''}
                maxLength={1}
                onChange={(e) => handlePinChange(index, e.target.value)}
                onKeyDown={(e) => handleKeyDown(index, e)}
                disabled={isLoading || isLocked || !isOnline}
                className={`w-[3.75rem] h-[3.75rem] border rounded-[8px] text-center text-[1.6875rem] font-black bg-white focus:outline-none focus:ring-1 transition-all ${
                  error
                    ? 'border-red-500 focus:border-red-600 focus:ring-red-300'
                    : 'border-gray-300 focus:border-gray-400 focus:ring-gray-300'
                } ${isLoading || isLocked || !isOnline ? 'bg-gray-100 cursor-not-allowed opacity-60' : ''}`}
              />
            ))}
          </div>

          {/* Error Message */}
          {error && <p className="text-red-500 text-[0.8125rem] font-medium">{error}</p>}
        </div>

        {/* Login Button and Actions */}
        <div className="flex flex-col gap-3 items-center w-full max-w-lg">
          <button
            onClick={handleLogin}
            disabled={!selectedRole || pin.length !== 6 || isLoading || isLocked || !isOnline}
            className={`px-[5.5rem] py-[0.8125rem] text-white text-[1.0625rem] font-semibold rounded-[8px] transition-all ${
              isLoading
                ? 'bg-gray-600 cursor-wait'
                : !isOnline || isLocked
                ? 'bg-gray-400 cursor-not-allowed'
                : 'bg-black hover:bg-gray-900'
            } ${
              !selectedRole || pin.length !== 6 || isLoading || isLocked || !isOnline ? 'opacity-60' : ''
            }`}
          >
            Log In
          </button>

          {/* Retry Button for Network Errors */}
          {(errorType === 'no_internet' || errorType === 'timeout' || errorType === 'device_offline') && (
            <button
              onClick={handleRetry}
              className="w-full px-6 py-[0.5625rem] border border-gray-300 text-gray-700 text-[0.9375rem] font-medium rounded-md hover:bg-gray-50 transition-colors"
            >
              Clear & Retry
            </button>
          )}

          {/* Powered by */}
          <p className="text-gray-600 text-[0.9375rem] mt-4 text-center">
            Powered by <span className="text-black font-semibold">Tillmatics</span>
          </p>
        </div>
      </div>
    </main>
  );
}
