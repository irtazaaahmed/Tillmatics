'use client';

import { useState, useEffect } from 'react';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'admin-sidebar-collapsed';

/**
 * Hook to manage persistent admin sidebar collapse preference.
 * - Defaults to collapsed (true) on first load.
 * - Remembers the user's collapsed/expanded choice across sessions.
 * - Mirrors the useDineModePreference persistence pattern.
 */
export const useAdminSidebarPreference = () => {
  const [collapsed, setCollapsed] = useState(true);
  const [isLoaded, setIsLoaded] = useState(false);

  // Load from localStorage on mount
  useEffect(() => {
    const saved = localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
    // Default to collapsed when there is no saved preference yet.
    setCollapsed(saved === null ? true : saved === 'true');
    setIsLoaded(true);
  }, []);

  const setCollapsedState = (next: boolean) => {
    setCollapsed(next);
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
  };

  const toggleCollapsed = () => setCollapsedState(!collapsed);

  return {
    collapsed,
    toggleCollapsed,
    setCollapsed: setCollapsedState,
    isLoaded,
  };
};
