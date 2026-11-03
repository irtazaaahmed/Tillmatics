'use client';

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Bell, Bike, PackageCheck, HandPlatter } from 'lucide-react';
import {
  usePosOrders,
  usePosNotificationsState,
  markOrderComplete,
  completionLabelFor,
  invoiceLabelWithTable,
  orderTypeIconSrc,
  orderOvertimeMs,
  orderOvertimeMinutes,
  useBusinessSettings,
  type PosOrder,
} from '@/lib/pos-store';
import { isOverTime, LIVE_WINDOW_MS } from '@/components/operations/live-orders';

/** The alert kind raised when the KDS finishes a ticket before it goes over time. */
const KDS_READY_TYPE = 'kds-ready';

/**
 * One bell-drawer alert for a ticket. Both kinds carry the same `overdue` payload,
 * because that is what makes the drawer render the Mark Served / Delivered / Picked Up
 * button — a Ready ticket needs exactly the same action as an over-time one.
 *
 * Module-level on purpose: a closure here would be a new function every render and
 * would re-arm the 5-second detection loop each time.
 */
function alertFor(o: PosOrder, kind: 'overdue' | typeof KDS_READY_TYPE) {
  const typeLabel =
    o.orderType === 'dine-in'
      ? 'Dine-in'
      : o.orderType === 'delivery'
        ? 'Delivery'
        : 'Takeaway';
  const mins = orderOvertimeMinutes(o.orderType);
  const ready = kind === KDS_READY_TYPE;
  return {
    id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type: kind,
    title: ready
      ? `${typeLabel} Order · Ready in Kitchen`
      : `${typeLabel} Order · Over ${mins} Min`,
    message: ready
      ? `Order #${o.orderNumber} (${typeLabel}) is READY. Mark it ${completionLabelFor(
          o.orderType,
        )} to clear it from the queue.`
      : `Order #${o.orderNumber} (${typeLabel}) is OVER ${mins} minutes. Mark it ${completionLabelFor(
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
}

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
 * over-time SLA (owner-set in Settings ▸ Order buzzer; 20/20/30 min by default —
 * see orderOvertimeMinutes) that are still unresolved, raises a drawer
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
  // Reactive so the master switch in Settings ▸ Order buzzer takes effect on the
  // screen that is already open, not after a reload.
  const { buzzerEnabled } = useBusinessSettings();

  // Keys (`orderNumber-createdAt`) already alerted this session so one order
  // never buzzes twice on first detection.
  const overdueAlertedKeysRef = useRef<Set<string>>(new Set());
  // Which tickets have already been announced as Ready, and whether this screen has
  // taken its first look at the board. Declared here because the detection loop below
  // reads them — `const` is in its temporal dead zone until its line runs.
  const readyAnnouncedRef = useRef<Set<string>>(new Set());
  const readyPrimedRef = useRef(false);
  // When the last single-shot Ready tone was started. The repeating-tone cleanup below
  // stops the buzzer whenever no breach is pending, and without this it would cut the
  // Ready announcement off in the same tick that raised it.
  const readyToneUntilRef = useRef(0);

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
      // Master off: retire whatever over-time alerts are already up — which also
      // stops the re-arming tone — and raise nothing new. The minutes in
      // Settings are untouched, so switching it back on resumes from them.
      if (!buzzerEnabled) {
        overdueAlertedKeysRef.current.clear();
        readyAnnouncedRef.current.clear();
        readyPrimedRef.current = false;
        readyToneUntilRef.current = 0;
        setNotifications((prev) => {
          const cleaned = prev.filter((n) => !n.overdue);
          return cleaned.length === prev.length ? prev : cleaned;
        });
        stopBuzzer();
        return;
      }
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
      // A ticket the KDS has finished is the other thing the cashier must SEE, not only
      // hear: food is sitting on the pass. It supersedes that ticket's over-time alert,
      // which is moot once it is Ready.
      const readyOrders = orders.filter(
        (o) => o.kitchenStatus === 'ready' && !o.completedAt && o.createdAt >= now - LIVE_WINDOW_MS,
      );
      const readyKeys = new Set(readyOrders.map((o) => `${o.orderNumber}-${o.createdAt}`));

      setNotifications((prev) => {
        let next = prev;
        // Auto-clear: an over-time alert dies when its ticket stops being overdue or
        // finally reaches Ready; a Ready alert dies once the ticket leaves the pass.
        const stillOverdue = new Set(overdueOrders.map((o) => `${o.orderNumber}-${o.createdAt}`));
        const cleaned = next.filter((n) => {
          if (!n.overdue) return true;
          const k = `${n.overdue.orderNumber}-${n.overdue.createdAt}`;
          return n.type === KDS_READY_TYPE
            ? readyKeys.has(k)
            : stillOverdue.has(k) && !readyKeys.has(k);
        });
        if (cleaned.length !== next.length) next = cleaned;
        // One alert per ticket, whichever kind it is.
        const alreadyAlerted = (o: PosOrder) =>
          next.some(
            (n) =>
              n.overdue &&
              n.overdue.orderNumber === o.orderNumber &&
              n.overdue.createdAt === o.createdAt,
          );
        const added = [
          ...fresh.filter((o) => !alreadyAlerted(o)).map((o) => alertFor(o, 'overdue')),
          ...readyOrders.filter((o) => !alreadyAlerted(o)).map((o) => alertFor(o, KDS_READY_TYPE)),
        ];
        return added.length > 0 ? [...added, ...next] : next;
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

      // Sound once per ticket as it LANDS in Ready. The first pass only records what is
      // already on the pass, so opening this screen never buzzes for an old ticket; a key
      // is dropped when the ticket leaves Ready, so a re-cook announces again.
      const firstReadyPass = !readyPrimedRef.current;
      readyPrimedRef.current = true;
      const freshReady = readyOrders.filter(
        (o) => !readyAnnouncedRef.current.has(`${o.orderNumber}-${o.createdAt}`),
      );
      for (const o of readyOrders) readyAnnouncedRef.current.add(`${o.orderNumber}-${o.createdAt}`);
      for (const key of readyAnnouncedRef.current) {
        if (!readyKeys.has(key)) readyAnnouncedRef.current.delete(key);
      }
      if (freshReady.length > 0 && !firstReadyPass) {
        readyToneUntilRef.current = Date.now() + BUZZER_DURATION_S * 1000;
        playBuzzer();
      }
    };
    checkOverdue();
    const interval = setInterval(checkOverdue, 5000);
    return () => clearInterval(interval);
  }, [orders, setNotifications, playBuzzer, stopBuzzer, buzzerEnabled]);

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
    // Only a genuine over-time breach re-arms. A Ready ticket announces once — food on
    // the pass is not an alarm, and a repeating tone for it would ring until somebody
    // cleared the ticket.
    const breaches = activeOverdueNotifications.filter((n) => n.type !== KDS_READY_TYPE).length;
    if (breaches === 0) {
      // Marked Served / Delivered / Picked Up (or dismissed) — cut the tone now
      // instead of letting the current 7s window ring out. But never on top of a Ready
      // announcement that has not finished playing: it is a one-shot with no re-arm
      // behind it, and stopping here is what silenced it.
      if (Date.now() >= readyToneUntilRef.current) stopBuzzer();
      return;
    }
    const id = setInterval(() => playBuzzer(), (BUZZER_DURATION_S + BUZZER_SILENCE_S) * 1000);
    return () => clearInterval(id);
  }, [activeOverdueNotifications, playBuzzer, stopBuzzer]);

  // Cashier screen shows these alerts inside the bell drawer already, so the
  // floating popup is suppressed there while the loop/buzzer above keep running.
  if (!showPopup) return null;
  if (activeOverdueNotifications.length === 0) return null;

  return (
    <div className="fixed top-4 right-4 z-[9999] flex w-[320px] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {activeOverdueNotifications.map((notif) => {
        const TypeIcon = overdueActionIcon(notif.overdue!.orderType);
        const typeIconSrc = orderTypeIconSrc(notif.overdue!.orderType);
        // Ready is an announcement, not a breach — red would read as over-time.
        const breach = notif.type !== KDS_READY_TYPE;
        return (
          <div
            key={notif.id}
            role="alert"
            className={`animate-in slide-in-from-right-4 fade-in overflow-hidden rounded-xl border bg-white shadow-2xl ring-1 ${
              breach ? 'border-red-300 ring-red-200' : 'border-emerald-300 ring-emerald-200'
            }`}
          >
            <div className={`flex items-center gap-2 px-3 py-2 text-white ${breach ? 'bg-red-600' : 'bg-emerald-600'}`}>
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
