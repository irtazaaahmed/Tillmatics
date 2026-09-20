'use client';

import React, { useState, useRef, useEffect } from 'react';
import Image from 'next/image';
import CashierScreen from '@/components/cashier/cashier-screen';
import AdminPanel from '@/components/admin/admin-panel';
import OverdueAlertWatcher from '@/components/admin/overdue-alert-watcher';
import type { RoleKey, StaffMember } from '@/components/staff/staff-data';
import { getStaffSnapshot } from '@/lib/staff-store';
import { signIn, signOut } from '@/lib/session-store';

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
    (s) => s.role === wanted && s.status !== 'inactive' && (s.pin ?? '') === pin,
  );
}

export default function POSLogin() {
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
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const lockoutTimerRef = useRef<NodeJS.Timeout | null>(null);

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

    if (!navigator.onLine) {
      setIsOnline(false);
      setError('No internet connection. Please check your network.');
      setErrorType('no_internet');
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Lockout timer effect
  useEffect(() => {
    if (isLocked && lockoutTime > 0) {
      lockoutTimerRef.current = setTimeout(() => {
        setLockoutTime((t) => t - 1);
      }, 1000);
    } else if (lockoutTime === 0 && isLocked) {
      setIsLocked(false);
      setLoginAttempts(0);
      setError('');
      setErrorType(null);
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

      await new Promise<boolean>((resolve, reject) => {
        setTimeout(() => {
          if (!navigator.onLine) {
            reject(new Error('DEVICE_OFFLINE'));
          }
          const member = findStaffFor(selectedRole, pin);
          if (member) {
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
      setIsLoggedIn(true);
      setLoggedInRole(selectedRole);
      setError('');
      setErrorType(null);
      setLoginAttempts(0);
      setPin('');
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'UNKNOWN_ERROR';
      if (errorMessage === 'INVALID_PIN') {
        const nextAttempts = loginAttempts + 1;
        setLoginAttempts(nextAttempts);
        if (nextAttempts >= 3) {
          setIsLocked(true);
          setLockoutTime(30);
          setError('Too many failed attempts. Account locked for 30s.');
          setErrorType('too_many_attempts');
        } else {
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
    if (pin.length === 6 && selectedRole && !isLoading && findStaffFor(selectedRole, pin)) {
      handleLogin();
    }
  }, [pin, selectedRole]);

  const handleLogout = () => {
    signOut();
    setIsLoggedIn(false);
    setLoggedInRole(null);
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

  if (isLoggedIn && loggedInRole === 'admin') {
    return (
      <>
        <AdminPanel onLogout={handleLogout} />
        <OverdueAlertWatcher showPopup={false} />
      </>
    );
  }

  if (isLoggedIn && loggedInRole) {
    return (
      <main className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="flex flex-col items-center gap-8">
          <div className="text-center">
            <h1 className="text-4xl font-bold text-black mb-2">Welcome!</h1>
            <p className="text-xl text-gray-600 capitalize mb-6">{loggedInRole} Screen</p>
            <div className="bg-black text-white px-8 py-4 rounded-lg inline-block mb-8">
              <p className="text-lg font-semibold">Accessing: {loggedInRole.toUpperCase()}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 max-w-lg">
            {loggedInRole === 'manager' && (
              <>
                <div className="bg-purple-100 p-6 rounded-lg text-center">
                  <p className="font-semibold text-gray-700">Sales Reports</p>
                </div>
                <div className="bg-purple-100 p-6 rounded-lg text-center">
                  <p className="font-semibold text-gray-700">Staff Management</p>
                </div>
                <div className="bg-purple-100 p-6 rounded-lg text-center">
                  <p className="font-semibold text-gray-700">Inventory</p>
                </div>
                <div className="bg-purple-100 p-6 rounded-lg text-center">
                  <p className="font-semibold text-gray-700">Shift Reports</p>
                </div>
              </>
            )}

            {loggedInRole === 'admin' && (
              <>
                <div className="bg-red-100 p-6 rounded-lg text-center">
                  <p className="font-semibold text-gray-700">System Settings</p>
                </div>
                <div className="bg-red-100 p-6 rounded-lg text-center">
                  <p className="font-semibold text-gray-700">User Management</p>
                </div>
                <div className="bg-red-100 p-6 rounded-lg text-center">
                  <p className="font-semibold text-gray-700">Analytics</p>
                </div>
                <div className="bg-red-100 p-6 rounded-lg text-center">
                  <p className="font-semibold text-gray-700">Security Logs</p>
                </div>
              </>
            )}
          </div>

          <button
            onClick={handleLogout}
            className="mt-8 px-12 py-3 bg-gray-800 text-white text-base font-semibold rounded-md hover:bg-gray-900 transition-colors"
          >
            Log Out
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex items-center justify-center min-h-svh bg-gray-50 py-6">
      <div className="flex flex-col items-center gap-7">
        {/* Storefront Awning */}
        <Image
          src="/awning.png"
          alt="Brothers Food striped awning"
          width={799}
          height={209}
          priority
          className="w-[600px] max-w-[85vw] h-auto -mt-4 drop-shadow-[0_14px_12px_rgba(0,0,0,0.3)]"
        />

        {/* Logo Section */}
        <div className="flex flex-col items-center gap-1 -mt-4">
          <h1 className="text-2xl font-bold text-black mt-4">Brothers Food</h1>
          <p className="text-base text-gray-500 mt-1">&quot;Halal Affordable Quality&quot;</p>
        </div>

        {/* Role Selection */}
        <div className="flex gap-[22px]">
            {/* Cashier */}
            <div className="flex flex-col items-center gap-3">
              <Image
                src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/cashier-JWeqePOyp3nB4jPc5bRec3BCqGz41L.png"
                alt="Cashier"
                width={48}
                height={48}
              />
              <button
                onClick={() => setSelectedRole('cashier')}
                className={`flex items-center justify-center w-44 py-3 px-2 rounded-[8px] transition-all ${
                  selectedRole === 'cashier'
                    ? 'bg-black text-white'
                    : 'border border-gray-300 bg-white text-black hover:border-gray-400'
                }`}
              >
                <span className="text-base font-semibold">Cashier</span>
              </button>
            </div>

            {/* Manager */}
            <div className="flex flex-col items-center gap-3">
              <Image
                src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/manager-TbNrSuIqoRAdH6K9DAgXxmMaozQs8i.png"
                alt="Manager"
                width={48}
                height={48}
              />
              <button
                onClick={() => setSelectedRole('manager')}
                className={`flex items-center justify-center w-44 py-3 px-2 rounded-[8px] transition-all ${
                  selectedRole === 'manager'
                    ? 'bg-black text-white'
                    : 'border border-gray-300 bg-white text-black hover:border-gray-400'
                }`}
              >
                <span className="text-base font-semibold">Manager</span>
              </button>
            </div>

            {/* Admin */}
            <div className="flex flex-col items-center gap-3">
              <Image
                src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/admin-0eWEUzOUAeupOTNJh62XrGwoNz3ZTC.png"
                alt="Admin"
                width={48}
                height={48}
              />
              <button
                onClick={() => setSelectedRole('admin')}
                className={`flex items-center justify-center w-44 py-3 px-2 rounded-[8px] transition-all ${
                  selectedRole === 'admin'
                    ? 'bg-black text-white'
                    : 'border border-gray-300 bg-white text-black hover:border-gray-400'
                }`}
              >
                <span className="text-base font-semibold">Admin</span>
              </button>
            </div>
          </div>

        {/* PIN Input */}
        <div className="flex flex-col items-center gap-3 w-full max-w-md">
          <div className="flex gap-3">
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
                className={`w-14 h-14 border rounded-[8px] text-center text-2xl font-black bg-white focus:outline-none focus:ring-1 transition-all ${
                  error
                    ? 'border-red-500 focus:border-red-600 focus:ring-red-300'
                    : 'border-gray-300 focus:border-gray-400 focus:ring-gray-300'
                } ${isLoading || isLocked || !isOnline ? 'bg-gray-100 cursor-not-allowed opacity-60' : ''}`}
              />
            ))}
          </div>

          {/* Error Message */}
          {error && <p className="text-red-500 text-xs font-medium">{error}</p>}
        </div>

        {/* Login Button and Actions */}
        <div className="flex flex-col gap-3 items-center w-full max-w-md">
          <button
            onClick={handleLogin}
            disabled={!selectedRole || pin.length !== 6 || isLoading || isLocked || !isOnline}
            className={`px-20 py-3 text-white text-base font-semibold rounded-[8px] transition-all ${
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
              className="w-full px-6 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-50 transition-colors"
            >
              Clear & Retry
            </button>
          )}

          {/* Powered by */}
          <p className="text-gray-600 text-sm mt-4 text-center">
            Powered by <span className="text-black font-semibold">dev2desk</span>
          </p>
        </div>
      </div>
    </main>
  );
}
