'use client';

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBrand } from '@/lib/brand-store';
import { ArrowUpRight, ChevronDown, ChevronRight, LogOut, Menu, PanelLeftClose, MonitorPlay } from 'lucide-react';

/**
 * A single navigation entry. May be a leaf (has an `id` that maps to a route)
 * or a group (has `children`, which makes it an accordion / flyout).
 */
export interface AdminNavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Unread/alert count — shown as a small red dot (count kept for aria). */
  badge?: number;
  /** Small red dot indicator (e.g. low-stock / unread). */
  dot?: boolean;
  /** Child items — presence turns this entry into an expandable group. */
  children?: AdminNavItem[];
  /** Optional flyout section header for this child (e.g. a Reports group).
   *  Rendered when it differs from the previous child's — other groups omit it. */
  subgroup?: string;
}

interface AdminSidebarProps {
  /** Primary nav items, rendered top to bottom. Groups have `children`. */
  items: AdminNavItem[];
  /** Footer items rendered below a divider (e.g. Settings, Help). */
  footerItems?: AdminNavItem[];
  /** Currently active item id (may be a child id). */
  activeId: string;
  /** Called when any leaf item is selected. */
  onNavigate: (id: string) => void;
  /** Collapsed = icon-only rail; expanded = icon + label. */
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** Set of currently expanded group ids. */
  expandedGroups: string[];
  onToggleGroup: (id: string) => void;
  onLogout: () => void;
  /** Launch the cashier / POS screen directly. */
  onLaunchPOS?: () => void;
  /** Brand block. */
  brandName?: string;
  brandTagline?: string;
  logoSrc?: string;
}

/** Detect the OS reduce-motion setting so animations become instant. */
function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const handler = () => setReduced(mq.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return reduced;
}

/** True if the group contains the active child id. */
function groupContainsActive(group: AdminNavItem, activeId: string): boolean {
  return !!group.children?.some((c) => c.id === activeId || groupContainsActive(c, activeId));
}

function BadgeIndicator({ item, className = '' }: { item: AdminNavItem; className?: string }) {
  if ((item.badge && item.badge > 0) || item.dot) {
    return (
      <span
        className={`h-2 w-2 shrink-0 rounded-full bg-red-500 ${className}`}
        aria-label={item.badge ? `${item.badge} notifications` : 'Has updates'}
      />
    );
  }
  return null;
}

