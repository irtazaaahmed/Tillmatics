'use client';

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Bell, Bike, PackageCheck, HandPlatter } from 'lucide-react';
import {
  usePosOrders,
  usePosNotificationsState,
  markOrderComplete,
  completionLabelFor,
  invoiceLabelWithTable,
  orderOvertimeMs,
  orderOvertimeMinutes,
} from '@/lib/pos-store';
import { isOverTime, LIVE_WINDOW_MS } from '@/components/operations/live-orders';

/**
 * OVER-TIME ALERT WATCHER (global, always-mounted)
 * ------------------------------------------------------------------
 * The over-time alert + buzzer + on-screen popup used to live INSIDE the
 * cashier screen, so it only ever ran while the till was open. On the admin
 * side (Live Orders / Notifications) the cashier component is not mounted, so
 * no order was ever detected as over time, no buzzer sounded, and no popup
 * appeared. This component hoists that whole concern to the app root so it
 * runs on EVERY screen — cashier and admin — from a single place.
 *
 * It scans the shared order queue every 5s for tickets past their per-type
 * over-time SLA (dine-in & takeaway 20 min, delivery 30 min — see
 * ORDER_OVERTIME_MINUTES_BY_TYPE) that are still unresolved, raises a drawer
 * notification for each, sounds a 7-second buzzer (re-armed every 12s until
 * acknowledged), and shows a red popup carrying the type-matched action
 * (Served / Delivered / Picked Up) that clears the order from the queue.
 *
 * `showPopup` controls ONLY the floating red popup. Pass `showPopup={false}`
 * on the cashier screen, where the same over-time alerts are already rendered
 * inside the bell notification drawer, so we don't double up. The detection
 * loop, shared-store updates and buzzer keep running regardless, so the drawer
 * stays fed and the buzzer still sounds.
 */