export default function AdminSidebar({
  items,
  footerItems = [],
  activeId,
  onNavigate,
  collapsed,
  onToggleCollapse,
  expandedGroups,
  onToggleGroup,
  onLogout,
  onLaunchPOS,
  brandName = 'Admin Panel',
  brandTagline = 'Admin Panel',
  logoSrc = 'https://hebbkx1anhila5yf.public.blob.vercel-storage.com/bro%20food-Z54jrvSE0fhornpxQzk0i44T0f7s9a.png',
}: AdminSidebarProps) {
  const brand = useBrand();
  const reducedMotion = usePrefersReducedMotion();
  const [flyoutFor, setFlyoutFor] = useState<string | null>(null);
  const [expandedChild, setExpandedChild] = useState<string | null>(null);
  // `anchor` is the trigger's viewport rect; `flyoutPos` is the final,
  // viewport-clamped position applied to the fixed popover.
  const [anchor, setAnchor] = useState<{ top: number; bottom: number; right: number }>({
    top: 0,
    bottom: 0,
    right: 0,
  });
  const [flyoutPos, setFlyoutPos] = useState<{ top: number; left: number; maxHeight?: number }>({ top: 0, left: 0 });
  const flyoutRef = useRef<HTMLDivElement | null>(null);
  const flyoutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pinnedFlyout = useRef<string | null>(null);

  const closeFlyout = useCallback(() => {
    if (flyoutTimer.current) clearTimeout(flyoutTimer.current);
    pinnedFlyout.current = null;
    setFlyoutFor(null);
    setExpandedChild(null);
  }, []);

  useEffect(() => {
    if (!flyoutFor) return;
    const onOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (flyoutRef.current?.contains(target) || (target instanceof Element && target.closest('[data-sidebar-flyout-trigger]'))) return;
      closeFlyout();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeFlyout();
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [flyoutFor, closeFlyout]);

  useEffect(() => () => {
    if (flyoutTimer.current) clearTimeout(flyoutTimer.current);
  }, []);

  // Only the aside's width animates on collapse; contents stay mounted and fade so
  // nothing pops — labels dissolve while the edge sweeps over them. The curve
  // attacks hard and settles smoothly, which reads faster than its clock time.
  const widthTransition = reducedMotion ? '' : 'transition-[width] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)]';
  const labelTransition = reducedMotion ? '' : 'transition-opacity duration-[160ms]';
  const itemTransition = reducedMotion ? '' : 'transition-[color,background-color,padding] duration-150 motion-reduce:transition-none';
  const iconTransition = reducedMotion ? '' : 'transition-[left,transform,width,height] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)]';
  const chevronTransition = reducedMotion ? '' : 'transition-transform duration-150';

  // Anchor the fixed-position flyout to the trigger element's viewport rect.
  // Fixed positioning is required because the scrollable <nav> clips overflow-x.
  const openFlyout = (id: string, trigger?: HTMLElement | null) => {
    if (pinnedFlyout.current && pinnedFlyout.current !== id) return;
    if (flyoutTimer.current) clearTimeout(flyoutTimer.current);
    if (id !== flyoutFor) setExpandedChild(null);
    if (trigger) {
      const rect = trigger.getBoundingClientRect();
      setAnchor({ top: rect.top, bottom: rect.bottom, right: rect.right });
      setFlyoutPos({ top: rect.top, left: rect.right + 8 });
    }
    setFlyoutFor(id);
  };

  // After the flyout renders, measure it and clamp it inside the viewport so a
  // group near the bottom of the sidebar isn't shown "half cut". If the flyout
  // is taller than the viewport, pin it near the top and let it scroll.
  useLayoutEffect(() => {
    if (!flyoutFor) return;
    const el = flyoutRef.current;
    if (!el) return;
    const margin = 8;
    const viewportH = window.innerHeight;
    const height = Math.max(el.offsetHeight, el.scrollHeight + 2);
    let maxHeight: number | undefined;
    let top: number;
    if (height + margin * 2 > viewportH) {
      // Taller than the viewport: pin near the top and let it scroll.
      top = margin;
      maxHeight = viewportH - margin * 2;
    } else if (anchor.top + height + margin <= viewportH) {
      // Fits below: grow downward from the trigger's top edge.
      top = anchor.top;
    } else if (anchor.bottom - height >= margin) {
      // Doesn't fit below but fits above: anchor the flyout's bottom to the
      // trigger's bottom and grow upward.
      top = anchor.bottom - height;
    } else {
      // Fits neither way cleanly: clamp against the bottom of the viewport.
      top = viewportH - height - margin;
    }
    if (top < margin) top = margin;
    setFlyoutPos({ top, left: anchor.right + 8, maxHeight });
  }, [flyoutFor, anchor, expandedChild]);
  const closeFlyoutDelayed = () => {
    if (pinnedFlyout.current) return;
    if (flyoutTimer.current) clearTimeout(flyoutTimer.current);
    flyoutTimer.current = setTimeout(() => {
      if (!pinnedFlyout.current) closeFlyout();
    }, 120);
  };

  const baseItemClasses = `flex w-full items-center gap-3 rounded-[10px] text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${
    collapsed ? 'px-0 py-2.5' : 'px-3 py-2.5'
  } relative ${itemTransition}`;

  // Renders a leaf button (top level or child).
  const renderLeaf = (item: AdminNavItem, opts: { child?: boolean } = {}) => {
    const Icon = item.icon;
    const isActive = item.id === activeId;
    const topCollapsed = collapsed && !opts.child;
    return (
      <li key={item.id}>
        <button
          onClick={() => onNavigate(item.id)}
          aria-current={isActive ? 'page' : undefined}
          aria-label={topCollapsed ? item.label : undefined}
          title={topCollapsed ? item.label : undefined}
          className={`${baseItemClasses} relative ${opts.child ? 'py-2 text-sm' : ''} ${
            isActive
              ? 'bg-white/[0.13] text-white font-semibold'
              : 'text-neutral-300 hover:bg-white/[0.07] hover:text-white'
          } ${topCollapsed ? 'justify-center px-0' : ''}`}
        >
          {isActive && !collapsed && (
            <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-white" aria-hidden="true" />
          )}
          {/* Absolute-centered when collapsed so the icon glides with the animating
              width instead of jumping to its resting spot. */}
          <Icon className={`${iconTransition} flex-shrink-0 ${isActive ? 'text-white' : ''} ${topCollapsed ? 'absolute left-1/2 h-[18px] w-[18px] -translate-x-1/2' : 'absolute left-3 size-[18px] stroke-[1.75] translate-x-0'}`} />
          <span className={`flex-1 overflow-hidden whitespace-nowrap pl-8 text-left ${labelTransition} ${topCollapsed ? 'opacity-0' : 'opacity-100'}`}>{item.label}</span>
          {(!collapsed || opts.child) && <BadgeIndicator item={item} />}
          {topCollapsed && (
            <BadgeIndicator item={item} className="absolute right-1.5 top-1.5" />
          )}
          {topCollapsed && isActive && (
            <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-white" aria-hidden="true" />
          )}
        </button>
      </li>
    );
  };

  // Renders an expandable group (accordion when expanded, flyout when collapsed).
  const renderGroup = (group: AdminNavItem) => {
    const Icon = group.icon;
    const hasActiveChild = groupContainsActive(group, activeId);
    const showFlyout = flyoutFor === group.id;

    return (
      <li
        key={group.id}
        className="relative"
        onMouseEnter={(e) => openFlyout(group.id, e.currentTarget.querySelector('button'))}
        onMouseLeave={closeFlyoutDelayed}
      >
        <button
          data-sidebar-flyout-trigger={group.id}
          onClick={(e) => {
            if (pinnedFlyout.current === group.id) {
              closeFlyout();
            } else {
              pinnedFlyout.current = group.id;
              openFlyout(group.id, e.currentTarget);
            }
          }}
          aria-expanded={showFlyout}
          aria-label={collapsed ? group.label : undefined}
          className={`${baseItemClasses} ${
            hasActiveChild
              ? 'bg-white/[0.13] text-white font-semibold'
              : 'text-neutral-300 hover:bg-white/[0.07] hover:text-white'
          } ${collapsed ? 'relative justify-center px-0' : ''}`}
        >
          {hasActiveChild && (
            <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-white" aria-hidden="true" />
          )}
          <Icon className={`${iconTransition} flex-shrink-0 ${collapsed ? 'absolute left-1/2 h-[18px] w-[18px] -translate-x-1/2' : 'absolute left-3 size-[18px] stroke-[1.75] translate-x-0'}`} />
          <span className={`flex-1 overflow-hidden whitespace-nowrap pl-8 text-left ${labelTransition} ${collapsed ? 'opacity-0' : 'opacity-100'}`}>{group.label}</span>
          {!collapsed && <BadgeIndicator item={group} />}
          {!collapsed && (
            <ChevronRight
              className={`size-3.5 flex-shrink-0 text-white/45 ${chevronTransition} ${showFlyout ? 'rotate-90' : ''}`}
            />
          )}
          {collapsed && <BadgeIndicator item={group} className="absolute right-1.5 top-1.5" />}
        </button>

        {/* Flyout popover (used in both collapsed and expanded states) */}
        {showFlyout && (
          <div
            ref={flyoutRef}
            style={{ top: flyoutPos.top, left: flyoutPos.left, maxHeight: flyoutPos.maxHeight }}
            className={`scrollbar-hide fixed z-50 ${group.id === 'reports' ? 'w-80 max-w-[calc(100vw-6rem)]' : 'w-60'} overflow-y-auto rounded-xl border border-white/15 bg-[#171719] py-2 text-white`}
            onMouseEnter={() => openFlyout(group.id)}
            onMouseLeave={closeFlyoutDelayed}
          >
            <p className="flex items-center gap-2 mx-2 mb-1 border-b border-white/10 px-2 py-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/65">
              {group.label}
              <BadgeIndicator item={group} />
            </p>
            <ul className="flex flex-col gap-0.5 px-2">
              {group.children?.map((child, idx) => {
                const childActive = child.id === activeId || groupContainsActive(child, activeId);
                const childOpen = expandedChild === child.id;
                const ChildIcon = child.icon;
                const showSubgroup = !!child.subgroup && child.subgroup !== group.children?.[idx - 1]?.subgroup;
                return (
                  <Fragment key={child.id}>
                    {showSubgroup ? (
                      <li aria-hidden="true" className="px-2.5 pb-1 pt-2.5 text-[10px] font-bold uppercase tracking-wider text-white/60 first:pt-1">
                        {child.subgroup}
                      </li>
                    ) : null}
                    <li
                      onMouseEnter={() => {
                        if (child.children?.length && !expandedChild) {
                          pinnedFlyout.current = group.id;
                          setExpandedChild(child.id);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape' && childOpen) {
                          event.stopPropagation();
                          setExpandedChild(null);
                          event.currentTarget.querySelector('button')?.focus();
                        }
                      }}
                    >
                    <button
                      aria-expanded={child.children?.length ? childOpen : undefined}
                      aria-controls={child.children?.length ? `nav-dropdown-${child.id}` : undefined}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowDown' && child.children?.length) {
                          event.preventDefault();
                          setExpandedChild(child.id);
                        }
                      }}
                      onClick={() => {
                        if (child.children?.length) {
                          const wasPinned = pinnedFlyout.current === group.id;
                          pinnedFlyout.current = group.id;
                          setExpandedChild(childOpen && wasPinned ? null : child.id);
                          return;
                        }
                        onNavigate(child.id);
                        closeFlyout();
                      }}
                      aria-current={childActive ? 'page' : undefined}
                      className={`relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70 ${
                        childActive
                          ? 'bg-white/[0.13] text-white font-semibold'
                          : 'text-neutral-300 hover:bg-white/[0.07] hover:text-white'
                      }`}
                    >
                      {childActive && (
                        <span className="absolute left-0 top-1/2 h-4 w-1 -translate-y-1/2 rounded-r-full bg-white" aria-hidden="true" />
                      )}
                      <ChildIcon className="h-4 w-4 flex-shrink-0" />
                      <span className="flex-1 text-left">{child.label}</span>
                      <BadgeIndicator item={child} />
                      {child.children?.length ? <>
                        <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform motion-reduce:transition-none ${childOpen ? 'rotate-180' : ''}`} />
                      </> : null}
                    </button>
                    {child.children?.length && childOpen ? (
                      <ul id={`nav-dropdown-${child.id}`} className="ml-4 mt-1 space-y-0.5 border-l border-white/15 pl-2 pb-1">
                        {child.children.map((report) => (
                          <li key={report.id}>
                            <button
                              type="button"
                              aria-current={report.id === activeId ? 'page' : undefined}
                              onClick={() => {
                                onNavigate(report.id);
                                closeFlyout();
                              }}
                              className={`w-full rounded-lg px-2.5 py-2 text-left text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${report.id === activeId ? 'bg-white/[0.13] text-white' : 'text-neutral-300 hover:bg-white/[0.07] hover:text-white'}`}
                            >
                              {report.label}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    </li>
                  </Fragment>
                );
              })}
            </ul>
          </div>
        )}
      </li>
    );
  };

  return (
    <aside
        style={{ fontFamily: 'Poppins, sans-serif' }}
        className={`m-4 flex ${collapsed ? 'w-16' : 'w-64'} flex-shrink-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#101012] text-white ${widthTransition}`}
    >
      <div className="relative flex h-[76px] shrink-0 items-center px-4">
        {!collapsed && (
          <div className="flex min-w-0 items-center gap-3 pr-10">
            <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-white text-base font-bold uppercase text-black">
              {(brand.name.trim() || brandName).slice(0, 1)}
            </span>
            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-semibold tracking-tight">{brandName}</p>
              <p title={brand.name} className="mt-1 truncate text-[11px] text-neutral-400">{brand.name}</p>
            </div>
          </div>
        )}
        <button
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
          className="absolute right-4 top-1/2 -translate-y-1/2 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-white/70 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/70"
        >
          {collapsed ? (
            <Menu className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
      </div>

      <div className="mx-4 border-t border-white/[0.06]" />

      {/* Primary navigation */}
      <nav aria-label="Admin navigation" className={`motion-reduce:transition-none transition-[padding] duration-[240ms] scrollbar-hide min-h-0 flex-1 overflow-y-auto overflow-x-visible py-3 ${collapsed ? 'px-2' : 'px-3'}`}>
        <ul className="flex flex-col gap-0.5">
          {items.map((item) => (item.children ? renderGroup(item) : renderLeaf(item)))}
        </ul>

      </nav>
      <div className={`shrink-0 border-t border-white/10 pt-3 ${collapsed ? 'px-2' : 'px-3'}`}>
        {onLaunchPOS && (
          <button
            onClick={onLaunchPOS}
            aria-label="Launch POS"
            className={`relative flex w-full items-center gap-3 rounded-lg bg-white px-3 py-2.5 text-[13px] font-semibold text-black outline-none transition-colors hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white/70 ${
              collapsed ? 'justify-center px-0' : ''
            }`}
          >
            <MonitorPlay className={`${iconTransition} flex-shrink-0 ${collapsed ? 'absolute left-1/2 h-[18px] w-[18px] -translate-x-1/2' : 'absolute left-3 size-[18px] stroke-[1.75] translate-x-0'}`} />
            <span className={`pl-8 overflow-hidden whitespace-nowrap ${labelTransition} ${collapsed ? 'opacity-0' : 'opacity-100'}`}>Launch POS</span>
            {!collapsed && <ArrowUpRight aria-hidden="true" className="ml-auto size-4" />}
          </button>
        )}
      </div>

      {/* Footer items */}
      {footerItems.length > 0 && (
        <div className="px-2 pb-1">
          <div className="mx-1 mb-2 border-t border-white/10" />
          <ul className="flex flex-col gap-0.5">
            {footerItems.map((item) => renderLeaf(item))}
          </ul>
        </div>
      )}


      {/* Logout */}
      <div className={`flex shrink-0 flex-col py-2 ${collapsed ? 'px-2' : 'px-3'}`}>
        <button
          onClick={onLogout}
          className={`${baseItemClasses} relative text-neutral-400 hover:bg-red-500/10 hover:text-red-300 ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          <LogOut className={`${iconTransition} flex-shrink-0 ${collapsed ? 'absolute left-1/2 h-[18px] w-[18px] -translate-x-1/2' : 'absolute left-3 size-[18px] stroke-[1.75] translate-x-0'}`} />
          <span className={`pl-8 overflow-hidden whitespace-nowrap ${labelTransition} ${collapsed ? 'opacity-0' : 'opacity-100'}`}>Log Out</span>
        </button>
      </div>
    </aside>
  );
}