export default function OverdueAlertWatcher({ showPopup = true }: { showPopup?: boolean } = {}) {
  const orders = usePosOrders();
  const [notifications, setNotifications] = usePosNotificationsState();

  // Keys (`orderNumber-createdAt`) already alerted this session so one order
  // never buzzes twice on first detection.
  const overdueAlertedKeysRef = useRef<Set<string>>(new Set());

  // ---- Buzzer (real "correct answer" tone asset) --------------------------
  // Cycle is unchanged: sound for BUZZER_DURATION_S (7s), go silent for
  // BUZZER_SILENCE_S (12s), then repeat — until the order is marked Served /
  // Delivered / Picked Up.
  //
  // Previously this looped a single shared <audio> element driven by
  // play()/pause() timers. That is racy: overlapping playBuzzer() calls (the
  // detection loop AND the 19s re-arm interval), a play() promise being
  // interrupted by pause(), and currentTime resets on an element mid-play all
  // make playback intermittently fail — the "sometimes rings, sometimes not"
  // bug. We now use the Web Audio API: the WAV is decoded once into a buffer,
  // and each buzz spins up a fresh fire-and-forget BufferSource. Buffer sources
  // are single-use and never contend over shared element state, so every cycle
  // fires reliably.
  const BUZZER_DURATION_S = 7;
  const BUZZER_SILENCE_S = 12;
  const BUZZER_SRC = '/sounds/correct-answer-tone.wav';
  const audioCtxRef = useRef<AudioContext | null>(null);
  const bufferRef = useRef<AudioBuffer | null>(null);
  const bufferLoadingRef = useRef<Promise<AudioBuffer | null> | null>(null);
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const buzzerStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const getContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    if (!audioCtxRef.current) {
      const Ctor =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      audioCtxRef.current = new Ctor();
    }
    return audioCtxRef.current;
  }, []);

  // Fetch + decode the WAV once; cache the decoded buffer (and the in-flight
  // promise so concurrent callers share a single fetch).
  const loadBuffer = useCallback(
    (ctx: AudioContext): Promise<AudioBuffer | null> => {
      if (bufferRef.current) return Promise.resolve(bufferRef.current);
      if (bufferLoadingRef.current) return bufferLoadingRef.current;
      const promise = fetch(BUZZER_SRC)
        .then((r) => r.arrayBuffer())
        .then((data) => ctx.decodeAudioData(data))
        .then((decoded) => {
          bufferRef.current = decoded;
          return decoded;
        })
        .catch(() => null);
      bufferLoadingRef.current = promise;
      return promise;
    },
    [],
  );

  const stopBuzzer = useCallback(() => {
    if (buzzerStopTimerRef.current) {
      clearTimeout(buzzerStopTimerRef.current);
      buzzerStopTimerRef.current = null;
    }
    const src = currentSourceRef.current;
    currentSourceRef.current = null;
    if (!src) return;
    try {
      src.onended = null;
      src.stop();
      src.disconnect();
    } catch {
      // already stopped — ignore.
    }
  }, []);

  const startSource = useCallback(
    (ctx: AudioContext, buffer: AudioBuffer) => {
      // Tear down any source still playing so cycles never overlap.
      stopBuzzer();
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true; // repeat the short sample across the 7s window
      const gain = ctx.createGain();
      gain.gain.value = 0.9;
      src.connect(gain).connect(ctx.destination);
      src.start();
      currentSourceRef.current = src;
      // Stop after the 7-second sound window, leaving the 12s of silence.
      buzzerStopTimerRef.current = setTimeout(() => {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // ignore
        }
        if (currentSourceRef.current === src) currentSourceRef.current = null;
      }, BUZZER_DURATION_S * 1000);
    },
    [stopBuzzer],
  );

  // Prime the context + decode the buffer on the first interaction so autoplay
  // policies don't block the first buzz. An AudioContext starts "suspended"
  // until resumed inside a user gesture; once resumed it stays unlocked for all
  // later timer-driven playback.
  useEffect(() => {
    const unlock = () => {
      const ctx = getContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      void loadBuffer(ctx);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [getContext, loadBuffer]);

  const playBuzzer = useCallback(() => {
    try {
      const ctx = getContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      if (bufferRef.current) {
        startSource(ctx, bufferRef.current);
      } else {
        // Not decoded yet — load then play once it's ready.
        void loadBuffer(ctx).then((buffer) => {
          if (buffer) startSource(ctx, buffer);
        });
      }
    } catch {
      // Audio is best-effort; never let blocked playback break the app.
    }
  }, [getContext, loadBuffer, startSource]);

  // Safety net: stop any in-flight playback when the watcher unmounts.
  useEffect(() => stopBuzzer, [stopBuzzer]);

  // Label + icon matched to the order type (shared helpers so the cashier, the
  // Live Orders board and this popup always agree on the verb/icon).
  const overdueActionLabel = completionLabelFor;
  const overdueActionIcon = (orderType: 'dine-in' | 'takeaway' | 'delivery') =>
    orderType === 'delivery' ? Bike : orderType === 'takeaway' ? PackageCheck : HandPlatter;

  // ---- Detection loop -----------------------------------------------------
  useEffect(() => {
    const ACTIVE_STAGES = ['new', 'kitchen', 'preparing', 'ready'];
    const checkOverdue = () => {
      const now = Date.now();
      const overdueOrders = orders.filter((o) => {
        if (!isOverTime(o, now)) return false;
        if (o.createdAt < now - LIVE_WINDOW_MS) return false;
        const stage = o.kitchenStatus ?? 'new';
        return ACTIVE_STAGES.includes(stage);
      });
      const fresh = overdueOrders.filter(
        (o) => !overdueAlertedKeysRef.current.has(`${o.orderNumber}-${o.createdAt}`),
      );
      setNotifications((prev) => {
        let next = prev;
        // Auto-clear overdue alerts whose order left the queue elsewhere.
        const stillActive = new Set(overdueOrders.map((o) => `${o.orderNumber}-${o.createdAt}`));
        const cleaned = next.filter(
          (n) => !n.overdue || stillActive.has(`${n.overdue.orderNumber}-${n.overdue.createdAt}`),
        );
        if (cleaned.length !== next.length) next = cleaned;
        // Raise a new alert for each freshly-overdue order (dedupe against the feed).
        const toAdd = fresh.filter(
          (o) =>
            !next.some(
              (n) =>
                n.overdue &&
                n.overdue.orderNumber === o.orderNumber &&
                n.overdue.createdAt === o.createdAt,
            ),
        );
        if (toAdd.length === 0) return next;
        const added = toAdd.map((o) => {
          const typeLabel =
            o.orderType === 'dine-in'
              ? 'Dine-in'
              : o.orderType === 'delivery'
                ? 'Delivery'
                : 'Takeaway';
          return {
            id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            type: 'overdue',
            title: `${typeLabel} Order · Over ${orderOvertimeMinutes(o.orderType)} Min`,
            message: `Order #${o.orderNumber} (${typeLabel}) is OVER ${orderOvertimeMinutes(
              o.orderType,
            )} minutes. Mark it ${overdueActionLabel(
              o.orderType,
            )} to clear it from the queue.`,
            timestamp: Date.now(),
            read: false,
            // Show the exact invoice number (e.g. "ORD-00049"), plus the selected
            // table (e.g. "Table 07") for dine-in orders only.
            invoiceLabel: invoiceLabelWithTable(
              `ORD-${String(o.orderNumber).padStart(5, '0')}`,
              o.orderType,
              o.tableNumber,
            ),
            overdue: {
              orderNumber: o.orderNumber,
              createdAt: o.createdAt,
              orderType: o.orderType,
              tokenNumber: o.tokenNumber,
              tableNumber: o.tableNumber,
            },
          };
        });
        return [...added, ...next];
      });
      // Purge stale keys for orders that are no longer overdue (e.g. reversed, cancelled, completed)
      const currentActiveKeys = new Set(overdueOrders.map((o) => `${o.orderNumber}-${o.createdAt}`));
      for (const key of overdueAlertedKeysRef.current) {
        if (!currentActiveKeys.has(key)) {
          overdueAlertedKeysRef.current.delete(key);
        }
      }
      if (fresh.length > 0) {
        fresh.forEach((o) => overdueAlertedKeysRef.current.add(`${o.orderNumber}-${o.createdAt}`));
        playBuzzer();
      }
    };
    checkOverdue();
    const interval = setInterval(checkOverdue, 5000);
    return () => clearInterval(interval);
  }, [orders, setNotifications, playBuzzer, overdueActionLabel]);

  // Resolve: mark the order complete in the shared store (drops it off the
  // queue) then remove the alert from the feed.
  const resolveOverdueOrder = useCallback(
    (
      notifId: string,
      overdue: { orderNumber: number; createdAt: number; orderType: 'dine-in' | 'takeaway' | 'delivery' },
    ) => {
      markOrderComplete(overdue.orderNumber, overdue.createdAt);
      setNotifications((prev) => prev.filter((n) => n.id !== notifId));
    },
    [setNotifications],
  );
  const dismiss = useCallback(
    (notifId: string) => setNotifications((prev) => prev.filter((n) => n.id !== notifId)),
    [setNotifications],
  );

  const activeOverdueNotifications = useMemo(
    () => notifications.filter((n) => n.overdue),
    [notifications],
  );

  // Re-arm the buzzer while any over-time alert is still unacknowledged.
  // Full cycle = 7s of sound + 12s of silence (19s), so it plays, rests, then
  // plays again — repeating until the order is Served / Delivered / Picked Up.
  useEffect(() => {
    if (activeOverdueNotifications.length === 0) {
      // Marked Served / Delivered / Picked Up (or dismissed) — cut the tone now
      // instead of letting the current 7s window ring out.
      stopBuzzer();
      return;
    }
    const id = setInterval(() => playBuzzer(), (BUZZER_DURATION_S + BUZZER_SILENCE_S) * 1000);
    return () => clearInterval(id);
  }, [activeOverdueNotifications.length, playBuzzer, stopBuzzer]);

  // Cashier screen shows these alerts inside the bell drawer already, so the
  // floating popup is suppressed there while the loop/buzzer above keep running.
  if (!showPopup) return null;
  if (activeOverdueNotifications.length === 0) return null;

  return (
    <div className="fixed top-4 right-4 z-[9999] flex w-[320px] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {activeOverdueNotifications.map((notif) => {
        const TypeIcon = overdueActionIcon(notif.overdue!.orderType);
        const typeIconSrc =
          notif.overdue!.orderType === 'delivery'
            ? '/icons/delivery.png'
            : notif.overdue!.orderType === 'takeaway'
              ? '/icons/takeaway.png'
              : '/icons/dine-in.png';
        return (
          <div
            key={notif.id}
            role="alert"
            className="animate-in slide-in-from-right-4 fade-in overflow-hidden rounded-xl border border-red-300 bg-white shadow-2xl ring-1 ring-red-200"
          >
            <div className="flex items-center gap-2 bg-red-600 px-3 py-2 text-white">
              <Bell className="h-4 w-4 animate-pulse" />
              <span className="text-[12px] font-bold tracking-wide">{notif.title}</span>
            </div>
            <div className="flex items-start gap-2.5 px-3 py-2.5">
              <img
                src={typeIconSrc}
                alt={notif.overdue!.orderType}
                className="h-9 w-9 flex-shrink-0 self-center mix-blend-multiply"
              />
              <div className="min-w-0 flex-1">
                {(() => {
                  // Same staleness guard as the cashier drawer: `invoiceLabel`
                  // was baked when the alert fired, so resolve the table from
                  // the live order first and only fall back to the frozen copy.
                  const base = (notif.invoiceLabel || `ORD-${String(notif.overdue!.orderNumber).padStart(5, '0')}`)
                    .split(' • ')[0];
                  const live = orders.find(
                    (o) =>
                      o.orderNumber === notif.overdue!.orderNumber &&
                      o.createdAt === notif.overdue!.createdAt,
                  );
                  const label = invoiceLabelWithTable(
                    base,
                    live?.orderType ?? notif.overdue!.orderType,
                    (typeof live?.tableNumber === 'string' ? live.tableNumber : undefined) ??
                      notif.overdue!.tableNumber,
                  );
                  return <p className="truncate text-[12px] font-bold text-slate-900">{label}</p>;
                })()}
                <p className="mt-0.5 text-[11px] leading-snug text-slate-600">{notif.message}</p>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    onClick={() => resolveOverdueOrder(notif.id, notif.overdue!)}
                    className="flex items-center gap-1 rounded-md bg-green-600 px-2.5 py-1.5 text-[11px] font-bold text-white transition-colors hover:bg-green-700"
                  >
                    <TypeIcon className="h-3.5 w-3.5" />
                    Mark {overdueActionLabel(notif.overdue!.orderType)}
                  </button>
                  <button
                    onClick={() => dismiss(notif.id)}
                    className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 transition-colors hover:bg-gray-100"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
