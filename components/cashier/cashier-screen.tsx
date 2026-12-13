'use client';

import ThemeToggle from '@/components/admin/theme-toggle';
import { checkOrderAllergens } from '@/lib/allergen-check';
import { useCustomers } from '@/lib/crm-store';
import { useThemeChoice } from '@/hooks/useThemeChoice';
import { useCustomerDisplay } from '@/components/cashier/use-customer-display';
import { additionalDisplayCharges } from '@/lib/customer-display';

import React, { useState, useRef, useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
 import { ShoppingCart, Copy, Clock, MoreVertical, RefreshCw, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Search, Phone, MapPin, ShoppingBag, Eye, Bike, PackageCheck, HandPlatter, BellRing, CalendarDays, Wallet, ArrowDownToLine, ArrowUpFromLine, Receipt, Lock, TrendingUp, AlertTriangle, History, Check, MessageCircle } from 'lucide-react';
import { Toaster, sileo } from 'sileo';
import 'sileo/styles.css';
import Image from 'next/image';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { reverseOrder, refundOrder, canReverseOrder, canRefundOrder, previewRefundableAmount, previewReversibleAmount } from '@/services/orderActions';
import { addReservation, closeReservationsOnBill, deleteReservation, findTableConflict, holdIsLive, isHoldClosed, SEAT_EVENT, seatAndHandOff, setReservationStatus, tablesBookedInWindow, takePendingSeat, updateReservation, validateReservation, todayKey, useReservations, type Reservation } from '@/lib/reservation-store';
import { reverseSaleDeduction, recordRefundWastage, previewSaleDeduction, applySaleDeduction, reconcileOrphanDeductions, useInventoryState, type SaleOrder } from '@/lib/inventory-store';
import {
  findCustomerByPhone,
  searchCustomers,
  recordCustomerOrder,
  reverseCustomerOrder,
  normalizePhone,
  DEFAULT_CREDIT_LIMIT,
  getCreditTransactions,
  addCreditTransaction,
  settleCustomerBill,
  upsertCustomer,
  type Customer as CrmCustomer,
} from '@/lib/crm-store';
import { ReceiptPaymentDisplay } from '@/components/cashier/ReceiptPaymentDisplay';
import { ReceiptTemplate } from '@/components/cashier/ReceiptTemplate';
import { ReceiptSlip } from '@/components/cashier/ReceiptSlip';
import { useBrand } from '@/lib/brand-store';
import { ReceiptUpdateService } from '@/services/receiptUpdateService';
import { validateOrderBeforePunch, formatValidationErrors } from '@/services/orderValidation';
import { UnifiedOrderState, DEFAULT_UNIFIED_ORDER_STATE, createResetOrderState, updateOrderState, readTillDraft, writeTillDraft } from '@/types/unifiedOrderState';
import { useDineModePreference } from '@/hooks/useDineModePreference';
import { useStaff, useCurrentUserId } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';
import { printScreenNode, detectAndStorePrinter, expandCategoryTokenItems } from '@/components/cashier/direct-printer';
import { routeTokensToPrinters } from '@/lib/print-routing';
import { hasImagePrint, hasRawPrint, printRawOnDesktop } from '@/lib/print-bridge';
import { recordReprint } from '@/lib/reprint-log-store';
import {
  buildOrderMessage,
  clickToChatLink,
  sendReceiptImageToCustomerWhatsApp,
  useWhatsAppOrders,
} from '@/lib/whatsapp-store';
import { invoiceLabel } from '@/lib/einvoice-store';
import { escPosTokenJob, listPairedDevices, writeToDevice } from '@/lib/serial-printers';
import { KDS_ITEM_DONE_KEY, itemDoneKey, parseItemDoneMap, type ItemDoneMap } from '@/lib/kds-item-done';
import NumpadModal from '@/components/cashier/numpad-modal';
import { getCurrency,
  getOrders,
  usePosOrdersState,
  usePosNotificationsState,
  markOrderComplete,
  cancelOrder,
  completionLabelFor,
  usePosHeldOrdersState,
  usePosTables,
  incrementDiscountUsage,
  pingTerminal,
  loginTerminal,
  logoutTerminal,
  usePosCategories,
  getActivePosCategories,
  DEFAULT_POS_TERMINAL_ID,
  businessDateOf,
  computeBusinessDate,
  nextOrderIdentity,
  invoiceNumberOf,
  invoiceLabelWithTable,
  formatTableLabel,
  upsertHeldDineInMirror,
  removeHeldDineInMirror,
  getBusinessSettings,
  orderTypeIconSrc,
  firstVisibleOrderType,
  tillButtonTypeEnabled,
  type PosDiscount,
  type PosOrder,
} from '@/lib/pos-store';
import { checkoutTotals } from '@/lib/tax-rollup';
import ManagerPinDialog from '@/components/operations/manager-pin-dialog';
import { getOpenShift, openBreakOf, useOpenShift } from '@/lib/shift-store';
import { useGiftCards } from '@/lib/gift-card-store';
import { useDeliveryZones, matchZone } from '@/lib/delivery-zones-store';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { usePosCatalogProducts, activePosProducts } from '@/lib/pos-products';
import { getDealItems, dealChoiceSlots, buildDealLines, describeItem, usePosDeals, buildDealComponents, type DealComponent } from '@/lib/pos-deals';
import {
  selectStyle,
  owedOnOrder,
  quickTenderAmounts,
  type OrderItem,
  type Variant,
  type Product,
  type CashierScreenProps,
} from '@/components/cashier/cashier-types';
import { ReservationPanel, tablePickerOptions, tableHoldNote } from '@/components/cashier/ReservationPanel';
import { ProductCatalogPanel } from '@/components/cashier/ProductCatalogPanel';
import {
  AccessibilitySettingsModal,
  CashierShortcutsModal,
  VariantSelectionModal,
} from '@/components/cashier/CashierModals';


export default function CashierScreen({ onLogout, onBackToDashboard }: CashierScreenProps) {
  const [theme] = useThemeChoice();
  // Dine mode preference hook - persists across sessions
  const { orderType: savedOrderType, updatePreference, resetToDefault, isLoaded } = useDineModePreference();
  
  // Unified order state - consolidates ALL order-related fields
  // Restored from the draft key, because leaving the till for the dashboard
  // unmounts this screen and a fresh mount would otherwise start blank.
  const [tillDraft] = useState(() => readTillDraft());
  const [unifiedOrder, setUnifiedOrder] = useState<UnifiedOrderState>(
    tillDraft ?? DEFAULT_UNIFIED_ORDER_STATE,
  );

  // Write-through on every change, so the ticket survives the next unmount.
  useEffect(() => {
    writeTillDraft(unifiedOrder);
  }, [unifiedOrder]);
  
  // Helper to update unified order atomically
  const updateOrder = useCallback((updates: Partial<UnifiedOrderState>) => {
    setUnifiedOrder(current => ({
      ...current,
      ...updates,
    }));
  }, []);

  // Helper to completely reset order state
  // Empties the ticket but keeps its type: `orderType: null` unmounts the whole
  // Dine In / Takeaway / Delivery field block, so after Pay Now the operator got
  // a blank panel and an unlit type row instead of the same fields, cleared.
  const resetOrder = useCallback(() => {
    setUnifiedOrder((current) => ({
      ...createResetOrderState(),
      orderType: current.orderType,
    }));
  }, []);

  // Initialize dine mode preference when hook is loaded
  // Skipped when a restored draft already carries a type — the preference is the
  // last thing clicked, and the ticket on screen outranks it.
  useEffect(() => {
    if (isLoaded && savedOrderType && !tillDraft?.orderType) {
      updateOrder({ orderType: savedOrderType as 'dine-in' | 'takeaway' | 'delivery' });
    }
  }, [isLoaded, savedOrderType, updateOrder, tillDraft]);

  // Logged-in operator, resolved from the real staff directory. Everything the
  // till attributes to a cashier (sale deductions, cash-drawer movements,
  // reversals, refunds) uses this real identity instead of a hardcoded name.
  const staffMembers = useStaff();
  const currentUserId = useCurrentUserId();
  const operatorName = useMemo(() => {
    const me = staffMembers.find((s) => s.id === currentUserId);
    return me ? fullName(me) : 'Cashier';
  }, [staffMembers, currentUserId]);
  // Kept fresh so the mount-only terminal effect can read the current operator
  // without re-binding the terminal every time the name resolves.
  const operatorRef = useRef(operatorName);
  operatorRef.current = operatorName;

  // Terminal presence: this running cashier instance binds a session to its
  // terminal on mount (login → sets currentCashierId + status "In Use") and
  // sends a heartbeat/ping on an interval so the Terminals admin screen reads it
  // as live. Logout (unmount) clears the session. The Terminals screen only
  // *reads* this shared state — the till owns it here.
  useEffect(() => {
    const operator = operatorRef.current;
    loginTerminal(DEFAULT_POS_TERMINAL_ID, operator);
    const id = setInterval(() => pingTerminal(DEFAULT_POS_TERMINAL_ID), 30_000);
    return () => {
      clearInterval(id);
      logoutTerminal(DEFAULT_POS_TERMINAL_ID);
    };
  }, []);

  // Clear lastCompletedOrder and reset payment method when first item is added to empty order (from any code path)
  useEffect(() => {
    if (unifiedOrder.orderItems.length > 0 && lastCompletedOrder) {
      setLastCompletedOrder(null);
      setPaymentMethod('cash');
      setCashReceived('');
      setSplitCash('');
      setSplitOnline('');
      setSplitCard('');
    }
  }, [unifiedOrder.orderItems.length]);
  
  // UI state - separate from order data
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [variantProduct, setVariantProduct] = useState<Product | null>(null);
  const [dealProduct, setDealProduct] = useState<Product | null>(null);
  const [dealFlavours, setDealFlavours] = useState<string[]>([]);
  const [menuDropdownOpen, setMenuDropdownOpen] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const activeShift = useOpenShift();
  // Wall clock for the top bar. Empty on the first paint so the server render and
  // the first client render agree; the effect fills it in.
  const [clockLabel, setClockLabel] = useState('');
  useEffect(() => {
    const tick = () =>
      setClockLabel(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    tick();
    const id = setInterval(tick, 15_000);
    return () => clearInterval(id);
  }, []);
  // Connectivity for the header OFFLINE pill — sales keep saving locally.
  const [isOnline, setIsOnline] = useState(true);
  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  // Kitchen per-item ready ticks (shared with KDS via storage).
  const [kdsDoneMap, setKdsDoneMap] = useState<ItemDoneMap>(() => {
    try {
      return parseItemDoneMap(window.localStorage.getItem(KDS_ITEM_DONE_KEY));
    } catch {
      return {};
    }
  });
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KDS_ITEM_DONE_KEY || e.key === null) {
        try {
          setKdsDoneMap(parseItemDoneMap(e.newValue ?? window.localStorage.getItem(KDS_ITEM_DONE_KEY)));
        } catch {
          setKdsDoneMap({});
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const [discountTab, setDiscountTab] = useState<'percentage' | 'fixed'>('percentage');
  const [giftCardLookupCode, setGiftCardLookupCode] = useState('');
  const [transferringHoldId, setTransferringHoldId] = useState<string | null>(null);
  const [mergingHoldId, setMergingHoldId] = useState<string | null>(null);
  const [numpadTarget, setNumpadTarget] = useState<null | { itemId: string } | { tender: true }>(null);
  const giftCards = useGiftCards();
  const deliveryZonesState = useDeliveryZones();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const holdBtnRef = useRef<HTMLButtonElement>(null);
  const clearCartBtnRef = useRef<HTMLButtonElement>(null);
  const payBtnRef = useRef<HTMLButtonElement>(null);
  const printSlipBtnRef = useRef<HTMLButtonElement>(null);
  const printTokenBtnRef = useRef<HTMLButtonElement>(null);

  // Close the header menu dropdown when clicking outside of it.
  // (Rider/waiter/table selectors are self-contained FloatingSelect popovers.)
  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest('[data-cashier-dropdown]')) return;
      setMenuDropdownOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  // In-app blocking notice shown when a sale cannot be completed (missing
  // recipe / insufficient stock). Replaces the browser `alert()` so the
  // message reads properly instead of "An embedded page at ... says".
  // Raising this ALWAYS closes the payment window; nothing else changes.
  const [saleBlockNotice, setSaleBlockNotice] = useState<{
    reason: 'recipe' | 'stock';
    items: string[];
  } | null>(null);
  // Visible on-screen guard toasts fired by the live No Recipe / Insufficient
  // Stock guard — ONE toast per blocked product/variant (each message is
  // separate, unlike the old single combined toast). Rendered by sileo; this
  // ref tracks each breach id → its sileo toast id (+ the last fired message)
  // so the guard effect can retire it (sileo.dismiss) the moment the cart
  // stops tripping the preview. Toasts fire with duration: null =
  // persist-until-retired, so the old persist-in-front behaviour is kept.
  const guardSileoToastsRef = useRef<Map<string, { sid: string; message: string }>>(new Map());
  // sileo's Toaster is portaled to <body> so its fixed positioning is anchored
  // to the viewport — an ancestor transform/blur inside this screen would
  // otherwise capture it and pin the toasts to the wrong spot. Portals need a
  // mounted flag because SSR has no document.body yet.
  const [toasterPortalReady, setToasterPortalReady] = useState(false);
  useEffect(() => {
    setToasterPortalReady(true);
  }, []);
  const [showDiscountModal, setShowDiscountModal] = useState(false);
  // A rule pending manager PIN approval before it can be applied.
  const [pinRule, setPinRule] = useState<PosDiscount | null>(null);
  // ponytail: free-discount limit is a named const until BusinessSettings grows
  // a field + settings UI; move it there then.
  const FREE_DISCOUNT_PCT = 10;
  // `${type}:${value}` of the discount a manager PIN approved; any discount
  // change (input edit / clear / clear-cart) resets it.
  const [discountApprovedKey, setDiscountApprovedKey] = useState<string | null>(null);
  // Promise-based ManagerPinDialog gate shared by discount/reverse/refund.
  const [pinGate, setPinGate] = useState<{ title: string; subtitle?: string; resolve: (ok: boolean) => void } | null>(null);
  const requestManagerPin = (title: string, subtitle?: string) =>
    new Promise<boolean>((resolve) => setPinGate({ title, subtitle, resolve }));
  const [showHeldOrdersModal, setShowHeldOrdersModal] = useState(false);
  // Backed by the shared POS store so the admin "Held Orders" page mirrors these
  // live. Cast to the cashier's existing loose shape to keep local usage intact.
  // The till reads/writes fields beyond the declared PosHeldOrder shape (it
  // spreads the whole unified order in), so this slice stays loosely typed.
  /* eslint-disable @typescript-eslint/no-explicit-any -- legacy loose held-order shape */
  const [heldOrders, setHeldOrders] = usePosHeldOrdersState() as unknown as [
    any[],
    (u: any) => void,
  ];
  /* eslint-enable @typescript-eslint/no-explicit-any */
  // Dine-in floor plan, shared with the admin "Tables" screen. Only active
  // tables are offered here, ordered by their configured sortOrder, so anything
  // added / renamed / deactivated in admin reflects in this dropdown live.
  const posTables = usePosTables();
  const dineInTables = useMemo(
    () =>
      posTables
        .filter((t) => t.isActive)
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [posTables],
  );
  // Every open booking on each table TODAY, earliest first. The picker tags from
  // this list; a table only leaves the walk-in list while a hold actually covers
  // the current time, so a 7pm booking must not cost the table its lunch covers.
  const reservations = useReservations();
  const holdsToday = useMemo(() => {
    const today = todayKey();
    const map = new Map<string, Reservation[]>();
    for (const r of reservations) {
      if (r.date !== today || isHoldClosed(r) || !r.tableNumber) continue;
      const list = map.get(r.tableNumber);
      if (list) list.push(r);
      else map.set(r.tableNumber, [r]);
    }
    return map;
  }, [reservations]);
  // Tables whose hold covers this very minute, mapped to that hold. Recomputed on
  // render, never memoised, so the window opening and closing is picked up
  // without a write.
  const tablesOnLiveHold = new Map<string, Reservation>();
  holdsToday.forEach((list, name) => {
    const live = list.find((r) => holdIsLive(r));
    if (live) tablesOnLiveHold.set(name, live);
  });
  // The cue under Dine In's Table Number: which booking, if any, holds the table
  // this ticket is already sitting on — including the one Open just put there.
  const dineInHoldNote = tableHoldNote(tablesOnLiveHold.get(unifiedOrder.tableNumber));
  // A table with a parked ticket is occupied right now — the same test both
  // pickers use, defined once.
  const tableIsHeld = useCallback(
    (name: string) => heldOrders.some((order) => order.tableNumber === name),
    [heldOrders],
  );
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showAlertsModal, setShowAlertsModal] = useState(false);
  // Dedicated drawer for the live-order buzzer (over-time) alerts, kept
  // separate from the general Alerts & Notifications drawer.
  const [showBuzzerModal, setShowBuzzerModal] = useState(false);
  // Table booking — the till row's fourth cell. A booking is never an order type,
  // and its form opens inline in this panel rather than as a pop-up.
  const [showReservationPanel, setShowReservationPanel] = useState(false);
  const [showAccessibilityModal, setShowAccessibilityModal] = useState(false);
  const [textScale, setTextScale] = useState<'small' | 'medium' | 'large'>('small');
  const [highContrast, setHighContrast] = useState(false);
  const [dyslexiaFont, setDyslexiaFont] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [tabletMode, setTabletMode] = useState(false);

  // Responsive fit-to-viewport scaling. The screen is designed against a fixed
  // baseline resolution; we measure the real viewport and scale the whole UI
  // uniformly so every component and text resizes together on any screen size.
  const [viewportScale, setViewportScale] = useState(1);
  const [windowWidth, setWindowWidth] = useState(1216);
  useEffect(() => {
    const BASE_W = 1216; // design baseline width
    const BASE_H = 760; // design baseline height
    const compute = () => {
      // Size the UI as if the browser were in fullscreen (F11) by default:
      // in fullscreen the browser chrome is hidden so innerHeight grows toward
      // the full screen height. We use the larger of the real innerHeight and
      // the available screen height so the fit-to-viewport scale matches the
      // fullscreen size even while running in a normal window.
      const fullscreenHeight = Math.max(
        window.innerHeight,
        window.screen?.availHeight ?? window.innerHeight,
      );
      const scale = Math.min(window.innerWidth / BASE_W, fullscreenHeight / BASE_H);
      // Clamp so it never gets unusably tiny or absurdly large.
      setViewportScale(Math.max(0.5, Math.min(scale, 2)));
      setWindowWidth(window.innerWidth);
    };
    compute();
    window.addEventListener('resize', compute);
    return () => window.removeEventListener('resize', compute);
  }, []);

  // Live height of the order/ticket panel, in on-screen px
  // (getBoundingClientRect already includes the access-root zoom). Every
  // drawer sizes itself to this exact height, so drawer and ticket panel
  // always match at any window size.
  const ticketPanelRef = useRef<HTMLDivElement | null>(null);
  const [ticketPanelH, setTicketPanelH] = useState(0);
  const [ticketPanelTop, setTicketPanelTop] = useState(0);
  useEffect(() => {
    const node = ticketPanelRef.current;
    if (!node) return;
    const measure = () => {
      const r = node.getBoundingClientRect();
      setTicketPanelH(r.height);
      setTicketPanelTop(r.top);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // Deep-link from the admin "Live Orders" screen. Its "Send to Payment" action
  // stashes a serializable order on `window.__posPendingPaymentOrder` and fires
  // `pos:send-to-payment`. Here we load that order into the current cart and
  // open the payment modal, so the ticket lands pre-loaded on the payment step.
  useEffect(() => {
    const loadPending = (pending: unknown) => {
      if (!pending || typeof pending !== 'object') return;
      // The Live Orders board tags the payload with `__liveKey` (the shared
      // record's `orderNumber-createdAt`). Peel it off so it drives the dedupe
      // on Pay Now and never leaks into the typed order state.
      const { __liveKey, ...rest } = pending as Record<string, unknown>;
      setPendingLiveKey(typeof __liveKey === 'string' ? __liveKey : null);
      updateOrder(rest as Partial<UnifiedOrderState>);
      setShowPaymentModal(true);
    };
    // Case A: the order was stashed before this screen mounted (typical: admin
    // clicked "Send to Payment", which launched the cashier).
    const slot = window.__posPendingPaymentOrder;
    if (slot) {
      loadPending(slot);
      window.__posPendingPaymentOrder = undefined;
    }
    // Case B: the cashier is already open when the action fires.
    const onSend = (e: Event) => {
      loadPending((e as CustomEvent).detail);
      window.__posPendingPaymentOrder = undefined;
    };
    window.addEventListener('pos:send-to-payment', onSend as EventListener);
    return () => window.removeEventListener('pos:send-to-payment', onSend as EventListener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Seat hand-off from Admin → Reservations. A seated booking is not a ticket —
  // it never was one — so this is the point where it becomes one: the till opens
  // on Dine In, on that table, with the guest's name and phone already in the
  // ticket so Pay Now attaches the sale to their CRM record by phone.
  useEffect(() => {
    const applySeat = (pending: unknown) => {
      if (!pending || typeof pending !== 'object') return;
      const r = pending as Partial<Reservation>;
      if (!r.tableNumber) return;
      updateOrder({
        orderType: 'dine-in',
        tableNumber: r.tableNumber,
        // The ticket now knows which booking it came from, so settling it closes
        // that booking and frees the table.
        reservationId: typeof r.id === 'number' ? r.id : null,
        ...(r.phone ? { dineInPhone: r.phone } : {}),
        ...(r.guestName ? { customerName: r.guestName } : {}),
      });
      updatePreference('dine-in');
      setShowReservationPanel(false);
    };
    // Case A: the cashier was closed when Seat was pressed, so the slot waits here.
    applySeat(takePendingSeat());
    // Case B: the cashier is already open when the event fires.
    const onSeat = (e: Event) => applySeat((e as CustomEvent).detail);
    window.addEventListener(SEAT_EVENT, onSeat as EventListener);
    return () => window.removeEventListener(SEAT_EVENT, onSeat as EventListener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deep-link from the admin "Held Orders" screen. Its [Resume] action stashes
  // the held order on `window.__posResumeOrder` and fires `pos:resume-order`.
  // We restore it into the current cart by REUSING the exact same `updateOrder`
  // "load order into cart" function the in-cashier recall button uses — we do
  // NOT rebuild the cart-loading logic, and we do not open the payment modal
  // (a resumed order goes back to being an open, editable ticket).
  useEffect(() => {
    const loadResume = (held: unknown) => {
      if (!held || typeof held !== 'object') return;
      // Strip the hold-only metadata; everything else is the unified order state,
      // matching how the in-cashier recall handler restores a held order.
      const { id, type, time, total, subtotal, discountAmount, invoiceLabel, createdAt, ...orderState } =
        held as Record<string, unknown>;
      void id; void type; void time; void total; void subtotal; void createdAt;
      updateOrder(orderState as Partial<UnifiedOrderState>);
      // CRITICAL (same continuity guarantee as the in-cashier "Edit" recall):
      // re-attach the held ticket's ORIGINAL identity to the live draft so that
      // resuming from the admin Held Orders screen and later paying reuses the
      // SAME invoice number and token. Without this the Pay handler would fall
      // through to minting a brand-new number, orphaning the held ticket's
      // original BP-##### and leaving a permanent gap in the sequence.
      const heldRecord = held as Record<string, unknown>;
      const resumedOrderNumber = invoiceNumberOf(invoiceLabel);
      if (resumedOrderNumber > 0) {
        const resumedToken =
          typeof heldRecord.tokenNumber === 'number' && heldRecord.tokenNumber > 0
            ? heldRecord.tokenNumber
            : nextOrderIdentity(ordersRef.current, heldOrdersRef.current).tokenNumber;
        liveDraftRef.current = {
          orderNumber: resumedOrderNumber,
          tokenNumber: resumedToken,
          createdAt: Date.now(),
          businessDate:
            typeof heldRecord.businessDate === 'string'
              ? heldRecord.businessDate
              : computeBusinessDate(Date.now()),
        };
      }
      // Same settle-into-the-mirror guarantee as the in-cashier recall: point
      // Pay at the kitchen's mirrored card so it updates that row instead of
      // inserting a second one and stranding the first as a phantom UNPAID.
      const resumedMirror = ordersRef.current.find(
        (o) => o.onHold === true && o.orderNumber === resumedOrderNumber,
      );
      if (resumedMirror) {
        setPendingLiveKey(`${resumedMirror.orderNumber}-${resumedMirror.createdAt}`);
      }
    };
    const slot = window.__posResumeOrder;
    if (slot) {
      loadResume(slot);
      window.__posResumeOrder = undefined;
    }
    const onResume = (e: Event) => {
      loadResume((e as CustomEvent).detail);
      window.__posResumeOrder = undefined;
    };
    window.addEventListener('pos:resume-order', onResume as EventListener);
    return () => window.removeEventListener('pos:resume-order', onResume as EventListener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When a deal opens, auto-resolve every choice slot that only has ONE possible
  // product. Those slots need no cashier decision, so we fill them up front and
  // hide their pickers below — the cashier only ever taps the slots that offer a
  // real choice (2+ products). Slots with a single option simply appear in the
  // "Deal includes" list as a quantity (1x, 2x, ...) instead of repeated tiles.
  useEffect(() => {
    if (!dealProduct) return;
    const slots = dealChoiceSlots(dealProduct.id);
    if (!slots.length) return;
    setDealFlavours((prev) => {
      const next = [...prev];
      let changed = false;
      slots.forEach((slot, i) => {
        if (slot.options.length === 1 && next[i] !== slot.options[0]) {
          next[i] = slot.options[0];
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [dealProduct]);
  // Number of product columns = how many standard-size cards actually fit the
  // menu area's width. When 3 fit we show exactly 3, when only 2 fit we show 2,
  // otherwise 1 — cards keep their standard size rather than stretching.
  const CARD_SLOT = 170; // approx menu-area width one standard card needs (incl. gap)
  // The menu column is roughly 55% of the window (the rest is cart/receipt).
  const menuAreaWidth = windowWidth * 0.55;
  const productColumns = Math.max(1, Math.min(3, Math.floor(menuAreaWidth / CARD_SLOT)));
  type NotificationMeta = {
    orderTypeLabel: string;
    orderNoLabel: string;
    orderNumber: number;
    itemCount: number;
    methodLabel: string;
    total: number;
    pending: number;
    status: 'PAID' | 'UNPAID' | 'PARTIAL';
    // Only set for dine-in orders — the selected table (e.g. "Table 01").
    tableLabel?: string;
  };
  // Notifications live in the shared POS store so the admin dashboard's
  // Notifications page reads/writes the exact same live feed. The setter is
  // fully useState-compatible, so all existing cashier logic below is unchanged.
  const [notifications, setNotifications] = usePosNotificationsState();
  // The live-order buzzer alerts (over-time orders) live in the same shared
  // feed but are surfaced in their own dedicated drawer. Everything else stays
  // in the general Alerts & Notifications drawer.
  const buzzerNotifications = notifications.filter((n) => n.overdue);
  const regularNotifications = notifications.filter((n) => !n.overdue);
  const unreadCount = regularNotifications.filter((n) => !n.read).length;
  const buzzerUnreadCount = buzzerNotifications.filter((n) => !n.read).length;
  const addNotification = useCallback((type: string, title: string, message: string, meta?: NotificationMeta, invoiceLabel?: string) => {
    setNotifications((prev) => [
      {
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        type,
        title,
        message,
        timestamp: Date.now(),
        read: false,
        meta,
        invoiceLabel,
      },
      ...prev,
    ]);
  }, []);
  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);
  // Block a sale at Proceed to Payment / Pay Now because a required recipe or
  // one of its ingredient quantities isn't covered by stock. Shows the in-app
  // notice AND pushes a "BLOCKED" toast into the Alerts & Notifications area of
  // the main cashier screen (the same bell drawer the till surfaces order
  // updates in), so the operator sees why the sale was held.
  const blockSale = useCallback((reason: 'recipe' | 'stock', names: string[]) => {
    setShowPaymentModal(false);
    setSaleBlockNotice({ reason, items: names });
    if (reason === 'recipe') {
      addNotification('blocked', 'Recipe Missing', `Cannot proceed — add a recipe first: ${names.join(', ')}`);
    } else {
      addNotification('blocked', 'Insufficient Stock', `Cannot proceed — restock required: ${names.join(', ')}`);
    }
  }, [addNotification]);
  // Mark a single notification as read (e.g. when the user opens/clicks it)
  const markNotificationRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id && !n.read ? { ...n, read: true } : n)));
  }, []);
  // Mark all read only for the general (non-buzzer) notifications.
  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => (n.read || n.overdue ? n : { ...n, read: true })));
  }, []);
  // Mark all read only for the live-order buzzer alerts.
  const markAllBuzzerNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => (n.read || !n.overdue ? n : { ...n, read: true })));
  }, []);
  // Tick every 30s so relative timestamps stay fresh while the drawer is open
  const [, setTimeTick] = useState(0);
  useEffect(() => {
    if (!showAlertsModal && !showBuzzerModal) return;
    const interval = setInterval(() => setTimeTick((t) => t + 1), 30000);
    return () => clearInterval(interval);
  }, [showAlertsModal, showBuzzerModal]);
  const formatRelativeTime = (timestamp: number) => {
    const diff = Date.now() - timestamp;
    if (diff < 60000) return 'Just now';
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins} min ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs} hr ago`;
    return new Date(timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' });
  };
  const notificationTypeLabel = (type: string) => {
    switch (type) {
      case 'paid': return 'PAID';
      case 'unpaid': return 'UNPAID';
      case 'partial': return 'PARTIAL';
      case 'reversed': return 'REVERSED';
      case 'refunded': return 'REFUNDED';
      case 'payment': return 'ORDER';
      case 'hold': return 'HOLD';
      case 'recall': return 'RECALLED';
      case 'delete-hold': return 'DELETED';
      case 'clear': return 'CLEARED';
      case 'discount': return 'DISCOUNT';
      case 'discount-removed': return 'DISCOUNT';
      case 'overdue': return 'OVERDUE';
      case 'kds-ready': return 'READY';
      case 'blocked': return 'BLOCKED';
      default: return 'ALERT';
    }
  };
  const notificationChipClass = (type: string) => {
    switch (type) {
      case 'paid': return 'bg-green-600 text-white';
      case 'unpaid': return 'bg-red-600 text-white';
      case 'partial': return 'bg-amber-500 text-white';
      case 'reversed': return 'bg-orange-500 text-white';
      case 'refunded': return 'bg-rose-600 text-white';
      case 'hold': return 'bg-amber-500 text-white';
      case 'recall': return 'bg-blue-600 text-white';
      case 'delete-hold': return 'bg-gray-500 text-white';
      case 'clear': return 'bg-gray-500 text-white';
      case 'discount':
      case 'discount-removed': return 'bg-indigo-600 text-white';
      case 'overdue': return 'bg-red-600 text-white';
      case 'kds-ready': return 'bg-emerald-600 text-white';
      case 'blocked': return 'bg-red-600 text-white';
      default: return 'bg-black text-white';
    }
  };
  const [selectedDeliveryTime, setSelectedDeliveryTime] = useState<string>('standard');
  const [discountType, setDiscountType] = useState<'percentage' | 'fixed'>('percentage');
  const [discountInput, setDiscountInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'online' | 'split'>('cash');
  const [cashReceived, setCashReceived] = useState('');
  const [splitCash, setSplitCash] = useState('');
  const [splitOnline, setSplitOnline] = useState('');
  const [splitCard, setSplitCard] = useState('');
  // Invoice numbers and tokens are NOT held in volatile component state (that
  // reset to 1 on every reload and drifted out of sync across tabs). They are
  // derived on demand from the persisted orders via `nextOrderIdentity`:
  //   • invoice number = max(existing) + 1  → continuous, refresh-proof, unique
  //   • token number   = max(today's) + 1   → resets each business day
  // See the live-mirror / hold / pay handlers below for where they're assigned.
  // When a live/kitchen ticket is deep-linked in from the admin Live Orders
  // board for payment, we remember its shared-store key (`orderNumber-createdAt`)
  // so that finalizing payment REMOVES that original live record instead of
  // leaving a duplicate open ticket on the board.
  const [pendingLiveKey, setPendingLiveKey] = useState<string | null>(null);
  const [lastCompletedOrder, setLastCompletedOrder] = useState<{
    items: OrderItem[];
    total: number;
    subtotal: number;
    discount?: { type: 'percentage' | 'fixed'; value: number; amount: number };
    cash: number;
    online: number;
    card: number;
    change: number;
    timestamp: string;
    orderNumber: number;
    tokenNumber: number;
    paymentMethod: 'cash' | 'card' | 'online' | 'split';
    orderType: 'dine-in' | 'takeaway' | 'delivery';
    status: 'PAID' | 'UNPAID' | 'PARTIAL';
  } | null>(null);
  // Completed orders are the single source of truth for the admin dashboards
  // (Overview / Analytics). Shared store, useState-compatible setter.
  const [completedOrders, setCompletedOrders] = usePosOrdersState();

  // Always-fresh mirrors of the persisted orders/held lists. The debounced
  // live-mirror effect below fires ~400 ms after a cart edit, by which point
  // its captured closure could be stale — reading through these refs guarantees
  // `nextOrderIdentity` sees the very latest records when it assigns a number.
  const ordersRef = useRef(completedOrders);
  useEffect(() => { ordersRef.current = completedOrders; }, [completedOrders]);
  const heldOrdersRef = useRef(heldOrders);
  useEffect(() => { heldOrdersRef.current = heldOrders; }, [heldOrders]);
  // Startup reconcile (once): give stock back for any sale deduction whose
  // order never persisted (crash between deduct and save). Cashier mount is
  // the hook: inventory-store imports pos-store + session-store, so neither
  // can call it without a cycle; this screen already imports both stores.
  const reconciledRef = useRef(false);
  useEffect(() => {
    if (reconciledRef.current) return;
    reconciledRef.current = true;
    const ids = [...ordersRef.current, ...heldOrdersRef.current]
      .map((o) => o?.id)
      .filter(Boolean) as string[];
    reconcileOrphanDeductions(ids);
  }, []);

  // ---------------------------------------------------------------------------
  // CRM CUSTOMER LINKAGE (Dine-in, Takeaway & Delivery)
  // ---------------------------------------------------------------------------
  const [customerSuggestions, setCustomerSuggestions] = useState<CrmCustomer[]>([]);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const customerDropdownRef = useRef<HTMLDivElement>(null);
  // The receipt node the till prints, plus one print-only token stack per attached
  // printer — the button fires a separate job for each, in printer order.
  const receiptPrintRef = useRef<HTMLDivElement>(null);
  const tokenCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const brand = useBrand();
  const [showCustomerDrawer, setShowCustomerDrawer] = useState(false);
  const [drawerCustomer, setDrawerCustomer] = useState<CrmCustomer | null>(null);
  const [drawerBillAmount, setDrawerBillAmount] = useState('');

  // Settle the drawer customer's WHOLE outstanding bill — the same FIFO +
  // ledger path the CRM bulk payment and the Order History drawer use, so
  // orders and the credit ledger always agree wherever the payment is taken.
  const payDrawerBill = (phone: string, totalOwed: number) => {
    const amount = parseFloat(drawerBillAmount) || totalOwed;
    setDrawerBillAmount('');
    if (!(amount > 0)) return;
    const cust = findCustomerByPhone(phone) || upsertCustomer({ phone });
    const { result } = settleCustomerBill({
      customerId: cust.id,
      orders: completedOrders,
      amount,
      staffName: operatorName || 'Cashier',
      description: 'Bill payment (Cashier drawer)',
    });
    if (result.allocations.length > 0) {
      setCompletedOrders(result.updatedOrders);
    }
  };

  const activeCustomerPhone =
    unifiedOrder.orderType === 'dine-in'
      ? unifiedOrder.dineInPhone
      : unifiedOrder.orderType === 'delivery'
      ? unifiedOrder.deliveryPhone
      : unifiedOrder.takeawayPhone;

  const liveCustomers = useCustomers();
  const matchedCustomer = useMemo(() => {
    const phone = normalizePhone(activeCustomerPhone || '');
    return phone.length >= 3 ? liveCustomers.find(customer => {
      const storedPhone = normalizePhone(customer.phone);
      return storedPhone === phone || storedPhone.endsWith(phone) || phone.endsWith(storedPhone);
    }) : undefined;
  }, [activeCustomerPhone, liveCustomers]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (customerDropdownRef.current && !customerDropdownRef.current.contains(e.target as Node)) {
        setShowCustomerDropdown(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handlePhoneInputChange = (phoneVal: string, type: 'dine-in' | 'delivery' | 'takeaway') => {
    const defaultCustomerName = phoneVal.trim().length >= 4
      ? `Customer (...${phoneVal.trim().slice(-4)})`
      : '';

    if (type === 'dine-in') {
      updateOrder({ dineInPhone: phoneVal, customerName: defaultCustomerName });
    } else if (type === 'delivery') {
      updateOrder({ deliveryPhone: phoneVal, customerName: defaultCustomerName });
    } else {
      updateOrder({ takeawayPhone: phoneVal, customerName: defaultCustomerName });
    }

    // Show suggestions from 3+ chars: user requested that 3 or 4 digits gives autocomplete drop
    const trimmed = phoneVal.trim();
    if (trimmed.length >= 3) {
      // Suggestions come only from customers that exist in the CRM Customers tab —
      // phone numbers punched into past orders are no longer suggested.
      const results = searchCustomers(phoneVal);
      setCustomerSuggestions(results.slice(0, 6));
      setShowCustomerDropdown(results.length > 0);
    } else {
      setShowCustomerDropdown(false);
    }

    const exact = findCustomerByPhone(phoneVal);
    if (exact) {
      if (type === 'delivery' && exact.address && !unifiedOrder.deliveryAddress) {
        updateOrder({ deliveryAddress: exact.address });
      } else if (type === 'takeaway' && exact.address && !unifiedOrder.takeawayAddress) {
        updateOrder({ takeawayAddress: exact.address });
      }
    }
  };

  const handleSelectCustomer = (cust: CrmCustomer, type: 'dine-in' | 'delivery' | 'takeaway') => {
    const maskedName = `Customer (...${cust.phone.slice(-4)})`;
    if (type === 'dine-in') {
      updateOrder({
        dineInPhone: cust.phone,
        customerName: maskedName,
      });
    } else if (type === 'delivery') {
      updateOrder({
        deliveryPhone: cust.phone,
        customerName: maskedName,
        deliveryAddress: cust.address || unifiedOrder.deliveryAddress,
      });
    } else {
      updateOrder({
        takeawayPhone: cust.phone,
        customerName: maskedName,
        takeawayAddress: cust.address || unifiedOrder.takeawayAddress,
      });
    }
    setShowCustomerDropdown(false);
  };

  // ---------------------------------------------------------------------------
  // ORDER TIME LIMIT (45 MINUTES)
  // Every order still in the kitchen queue (new / kitchen / preparing / ready)
  // gets a 45-minute window from when it was punched, regardless of order type.
  // Past that, the cashier raises an OVER TIME alert with a 7-second buzzer and
  // an action button matched to the order type: Dine-in → Served,
  // Delivery → Delivered, Takeaway → Picked Up. Resolving it marks the order
  // complete in the shared store (stamps completedAt + kitchenStatus 'served')
  // so it drops off the live queue while every other queued ticket stays put.
  // Detection, the 7-second buzzer and the on-screen popup now live in the
  // always-mounted <OverdueAlertWatcher /> (components/overdue-alert-watcher.tsx),
  // mounted at the app root so the alert fires on EVERY screen — cashier and
  // admin — not just while the till is open. The cashier keeps only the shared
  // label/icon helpers and the resolve handler below, which the bell drawer uses
  // to render and clear the same over-time alerts from the shared feed.
  // ---------------------------------------------------------------------------
  // Label of the resolve button, matched to the order type (shared helper so
  // the cashier and the admin Live Orders board always show the same verb).
  const overdueActionLabel = completionLabelFor;
  // Icon matched to the order type: rider (delivery), pickup (takeaway), serve (dine-in).
  const overdueActionIcon = (orderType: 'dine-in' | 'takeaway' | 'delivery') =>
    orderType === 'delivery' ? Bike : orderType === 'takeaway' ? PackageCheck : HandPlatter;
  // Detection, the buzzer and the on-screen popup all live in the always-mounted
  // <OverdueAlertWatcher /> now, so the cashier no longer runs its own scan loop.
  // It only renders the shared over-time alerts (which the watcher writes into
  // the shared notification feed) inside the bell drawer, using the helpers here
  // plus the resolve handler below.
  // Resolve an overdue alert: mark the order complete in the shared store —
  // stamps completedAt (freezing its timer) and advances kitchenStatus to
  // 'served' so it drops off the live/kitchen queue — then remove the alert
  // from the feed. The rest of the queue is untouched.
  const resolveOverdueOrder = useCallback(
    (notifId: string, overdue: { orderNumber: number; createdAt: number; orderType: 'dine-in' | 'takeaway' | 'delivery' }) => {
      markOrderComplete(overdue.orderNumber, overdue.createdAt);
      dismissNotification(notifId);
    },
    [dismissNotification],
  );

  // Cancel an over-time order outright. Flips it to CANCELLED in the shared
  // store (revenue excludes it, the Kitchen Display drops it, and the watcher
  // stops re-raising the alert so the buzzer stays quiet) and pulls the alert
  // from this drawer immediately. The Live Orders board keeps it visible, struck
  // through, for a 10s grace window before it drops off.
  //
  // REAL REVERSE: the ticket was already punched through Pay Now, so its
  // recipe ingredients / purchasable stock were deducted from FIFO batches.
  // A cancelled ticket is food the kitchen never made, so every deducted
  // quantity goes back to the exact batches it came from. The sale-deduction
  // ledger is keyed by the order's stable `id` (`BP-00042`) stamped at
  // checkout — the record is matched here by orderNumber + createdAt, the same
  // identity cancelOrder itself uses. Guarded + idempotent: reverseSaleDeduction
  // is a no-op when no deduction is on record (seeded / unpaid ticket) and it
  // deletes the record it consumes, so a double-cancel can never double-restore.
  const cancelOverdueOrder = useCallback(
    (notifId: string, overdue: { orderNumber: number; createdAt: number }) => {
      const target = completedOrders.find(
        (o) => o.orderNumber === overdue.orderNumber && o.createdAt === overdue.createdAt,
      );
      const deductionOrderId = (target as (PosOrder & { id?: string }) | undefined)?.id;
      if (deductionOrderId) {
        try {
          reverseSaleDeduction(deductionOrderId, operatorName);
        } catch (error) {
          console.error('[v0] Stock return skipped on cancel:', error);
        }
      }
      // Revert customer spend in CRM
      const custPhone = target?.dineInPhone || target?.deliveryPhone;
      if (custPhone) {
        try {
          reverseCustomerOrder({
            orderNumber: overdue.orderNumber,
            phone: custPhone,
            total: target?.total || 0,
            staffName: operatorName,
          });
        } catch (err) {
          console.error('[crm] reverseCustomerOrder failed on cancel:', err);
        }
      }
      cancelOrder(overdue.orderNumber, overdue.createdAt, 'Cancelled from over-time alert');
      dismissNotification(notifId);
    },
    [completedOrders, dismissNotification, operatorName],
  );

  // Wired to the real staff directory: only active staff in the matching role appear.
  // (`staffMembers` is resolved once near the top of the component.)
  const waiters = useMemo(
    () => staffMembers.filter((s) => s.role === 'waiter' && s.status === 'active').map(fullName),
    [staffMembers],
  );
  const riders = useMemo(
    () => staffMembers.filter((s) => s.role === 'rider' && s.status === 'active').map(fullName),
    [staffMembers],
  );
  const categoryScrollRef = useRef<HTMLDivElement>(null);
  const [expandedNoteItemId, setExpandedNoteItemId] = useState<string | null>(null);
  const [itemNotes, setItemNotes] = useState<{ [key: string]: string }>({});
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'POS' | 'ONLINE'>('ALL');
  const [historySearchTerm, setHistorySearchTerm] = useState('');
  // Feeds `displayOrder`, a union with the loosely-typed lastCompletedOrder and
  // the receipt's CompletedOrder boundary; kept dynamic to avoid forcing a
  // risky refactor of the till's order model.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [selectedHistoryOrder, setSelectedHistoryOrder] = useState<any>(null);
  const [showPaymentHistoryModal, setShowPaymentHistoryModal] = useState(false);
  const [paymentHistoryOrder, setPaymentHistoryOrder] = useState<(PosOrder & { index: number; pending: number }) | null>(null);
  const [historyPaymentMethod, setHistoryPaymentMethod] = useState<'cash' | 'card' | 'online' | 'split'>('cash');
  const [historyPaymentAmount, setHistoryPaymentAmount] = useState('');
  const [historySplitCash, setHistorySplitCash] = useState('');
  const [historySplitOnline, setHistorySplitOnline] = useState('');
  const [historySplitCard, setHistorySplitCard] = useState('');

  // Category tabs are driven LIVE by the shared `categories` table managed on the
  // admin Catalog → Categories screen: only active categories on the POS channel,
  // ordered by their `sortOrder`. Any category the admin creates, renames,
  // reorders or deactivates there reflects here immediately, with no redeploy.
  // 'Deals' and 'All' are fixed virtual tabs the till always shows first.
  const managedCategories = usePosCategories();
  const categories = useMemo(
    () => [
      'Deals',
      'All',
      ...getActivePosCategories(managedCategories).map((c) => c.name),
    ],
    [managedCategories],
  );
  
  const scrollCategories = useCallback((direction: 'left' | 'right') => {
    if (categoryScrollRef.current) {
      const scrollAmount = 200;
      const newScrollPosition = categoryScrollRef.current.scrollLeft + (direction === 'left' ? -scrollAmount : scrollAmount);
      categoryScrollRef.current.scrollTo({ left: newScrollPosition, behavior: 'smooth' });
    }
  }, []);
  
  // Deals are read from the shared deals store so anything created or edited on
  // the admin Catalog → Combos screen appears / updates at the till live.
  const storeDeals = usePosDeals();

  // Products are read from the shared catalog store — only ACTIVE products, so a
  // product deactivated on the admin Catalog → Products screen disappears from
  // the till and reappears when set Active again — merged with the live deals
  // store, so the admin Catalog and the till never drift.
  const catalogProducts = usePosCatalogProducts();
  const allergyCheck = checkOrderAllergens(unifiedOrder.orderItems, catalogProducts, matchedCustomer?.allergies ?? []);
  const allergyWarning = matchedCustomer?.allergies?.length && unifiedOrder.orderItems.length ? (
    <div role="alert" className="my-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
      <p className="font-bold">Customer allergies: {matchedCustomer.allergies.join(', ')}</p>
      {allergyCheck.conflicts.map(conflict => <p key={conflict.product} className="mt-1 font-semibold text-red-700">{conflict.product}: contains {conflict.allergens.join(', ')}</p>)}
      {allergyCheck.unreviewed.length > 0 && <p className="mt-1">Allergens not reviewed: {allergyCheck.unreviewed.join(', ')}.</p>}
      <p className="mt-1">Confirm ingredients and cross-contact risks with the kitchen before serving.</p>
    </div>
  ) : null;
  const products: Product[] = useMemo(
    () => [
      ...activePosProducts(catalogProducts),
      ...storeDeals.map((d) => ({
        id: d.id,
        name: d.name,
        category: 'deals',
        price: d.price,
        description: d.description,
      })),
    ],
    [catalogProducts, storeDeals],
  );

  const filteredProducts = products
    .filter(p => selectedCategory === 'All' || p.category.toLowerCase() === selectedCategory.toLowerCase())
    .filter(p => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      const cleanId = q.startsWith('#') ? q.slice(1) : q;
      const sku = ((p as Product & { sku?: string }).sku ?? '').toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        String(p.id) === cleanId ||
        (sku !== '' && sku.includes(q))
      );
    });

  // Favorites: the till's most-sold products by quantity across completed
  // orders — learned from real sales, nothing to configure.
  const favoriteProducts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const o of completedOrders) {
      for (const it of o.items ?? []) {
        const pid = Number(String(it.id).split('-')[0]);
        if (pid) counts.set(pid, (counts.get(pid) ?? 0) + (it.quantity || 1));
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([id]) => products.find((p) => p.id === id))
      .filter((p): p is Product => !!p);
  }, [completedOrders, products]);

  // Adds a resolved line item (already priced) to the order. Used for both
  // simple products and specific size/portion variants.
  const addResolvedItem = useCallback((
    itemId: string,
    name: string,
    price: number,
    dealItems?: string[],
    category?: string,
    productName?: string,
    variant?: string,
    dealComponents?: DealComponent[],
  ) => {
    // Clear selected history order when adding new items
    if (selectedHistoryOrder) {
      setSelectedHistoryOrder(null);
    }

    // Update unifiedOrder using functional form to avoid stale closure on rapid clicks
    setUnifiedOrder(prev => {
      const existingItem = prev.orderItems.find(item => item.id === itemId);

      const updatedItems = existingItem
        ? prev.orderItems.map(item =>
            item.id === itemId
              ? { ...item, quantity: item.quantity + 1, total: (item.quantity + 1) * item.price }
              : item
          )
        : [...prev.orderItems, {
            id: itemId,
            name,
            category,
            quantity: 1,
            price,
            total: price,
            dealItems,
            dealComponents,
            // Recipe-resolution fields: the base product name and the exact
            // variant sold, so the inventory engine can pick the right
            // per-variant recipe when this order is paid.
            productName,
            variant,
          }];

      return { ...prev, orderItems: updatedItems };
    });
  }, [selectedHistoryOrder]);

  // Product tile click: open the size popup for products with variants,
  // otherwise add the product directly.
  const handleProductClick = useCallback((product: Product) => {
    if (product.category === 'deals') {
      setDealProduct(product);
      setDealFlavours([]);
      return;
    }
    if (product.variants && product.variants.length > 0) {
      setVariantProduct(product);
      return;
    }
    // Size-less product: recipe is keyed by the product name with an empty variant.
    addResolvedItem(product.id.toString(), product.name, product.price, undefined, product.category, product.name, '');
  }, [addResolvedItem]);

  // Add a chosen variant (e.g. a pizza size) as its own line item. The base
  // product name and the variant label are carried through so the inventory
  // engine resolves THIS size's own recipe on checkout.
  const addVariantToOrder = useCallback((product: Product, variant: Variant) => {
    addResolvedItem(`${product.id}-${variant.label}`, `${product.name} (${variant.label})`, variant.price, undefined, product.category, product.name, variant.label);
    setVariantProduct(null);
  }, [addResolvedItem]);

  // Deal contents and helpers now live in `@/lib/pos-deals` (shared with the
  // admin Catalog → Combos screen) so the till and catalog never drift.

  // Add a deal as a single line item, carrying its itemized contents so both
  // the order list and the receipt can show the breakdown.
  const addDealToOrder = useCallback((product: Product, flavours: string[]) => {
    const dealItems = buildDealLines(product.id, flavours);
    const dealComponents = buildDealComponents(product.id, flavours);
    addResolvedItem(
      `${product.id}-${flavours.join('-')}`,
      product.name,
      product.price,
      dealItems,
      product.category,
      product.name,
      '',
      dealComponents,
    );
    setDealProduct(null);
    setDealFlavours([]);
  }, [addResolvedItem]);

  const removeFromOrder = useCallback((id: string) => {
    updateOrder({
      orderItems: unifiedOrder.orderItems.filter(item => item.id !== id)
    });
  }, [unifiedOrder.orderItems, updateOrder]);

  const updateQuantity = useCallback((id: string, delta: number) => {
    updateOrder({
      orderItems: unifiedOrder.orderItems.map(item =>
        item.id === id
          ? {
              ...item,
              quantity: Math.max(1, item.quantity + delta),
              total: Math.max(1, item.quantity + delta) * item.price
            }
          : item
      )
    });
  }, [unifiedOrder.orderItems, updateOrder]);

  // Cycle a line's kitchen course: none → 1 → 2 → 3 → none.
  const cycleCourse = useCallback((itemId: string) => {
    updateOrder({
      orderItems: unifiedOrder.orderItems.map((item) =>
        item.id === itemId
          ? { ...item, course: item.course === undefined ? 1 : item.course >= 3 ? undefined : item.course + 1 }
          : item,
      ),
    });
  }, [unifiedOrder.orderItems, updateOrder]);

  const subtotal = unifiedOrder.orderItems.reduce((sum, item) => sum + item.total, 0);
  let discountAmount = 0;
  if (unifiedOrder.discount) {
    if (unifiedOrder.discount.type === 'percentage') {
      discountAmount = (subtotal * unifiedOrder.discount.value) / 100;
    } else {
      discountAmount = unifiedOrder.discount.value;
    }
  }
  // One owner for the till's money path: net → GST → total. `taxRatePct` is 0
  // until the owner sets a rate in Admin → Settings → Taxes, so every total stays
  // exactly what it was before tax existed.
  const { tax: orderTax, service: orderService, total } = checkoutTotals(
    subtotal,
    discountAmount,
    getBusinessSettings().taxRatePct,
    unifiedOrder.servicePct || 0,
  );

  // WhatsApp click-to-chat handoff (Level 1): the button below opens a wa.me
  // link with this cart pre-filled. Disabled until an order number is saved in
  // Marketing → WhatsApp Orders; nothing is sent or received by the till.
  const whatsapp = useWhatsAppOrders();

  // ---- Live "No Recipe / Insufficient Stock" guard -----------------------
  // Rebuilt from the current cart so the guard is always in sync with what's on
  // screen. When it trips, Proceed to Payment is disabled AND an auto
  // notification is raised — the operator never reaches Pay Now with an
  // unsellable item.
  const liveGuardOrder = useMemo<SaleOrder>(
    () => ({
      id: 'guard-live',
      items: unifiedOrder.orderItems.map((item) => {
        // The cart type omits the recipe-resolution fields that the guard
        // needs; the runtime objects carry them (same access the old on-click
        // guard used), so read them through a narrow cast.
        const guardItem = item as unknown as {
          productName?: string;
          name: string;
          variant?: string;
          quantity: number;
          dealItems?: string[];
          dealComponents?: { productName?: string; name: string; variant?: string; quantity: number }[];
        };
        return {
          productName: guardItem.productName,
          name: guardItem.name,
          variant: guardItem.variant,
          quantity: guardItem.quantity,
          isDeal: !!(guardItem.dealItems && guardItem.dealItems.length > 0),
          dealComponents: guardItem.dealComponents,
        };
      }),
    }),
    [unifiedOrder.orderItems],
  );

  // The guard reads the inventory module synchronously, so without a subscription
  // of its own it only ever re-derives when the cart changes: a recipe saved in
  // the Recipes tab would leave this till still blocking the sale — and still
  // showing "No Recipe Found" — for an item that is now sellable.
  const inventory = useInventoryState();

  // Live 86'd / Out-of-Stock map: flags a product ONLY when a linked recipe
  // exists and its required ingredients are currently short in stock.
  const outOfStockProductIds = useMemo(() => {
    const out = new Set<number>();
    if (!inventory.recipes || inventory.recipes.length === 0) return out;
    for (const p of products) {
      if (p.category === 'deals') continue;
      if (p.variants && p.variants.length > 0) {
        let checked = 0;
        let shortCount = 0;
        for (const v of p.variants) {
          const prev = previewSaleDeduction({
            id: `oos-${p.id}-${v.label}`,
            items: [{ productName: p.name, name: `${p.name} (${v.label})`, variant: v.label, quantity: 1 }],
          });
          if (!prev.hasMissingRecipe) {
            checked += 1;
            if (prev.hasShortage) shortCount += 1;
          }
        }
        if (checked > 0 && shortCount === checked) out.add(p.id);
      } else {
        const prev = previewSaleDeduction({
          id: `oos-${p.id}`,
          items: [{ productName: p.name, name: p.name, variant: '', quantity: 1 }],
        });
        if (!prev.hasMissingRecipe && prev.hasShortage) out.add(p.id);
      }
    }
    return out;
  }, [products, inventory]);

  // Auto-detect delivery zone & fee from configured Delivery Zones store
  const matchedDeliveryZone = useMemo(() => {
    if (unifiedOrder.orderType !== 'delivery') return null;
    if (!deliveryZonesState.zones.length) return null;
    return matchZone(unifiedOrder.deliveryAddress || '', deliveryZonesState.zones);
  }, [unifiedOrder.orderType, unifiedOrder.deliveryAddress, deliveryZonesState.zones]);

  const liveGuardPreview = useMemo(() => {
    if (unifiedOrder.orderItems.length === 0 || total <= 0) return null;
    return previewSaleDeduction(liveGuardOrder);
  }, [liveGuardOrder, unifiedOrder.orderItems.length, total, inventory]);

  const guardBlocked =
    !!liveGuardPreview &&
    (liveGuardPreview.hasMissingRecipe || liveGuardPreview.hasShortage);

  // Why Proceed to Payment is off, in the cashier's words. The button is disabled
  // for exactly these reasons, so this line is the only explanation on screen.
  const payBlockReason = useMemo(() => {
    if (unifiedOrder.orderItems.length === 0) return 'Add an item to the order first.';
    if (total <= 0) return 'The order total must be greater than zero.';
    if (liveGuardPreview?.hasMissingRecipe) {
      return 'A product in this order has no recipe — add one in Admin ▸ Catalog ▸ Recipes.';
    }
    if (liveGuardPreview?.hasShortage) {
      return 'Stock is short for this order — restock it or reduce the quantity.';
    }
    if (unifiedOrder.orderType === 'dine-in' && (!unifiedOrder.waiterName || !unifiedOrder.tableNumber)) {
      return 'Select a waiter and a table number for this dine-in order.';
    }
    if (
      unifiedOrder.orderType === 'delivery' &&
      (!unifiedOrder.riderName || !unifiedOrder.deliveryPhone || !unifiedOrder.deliveryAddress)
    ) {
      return 'Select a rider and enter the phone number and address for this delivery.';
    }
    return '';
  }, [
    unifiedOrder.orderItems.length,
    unifiedOrder.orderType,
    unifiedOrder.waiterName,
    unifiedOrder.tableNumber,
    unifiedOrder.riderName,
    unifiedOrder.deliveryPhone,
    unifiedOrder.deliveryAddress,
    total,
    liveGuardPreview,
  ]);
  const payDisabled = payBlockReason !== '';

  // Drive the live per-item guard toasts, rebuilt from the CURRENT cart on
  // every change:
  //   • one toast per missing-recipe product/variant (recipe reason)
  //   • one toast per insufficient-stock ingredient (stock reason)
  // Each entry keeps the SAME identity (and stack position) while its item
  // stays blocked, so it stays solidly visible in front persist-until-removed.
  // The moment an offending item leaves the order screen it stops tripping the
  // preview and its toast is retired right here. The bell-drawer block
  // notification stays deduped by signature — one entry per configuration.
  const guardToastSignatureRef = useRef('');
  useEffect(() => {
    // No order on screen (or nothing blocked anymore) → retire all toasts.
    if (!guardBlocked || !liveGuardPreview) {
      // Retire every sileo guard toast — nothing is blocked anymore.
      for (const { sid } of guardSileoToastsRef.current.values()) sileo.dismiss(sid);
      guardSileoToastsRef.current.clear();
      return;
    }

    const next: {
      id: string;
      reason: 'recipe' | 'stock';
      title: string;
      message: string;
      hint: string;
    }[] = [];
    if (liveGuardPreview.hasMissingRecipe) {
      for (const m of liveGuardPreview.missingRecipes) {
        const name = m.name || 'Item';
        next.push({
          id: `recipe|${name}`,
          reason: 'recipe',
          title: 'No Recipe Found',
          // One line: what is missing and where to fix it.
          message: `No recipe is linked to "${name}" — add one in Admin ▸ Catalog ▸ Recipes.`,
          hint: '',
        });
      }
    }
    if (liveGuardPreview.hasShortage) {
      // One toast PER PRODUCT (one variety / flavour) listing ALL ingredients
      // missing in that product — e.g. a burger short on chicken AND cheese
      // shows a single toast naming both, instead of one toast per ingredient.
      // Reuses previewSaleDeduction on just that product's cart lines, so the
      // FIFO shortage math is the exact engine the checkout block uses.
      const seenProducts = new Set<string>();
      const productShortages: { key: string; label: string; items: typeof liveGuardPreview.shortages }[] = [];
      for (const line of liveGuardOrder.items ?? []) {
        const lineName = line.name ?? line.productName ?? 'Item';
        const key = `${line.productName ?? lineName}|${line.variant ?? ''}`;
        if (seenProducts.has(key)) continue;
        seenProducts.add(key);
        const ownLines = (liveGuardOrder.items ?? []).filter(
          (l) => `${l.productName ?? l.name ?? 'Item'}|${l.variant ?? ''}` === key,
        );
        const own = previewSaleDeduction({ ...liveGuardOrder, items: ownLines });
        if (own.hasShortage) {
          productShortages.push({
            key,
            // `name` usually already embeds the variant ("Cheese Lover (Small)"),
            // so only suffix it when it's missing — never "(Small) (Small)".
            label: line.variant && !lineName.toLowerCase().includes(String(line.variant).toLowerCase())
              ? `${lineName} (${line.variant})`
              : lineName,
            items: own.shortages,
          });
        }
      }
      for (const p of productShortages) {
        next.push({
          id: `stock|${p.key}`,
          reason: 'stock',
          title: 'Insufficient Inventory',
          // Only the product-name line — the detailed per-ingredient list and
          // the hint are gone so the toast matches the no-recipe single line.
          message: `There is some missing ingredients for "${p.label}"`,
          hint: '',
        });
      }
      // ponytail: two DIFFERENT products sharing one ingredient can be short
      // together while each alone is fine — those cross-product leftovers fall
      // back to the old per-ingredient toast so nothing is ever hidden.
      const covered = new Set(productShortages.flatMap((p) => p.items.map((s) => s.itemId)));
      const leftovers = liveGuardPreview.shortages.filter((s) => !covered.has(s.itemId));
      if (leftovers.length > 0) {
        const missing = leftovers
          .map((s) => `${s.itemName} — short by ${s.shortBy.toFixed(2)} ${s.unit}`)
          .join('\n');
        next.push({
          id: 'stock|combined',
          reason: 'stock',
          title: 'Insufficient Inventory',
          message: `Missing ingredients across the order:\n${missing}`,
          hint: 'So please restock before selling this item.',
        });
      }
    }
    // Sync sileo with the current breach set: keep each existing toast (same
    // sileo id) while the same problem still exists, re-fire when the message
    // changes (e.g. a bigger quantity deepens a shortage), add new problems,
    // and retire resolved ones. sileo has no update-in-place API, so a changed
    // message is dismissed and re-shown under the same breach id.
    const liveIds = new Set(next.map((t) => t.id));
    for (const t of next) {
      const existing = guardSileoToastsRef.current.get(t.id);
      if (existing && existing.message === t.message) continue;
      if (existing) {
        sileo.dismiss(existing.sid);
        guardSileoToastsRef.current.delete(t.id);
      }
      const sid = sileo.error({
        title: t.title,
        description: (
          <span>
            {t.message.split('\n').map((ln, i) => (
              <span key={i} className="block">{ln}</span>
            ))}
            {/* Recipe toasts carry no hint (only the product-name line). */}
            {t.hint ? <span className="block">{t.hint}</span> : null}
          </span>
        ),
        // Icon — Insufficient Inventory shows the boxes-stacked shipping glyph
        // (public/icons/insufficient.svg); the no-recipe toast keeps the project
        // chef glyph (public/icons/chef.png). BOTH forced black on the <img> so
        // the browser's cached (white-filled) SVG copy can never win. No badge
        // circle on either.
        icon: t.reason === 'stock' ? (
          <img
            src="/icons/insufficient.svg"
            alt=""
            aria-hidden="true"
            className="h-4 w-4"
            style={{ filter: 'brightness(0)' }}
          />
        ) : (
          <img
            src="/icons/chef.png"
            alt=""
            aria-hidden="true"
            className="h-6 w-6"
            style={{ filter: 'brightness(0)' }}
          />
        ),
        // Stock toast = solid yellow card with white text; no-recipe = solid
        // red card, white text, no circle around its icon.
        fill: t.reason === 'stock' ? '#eab308' : '#dc2626',
        styles: t.reason === 'stock' ? {
          badge: 'sileo-stock-badge',
          title: 'sileo-stock-title',
          description: 'sileo-stock-desc',
        } : {
          badge: 'sileo-norecipe-badge',
          title: 'sileo-norecipe-title',
          description: 'sileo-norecipe-desc',
        },
        // Content only opens on hover (no auto-expand timer). sileo already
        // skips autopilot when duration is null — this makes it explicit.
        autopilot: false,
        duration: null,
      });
      guardSileoToastsRef.current.set(t.id, { sid, message: t.message });
    }
    for (const [id, { sid }] of guardSileoToastsRef.current) {
      if (!liveIds.has(id)) {
        sileo.dismiss(sid);
        guardSileoToastsRef.current.delete(id);
      }
    }

    // Bell-drawer notification — still raised ONCE per blocked configuration.
    const reason: 'recipe' | 'stock' = liveGuardPreview.hasMissingRecipe ? 'recipe' : 'stock';
    const names =
      reason === 'recipe'
        ? liveGuardPreview.missingRecipes.map((m) => m.name)
        : liveGuardPreview.shortages.map((s) => `${s.itemName} — short by ${s.shortBy.toFixed(2)} ${s.unit}`);
    const signature = `${reason}|${names.join('|')}|${unifiedOrder.orderItems.length}`;
    if (guardToastSignatureRef.current === signature) return;
    guardToastSignatureRef.current = signature;
    if (reason === 'recipe') {
      addNotification('blocked', 'Recipe Missing', `Cannot proceed — add a recipe first: ${names.join(', ')}`);
    } else {
      addNotification('blocked', 'Insufficient Stock', `Cannot proceed — restock required: ${names.join(', ')}`);
    }
  }, [guardBlocked, liveGuardPreview, unifiedOrder.orderItems.length, addNotification]);

  // These toasts are till-only chrome and they hold their slot on screen until
  // dismissed, so leaving the till — for the Recipes tab, say — must retire them
  // instead of trailing the operator across the app.
  useEffect(
    () => () => {
      for (const { sid } of guardSileoToastsRef.current.values()) sileo.dismiss(sid);
      guardSileoToastsRef.current.clear();
    },
    [],
  );

  // Orders only appear on the Live Orders board when "Pay Now" is clicked.
  // The liveDraftRef tracks the stable identity (invoice/token) for the current
  // cart so Hold → Recall → Pay preserves the same number.
  const liveDraftRef = useRef<{
    orderNumber: number;
    tokenNumber: number;
    createdAt: number;
    businessDate: string;
  } | null>(null);

  // Assign identity when cart first becomes a valid ticket (has items, total > 0,
  // required info per type). This preserves the same invoice/token across
  // Hold → Recall → Pay without mirroring to the live board.
  useEffect(() => {
    if (liveDraftRef.current) return; // Already assigned

    const isValid =
      unifiedOrder.orderItems.length > 0 &&
      total > 0 &&
      (unifiedOrder.orderType !== 'dine-in' ||
        (!!unifiedOrder.waiterName && !!unifiedOrder.tableNumber)) &&
      (unifiedOrder.orderType !== 'delivery' ||
        (!!unifiedOrder.riderName && !!unifiedOrder.deliveryPhone && !!unifiedOrder.deliveryAddress));

    if (isValid) {
      const currentDate = computeBusinessDate(Date.now());
      const { orderNumber, tokenNumber } = nextOrderIdentity(
        ordersRef.current,
        heldOrdersRef.current,
        currentDate,
      );
      liveDraftRef.current = { orderNumber, tokenNumber, createdAt: Date.now(), businessDate: currentDate };
    }
  }, [unifiedOrder.orderItems.length, total, unifiedOrder.orderType, unifiedOrder.waiterName, unifiedOrder.tableNumber, unifiedOrder.riderName, unifiedOrder.deliveryPhone, unifiedOrder.deliveryAddress]);

  // Reactive invoice/token to SHOW for the ticket currently on screen.
  // If this cart already has an assigned draft, show its number; otherwise show
  // the number the next ticket will be handed — both derived from the persisted
  // store so the header never shows a stale or reset value after a reload.
  const previewIdentity = useMemo(() => {
    const draft = liveDraftRef.current;
    if (draft) return { orderNumber: draft.orderNumber, tokenNumber: draft.tokenNumber };
    return nextOrderIdentity(completedOrders, heldOrders);
  }, [completedOrders, heldOrders]);

  // Apply a managed rule to the current order, tagging it with the rule id/name
  // so the finalized order links back to the rule (and the admin Usage tab).
  const applyDiscountRule = (rule: PosDiscount) => {
    const type = rule.type as 'percentage' | 'fixed';
    setDiscountType(type);
    setDiscountInput(String(rule.value));
    updateOrder({ discount: { type, value: rule.value, id: rule.id, name: rule.name } });
    addNotification('discount', 'Discount Applied', `${rule.name} applied to the current order.`);
    setShowDiscountModal(false);
  };

  // The order currently shown in the receipt panel: a selected history order
  // takes priority, otherwise the just-completed order (so its receipt stays
  // visible after payment), otherwise the live order being built.
  const displayOrder = selectedHistoryOrder ?? lastCompletedOrder ?? null;
  // The customer sees this checkout only, never a receipt selected from history.
  const customerCart = unifiedOrder.orderItems.length > 0;
  const savedCustomerReceipt = lastCompletedOrder ? completedOrders.find(order => order.orderNumber === lastCompletedOrder.orderNumber && order.timestamp === lastCompletedOrder.timestamp) : null;
  const customerReceipt = savedCustomerReceipt && ['PAID', 'PARTIAL', 'UNPAID'].includes(savedCustomerReceipt.status) ? savedCustomerReceipt : null;
  useCustomerDisplay({
    items: customerCart ? unifiedOrder.orderItems : customerReceipt?.items ?? [],
    subtotal: customerCart ? subtotal : customerReceipt?.subtotal ?? 0,
    discount: customerCart ? discountAmount : customerReceipt?.discount?.amount ?? 0,
    tax: customerCart ? orderTax.amount : customerReceipt?.tax?.amount ?? 0,
    service: customerCart ? additionalDisplayCharges(subtotal, discountAmount, orderTax.amount, total) : customerReceipt ? additionalDisplayCharges(customerReceipt.subtotal, customerReceipt.discount?.amount ?? 0, customerReceipt.tax?.amount ?? 0, customerReceipt.total) : 0,
    total: customerCart ? total : customerReceipt?.total ?? 0,
    currency: getCurrency().code,
    view: customerCart ? 'cart' : customerReceipt ? 'receipt' : 'idle',
    status: customerCart ? 'UNPAID' : customerReceipt?.status === 'PAID' ? 'PAID' : customerReceipt?.status === 'PARTIAL' ? 'PARTIAL' : 'UNPAID',
    orderNumber: customerCart ? undefined : customerReceipt?.orderNumber,
    tokenNumber: customerCart ? undefined : customerReceipt?.tokenNumber,
  });
  const isBuildingOrder = !displayOrder;
  // An empty ticket has nothing to print: no invoice number, no token, no
  // "awaiting payment" — the panel says so instead of showing a blank slip.
  const showDraftSlip = !!displayOrder || unifiedOrder.orderItems.length > 0;

  // The order's token lines, grouped by category once, so the stack shown on screen
  // and the print-only stacks are built from the same data.
  const tokenData = useMemo(() => {
    if (!displayOrder) return null;
    const orderItems = displayOrder.items as Array<{ name: string; quantity: number; price: number; total: number; notes?: string; category?: string; dealItems?: string[]; dealComponents?: { productName?: string; name: string; variant?: string; quantity: number }[] }>;
    const tokenItems = expandCategoryTokenItems(
      orderItems.filter((it) => !(it as { course?: number }).course || (it as { fired?: boolean }).fired),
    );
    const groups = new Map<string, typeof tokenItems>();
    for (const it of tokenItems) {
      const cat = it.category || 'General';
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat)!.push(it);
    }
    return {
      groups,
      categories: [...groups.keys()],
      orderBP: `BP-${String(displayOrder.orderNumber).padStart(5, '0')}`,
    };
  }, [displayOrder]);

  // Deliberately not memoised: a printer added in Settings must route the very next
  // ticket without the till having to remount.
  const tokenBatches = tokenData
    ? routeTokensToPrinters(tokenData.categories, getBusinessSettings().printers)
    : [];

  /**
   * ONE category's ticket. This is the unit of printing: each category is captured, fed
   * and cut as its own job, which is what a kitchen line expects — a burger ticket and a
   * shawarma ticket are two pieces of paper, not one long one.
   *
   * Shared by the stack the cashier sees and the print-only nodes, so paper cannot drift
   * from screen — the reason this screen prints its own DOM at all.
   */
  const renderTokenCard = (cat: string) => {
    if (!tokenData) return null;
    const items = tokenData.groups.get(cat) ?? [];
    return (
      <div className="rounded p-3 mt-3 mb-3 bg-gray-50">
        <p className="text-center font-bold text-[13px] text-black">{brand.name.toUpperCase()}</p>
        <p className="text-center text-[10px] font-bold text-red-600">Pickup Token</p>
        <p className="text-center font-bold text-[13px] text-black">{tokenData.orderBP}-{cat.toUpperCase()}</p>
        <div className="border border-gray-500 rounded px-2 py-0.5 mt-1 text-center">
          <p className="text-[10px] font-bold">{cat.toUpperCase()}</p>
        </div>
        <div className="flex justify-between mt-1 text-[11px] font-semibold border-b border-gray-400 pb-0.5">
          <span>ITEM</span><span>QTY</span>
        </div>
        {items.map((it, i) => (
          <div key={i} className="flex justify-between text-[11px] font-semibold">
            <span>{it.name}</span><span>{it.quantity}</span>
          </div>
        ))}
      </div>
    );
  };

  /** The whole stack on screen: the heading plus every category's card, solid rules between. */
  const renderTokenStack = (cats: string[]) => {
    if (!tokenData) return null;
    return (
      <div className="mt-2 border-t-2 border-gray-400 pt-2 mx-3">
        <p className="text-[11px] font-bold text-center mb-1">Category Tokens</p>
        {cats.map((cat, idx) => (
          <div key={cat}>
            {idx > 0 && <div className="border-t-2 border-gray-400 mx-3"></div>}
            {renderTokenCard(cat)}
          </div>
        ))}
      </div>
    );
  };

  // Print the receipt exactly as the third screen shows it — the node itself goes into
  // the hidden iframe, so there is no second copy of the layout to keep in step.
  const handlePrintReceipt = useCallback(() => {
    // Poppins on the paper only; the third screen keeps the app's own font.
    if (receiptPrintRef.current) void printScreenNode(receiptPrintRef.current, 'Receipt', undefined, undefined, 'Poppins, sans-serif');
    // Control trail: this button only exists once a ticket is settled, so every
    // sheet it fires is logged (first recorded print = ordinal 1).
    if (displayOrder?.orderNumber) {
      recordReprint({
        kind: 'receipt',
        orderNumber: displayOrder.orderNumber,
        orderType: displayOrder.orderType,
        tokenNumber: displayOrder.tokenNumber ?? null,
        tickets: 1,
      });
    }
  }, [displayOrder]);

  // One job per CATEGORY per attached printer, awaited in order: `printViaHiddenIframeHTML`
  // removes every print iframe when it starts and the shell serialises its own spooler
  // queue, so firing tickets in parallel would lose one. Awaiting keeps the paper in order.
  //
  // Pixels first, because that is the ticket the cashier is looking at; ESC/POS text stays
  // behind it for a unit that rejects the raster command, and the rendered page as the last
  // resort — a ticket on the wrong path beats no ticket.
  const handlePrintCategoryTokens = async () => {
    for (const batch of tokenBatches) {
      for (const cat of batch.categories) {
        const node = tokenCardRefs.current[`${batch.printer.id}|${cat}`];
        const bytes = escPosTokenJob(batch.printer.widthMm, [
          {
            heading: brand.name,
            kind: 'PICKUP TOKEN',
            code: `${tokenData?.orderBP ?? ''}-${cat}`,
            category: cat,
            items: (tokenData?.groups.get(cat) ?? []).map((it) => ({ name: it.name, quantity: it.quantity })),
          },
        ]);

        if (batch.printer.device) {
          const res = await writeToDevice(batch.printer.device, bytes);
          if (res.ok) continue;
          console.warn('[print] serial station failed, falling back:', res.error);
        }
        if (node && hasImagePrint()) {
          await printScreenNode(node, `Token ${cat}`, batch.printer.widthMm, batch.printer.printerName);
          continue;
        }
        if (hasRawPrint()) {
          const res = await printRawOnDesktop({ bytes, title: `Token ${cat}`, printerName: batch.printer.printerName });
          if (res?.ok) continue;
          console.warn('[print] raw queue job failed, falling back to the rendered page:', res?.error);
        }
        if (node) await printScreenNode(node, `Token ${cat}`, batch.printer.widthMm, batch.printer.printerName);
      }
    }
    // Control trail: one logged event for the stack, carrying how many tickets
    // it routed, so a second press of this button is visible on its own line.
    const sheets = tokenBatches.reduce((n, b) => n + b.categories.length, 0);
    if (displayOrder?.orderNumber && sheets > 0) {
      recordReprint({
        kind: 'token',
        orderNumber: displayOrder.orderNumber,
        orderType: displayOrder.orderType,
        tokenNumber: displayOrder.tokenNumber ?? null,
        tickets: sheets,
      });
    }
  };

  // Auto-detect SPEEDX-200 / 80mm thermal printer on mount. The result is
  // stored in localStorage so subsequent prints use the same paper size.
  useEffect(() => {
    detectAndStorePrinter();
  }, []);

  // ---- Accessibility settings -> live UI effects ----
  // Text Scale sets a base zoom; Tablet Mode bumps it further for bigger touch targets.
  const baseScale = textScale === 'small' ? 1 : textScale === 'medium' ? 1.02 : 1.05;
  const accessScale = tabletMode ? baseScale + 0.12 : baseScale;
  // Final zoom = responsive fit-to-viewport scale * accessibility preference.
  // The UI renders at its true designed size (no arbitrary shrink) so type and
  // touch targets stay at their intended, legible sizes on every screen.
  // COMPONENT_SHRINK renders every component 10% smaller (0.9x) while keeping
  // all layout/proportions otherwise unchanged.
  const COMPONENT_SHRINK = 0.81;
  const finalScale = viewportScale * accessScale * COMPONENT_SHRINK;

  // Drawer heights in style px, derived from the measured ticket-panel height
  // by dividing out each drawer's zoom chain (access-root zoom, plus the extra
  // 0.93 some panels carry; the customer drawer's counter-zoomed parent nets
  // to just its own 0.93). Falls back to the fixed tall height before the
  // first measurement lands.
  const drawerHZ = ticketPanelH > 0 ? `${ticketPanelH / (finalScale * 0.93)}px` : 'min(920px, 96vh)';
  // Drawer top margins match the ticket panel's own top offset (screen px
  // divided back through the same zoom chains); with heights already equal,
  // the bottom margins then match too. Laptop layout only — below lg the
  // panel stacks and centering ('auto') takes over again. The customer
  // drawer keeps its fixed height and centered margins instead.
  const drawerTopZ = ticketPanelTop > 0 && windowWidth >= 1024 ? `${ticketPanelTop / (finalScale * 0.93)}px` : 'auto';

  // Wrapper classes toggled by the accessibility switches. Actual styling lives
  // in the injected <style> block below so it can reach deeply nested elements.
  const accessRootClass = [
    'access-root',
    highContrast ? 'access-contrast' : '',
    dyslexiaFont ? 'access-dyslexia' : '',
    reduceMotion ? 'access-reduce-motion' : '',
  ]
    .filter(Boolean)
    .join(' ');

  // CSS that applies the accessibility preferences across the whole screen.
  const accessStyle = `
    .access-root {
      zoom: ${finalScale};
      height: calc(100vh / ${finalScale});
      overflow: hidden;
    }
    .access-dyslexia, .access-dyslexia * {
      font-family: 'Comic Sans MS', 'Trebuchet MS', 'Segoe UI', Verdana, sans-serif !important;
      letter-spacing: 0.02em;
      word-spacing: 0.06em;
    }
    .access-contrast { background: var(--background) !important; }
    .access-contrast .text-gray-400,
    .access-contrast .text-gray-500,
    .access-contrast .text-gray-600,
    .access-contrast .text-gray-700 { color: var(--foreground) !important; }
    .access-contrast .border-gray-100,
    .access-contrast .border-gray-200,
    .access-contrast .border-gray-300 { border-color: var(--foreground) !important; }
    .access-contrast .bg-gray-50,
    .access-contrast .bg-gray-100 { background-color: var(--background) !important; }
    .access-reduce-motion, .access-reduce-motion * {
      transition: none !important;
      animation: none !important;
      scroll-behavior: auto !important;
    }
    /* Remove font weight from the cashier's key inputs so they render at a
       plain normal weight instead of semibold/bold. */
    .access-root input,
    .access-root select,
    .access-root textarea {
      font-weight: 400 !important;
    }
  `;

  // Order-type row: only the buttons the owner keeps switched on in
  // Settings ▸ Order types. With all four on, the row is icons exactly as it has
  // always been; the moment one is hidden the survivors print their label, so a
  // three- or two-button row never reads as a tile that failed to load.
  const visibleOrderTypes = (['dine-in', 'takeaway', 'delivery'] as const).filter((t) =>
    tillButtonTypeEnabled(t),
  );
  const reservationVisible = tillButtonTypeEnabled('reservation');
  const orderTypesAsIcons = visibleOrderTypes.length === 3 && reservationVisible;
  const orderTypeLabel = (t: 'dine-in' | 'takeaway' | 'delivery') =>
    t === 'dine-in' ? 'Dine In' : t === 'takeaway' ? 'Takeaway' : 'Delivery';

  // A ticket restored from the draft key must not sit in a type the owner has
  // since switched off: its button is gone, so nothing on screen could move it
  // back. Re-home it on the first type that is still on.
  useEffect(() => {
    const current = unifiedOrder.orderType;
    if (current && !tillButtonTypeEnabled(current)) {
      updateOrder({ orderType: firstVisibleOrderType() });
    }
  }, [
    unifiedOrder.orderType,
    tillButtonTypeEnabled('dine-in'),
    tillButtonTypeEnabled('takeaway'),
    tillButtonTypeEnabled('delivery'),
    updateOrder,
  ]);

  // Global cashier keyboard shortcuts — fast hands-on-keyboard POS workflow.
  // F-keys and Escape work anytime; single-key / Alt combos ignore active text inputs.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable),
      );

      if (e.key === 'Escape') {
        setShowShortcutsModal(false);
        setShowAccessibilityModal(false);
        setShowDiscountModal(false);
        setShowPaymentModal(false);
        setShowPaymentHistoryModal(false);
        setShowHeldOrdersModal(false);
        setShowHistoryModal(false);
        setShowAlertsModal(false);
        setShowBuzzerModal(false);
        setShowCustomerDrawer(false);
        setDrawerCustomer(null);
        setVariantProduct(null);
        setDealProduct(null);
        setSaleBlockNotice(null);
        setMenuDropdownOpen(false);
        return;
      }

      if (e.key === 'F2') {
        e.preventDefault();
        payBtnRef.current?.click();
        return;
      }
      if (e.key === 'F3') {
        e.preventDefault();
        holdBtnRef.current?.click();
        return;
      }
      if (e.key === 'F4') {
        e.preventDefault();
        setShowDiscountModal((v) => !v);
        return;
      }
      if (e.key === 'F6') {
        e.preventDefault();
        setShowHeldOrdersModal((v) => !v);
        return;
      }
      if (e.key === 'F7') {
        e.preventDefault();
        setShowHistoryModal((v) => !v);
        return;
      }
      if (e.key === 'F8') {
        e.preventDefault();
        printSlipBtnRef.current?.click();
        return;
      }
      if (e.key === 'F9') {
        e.preventDefault();
        printTokenBtnRef.current?.click();
        return;
      }

      if (inField) return;

      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShowShortcutsModal((v) => !v);
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === '1' && tillButtonTypeEnabled('dine-in')) {
          e.preventDefault();
          updateOrder({ orderType: 'dine-in' });
          updatePreference('dine-in');
          setShowReservationPanel(false);
        } else if (k === '2' && tillButtonTypeEnabled('takeaway')) {
          e.preventDefault();
          updateOrder({ orderType: 'takeaway' });
          updatePreference('takeaway');
          setShowReservationPanel(false);
        } else if (k === '3' && tillButtonTypeEnabled('delivery')) {
          e.preventDefault();
          updateOrder({ orderType: 'delivery' });
          updatePreference('delivery');
          setShowReservationPanel(false);
        } else if (k === 'a') {
          e.preventDefault();
          setShowAlertsModal((v) => !v);
        } else if (k === 'b') {
          e.preventDefault();
          setShowBuzzerModal((v) => !v);
        } else if (k === 'c') {
          e.preventDefault();
          clearCartBtnRef.current?.click();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [updateOrder, updatePreference]);

  return (
    <div className={accessRootClass}>
      <style>{accessStyle}</style>
      <style>{selectStyle}</style>
      <div className="flex flex-col h-full bg-gray-50">
      {/* Over-time detection, the buzzer and the on-screen popup live in the
          always-mounted <OverdueAlertWatcher /> (mounted at the app root) so the
          alert fires on every screen. The cashier only renders the same shared
          over-time alerts inside the bell drawer below. */}
      {/* HEADER - Unified Top Bar */}
      <header className="bg-black text-white px-4 py-2 flex flex-wrap items-center justify-between gap-y-1.5" style={{ zoom: 0.93 }}>
        {/* Left: who is on this till, whether a shift is open, and the time */}
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[12px] font-semibold truncate" title={`Signed in as ${operatorName}`}>
            {operatorName}
          </span>
          {activeShift && (() => {
            const b = openBreakOf(activeShift);
            return b ? (
              <span className="inline-flex h-6 shrink-0 items-center whitespace-nowrap px-2 leading-none rounded-full text-[10px] font-semibold tracking-wide bg-amber-500 text-white" title={`On break since ${new Date(b.startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}>
                On Break · {b.byName ?? operatorName} · {Math.round((Date.now() - b.startAt) / 60000)}m
              </span>
            ) : null;
          })()}
          {!isOnline && (
            <span className="h-6 px-2 rounded-full text-[10px] font-semibold tracking-wide bg-red-600 text-white" title="No internet — sales are saved on this device">Offline</span>
          )}
          {clockLabel && (
            <span className="text-[11px] text-white/70 tabular-nums">{clockLabel}</span>
          )}
        </div>
        {/* Right: Action Buttons */}
        <div className="flex items-center gap-1.5">
          <ThemeToggle />
          {onBackToDashboard && (
            <button
              onClick={onBackToDashboard}
              aria-label="Back to Dashboard"
              className="flex items-center justify-center p-2 bg-white text-black rounded-lg border border-gray-200 shadow-sm transition-all duration-200 hover:bg-gray-50 hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 active:shadow-sm">
              <img src="/images/analysis.png" alt="" aria-hidden="true" className="w-5 h-5" />
            </button>
          )}
          <div className="relative">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  onClick={() => setShowAlertsModal((prev) => !prev)}
                  className="relative flex items-center gap-1.5 h-10 px-2.5 bg-white text-black rounded-lg font-semibold text-xs border border-gray-200 shadow-sm transition-all duration-200 hover:bg-gray-50 hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 active:shadow-sm">
                  <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/image-5FbI7BCUPWph7sixzOL34kOJ5XoNLf.png" alt="Alert" className="w-4 h-4" />
                  Alerts
                  {unreadCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>
                <p>System Alert & Notification</p>
              </TooltipContent>
            </Tooltip>

            {/* Alerts Drawer */}
            {showAlertsModal && (
              <>
                {/* Overlay */}
                <div
                  className="fixed inset-0 bg-black/40 z-40"
                  onClick={() => setShowAlertsModal(false)}
                />

                {/* Drawer - Left Side */}
                <div className="fixed inset-0 z-50 flex items-center" onClick={() => setShowAlertsModal(false)}>
                  <style>{`
                    .scrollbar-hide::-webkit-scrollbar {
                      display: none;
                    }
                    .scrollbar-hide {
                      -ms-overflow-style: none;
                      scrollbar-width: none;
                    }
                    @keyframes slideInFromLeft {
                      from {
                        transform: translateX(-100%);
                      }
                      to {
                        transform: translateX(0);
                      }
                    }
                    .drawer-slide-in {
                      animation: slideInFromLeft 0.3s ease-out;
                    }
                  `}</style>
                  <div className="bg-white shadow-2xl w-96 overflow-hidden flex flex-col transform transition-all duration-300 ease-out drawer-slide-in" style={{ maxWidth: 'calc(100vw - 20px)', width: '450px', height: drawerHZ, marginTop: drawerTopZ, marginBottom: 'auto', marginLeft: '10px', marginRight: '-15px', borderRadius: 'var(--radius-sm)' }} onClick={(e) => e.stopPropagation()}>
                    {/* Drawer Header */}
                    <div className="flex items-center justify-between px-4 py-[15px] bg-black text-white">
                      <h2 className="font-bold text-[14px] ml-[4px]">Alerts &amp; Notifications</h2>
                      <div className="flex items-center gap-3">
                        {unreadCount > 0 && (
                          <button
                            onClick={markAllNotificationsRead}
                            className="text-white/70 hover:text-white text-[11px] font-semibold transition-colors"
                          >
                            Mark all read ({unreadCount})
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Drawer Content */}
                    {regularNotifications.length === 0 ? (
                      <div className="flex-1 px-8 pt-2 pb-4 flex items-center justify-center text-center h-full">
                        <p className="text-[11px] font-medium text-slate-500">No notifications yet</p>
                      </div>
                    ) : (
                      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 scrollbar-hide">
                        {regularNotifications.map((notif) => (
                          <div
                            key={notif.id}
                            onClick={() => markNotificationRead(notif.id)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                markNotificationRead(notif.id);
                              }
                            }}
                            className={`group relative flex-shrink-0 overflow-hidden rounded-lg border p-3 pl-4 shadow-sm hover:shadow-md transition-all cursor-pointer ${
                              notif.read
                                ? 'border-gray-200 bg-white hover:border-gray-300'
                                : 'border-red-200 bg-red-50/60 hover:border-red-300'
                            }`}
                          >
                            {!notif.read && (
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-0 h-full w-1 bg-red-500"
                              />
                            )}
                            {notif.overdue ? (
                              <div className="flex items-start gap-2.5">
                                {/* Icon column — matched to the order type */}
                                <img
                                  src={
                                    notif.overdue.orderType === 'delivery'
                                      ? '/icons/delivery.png'
                                      : notif.overdue.orderType === 'takeaway'
                                        ? '/icons/takeaway.png'
                                        : '/icons/dine-in.png'
                                  }
                                  alt={notif.overdue.orderType}
                                  className="flex-shrink-0 w-9 h-9 self-center mix-blend-multiply"
                                />
                                {/* Text column */}
                                <div className="flex-1 min-w-0">
                                  {/* Layer 1: title + OVERDUE chip, timestamp pinned right */}
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                      {!notif.read && (
                                        <span aria-hidden="true" className="flex-shrink-0 h-1.5 w-1.5 rounded-full bg-red-500" />
                                      )}
                                      <h4 className={`text-[11px] truncate ${notif.read ? 'font-semibold text-slate-700' : 'font-bold text-slate-900'}`}>{notif.title}</h4>
                                      <span className={`flex-shrink-0 px-1.5 py-0.5 rounded text-[9px] font-bold ${notificationChipClass(notif.type)}`}>
                                        {notificationTypeLabel(notif.type)}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-shrink-0">
                                      <span
                                        className="text-[10px] font-medium text-gray-400 tabular-nums text-right"
                                        title={new Date(notif.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                      >
                                        {formatRelativeTime(notif.timestamp)}
                                      </span>
                                    </div>
                                  </div>
                                  {/* Layer 2: order identity — resolve the table from the LIVE
                                      order in the shared store first. `notif.overdue.tableNumber`
                                      is frozen at the instant the alert was raised, so an alert
                                      stored before the table was picked (or before that field
                                      existed) has none — which is why a dine-in buzzer could show
                                      a bare "ORD-00045". Looking the ticket up by
                                      orderNumber+createdAt always yields its current table. */}
                                  {(() => {
                                    const baseLabel = notif.invoiceLabel
                                      ? notif.invoiceLabel.split(' • ')[0]
                                      : notif.overdue
                                        ? `BP-${String(notif.overdue.orderNumber).padStart(5, '0')}`
                                        : '';
                                    if (!baseLabel) return null;
                                    const liveOrder = notif.overdue
                                      ? completedOrders.find(
                                          (o) =>
                                            o.orderNumber === notif.overdue!.orderNumber &&
                                            o.createdAt === notif.overdue!.createdAt,
                                        )
                                      : undefined;
                                    const label = invoiceLabelWithTable(
                                      baseLabel,
                                      liveOrder?.orderType ?? notif.overdue?.orderType,
                                      (typeof liveOrder?.tableNumber === 'string'
                                        ? liveOrder.tableNumber
                                        : undefined) ?? notif.overdue?.tableNumber,
                                    );
                                    return (
                                      <div className="mt-1 flex items-center gap-2 text-[10px] font-medium text-gray-400">
                                        <span className="text-gray-500">{label}</span>
                                      </div>
                                    );
                                  })()}
                                  {/* Layer 3: action buttons — resolve (per order type) or dismiss.
                                      The long message is dropped so the card keeps the same
                                      minimal height as every other notification. */}
                                  <div className="mt-1.5 flex items-center gap-2">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        resolveOverdueOrder(notif.id, notif.overdue!);
                                      }}
                                      className="px-2 py-1 rounded-md bg-green-600 text-white text-[10px] font-bold hover:bg-green-700 transition-colors"
                                    >
                                      Mark {overdueActionLabel(notif.overdue!.orderType)}
                                    </button>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        cancelOverdueOrder(notif.id, notif.overdue!);
                                      }}
                                      className="px-2 py-1 rounded-md bg-white text-slate-700 text-[10px] font-bold border border-gray-300 hover:bg-gray-100 transition-colors"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ) : notif.meta ? (
                              <div className="flex items-start gap-2.5">
                                {/* Icon column — dine-in/takeaway/delivery orders get their glyph, everything else the cart icon */}
                                <img
                                  src={
                                    notif.meta.orderTypeLabel.toLowerCase().includes('takeaway')
                                      ? '/icons/takeaway.png'
                                      : notif.meta.orderTypeLabel.toLowerCase().includes('delivery')
                                        ? '/icons/delivery.png'
                                        : notif.meta.orderTypeLabel.toLowerCase().includes('dine')
                                          ? '/icons/dine-in.png'
                                          : 'https://hebbkx1anhila5yf.public.blob.vercel-storage.com/BCart-HtTIC7DEBxHkifZROvV3DeCzygdjyQ.png'
                                  }
                                  alt={notif.meta.orderTypeLabel}
                                  className="flex-shrink-0 w-9 h-9 self-center mix-blend-multiply"
                                />
                                {/* Text column */}
                                <div className="flex-1 min-w-0">
                                  {/* Layer 1: title + status pill, timestamp pinned right */}
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                      {!notif.read && (
                                        <span aria-hidden="true" className="flex-shrink-0 h-1.5 w-1.5 rounded-full bg-red-500" />
                                      )}
                                      <h4 className={`text-[11px] truncate ${notif.read ? 'font-semibold text-slate-700' : 'font-bold text-slate-900'}`}>{notif.meta.orderTypeLabel}</h4>
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-shrink-0">
                                      <span
                                        className="text-[10px] font-medium text-gray-400 tabular-nums text-right"
                                        title={new Date(notif.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                      >
                                        {formatRelativeTime(notif.timestamp)}
                                      </span>
                                    </div>
                                  </div>
                                  {/* Layer 2: order number only — the table lives in the metrics
                                      row below for these order notifications. (The overdue/buzzer
                                      card above keeps the table appended to its order number.) */}
                                  <div className="mt-1 flex items-center gap-2 text-[10px] font-medium text-gray-400">
                                    <span className="text-gray-500">{notif.meta.orderNoLabel}</span>
                                  </div>
                                  {/* Layer 3: table (dine-in only), items, total, amount paid */}
                                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-medium text-slate-600">
                                    {notif.meta.tableLabel && (
                                      <>
                                        <span className="font-semibold text-slate-900">{notif.meta.tableLabel}</span>
                                        <span className="text-gray-300">|</span>
                                      </>
                                    )}
                                    <span className="text-slate-500">{notif.meta.itemCount} {notif.meta.itemCount === 1 ? 'item' : 'items'}</span>
                                    <span className="text-gray-300">|</span>
                                    <span>Total: <span className="font-semibold text-slate-900">{getCurrency().symbol} {notif.meta.total.toFixed(0)}</span></span>
                                    <span className="text-gray-300">|</span>
                                    <span>Paid: <span className="font-semibold text-green-600">{getCurrency().symbol} {(notif.meta.total - notif.meta.pending).toFixed(0)}</span></span>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-start gap-2.5">
                                {/* Icon column — refunds use the black delete icon, everything else the cart icon */}
                                {notif.type === 'refunded' ? (
                                  <span className="flex-shrink-0 w-9 h-9 self-center flex items-center justify-center">
                                    <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px] brightness-0" />
                                  </span>
                                ) : (
                                  <img
                                    src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/BCart-HtTIC7DEBxHkifZROvV3DeCzygdjyQ.png"
                                    alt="Order"
                                    className="flex-shrink-0 w-9 h-9 self-center mix-blend-multiply"
                                  />
                                )}
                                {/* Text column */}
                                <div className="flex-1 min-w-0">
                                  {/* Layer 1: title + type chip, timestamp pinned right */}
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                      {!notif.read && (
                                        <span aria-hidden="true" className="flex-shrink-0 h-1.5 w-1.5 rounded-full bg-red-500" />
                                      )}
                                      <h4 className={`text-[11px] truncate ${notif.read ? 'font-semibold text-slate-700' : 'font-bold text-slate-900'}`}>{notif.title}</h4>
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-shrink-0">
                                      <span
                                        className="text-[10px] font-medium text-gray-400 tabular-nums text-right"
                                        title={new Date(notif.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                      >
                                        {formatRelativeTime(notif.timestamp)}
                                      </span>
                                    </div>
                                  </div>
                                  {/* Layer 2: invoice number (order-number position) */}
                                  {notif.invoiceLabel && (
                                    <div className="mt-1 flex items-center gap-2 text-[10px] font-medium text-gray-400">
                                      <span className="text-gray-500">{notif.invoiceLabel}</span>
                                    </div>
                                  )}
                                  {/* Layer 3: message */}
                                  <p className="mt-1 text-[10px] text-gray-600 leading-relaxed">{notif.message}</p>
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Live Order Buzzer — dedicated drawer for over-time order alerts */}
          <div className="relative">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  onClick={() => setShowBuzzerModal((prev) => !prev)}
                  className="relative flex items-center gap-1.5 h-10 px-2.5 bg-white text-black rounded-lg font-semibold text-xs border border-gray-200 shadow-sm transition-all duration-200 hover:bg-gray-50 hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 active:shadow-sm">
                  <img src="/icons/live-orders.png" alt="" aria-hidden="true" className={`w-4 h-4 mix-blend-multiply ${buzzerNotifications.length > 0 ? 'animate-pulse' : ''}`} />
                  Live Orders
                  {(() => { const c = completedOrders.filter((o) => o.waiterName && o.status !== 'PAID' && o.status !== 'CANCELLED' && o.status !== 'REVERSED' && o.status !== 'REFUNDED').length; return c > 0 ? (<span className="ml-0.5 inline-flex min-w-[16px] h-4 px-1 items-center justify-center rounded-full bg-amber-500 text-white text-[10px] font-bold" title="Orders placed by waiters">{c}</span>) : null; })()}
                  {buzzerNotifications.length > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold">
                      {buzzerNotifications.length > 99 ? '99+' : buzzerNotifications.length}
                    </span>
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>
                <p>Live Order Buzzer</p>
              </TooltipContent>
            </Tooltip>

            {/* Buzzer Drawer */}
            {showBuzzerModal && (
              <>
                {/* Overlay */}
                <div
                  className="fixed inset-0 bg-black/40 z-40"
                  onClick={() => setShowBuzzerModal(false)}
                />

                {/* Drawer - Left Side */}
                <div className="fixed inset-0 z-50 flex items-center" onClick={() => setShowBuzzerModal(false)}>
                  <style>{`
                    .scrollbar-hide::-webkit-scrollbar {
                      display: none;
                    }
                    .scrollbar-hide {
                      -ms-overflow-style: none;
                      scrollbar-width: none;
                    }
                    @keyframes slideInFromLeft {
                      from {
                        transform: translateX(-100%);
                      }
                      to {
                        transform: translateX(0);
                      }
                    }
                    .drawer-slide-in {
                      animation: slideInFromLeft 0.3s ease-out;
                    }
                  `}</style>
                  <div className="bg-white shadow-2xl w-96 overflow-hidden flex flex-col transform transition-all duration-300 ease-out drawer-slide-in" style={{ maxWidth: 'calc(100vw - 20px)', width: '450px', height: drawerHZ, marginTop: drawerTopZ, marginBottom: 'auto', marginLeft: '10px', marginRight: '-15px', borderRadius: 'var(--radius-sm)' }} onClick={(e) => e.stopPropagation()}>
                    {/* Drawer Header */}
                    <div className="flex items-center justify-between px-4 py-[15px] bg-black text-white">
                      <h2 className="font-bold text-[14px] ml-[4px] flex items-center gap-2">
                        <BellRing className="w-4 h-4" />
                        Live Order Buzzer ({buzzerNotifications.length})
                      </h2>
                      <div className="flex items-center gap-3">
                        {buzzerUnreadCount > 0 && (
                          <button
                            onClick={markAllBuzzerNotificationsRead}
                            className="text-white/80 hover:text-white text-[11px] font-semibold transition-colors"
                          >
                            Mark all read ({buzzerUnreadCount})
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Drawer Content */}
                    {buzzerNotifications.length === 0 ? (
                      <div className="flex-1 px-8 pt-2 pb-4 flex items-center justify-center text-center h-full">
                        <p className="text-[11px] font-medium text-slate-500">No live order alerts yet</p>
                      </div>
                    ) : (
                      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 scrollbar-hide">
                        {buzzerNotifications.map((notif) => (
                          <div
                            key={notif.id}
                            onClick={() => markNotificationRead(notif.id)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                markNotificationRead(notif.id);
                              }
                            }}
                            className={`group relative flex-shrink-0 overflow-hidden rounded-lg border p-3 pl-4 shadow-sm hover:shadow-md transition-all cursor-pointer ${
                              notif.read
                                ? 'border-gray-200 bg-white hover:border-gray-300'
                                : 'border-red-200 bg-red-50/60 hover:border-red-300'
                            }`}
                          >
                            {!notif.read && (
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-0 h-full w-1 bg-red-500"
                              />
                            )}
                            <div className="flex items-start gap-2.5">
                              {/* Icon column — matched to the order type */}
                              <img
                                src={
                                  notif.overdue!.orderType === 'delivery'
                                    ? '/icons/delivery.png'
                                    : notif.overdue!.orderType === 'takeaway'
                                      ? '/icons/takeaway.png'
                                      : '/icons/dine-in.png'
                                }
                                alt={notif.overdue!.orderType}
                                className="flex-shrink-0 w-9 h-9 self-center mix-blend-multiply"
                              />
                              {/* Text column */}
                              <div className="flex-1 min-w-0">
                                {/* Layer 1: title + OVERDUE chip, timestamp pinned right */}
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    {!notif.read && (
                                      <span aria-hidden="true" className="flex-shrink-0 h-1.5 w-1.5 rounded-full bg-red-500" />
                                    )}
                                    <h4 className={`text-[11px] truncate ${notif.read ? 'font-semibold text-slate-700' : 'font-bold text-slate-900'}`}>{notif.title}</h4>
                                    <span className={`flex-shrink-0 px-1.5 py-0.5 rounded text-[9px] font-bold ${notificationChipClass(notif.type)}`}>
                                      {notificationTypeLabel(notif.type)}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 flex-shrink-0">
                                    <span
                                      className="text-[10px] font-medium text-gray-400 tabular-nums text-right"
                                      title={new Date(notif.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                    >
                                      {formatRelativeTime(notif.timestamp)}
                                    </span>
                                  </div>
                                </div>
                                {/* Layer 2: order identity — resolve the table from the LIVE order first */}
                                {(() => {
                                  const baseLabel = notif.invoiceLabel
                                    ? notif.invoiceLabel.split(' • ')[0]
                                    : `BP-${String(notif.overdue!.orderNumber).padStart(5, '0')}`;
                                  const liveOrder = completedOrders.find(
                                    (o) =>
                                      o.orderNumber === notif.overdue!.orderNumber &&
                                      o.createdAt === notif.overdue!.createdAt,
                                  );
                                  const label = invoiceLabelWithTable(
                                    baseLabel,
                                    liveOrder?.orderType ?? notif.overdue!.orderType,
                                    (typeof liveOrder?.tableNumber === 'string'
                                      ? liveOrder.tableNumber
                                      : undefined) ?? notif.overdue!.tableNumber,
                                  );
                                  return (
                                    <div className="mt-1 flex items-center gap-2 text-[10px] font-medium text-gray-400">
                                      <span className="text-gray-500">{label}</span>
                                    </div>
                                  );
                                })()}
                                {/* Layer 3: action buttons — resolve (per order type) or dismiss */}
                                <div className="mt-1.5 flex items-center gap-2">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      resolveOverdueOrder(notif.id, notif.overdue!);
                                    }}
                                    className="px-2 py-1 rounded-md bg-green-600 text-white text-[10px] font-bold hover:bg-green-700 transition-colors"
                                  >
                                    Mark {overdueActionLabel(notif.overdue!.orderType)}
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      cancelOverdueOrder(notif.id, notif.overdue!);
                                    }}
                                    className="px-2 py-1 rounded-md bg-white text-slate-700 text-[10px] font-bold border border-gray-300 hover:bg-gray-100 transition-colors"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <button 
                onClick={() => setShowHeldOrdersModal(true)}
                className="flex items-center gap-1.5 h-10 px-2.5 bg-white text-black rounded-lg font-semibold text-xs border border-gray-200 shadow-sm transition-all duration-200 hover:bg-gray-50 hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 active:shadow-sm">
                <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/pause-SEE5CZnCe3Sk9jjrfzePQ1pnD5jnzC.png" alt="Pause" className="w-3 h-3" />
                Held Orders
              </button>
            </TooltipTrigger>
            <TooltipContent>
              <p>View Paused /Held Orders</p>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <button 
                onClick={() => setShowHistoryModal(true)}
                className="flex items-center gap-1.5 h-10 px-2.5 bg-white text-black rounded-lg font-semibold text-xs border border-gray-200 shadow-sm transition-all duration-200 hover:bg-gray-50 hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 active:shadow-sm">
                <img src="/history.png" alt="History" className="w-4 h-4" />
                History
              </button>
            </TooltipTrigger>
            <TooltipContent>
              <p>View Past Orders</p>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <div className="relative" data-cashier-dropdown>
                <button 
                  onClick={() => setMenuDropdownOpen(!menuDropdownOpen)}
                  className="flex items-center justify-center h-10 px-2 rounded-lg bg-white border border-gray-200 shadow-sm transition-all duration-200 hover:bg-gray-50 hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 active:shadow-sm"
                >
                  <svg className="w-4 h-4 text-black" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="12" cy="5" r="2" />
                    <circle cx="12" cy="12" r="2" />
                    <circle cx="12" cy="19" r="2" />
                  </svg>
                </button>
            
                {menuDropdownOpen && (
                  <div className="absolute right-2 mt-3 w-48 bg-white border border-gray-200 rounded-lg shadow-xl z-50 origin-top-right animate-in fade-in zoom-in-95 slide-in-from-top-2 duration-200">
                    <div className="p-2">
                      {(['customer', 'collection'] as const).map(kind => <button key={kind} type="button"
                        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                        onClick={async () => {
                          setMenuDropdownOpen(false);
                          try {
                            const result = await window.posDesktop?.openDisplay?.(kind);
                            if (!result?.ok) sileo.error({ title: 'Display unavailable', description: result?.error || 'Restart the Tillmatics desktop app to enable display controls.' });
                          } catch { sileo.error({ title: 'Display unavailable', description: 'Check the desktop connection and retry.' }); }
                        }}><Eye className="h-4 w-4 shrink-0" />{kind === 'customer' ? 'Customer display' : 'Collection screen'}</button>)}
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            onClick={() => {
                              setMenuDropdownOpen(false);
                              setShowAccessibilityModal(true);
                            }}
                            className="w-full flex items-center gap-3 px-3 py-2 text-gray-700 hover:bg-gray-100 rounded-lg transition-colors text-sm">
                            <svg className="w-4 h-4 shrink-0" fill="currentColor" viewBox="0 0 512 512" aria-hidden="true">
                              <path d="M256 16a48 48 0 100 96 48 48 0 000-96zm181 121c-3-14-16-22-30-19l-89 20a205 205 0 01-124 0l-89-20c-14-3-27 5-30 19s5 27 19 30l90 20v53l-46 152c-4 14 4 28 18 32s28-4 32-18l45-135 45 135c4 14 18 22 32 18s22-18 18-32l-46-152v-53l90-20c14-3 22-16 19-30z" />
                            </svg>
                            Accessibility
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>Settings</p>
                        </TooltipContent>
                      </Tooltip>
                      <button
                        onClick={() => {
                          setMenuDropdownOpen(false);
                          setShowShortcutsModal(true);
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2 text-gray-700 hover:bg-gray-100 rounded-lg transition-colors text-sm"
                      >
                        <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
                          <rect x="2" y="4" width="20" height="16" rx="2" />
                          <path d="M6 8h.001M10 8h.001M14 8h.001M18 8h.001M8 12h.001M12 12h.001M16 12h.001M7 16h10" />
                        </svg>
                        Shortcuts
                      </button>
                      <div className="border-t border-gray-200 my-1"></div>
                      <button 
                        onClick={() => {
                          resetToDefault();
                          onLogout();
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors text-sm"
                      >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                  Logout
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </TooltipTrigger>
            <TooltipContent>
              <p>Settings</p>
            </TooltipContent>
          </Tooltip>
        </div>
      </header>

      {/* MAIN CONTENT - Three Sections (stacks vertically on small screens, 3-across from lg up) */}
      <div className="flex flex-col flex-1 min-w-0 gap-2 py-4 px-2 overflow-y-auto lg:flex-row lg:overflow-hidden bg-gray-50 dark:bg-neutral-900">
      {/* LEFT SECTION - Product Grid */}
      <ProductCatalogPanel
        searchInputRef={searchInputRef}
        categoryScrollRef={categoryScrollRef}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={setSelectedCategory}
        onScrollCategories={scrollCategories}
        filteredProducts={filteredProducts}
        outOfStockProductIds={outOfStockProductIds}
        productColumns={productColumns}
        finalScale={finalScale}
        onProductClick={handleProductClick}
        favorites={favoriteProducts}
        onSearchEnter={() => { const q = searchQuery.trim().toLowerCase(); if (!q) return; const cleanId = q.startsWith('#') ? q.slice(1) : q; const hit = filteredProducts.find((p) => String(p.id) === cleanId || p.name.toLowerCase() === q) ?? filteredProducts[0]; if (hit) { handleProductClick(hit); setSearchQuery(''); } }}
      />

      {/* MIDDLE SECTION - Order Management */}
        <div ref={ticketPanelRef} className="w-full min-w-0 shrink-0 lg:w-[300px] xl:w-[335px] 2xl:w-[365px] lg:h-full bg-white rounded-2xl border border-gray-200 shadow-sm flex flex-col overflow-hidden">
        <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden" style={{ zoom: 0.93 }}>
        {/* Order Type Selection */}
        <div className="p-3 flex gap-2">
          {visibleOrderTypes.map((type) => {
            const label = orderTypeLabel(type);
            // Reservation view owns the row: while it is on, no ticket type is
            // highlighted even though the ticket itself keeps its type.
            const selected = !showReservationPanel && unifiedOrder.orderType === type;
            return (
            <button
              key={type}
              title={label}
              aria-label={label}
              onClick={() => {
                updateOrder({ orderType: type });
                updatePreference(type);
                setShowReservationPanel(false);
              }}
              style={{ fontSize: '11.7px' }}
              className={`flex-1 px-3 py-1.5 font-semibold transition-all duration-150 flex items-center justify-center rounded-lg ${
                selected
                  ? 'bg-black text-white shadow-sm hover:shadow-md hover:scale-[1.02] active:scale-95'
                  : 'text-gray-700 bg-white border border-gray-300 hover:border-emerald-400 hover:bg-emerald-50 hover:shadow-sm'
              }`}
            >
              {orderTypesAsIcons ? (
                <span className="flex flex-col items-center gap-0.5">
                  <img
                    src={orderTypeIconSrc(type)}
                    alt=""
                    className={`h-6 w-6 ${selected ? 'invert' : 'mix-blend-multiply'}`}
                  />
                </span>
              ) : (
                label
              )}
            </button>
            );
          })}
          {reservationVisible && (
          <button
            onClick={() => setShowReservationPanel((v) => !v)}
            title="Reservation"
            aria-label="Reservation"
            aria-pressed={showReservationPanel}
            style={{ fontSize: '11.7px' }}
            className={`flex-1 px-3 py-1.5 font-semibold transition-all duration-150 flex items-center justify-center rounded-lg ${
              showReservationPanel
                ? 'bg-black text-white shadow-sm hover:shadow-md hover:scale-[1.02] active:scale-95'
                : 'text-gray-700 bg-white border border-gray-300 hover:border-emerald-400 hover:bg-emerald-50 hover:shadow-sm'
            }`}
          >
            {orderTypesAsIcons ? (
              <span className="flex flex-col items-center gap-0.5">
                <img src="/icons/reservation.png" alt="" className={`h-6 w-6 ${showReservationPanel ? 'invert' : 'mix-blend-multiply'}`} />
              </span>
            ) : (
              'Reservation'
            )}
          </button>
          )}
        </div>

        {/* Customer Name & Delivery Fee / Waiter Name — parked while the row is on
            Reservation, so the panel shows the booking form and nothing else. */}
        {!showReservationPanel && (
        <div className="space-y-2 p-3 -mt-1 mb-[18px] h-[130px]">
          {/* Dine-In Controls */}
          {unifiedOrder.orderType === 'dine-in' && (
            <div className="flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-gray-600 block mb-1.5 uppercase text-[10px]">Waiter Name</label>
                  <FloatingSelect
                    value={unifiedOrder.waiterName || ''}
                    placeholder="Select Waiter"
                    clearLabel="Select Waiter"
                    emptyMessage="No waiters configured."
                    size="sm"
                    hideCheck
                    hideChevron
                    weightless
                    noShadow
                    options={waiters.map((waiter) => ({ value: waiter, label: waiter }))}
                    onChange={(val) => updateOrder({ waiterName: val })}
                  />
                </div>
                <div>
                  <label className="font-semibold text-gray-600 block mb-1.5 uppercase text-[10px]">Customer Phone</label>
                  <div className="relative">
                    <input
                      type="tel"
                      value={unifiedOrder.dineInPhone || ''}
                      onChange={(e) => handlePhoneInputChange(e.target.value, 'dine-in')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const ph = (e.currentTarget.value || '').trim();
                          if (ph.length >= 3) {
                            e.preventDefault();
                            const c = findCustomerByPhone(ph);
                            if (c) setDrawerCustomer(c);
                            setShowCustomerDrawer(true);
                          }
                        }
                      }}
                      onFocus={() => {
                        if ((unifiedOrder.dineInPhone || '').trim().length >= 3) {
                          handlePhoneInputChange(unifiedOrder.dineInPhone || '', 'dine-in');
                        }
                      }}
                      placeholder="Enter phone"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:border-gray-400 bg-white text-black text-sm font-semibold transition-colors"
                    />
                    {showCustomerDropdown && customerSuggestions.length > 0 && (
                      <div
                        ref={customerDropdownRef}
                        className="absolute left-0 right-0 top-full z-50 mt-1 w-full max-h-48 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-lg border border-gray-200 bg-white shadow-xl"
                      >
                        {customerSuggestions.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectCustomer(c, 'dine-in');
                            }}
                            onClick={() => handleSelectCustomer(c, 'dine-in')}
                            className="flex w-full items-center px-3 py-2 text-left text-xs font-bold text-gray-900 transition-colors hover:bg-gray-100 cursor-pointer"
                          >
                            {c.phone}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="font-semibold text-gray-600 block mb-1.5 uppercase text-[10px]">
                  Table Number
                  {dineInHoldNote && <span className="normal-case text-red-600"> ({dineInHoldNote})</span>}
                </label>
                <FloatingSelect
                  value={unifiedOrder.tableNumber || ''}
                  placeholder="Choose table"
                  clearLabel="Choose table"
                  hideCheck
                  hideChevron
                  weightless
                  noShadow
                  emptyMessage="No tables configured. Add tables in Admin → Tables."
                  options={tablePickerOptions(dineInTables, tableIsHeld, holdsToday, tablesOnLiveHold)}
                  onChange={(val) => updateOrder({ tableNumber: val })}
                />
              </div>
            </div>
          )}

          {/* Delivery Controls */}
          {unifiedOrder.orderType === 'delivery' && (
            <div className="flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-gray-600 block mb-1.5 uppercase text-[10px]">Rider Name</label>
                  <FloatingSelect
                    value={unifiedOrder.riderName || ''}
                    placeholder="Select Rider"
                    clearLabel="Select Rider"
                    emptyMessage="No riders configured."
                    size="sm"
                    hideCheck
                    hideChevron
                    weightless
                    options={riders.map((rider) => ({ value: rider, label: rider }))}
                    onChange={(val) => updateOrder({ riderName: val })}
                  />
                </div>
                <div>
                  <label className="font-semibold text-gray-600 block mb-1.5 uppercase text-[10px]">Delivery Fee</label>
                  <input 
                    type="text" 
                    value={unifiedOrder.deliveryFee}
                    onChange={(e) => updateOrder({ deliveryFee: e.target.value })}
                    placeholder="0"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20 bg-white text-black text-sm font-semibold transition-colors"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-gray-600 block uppercase text-[10px] mb-1.5">Customer Phone</label>
                  <div className="relative">
                    <input 
                      type="text" 
                      placeholder="Enter phone"
                      value={unifiedOrder.deliveryPhone}
                      onChange={(e) => handlePhoneInputChange(e.target.value, 'delivery')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const ph = (e.currentTarget.value || '').trim();
                          if (ph.length >= 3) {
                            e.preventDefault();
                            const c = findCustomerByPhone(ph);
                            if (c) setDrawerCustomer(c);
                            setShowCustomerDrawer(true);
                          }
                        }
                      }}
                      onFocus={() => {
                        if ((unifiedOrder.deliveryPhone || '').trim().length >= 3) {
                          handlePhoneInputChange(unifiedOrder.deliveryPhone || '', 'delivery');
                        }
                      }}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20 bg-white text-black text-sm font-semibold transition-colors"
                    />
                    {showCustomerDropdown && customerSuggestions.length > 0 && (
                      <div
                        ref={customerDropdownRef}
                        className="absolute left-0 right-0 top-full z-50 mt-1 w-full max-h-48 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-lg border border-gray-200 bg-white shadow-xl"
                      >
                        {customerSuggestions.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectCustomer(c, 'delivery');
                            }}
                            onClick={() => handleSelectCustomer(c, 'delivery')}
                            className="flex w-full items-center px-3 py-2 text-left text-xs font-bold text-gray-900 transition-colors hover:bg-gray-100 cursor-pointer"
                          >
                            {c.phone}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-gray-600 block uppercase text-[10px] mb-1.5">Delivery Address</label>
                  <input 
                    type="text" 
                    placeholder="Delivery address"
                    value={unifiedOrder.deliveryAddress}
                    onChange={(e) => updateOrder({ deliveryAddress: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20 bg-white text-black text-sm font-semibold transition-colors"
                  />
                  {matchedDeliveryZone && (() => {
                    const zoneFee = Math.round(matchedDeliveryZone.feePaisa / 100);
                    const applied = (parseFloat(unifiedOrder.deliveryFee || '0') || 0) === zoneFee;
                    return (
                      <div className="mt-1.5 flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px]">
                        <span className="font-semibold text-emerald-800 truncate">
                          Zone: {matchedDeliveryZone.name} · {getCurrency().symbol} {zoneFee}
                        </span>
                        {applied ? (
                          <span className="font-bold text-emerald-700 shrink-0 ml-2">Applied</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => updateOrder({ deliveryFee: String(zoneFee) })}
                            className="shrink-0 ml-2 rounded bg-emerald-700 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-800 transition-colors"
                          >
                            Apply Fee
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}

          {/* Takeaway Controls */}
          {unifiedOrder.orderType === 'takeaway' && (
            <div className="flex flex-col gap-2.5">
              <div>
                <label className="font-semibold text-gray-600 block uppercase text-[10px] mb-1.5">Customer Phone</label>
                <div className="relative">
                  <input 
                    type="text" 
                    placeholder="Enter phone"
                    value={unifiedOrder.takeawayPhone}
                    onChange={(e) => handlePhoneInputChange(e.target.value, 'takeaway')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const ph = (e.currentTarget.value || '').trim();
                        if (ph.length >= 3) {
                          e.preventDefault();
                          const c = findCustomerByPhone(ph);
                          if (c) setDrawerCustomer(c);
                          setShowCustomerDrawer(true);
                        }
                      }
                    }}
                    onFocus={() => {
                      if ((unifiedOrder.takeawayPhone || '').trim().length >= 3) {
                        handlePhoneInputChange(unifiedOrder.takeawayPhone || '', 'takeaway');
                      }
                    }}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20 bg-white text-black text-sm font-semibold transition-colors"
                  />
                  {showCustomerDropdown && customerSuggestions.length > 0 && (
                    <div
                      ref={customerDropdownRef}
                      className="absolute left-0 right-0 top-full z-50 mt-1 w-full max-h-48 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-lg border border-gray-200 bg-white shadow-xl"
                    >
                      {customerSuggestions.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectCustomer(c, 'takeaway');
                          }}
                          onClick={() => handleSelectCustomer(c, 'takeaway')}
                          className="flex w-full items-center px-3 py-2 text-left text-xs font-bold text-gray-900 transition-colors hover:bg-gray-100 cursor-pointer"
                        >
                          {c.phone}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="font-semibold text-gray-600 block uppercase text-[10px] mb-1.5">Address (Optional)</label>
                <input 
                  type="text" 
                  placeholder="Takeaway address"
                  value={unifiedOrder.takeawayAddress}
                  onChange={(e) => updateOrder({ takeawayAddress: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20 bg-white text-black text-sm font-semibold transition-colors"
                />
              </div>
            </div>
          )}
        </div>
        )}

        {/* Reservation — the row's fourth view: only the booking form shows. */}
        {showReservationPanel && (
          <ReservationPanel
            tables={dineInTables}
            held={tableIsHeld}
            holdsToday={holdsToday}
            onClose={() => setShowReservationPanel(false)}
          />
        )}

        {/* The ticket column — cart, totals and Proceed to Payment — is parked in
            reservation view: a booking has no items and nothing to pay. */}
        {!showReservationPanel && (
        <>
        {/* Current Order */}
        <div className="flex-1 flex flex-col overflow-y-auto">
          <div className="flex items-center justify-between mb-3 border-t-2 border-b-2 border-black px-4 py-2 w-full">
            <div className="flex items-center gap-2">
              <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/BCart-HtTIC7DEBxHkifZROvV3DeCzygdjyQ.png" alt="Order" className="w-8 h-8 dark:invert" />
              <div>
                <h3 className="font-semibold text-[10px] text-gray-900">Current Order</h3>
                <p className="text-gray-600 text-[10px]">{unifiedOrder.orderItems.length} items</p>
              </div>
            </div>
            <div className="flex gap-0.5">
              <button
                ref={holdBtnRef}
                onClick={() => {
                  if (unifiedOrder.orderItems.length > 0) {
                    // If this cart was already live-mirrored, holding it reuses
                    // the number the mirror consumed and pulls the draft off the
                    // live board (a held ticket is parked, not live).
                    const heldDraft = liveDraftRef.current;
                    // Identity for the held ticket: reuse the live-mirrored
                    // draft's if it had one, otherwise derive the next from the
                    // persisted store. Either way the number/token are carried
                    // onto the held record so recall → pay reuses them and
                    // `nextOrderIdentity` counts them while parked.
                    const heldIdentity = heldDraft
                      ? { orderNumber: heldDraft.orderNumber, tokenNumber: heldDraft.tokenNumber, businessDate: heldDraft.businessDate }
                      : nextOrderIdentity(completedOrders, heldOrders);
                    const heldNumber = heldIdentity.orderNumber;
                    // Save the COMPLETE unified order state, including all customer info and settings
                    const heldInvoiceLabel = `BP-${String(heldNumber).padStart(5, '0')}`;
                    const newHeldOrder = {
                      id: `order_${Date.now()}`,
                      ...unifiedOrder,  // Spread entire unified order state to preserve all fields
                      type: unifiedOrder.orderType === 'dine-in' ? 'Dine-in' : unifiedOrder.orderType === 'takeaway' ? 'Takeaway' : 'Delivery',
                      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                      createdAt: Date.now(),
                      // Hold metadata read by the admin "Held Orders" screen.
                      heldAt: Date.now(),
                      heldBy: operatorName,
                      total: subtotal - (unifiedOrder.discount ? (unifiedOrder.discount.type === 'percentage' ? (subtotal * unifiedOrder.discount.value) / 100 : unifiedOrder.discount.value) : 0),
                      subtotal: subtotal,
                      discountAmount: discountAmount,
                      invoiceLabel: heldInvoiceLabel,
                      // Preserve the ticket's number/token across the hold.
                      tokenNumber: heldIdentity.tokenNumber,
                      businessDate: heldIdentity.businessDate,
                    };
                    setHeldOrders([newHeldOrder, ...heldOrders]);
                    addNotification('hold', 'Order Held', `${newHeldOrder.type} order with ${unifiedOrder.orderItems.length} ${unifiedOrder.orderItems.length === 1 ? 'item' : 'items'} placed on hold.`, undefined, invoiceLabelWithTable(heldInvoiceLabel, unifiedOrder.orderType, unifiedOrder.tableNumber));
                    // A held ticket keeps its number/token on its `invoiceLabel`
                    // + fields (set above), so the sequence stays continuous
                    // without any volatile counter. If the cart was live-
                    // mirrored, pull that draft off the live board — a held
                    // ticket is parked, not live.
                    if (heldDraft) {
                      setCompletedOrders((prev) =>
                        prev.filter(
                          (o) =>
                            !(
                              o.orderNumber === heldDraft.orderNumber &&
                              o.createdAt === heldDraft.createdAt &&
                              o.status === 'UNPAID'
                            ),
                        ),
                      );
                      liveDraftRef.current = null;
                    }
                    // A parked DINE-IN ticket must stay visible to the kitchen, so
                    // mirror it onto the shared order list. Runs after the draft
                    // cleanup above, making this the last write so the mirror
                    // survives it. No-op for takeaway and delivery.
                    upsertHeldDineInMirror(newHeldOrder);
                    // Reset entire order state after holding
                    resetOrder();
                  }
                }}
                className="p-1.5 hover:p-2 hover:bg-gray-100 active:bg-gray-200 rounded-lg transition-all duration-200 ease-in-out h-8 w-8 flex items-center justify-center">
                <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/pause-SEE5CZnCe3Sk9jjrfzePQ1pnD5jnzC.png" alt="Pause" className="w-3 h-3" />
              </button>
              <button 
                onClick={() => setShowDiscountModal(true)}
                className="p-1.5 hover:p-2 hover:bg-gray-100 active:bg-gray-200 rounded-lg transition-all duration-200 ease-in-out h-8 flex items-center justify-center gap-1">
                <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/discount-tUACjIrq9OaTSF7tDHt5gs76iAO6bo.png" alt="Discount" className="w-3 h-3" />
                <span className="text-[10px] font-semibold">رعایت Discount</span>
              </button>
<button
  ref={clearCartBtnRef}
  onClick={() => {
    if (!window.confirm('Clear the cart? Items and discount will be removed. / ٹوکری صاف کریں؟ کوئی رعایت بھی ختم ہو جائے گی۔')) return;
    const clearedCount = unifiedOrder.orderItems.length;
    // Clear items AND discount (a stale discount must not leak into the next
    // customer's bill); delivery fee stays as before.
    updateOrder({ orderItems: [], discount: null });
    setDiscountApprovedKey(null);
    setDiscountInput('');
    // Wiping a cart that had been held also wipes its kitchen mirror, so the
    // pass is never left cooking a ticket the cashier voided.
    if (liveDraftRef.current) {
      removeHeldDineInMirror(liveDraftRef.current.orderNumber);
    }
    // Reset live draft identity so next order gets a fresh invoice/token
    liveDraftRef.current = null;
    if (clearedCount > 0) {
      addNotification('clear', 'Order Cleared', `${clearedCount} ${clearedCount === 1 ? 'item' : 'items'} removed from the current order.`);
    }
  }}
  className="p-1 rounded-lg hover:opacity-75 transition-opacity">
  <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
</button>
            </div>
          </div>

          <div className="space-y-2 overflow-y-auto px-4 flex flex-col scrollbar-hide pb-4" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none', minHeight: '0', flex: '1 1 auto' }}>
            {unifiedOrder.orderItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full py-8">
                <div className="mb-3">
                  <img 
                    src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/BCart-6cD662N67v6g4wRnTMoExqnhbk3Wcm.png"
                    alt="Shopping bag"
                    className="w-12 h-12"
                    style={{ filter: 'grayscale(100%) opacity(0.5)' }}
                  />
                </div>
                <p className="text-[11px] font-medium text-gray-700">No items yet</p>
                <p className="text-[10px] text-gray-400 mt-1">Tap products to add them here</p>
              </div>
            ) : (
              unifiedOrder.orderItems.map((item) => (
                <div key={item.id} className={`w-full border border-gray-300 ${expandedNoteItemId === item.id ? 'rounded-t-lg rounded-b-lg' : 'rounded-lg'} overflow-hidden flex-shrink-0${item.course && !(unifiedOrder.firedCourses ?? []).includes(item.course) ? ' opacity-60' : ''}`}>
                  <div className="w-full p-3 flex items-end gap-3 relative">
                    <div className="w-12 h-12 rounded-lg flex-shrink-0 self-center">
                      <img
                        src={`/products/p${item.id.split('-')[0]}.png?v=11`}
                        alt={item.name}
                        className="w-full h-full object-contain"
                      />
                    </div>
                    
  <div className="flex-1 min-w-0 space-y-0">
  <h4 className="font-semibold text-black" style={{ fontSize: '10px' }}>{item.name}</h4>
  {item.category && (
  <p className="text-gray-500 capitalize" style={{ fontSize: '9px' }}>{item.category}</p>
  )}
  <p className="font-semibold text-black" style={{ fontSize: '10px' }}>{getCurrency().symbol} {item.price}</p>
  <button type="button" onClick={() => cycleCourse(item.id)} title="Kitchen course — tap to cycle" className={`mt-0.5 inline-block rounded px-1 py-px text-[9px] font-bold ${item.course ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'bg-gray-100 text-gray-400 border border-gray-200'}`}>{item.course ? `Course ${item.course}` : 'Course'}</button>
  </div>

                    <div className="absolute top-2 right-2 flex items-center gap-1">
                      <button 
                        onClick={() => setExpandedNoteItemId(expandedNoteItemId === item.id ? null : item.id)}
                        className="p-1 hover:bg-gray-200 rounded-lg"
                      >
                        <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/notes-jpgg5p4v7voVb5jbolDX9QjtLBq1uM.png" alt="Notes" className="w-4 h-4" />
                      </button>
                      <button 
                        onClick={() => removeFromOrder(item.id)}
                        className="p-1 hover:bg-gray-200 rounded-lg"
                      >
                <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                      </button>
                    </div>

                    <button 
                      onClick={() => updateQuantity(item.id, -1)}
                      className="bg-black text-white hover:bg-gray-800 w-5 h-5 flex items-center justify-center rounded-lg"
                      style={{ fontSize: '12px' }}
                    >
                      −
                    </button>
                    <button type="button" onClick={() => setNumpadTarget({ itemId: item.id })} title="Tap to key in quantity" className="w-6 text-center font-semibold hover:bg-gray-100 rounded" style={{ fontSize: '11px' }}>{String(item.quantity).padStart(2, '0')}</button>
                    <button 
                      onClick={() => updateQuantity(item.id, 1)}
                      className="bg-black text-white hover:bg-gray-800 w-5 h-5 flex items-center justify-center rounded-lg"
                      style={{ fontSize: '12px' }}
                    >
                      +
                    </button>
                  </div>

                  {expandedNoteItemId === item.id && (
                    <div className="w-full p-3 bg-white flex gap-2 rounded-b-lg">
                      <input
                        type="text"
                        placeholder="e.g. no onions, extra sauce"
                        value={itemNotes[item.id] || ''}
                        onChange={(e) => setItemNotes({ ...itemNotes, [item.id]: e.target.value })}
                        className="flex-1 border border-gray-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400 rounded-lg"
                      />
                      <button
                        onClick={() => setExpandedNoteItemId(null)}
                        className="bg-black text-white hover:bg-gray-800 px-3 py-1 rounded-lg text-xs font-semibold"
                      >
                        Save
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Course firing */}
        {(() => { const courses = [...new Set(unifiedOrder.orderItems.map((i) => i.course).filter((c): c is number => !!c))].sort((a, b) => a - b); const fired = unifiedOrder.firedCourses ?? []; if (!courses.length) return null; return (<div className="flex gap-2 px-4 pb-2">{courses.filter((c) => !fired.includes(c)).map((c) => (<button key={c} type="button" onClick={() => updateOrder({ firedCourses: [...fired, c] })} className="flex-1 py-1.5 rounded-lg bg-black text-white text-[11px] font-bold">Fire Course {c}</button>))}</div>); })()}
        {/* Totals Section */}
        <div className="border-t border-gray-200" style={{ borderTopWidth: '0.5px' }}>
          <div className="p-1.5 space-y-1">
            <div className="space-y-0.5">
              <div className="flex justify-between text-gray-600 font-semibold" style={{ fontSize: '10px' }}>
                <span>Subtotal</span>
                <span>{getCurrency().symbol} {subtotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-gray-600 font-semibold" style={{ fontSize: '10px' }}>
                <span>{orderTax.name} ({orderTax.rate}%)</span>
                <span>{getCurrency().symbol} {orderTax.amount.toFixed(2)}</span>
              </div>
              {orderService.amount > 0 && (
                <div className="flex justify-between text-gray-600 font-semibold" style={{ fontSize: '10px' }}>
                  <span>Service ({orderService.rate}%)</span>
                  <span>{getCurrency().symbol} {orderService.amount.toFixed(2)}</span>
                </div>
              )}
              <button type="button" onClick={() => { const cur = unifiedOrder.servicePct || 0; updateOrder({ servicePct: cur === 0 ? 5 : cur === 5 ? 10 : 0 }); }} className="self-end text-[10px] font-semibold text-gray-500 underline underline-offset-2 hover:text-black">Service: {unifiedOrder.servicePct || 0}%</button>
              {unifiedOrder.discount && (
                <div className="flex justify-between text-green-600 font-semibold" style={{ fontSize: '10px' }}>
                  <span>Discount {unifiedOrder.discount.type === 'percentage' ? `(${unifiedOrder.discount.value}%)` : ''}</span>
                  <span>- {getCurrency().symbol} {discountAmount.toFixed(2)}</span>
                </div>
              )}
            </div>
            <div className="border-t border-black" style={{ borderTopWidth: '0.5px', marginLeft: '-6px', marginRight: '-6px', paddingLeft: '6px', paddingRight: '6px' }}>
              <div className="flex justify-between font-black text-black uppercase p-1.5 w-full" style={{ fontSize: '11px' }}>
                <span>Total</span>
                <span>{getCurrency().symbol} {total}</span>
              </div>
            </div>

{/* Action Buttons — the cart live-mirrors onto the Live Orders board
                automatically (no manual "Send to Kitchen"), so Proceed to Payment
                is the only action and spans the row. */}
            <div className="flex gap-2">
              {allergyWarning}
              <button
                ref={payBtnRef}
                onClick={() => {
                  if (unifiedOrder.orderItems.length > 0 && total > 0) {
                    // INVENTORY GUARD — every sellable product must resolve to a
                    // recipe or to its own Purchasable stock item, and every
                    // ingredient must be covered by stock. A product with neither
                    // blocks here, exactly as the live preview above shows.
                    const guardOrder = {
                      id: 'guard-preview',
                      items: unifiedOrder.orderItems.map((item) => ({
                        productName: item.productName,
                        name: item.name,
                        variant: item.variant,
                        quantity: item.quantity,
                        isDeal: !!(item.dealItems && item.dealItems.length > 0),
                        dealComponents: item.dealComponents,
                      })),
                    };
                    const guardPreview = previewSaleDeduction(guardOrder);
                    // Lock the sale unless EVERY recipe ingredient's exact
                    // quantity is covered by stock. Missing recipe first, then
                    // any single short ingredient blocks Proceed to Payment.
                    if (guardPreview.hasMissingRecipe) {
                      blockSale('recipe', guardPreview.missingRecipes.map((m) => m.name));
                      return;
                    }
                    if (guardPreview.hasShortage) {
                      blockSale(
                        'stock',
                        guardPreview.shortages.map((s) => `${s.itemName} — short by ${s.shortBy.toFixed(2)} ${s.unit}`),
                      );
                      return;
                    }
                    // Clear previous payment state
                    setPaymentMethod('cash');
                    setCashReceived('');
                    setSplitCash('');
                    setSplitOnline('');
                    setSplitCard('');
                    setShowPaymentModal(true);
                  }
                }}
                disabled={payDisabled}
                className={`flex-1 py-2 rounded-lg font-semibold transition-colors ${
                  payDisabled
                    ? 'bg-gray-400 text-gray-600 dark:bg-neutral-800 dark:text-neutral-500 cursor-not-allowed'
                    : 'bg-black text-white hover:bg-gray-900'
                }`} 
                style={{ fontSize: '13px' }}
              >
                Proceed to Payment
              </button>
            </div>
            {payBlockReason && (
              <p className="mt-1.5 text-[10px] font-medium text-red-600">{payBlockReason}</p>
            )}
          </div>
        </div>
        </>
        )}
        </div>
      </div>

      {/* RIGHT SECTION - Receipt/Invoice */}
        <div className="w-full min-w-0 shrink-0 lg:w-[300px] xl:w-[335px] 2xl:w-[365px] bg-white rounded-2xl border border-gray-200 shadow-sm flex flex-col relative overflow-hidden">
        <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden" style={{ zoom: 0.93 }}>
        {selectedHistoryOrder && (
          <button
            onClick={() => setSelectedHistoryOrder(null)}
            className="absolute top-2 right-2 z-10 p-1 hover:bg-gray-200 rounded-lg transition-colors"
            title="Close order details"
          >
            <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/cross-OaIvggShPVCWZ4opBH0xKaiQQPJOkG.png" alt="Close" className="w-4 h-4" />
          </button>
        )}
        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto scrollbar-hide" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
          {/* Print Slip copies this wrapper and nothing else. The token stack and the
              print-only ticket nodes are siblings now: while they lived inside
              `receiptPrintRef`, printing the customer receipt printed the kitchen
              tickets with it. */}
          <div>
          <div ref={receiptPrintRef}>
          {showDraftSlip ? (
          <ReceiptSlip
            mode={displayOrder ? 'completed' : 'draft'}
            invoiceNumber={displayOrder ? displayOrder.orderNumber : previewIdentity.orderNumber}
            dateLabel={new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
            timeLabel={new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}
            statusLabel={displayOrder ? displayOrder.status : unifiedOrder.orderItems.length > 0 ? 'UNPAID' : 'IDLE'}
            tokenNumber={displayOrder ? displayOrder.tokenNumber : previewIdentity.tokenNumber}
            orderType={displayOrder ? displayOrder.orderType : unifiedOrder.orderType}
            tableNumber={displayOrder ? displayOrder.tableNumber : unifiedOrder.tableNumber}
            riderName={displayOrder ? displayOrder.riderName : unifiedOrder.riderName}
            waiterName={displayOrder ? displayOrder.waiterName : undefined}
            customerLabel={displayOrder
              ? displayOrder.dineInPhone
                ? `...${displayOrder.dineInPhone.slice(-4)}`
                : displayOrder.customerName || undefined
              : unifiedOrder.takeawayPhone
                ? (unifiedOrder.takeawayPhone.length >= 4
                    ? `...${unifiedOrder.takeawayPhone.slice(-4)}`
                    : unifiedOrder.takeawayPhone)
                : undefined}
            deliveryAddress={displayOrder ? displayOrder.deliveryAddress : unifiedOrder.deliveryAddress}
            deliveryPhone={displayOrder ? displayOrder.deliveryPhone : unifiedOrder.deliveryPhone}
            takeawayPhone={displayOrder ? undefined : unifiedOrder.takeawayPhone}
            takeawayAddress={displayOrder ? undefined : unifiedOrder.takeawayAddress}
            items={displayOrder
              ? (displayOrder.items ?? []).map((i: { id: string; name: string; quantity: number; price: number; total: number }) => ({
                  id: i.id, name: i.name, quantity: i.quantity, price: i.price, total: i.total,
                }))
              : unifiedOrder.orderItems.map((i) => ({
                  id: i.id, name: i.name, quantity: i.quantity, price: i.price, total: i.total,
                  notes: itemNotes[i.id],
                }))}
            subtotal={displayOrder ? displayOrder.subtotal : subtotal}
            tax={displayOrder
              ? (displayOrder as { tax?: { rate: number; amount: number } }).tax ?? { rate: 0, amount: 0 }
              : { rate: orderTax.rate, amount: orderTax.amount }}
            deliveryFee={displayOrder ? displayOrder.deliveryFee : unifiedOrder.deliveryFee}
            discount={displayOrder
              ? displayOrder.discount
              : unifiedOrder.discount
                ? { ...unifiedOrder.discount, amount: discountAmount }
                : undefined}
            grandTotal={displayOrder ? displayOrder.total : total}
            serviceCharge={(() => { const amt = displayOrder ? (displayOrder as unknown as { serviceCharge?: number }).serviceCharge : orderService.amount; const rate = displayOrder ? (displayOrder as unknown as { serviceChargeRate?: number }).serviceChargeRate : orderService.rate; return amt && amt > 0 ? { rate: rate || 0, amount: amt } : undefined; })()}
            paymentOrder={displayOrder ?? null}
          />
          ) : (
            <div className="px-6 py-10 text-center">
              <p className="text-[11px] font-medium text-slate-500">
                No items yet — tap a product to start the ticket.
              </p>
            </div>
          )}
          </div>

          {/* The stack the cashier sees — every category, exactly as before routing. */}
          <div>{renderTokenStack(tokenData?.categories ?? [])}</div>

          {/* Print-only: one node per printer PER CATEGORY, so each category is its own
              fed-and-cut ticket instead of one long strip carrying several. */}
          <div hidden>
            {tokenBatches.map((b) => (
              <div key={b.printer.id}>
                {b.categories.map((cat) => (
                  <div key={cat} ref={(el) => { tokenCardRefs.current[`${b.printer.id}|${cat}`] = el; }}>
                    {renderTokenCard(cat)}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
        </div>

        {/* Payment Status Box - Fixed at Bottom (Print for the displayed order, else awaiting payment) */}
        {displayOrder ? (
          <div className="p-2 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                ref={printTokenBtnRef}
                onClick={handlePrintCategoryTokens}
                className="bg-red-600 text-white py-2 rounded-lg font-semibold hover:bg-red-700 transition-colors"
                style={{ fontSize: '13px' }}
              >
                Print Token
              </button>
              <button
                ref={printSlipBtnRef}
                onClick={handlePrintReceipt}
                className="bg-black text-white py-2 rounded-lg font-semibold hover:bg-gray-900 transition-colors"
                style={{ fontSize: '13px' }}
              >
                Print Slip
              </button>
            </div>
          </div>
        ) : (
          unifiedOrder.orderItems.length > 0 && (
            <div className="p-2 bg-pink-100">
              <p className="font-semibold text-red-600 text-[10px] text-center">Awaiting Payment</p>
              <p className="text-red-600 text-[10px] text-center">{unifiedOrder.orderItems.length} items in order</p>
              <p className="text-red-600 text-[10px] text-center">Due: {getCurrency().symbol} {Math.floor(total)}</p>
            </div>
          )
        )}
        </div>
      </div>
      </div>
    </div>

  <NumpadModal
    open={numpadTarget !== null}
    title={numpadTarget && 'itemId' in numpadTarget ? 'Quantity' : 'Cash Received'}
    initial={numpadTarget && 'itemId' in numpadTarget ? String(unifiedOrder.orderItems.find((i) => i.id === numpadTarget.itemId)?.quantity ?? 1) : cashReceived}
    decimal={!!(numpadTarget && 'tender' in numpadTarget)}
    onClose={() => setNumpadTarget(null)}
    onConfirm={(v) => {
      if (numpadTarget && 'itemId' in numpadTarget) {
        const q = Math.max(1, Math.floor(parseFloat(v) || 1));
        updateOrder({ orderItems: unifiedOrder.orderItems.map((it) => (it.id === numpadTarget.itemId ? { ...it, quantity: q, total: q * it.price } : it)) });
      } else if (numpadTarget && 'tender' in numpadTarget) {
        setCashReceived(v);
      }
      setNumpadTarget(null);
    }}
  />

  {/* Sale Blocked Notice — shown when guard fires at Proceed to Payment */}
  {saleBlockNotice && (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(6px)' }}
      onClick={() => setSaleBlockNotice(null)}
    >
      <div
        className="relative w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl"
        style={{ zoom: 0.93 }}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sale-blocked-title"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Coloured top accent bar */}
        <div
          style={{
            height: 4,
            background: saleBlockNotice.reason === 'recipe'
              ? 'linear-gradient(90deg,#f59e0b,#fcd34d)'
              : 'linear-gradient(90deg,#ef4444,#fca5a5)',
          }}
        />
        {/* Body */}
        <div className="px-6 pt-5 pb-2">
          {/* Icon + title row */}
          <div className="flex items-center gap-3 mb-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xl ${
                saleBlockNotice.reason === 'recipe' ? 'bg-amber-100' : 'bg-red-100'
              }`}
            >
              {saleBlockNotice.reason === 'recipe' ? '📋' : '📦'}
            </div>
            <div>
              <h2 id="sale-blocked-title" className="text-[14px] font-bold text-gray-900 leading-tight">
                {saleBlockNotice.reason === 'recipe' ? 'Recipe Missing' : 'Insufficient Stock'}
              </h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {saleBlockNotice.reason === 'recipe'
                  ? 'Cannot proceed — add a recipe first'
                  : 'Cannot proceed — restock required'}
              </p>
            </div>
          </div>
          {/* Items list */}
          <ul className="space-y-1.5 mb-4">
            {saleBlockNotice.items.map((label) => (
              <li
                key={label}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 ${
                  saleBlockNotice.reason === 'recipe' ? 'bg-amber-50' : 'bg-red-50'
                }`}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: saleBlockNotice.reason === 'recipe' ? '#f59e0b' : '#ef4444' }}
                />
                <span className="text-[12px] font-medium text-gray-800">{label}</span>
              </li>
            ))}
          </ul>
        </div>
        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-gray-100 px-6 py-3">
          <p className="text-[11px] text-gray-400">
            {saleBlockNotice.reason === 'recipe' ? 'Catalog → Recipes' : 'Inventory → Stock Levels'}
          </p>
          <button
            id="sale-block-ok"
            onClick={() => setSaleBlockNotice(null)}
            className="rounded-xl px-5 py-2 text-[12px] font-semibold text-white transition-all hover:opacity-90 active:scale-95"
            style={{
              background: saleBlockNotice.reason === 'recipe'
                ? 'linear-gradient(135deg,#f59e0b,#d97706)'
                : 'linear-gradient(135deg,#ef4444,#dc2626)',
            }}
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  )}

  {/* sileo guard toasts — Insufficient Inventory + No Recipe Found, styled by
      sileo's own UI (physics-based card, motion, icon). One toast per blocked
      product/variant, persist-until-retired: the guard effect owns show /
      dismiss via sileo.error / sileo.dismiss (fired with duration: null). */}
  {toasterPortalReady &&
    createPortal(<Toaster position="top-center" theme={theme} />, document.body)}

  {/* Customer Profile & Credit History Drawer */}
  {showCustomerDrawer && (drawerCustomer || matchedCustomer || activeCustomerPhone) && (() => {
    const activeTargetPhone = (drawerCustomer && drawerCustomer.phone) || (matchedCustomer && matchedCustomer.phone) || activeCustomerPhone || '';
    const liveCrmCust = activeTargetPhone ? findCustomerByPhone(activeTargetPhone) : undefined;
    const targetCust = liveCrmCust || drawerCustomer || matchedCustomer || {
      id: 0,
      name: `Customer (...${activeTargetPhone.slice(-4)})`,
      email: '',
      phone: activeTargetPhone,
      avatar: 'CP',
      dateOfBirth: null,
      anniversary: null,
      address: '',
      city: '',
      zipCode: '',
      segment: 'New' as const,
      totalOrders: 0,
      totalSpent: 0,
      averageOrderValue: 0,
      lastOrderDate: null,
      lastVisitDate: null,
      favoriteItems: [],
      dietaryPreferences: [],
      allergies: [],
      creditBalance: 0,
      creditLimit: 200,
      loyaltyPoints: 0,
      referralCount: 0,
      notes: '',
      tags: [],
      createdAt: new Date().toISOString().split('T')[0],
      status: 'Active' as const,
    };
    const custNorm = normalizePhone(targetCust.phone);
    const custOrders = completedOrders
      .filter(o => {
        const p1 = normalizePhone(o.dineInPhone || '');
        const p2 = normalizePhone(o.deliveryPhone || '');
        const p3 = normalizePhone(o.takeawayPhone || '');
        const p4 = normalizePhone(o.customerPhone || '');
        return [p1, p2, p3, p4].some(p => p && (p === custNorm || p.endsWith(custNorm) || custNorm.endsWith(p)));
      })
      .slice(0, 50);
    const custTxns = getCreditTransactions()
      .filter(t => (targetCust.id > 0 && t.customerId === targetCust.id) || (custNorm && normalizePhone(t.description || '').includes(custNorm)))
      .slice(0, 50);
    return (
      <>
        <div className="fixed inset-0 bg-black/40 z-[65]" style={{ zoom: 1 / finalScale }} onClick={() => { setShowCustomerDrawer(false); setDrawerCustomer(null); }} />
        <div className="fixed inset-0 z-[70] flex justify-start items-center" style={{ zoom: 1 / finalScale }} onClick={() => { setShowCustomerDrawer(false); setDrawerCustomer(null); }}>
          <style>{`
            @keyframes custDrawerSlideIn { from { transform: translateX(-100%); } to { transform: translateX(0); } }
            .cust-drawer-in { animation: custDrawerSlideIn 0.28s ease-out; }
            .cust-drawer-scroll::-webkit-scrollbar { display: none; }
            .cust-drawer-scroll { -ms-overflow-style: none; scrollbar-width: none; }
          `}</style>
          <div
            className="bg-white shadow-2xl flex flex-col cust-drawer-in"
            style={{ width: '400px', maxWidth: 'calc(100vw - 16px)', height: 'min(920px, 96vh)', marginTop: 'auto', marginBottom: 'auto', marginLeft: '10px', borderRadius: 'var(--radius-sm)', overflow: 'hidden', zoom: 0.93 }}
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-[15px] bg-black text-white shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-white/20 flex items-center justify-center text-[11px] font-bold">
                  {targetCust.avatar || 'CP'}
                </div>
                <div>
                  <h2 className="font-bold text-[13px] leading-tight">Customer (...{targetCust.phone.slice(-4)})</h2>
                  <p className="text-[10px] text-white/60">Phone: {targetCust.phone}</p>
                </div>
              </div>
              <button onClick={() => { setShowCustomerDrawer(false); setDrawerCustomer(null); }} className="text-white/70 hover:text-white text-lg transition-colors">✕</button>
            </div>

            {/* Customer Stats Card */}
            <div className={`px-4 py-3 border-b shrink-0 ${
              targetCust.creditBalance < 0 ? 'bg-red-50' :
              targetCust.creditBalance > 0 ? 'bg-emerald-50' : 'bg-gray-50'
            }`}>
              {/* Segment + address */}
              <div className="flex items-center gap-2 mb-2.5">
                <span className={`rounded px-2 py-0.5 text-[9px] font-bold uppercase ${
                  targetCust.segment === 'VIP' ? 'bg-purple-100 text-purple-700' :
                  targetCust.segment === 'Regular' ? 'bg-blue-100 text-blue-700' :
                  targetCust.segment === 'At Risk' ? 'bg-amber-100 text-amber-700' :
                  'bg-emerald-100 text-emerald-700'
                }`}>{targetCust.segment}</span>
                {targetCust.address && (
                  <span className="text-[10px] text-gray-400 truncate">{targetCust.address}</span>
                )}
              </div>
              {/* 3-stat row */}
              <div className="grid grid-cols-3 gap-2">
                <div className="bg-white rounded-lg px-2 py-1.5 text-center border border-gray-100">
                  <p className="text-[9px] text-gray-400 uppercase tracking-wide">Orders</p>
                  <p className="font-bold text-[14px] text-gray-900">{targetCust.totalOrders}</p>
                </div>
                <div className="bg-white rounded-lg px-2 py-1.5 text-center border border-gray-100">
                  <p className="text-[9px] text-gray-400 uppercase tracking-wide">Spent</p>
                  <p className="font-bold text-[13px] text-gray-900">{getCurrency().symbol} {Math.floor(targetCust.totalSpent)}</p>
                </div>
                <div className={`rounded-lg px-2 py-1.5 text-center border ${
                  targetCust.creditBalance < 0 ? 'bg-red-100 border-red-200' :
                  targetCust.creditBalance > 0 ? 'bg-emerald-100 border-emerald-200' : 'bg-white border-gray-100'
                }`}>
                  <p className="text-[9px] text-gray-500 uppercase tracking-wide">Balance</p>
                  <p className={`font-bold text-[13px] ${
                    targetCust.creditBalance < 0 ? 'text-red-600' :
                    targetCust.creditBalance > 0 ? 'text-emerald-600' : 'text-gray-500'
                  }`}>
                    {targetCust.creditBalance < 0 ? '−' : '+'} {getCurrency().symbol} {Math.abs(targetCust.creditBalance).toFixed(0)}
                  </p>
                </div>
              </div>
              {/* Fav items */}
              {targetCust.favoriteItems && targetCust.favoriteItems.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {targetCust.favoriteItems.slice(0, 4).map(item => (
                    <span key={item} className="text-[10px] bg-white border border-gray-200 rounded px-1.5 py-0.5 text-gray-600">★ {item}</span>
                  ))}
                </div>
              )}

            </div>

            {/* Pay Bill — settles the customer's whole outstanding balance
                FIFO (oldest orders clear first) and updates the ledger. */}
            {(() => {
              // Mirrors the FIFO walker's "owed" rule in lib/crm-store.ts:
              // credit === 0 (Pay Now without amount) is a plain unpaid bill
              // the walker skips, so it stays out of this bulk total too —
              // settle it per-order via its own Pay Now button instead.
              const totalOwed = custOrders.reduce(
                (sum, o) =>
                  (o.status === 'UNPAID' || o.status === 'PARTIAL') && o.credit !== 0
                    ? sum + owedOnOrder(o)
                    : sum,
                0,
              );
              if (totalOwed <= 0 || !targetCust.phone) return null;
              return (
                <div className="px-4 py-3 border-b bg-gray-50 shrink-0">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      value={drawerBillAmount}
                      onChange={(e) => setDrawerBillAmount(e.target.value)}
                      placeholder={`Total owed: ${getCurrency().symbol} ${totalOwed.toFixed(0)}`}
                      className="flex-1 rounded-lg border-2 border-gray-200 bg-white px-3 py-2 text-xs text-gray-900 outline-none transition-all focus:border-black"
                    />
                    <button
                      onClick={() => payDrawerBill(targetCust.phone, totalOwed)}
                      className="rounded-lg bg-black px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-gray-900"
                    >
                      Pay Bill
                    </button>
                  </div>
                  <p className="mt-1.5 text-[10px] text-gray-500">
                    Oldest orders clear first; a short payment leaves the newest order partial.
                    Leave empty to pay the full {getCurrency().symbol} {totalOwed.toFixed(0)}.
                  </p>
                </div>
              );
            })()}

            {/* Scrollable body */}
            <div className="flex-1 overflow-y-auto cust-drawer-scroll">
              {/* Gift Card Lookup */}
              <div className="px-4 pt-3 pb-2 border-b border-gray-100">
                <p className="text-[10px] font-bold uppercase text-gray-400 tracking-wider mb-1.5">Gift Card Lookup</p>
                <input
                  type="text"
                  value={giftCardLookupCode}
                  onChange={(e) => setGiftCardLookupCode(e.target.value.toUpperCase())}
                  placeholder="Enter gift card code (e.g. GC-...)"
                  className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-mono font-semibold text-gray-900 focus:border-black focus:outline-none uppercase"
                />
                {giftCardLookupCode.trim() !== '' && (() => {
                  const q = giftCardLookupCode.trim().toUpperCase();
                  const card = giftCards.find((g) => g.code.toUpperCase() === q);
                  if (!card) {
                    return <p className="mt-1 text-[10px] text-gray-400">No gift card matching &ldquo;{q}&rdquo;</p>;
                  }
                  const holder = findCustomerByPhone(card.customerPhone);
                  return (
                    <div className="mt-1.5 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-2 text-[10px] space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-gray-900">{card.code}</span>
                        <span className={`rounded px-1.5 py-0.5 font-bold ${card.status === 'Active' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                          {card.status}
                        </span>
                      </div>
                      <p className="text-gray-600">
                        Holder: <span className="font-semibold text-gray-900">{card.customerName}</span> ({card.customerPhone})
                      </p>
                      <p className="text-gray-600">
                        Card Value: <span className="font-bold text-gray-900">{getCurrency().symbol} {card.amount.toLocaleString('en-US')}</span>
                        {holder ? ` · Wallet Bal: ${getCurrency().symbol} ${Math.round(holder.creditBalance).toLocaleString('en-US')}` : ''}
                      </p>
                    </div>
                  );
                })()}
              </div>

              {/* Orders section */}
              <div className="px-4 pt-3 pb-2">
                <p className="text-[10px] font-bold uppercase text-gray-400 tracking-wider mb-2">Recent Orders ({custOrders.length})</p>
                {custOrders.length === 0 ? (
                  <div className="text-center py-6">
                    <p className="text-[12px] text-gray-400">No orders found for this customer</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {custOrders.map((o, idx) => {
                      const bp = `BP-${String(o.orderNumber).padStart(5, '0')}`;
                      const typeLabel = o.orderType === 'dine-in' ? 'Dine-In' : o.orderType === 'delivery' ? 'Delivery' : 'Takeaway';
                      // Unpaid ticket carrying credit reads as CREDITED (blue),
                      // mirroring the Order History badge rule.
                      const isCredited =
                        o.status === 'UNPAID' &&
                        ((o.credit ?? 0) > 0 ||
                          (o.paidCredit ?? 0) > 0 ||
                          (o.paymentMethod as string) === 'credit');
                      const statusLabel = isCredited ? 'CREDITED' : o.status || '';
                      const statusCls = o.status === 'PAID' ? 'text-emerald-600 bg-emerald-50 border-emerald-200'
                        : o.status === 'PARTIAL' ? 'text-amber-600 bg-amber-50 border-amber-200'
                        : isCredited ? 'text-blue-600 bg-blue-50 border-blue-200'
                        : 'text-red-600 bg-red-50 border-red-200';
                      return (
                        <div key={idx} className="rounded-lg border border-gray-100 bg-gray-50/80 px-3 py-2">
                          <div className="flex items-center justify-between mb-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-[11px] text-gray-900">{bp}</span>
                              <span className="text-[9px] text-gray-500 bg-gray-200 rounded px-1.5 py-0.5">{typeLabel}</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className={`text-[9px] font-bold rounded px-1.5 py-0.5 border ${statusCls}`}>{statusLabel}</span>
                              <span className="font-bold text-[11px] text-gray-900">{getCurrency().symbol} {Math.floor(o.total)}</span>
                            </div>
                          </div>
                          {o.items && o.items.length > 0 && (
                            <p className="text-[10px] text-gray-500 truncate">
                              {o.items.slice(0, 3).map((it) => `${it.quantity}× ${it.name}`).join(', ')}
                              {o.items.length > 3 ? ` +${o.items.length - 3} more` : ''}
                            </p>
                          )}
                          <div className="flex items-center justify-between mt-1">
                            <p className="text-[9px] text-gray-300">{o.timestamp || new Date(o.createdAt).toLocaleString()}</p>
                            {o.items && o.items.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const rebuilt: OrderItem[] = o.items.map((it, i) => {
                                    const qty = Math.max(1, it.quantity || 1);
                                    const unitPrice = it.price ?? (it.total ? it.total / qty : 0);
                                    return {
                                      id: it.id || `reorder-${o.orderNumber}-${i}-${Date.now()}`,
                                      name: it.name,
                                      category: it.category,
                                      quantity: qty,
                                      price: unitPrice,
                                      total: unitPrice * qty,
                                      notes: it.notes,
                                      dealItems: it.dealItems,
                                      dealComponents: it.dealComponents,
                                      productName: it.productName,
                                      variant: it.variant,
                                    };
                                  });
                                  setSelectedHistoryOrder(null);
                                  updateOrder({ orderItems: rebuilt });
                                  setShowCustomerDrawer(false);
                                  setDrawerCustomer(null);
                                  addNotification(
                                    'reorder',
                                    'Order Loaded',
                                    `${rebuilt.length} ${rebuilt.length === 1 ? 'item' : 'items'} loaded from ${bp} into current cart.`,
                                  );
                                }}
                                className="rounded bg-black px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-gray-800 transition-colors"
                              >
                                Reorder
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Credit Ledger section */}
              {custTxns.length > 0 && (
                <div className="px-4 pt-1 pb-4">
                  <p className="text-[10px] font-bold uppercase text-gray-400 tracking-wider mb-2">Credit Ledger ({custTxns.length})</p>
                  <div className="space-y-1.5">
                    {custTxns.map(txn => (
                      <div key={txn.id} className="flex items-start justify-between rounded-lg border border-gray-100 px-3 py-2 bg-white">
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-semibold text-gray-800">
                            {txn.orderId ? `Invoice #BP-${String(txn.orderId).padStart(5, '0')}` : txn.type}
                          </p>
                          <p className="text-[10px] text-gray-400 truncate">{txn.date} · {txn.description}</p>
                        </div>
                        <div className="text-right shrink-0 ml-2">
                          <p className={`text-[11px] font-bold ${txn.amount < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                            {txn.amount < 0 ? '−' : '+'} {getCurrency().symbol} {Math.abs(txn.amount).toFixed(0)}
                          </p>
                          <p className="text-[10px] text-gray-400">Bal {getCurrency().symbol} {txn.balanceAfter.toFixed(0)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </>
    );
  })()}

  {/* Payment Modal */}
  {showPaymentModal && (
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50" onClick={() => setShowPaymentModal(false)}>
        <div className="flex h-[min(770px,88vh)] w-full max-w-md flex-col overflow-hidden rounded-lg bg-white shadow-2xl" style={{ zoom: 0.93 }} onClick={(e) => e.stopPropagation()}>
          {/* Modal Header */}
            <div className="flex shrink-0 items-center justify-between px-4 py-[15px] rounded-t-lg bg-black text-white">
            <h2 className="font-bold text-[14px] ml-[4px] text-white">Payment</h2>
            <button 
                onClick={() => setShowPaymentModal(false)}
                className="text-white hover:text-gray-300 text-lg transition-colors"
            >
              ✕
            </button>
          </div>

          {/* Modal Content */}
          <div className="flex-1 overflow-y-auto px-6 pt-5 pb-2 space-y-3">
            {/* Bill Summary */}
            <div className="bg-white rounded-lg py-2 px-5 text-black text-center mb-2 -mt-2">
              <p className="text-gray-600 text-[11px] font-semibold tracking-widest mb-1">Total Amount</p>
              <p className="text-xl font-bold">{getCurrency().symbol} {total.toFixed(2)}</p>
            </div>

            {allergyWarning}
            {/* Payment Method Tabs - styled like the customer drawer's tab pills */}
            <div className="flex gap-2 rounded-lg border border-gray-200 p-2">
              {(['split', 'cash', 'online', 'card'] as const).map((method) => (
                <button
                  key={method}
                  onClick={() => setPaymentMethod(method)}
                  className={`flex flex-1 items-center justify-center rounded-lg px-3 py-1.5 text-center text-[12px] font-normal transition-all duration-200 ${
                    paymentMethod === method
                      ? 'bg-black text-white shadow-sm hover:bg-gray-900'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {method === 'cash' ? 'Cash' : method === 'card' ? 'Card' : method === 'online' ? 'Online' : 'Split'}
                </button>
              ))}
            </div>

            {/* Quick Amount Buttons */}
            {paymentMethod === 'cash' && (
              <div>
                <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2">Quick Amounts</p>
                <div className="grid grid-cols-4 gap-1.5">
                  {quickTenderAmounts(total).map((amt, i) => (
                    <button
                      key={`cash-q-${amt}-${i}`}
                      type="button"
                      onClick={() => setCashReceived(amt.toFixed(2))}
                      className="py-2 px-2 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-[11px] transition-all duration-150 hover:shadow-sm whitespace-nowrap"
                    >
                      {i === 0 ? `Exact` : `${getCurrency().symbol} ${amt.toLocaleString('en-US')}`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Cash Received Input */}
            {paymentMethod === 'cash' && (
              <div>
                <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2 flex items-center justify-between">
                  <span>Cash Received</span>
                  {cashReceived && (
                    <span className={parseFloat(cashReceived) > total ? 'text-green-600' : parseFloat(cashReceived) < total ? 'text-red-600' : 'text-gray-600'}>
                      {parseFloat(cashReceived) > total 
                        ? `(Change: ${getCurrency().symbol} ${(parseFloat(cashReceived) - total).toFixed(2)})` 
                        : parseFloat(cashReceived) < total 
                        ? `(Remaining: ${getCurrency().symbol} ${(total - parseFloat(cashReceived)).toFixed(2)})` 
                        : ''}
                    </span>
                  )}
                </p>
                <button type="button" onClick={() => setNumpadTarget({ tender: true })} className="mb-1.5 w-full rounded-lg border border-gray-300 bg-white py-2 text-xs font-semibold hover:bg-gray-50">Open Keypad</button>
                <input 
                  type="number"
                  value={cashReceived}
                  onChange={(e) => setCashReceived(e.target.value)}
                  placeholder="Or enter custom (e.g. 440)"
                  className="w-full px-3.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                />
              </div>
            )}

            {/* Split Payment Inputs — Cash + Card + Online */}
            {paymentMethod === 'split' && (() => {
              const cash = parseFloat(splitCash) || 0;
              const card = parseFloat(splitCard) || 0;
              const online = parseFloat(splitOnline) || 0;
              const paid = cash + card + online;
              const remaining = total - paid;
              const fillRemaining = (which: 'cash' | 'card' | 'online') => {
                const others =
                  which === 'cash'
                    ? card + online
                    : which === 'card'
                      ? cash + online
                      : cash + card;
                const due = Math.max(0, total - others);
                const val = due > 0 ? due.toFixed(2) : '';
                if (which === 'cash') setSplitCash(val);
                else if (which === 'card') setSplitCard(val);
                else setSplitOnline(val);
              };
              return (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <p className="text-gray-700 text-[11px] font-semibold tracking-wide">Cash</p>
                        <button
                          type="button"
                          onClick={() => fillRemaining('cash')}
                          className="text-[10px] font-semibold text-gray-500 hover:text-black underline"
                        >
                          Fill
                        </button>
                      </div>
                      <input
                        type="number"
                        value={splitCash}
                        onChange={(e) => setSplitCash(e.target.value)}
                        placeholder="0"
                        className="w-full px-2.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <p className="text-gray-700 text-[11px] font-semibold tracking-wide">Card</p>
                        <button
                          type="button"
                          onClick={() => fillRemaining('card')}
                          className="text-[10px] font-semibold text-gray-500 hover:text-black underline"
                        >
                          Fill
                        </button>
                      </div>
                      <input
                        type="number"
                        value={splitCard}
                        onChange={(e) => setSplitCard(e.target.value)}
                        placeholder="0"
                        className="w-full px-2.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <p className="text-gray-700 text-[11px] font-semibold tracking-wide">Online</p>
                        <button
                          type="button"
                          onClick={() => fillRemaining('online')}
                          className="text-[10px] font-semibold text-gray-500 hover:text-black underline"
                        >
                          Fill
                        </button>
                      </div>
                      <input
                        type="number"
                        value={splitOnline}
                        onChange={(e) => setSplitOnline(e.target.value)}
                        placeholder="0"
                        className="w-full px-2.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                      />
                    </div>
                  </div>
                  <div className={`p-[11px] rounded-lg border-2 ${remaining > 0 ? 'bg-orange-50 border-orange-200' : 'bg-green-50 border-green-200'}`}>
                    <div className="text-[11px] flex justify-between mb-[7px] text-gray-700">
                      <span className="font-medium">Total Paid (Cash + Card + Online)</span>
                      <span className="font-semibold">{getCurrency().symbol} {paid.toFixed(2)}</span>
                    </div>
                    <div className={`text-[11px] flex justify-between font-bold ${remaining > 0 ? 'text-orange-700' : 'text-green-700'}`}>
                      <span>{remaining > 0 ? 'Remaining' : 'Excess'}</span>
                      <span>{getCurrency().symbol} {Math.abs(remaining).toFixed(2)}</span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Online Payment Input */}
            {paymentMethod === 'online' && (
              <div className="space-y-3">
                <div>
                  <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2">Quick Amounts</p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {quickTenderAmounts(total).map((amt, i) => (
                      <button
                        key={`online-q-${amt}-${i}`}
                        type="button"
                        onClick={() => setCashReceived(amt.toFixed(2))}
                        className="py-2 px-2 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-[11px] transition-all duration-150 hover:shadow-sm whitespace-nowrap"
                      >
                        {i === 0 ? `Exact` : `${getCurrency().symbol} ${amt.toLocaleString('en-US')}`}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2 flex items-center justify-between">
                    <span>Online Amount</span>
                    {cashReceived && (
                      <span className={parseFloat(cashReceived) > total ? 'text-green-600' : parseFloat(cashReceived) < total ? 'text-red-600' : 'text-gray-600'}>
                        {parseFloat(cashReceived) > total 
                          ? `(Refund: ${getCurrency().symbol} ${(parseFloat(cashReceived) - total).toFixed(2)})` 
                          : parseFloat(cashReceived) < total 
                          ? `(Pending: ${getCurrency().symbol} ${(total - parseFloat(cashReceived)).toFixed(2)})` 
                          : ''}
                      </span>
                    )}
                  </p>
                  <input 
                    type="number"
                    value={cashReceived}
                    onChange={(e) => setCashReceived(e.target.value)}
                    placeholder="Enter amount (e.g. 920)"
                    className="w-full px-3.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                  />
                </div>
              </div>
            )}

            {/* Card Payment Input */}
            {paymentMethod === 'card' && (
              <div className="space-y-3">
                <div>
                  <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2">Quick Amounts</p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {quickTenderAmounts(total).map((amt, i) => (
                      <button
                        key={`card-q-${amt}-${i}`}
                        type="button"
                        onClick={() => setCashReceived(amt.toFixed(2))}
                        className="py-2 px-2 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-[11px] transition-all duration-150 hover:shadow-sm whitespace-nowrap"
                      >
                        {i === 0 ? `Exact` : `${getCurrency().symbol} ${amt.toLocaleString('en-US')}`}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2 flex items-center justify-between">
                    <span>Card Amount</span>
                    {cashReceived && (
                      <span className={parseFloat(cashReceived) > total ? 'text-green-600' : parseFloat(cashReceived) < total ? 'text-red-600' : 'text-gray-600'}>
                        {parseFloat(cashReceived) > total 
                          ? `(Refund: ${getCurrency().symbol} ${(parseFloat(cashReceived) - total).toFixed(2)})` 
                          : parseFloat(cashReceived) < total 
                          ? `(Pending: ${getCurrency().symbol} ${(total - parseFloat(cashReceived)).toFixed(2)})` 
                          : ''}
                      </span>
                    )}
                  </p>
                  <input 
                    type="number"
                    value={cashReceived}
                    onChange={(e) => setCashReceived(e.target.value)}
                    placeholder="Enter amount (e.g. 920)"
                    className="w-full px-3.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                  />
                </div>
              </div>
            )}

            {/* Compact Gift Card Code Lookup at Checkout */}
            <div className="pt-1 border-t border-gray-100">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={giftCardLookupCode}
                  onChange={(e) => setGiftCardLookupCode(e.target.value.toUpperCase())}
                  placeholder="Check Gift Card code (optional, e.g. GC-...)"
                  className="flex-1 rounded-lg border border-gray-200 px-3 py-1.5 text-[11px] font-mono font-semibold text-gray-900 focus:border-black focus:outline-none uppercase"
                />
                {giftCardLookupCode && (
                  <button
                    type="button"
                    onClick={() => setGiftCardLookupCode('')}
                    className="text-[10px] font-semibold text-gray-500 hover:text-black px-1.5"
                  >
                    Clear
                  </button>
                )}
              </div>
              {giftCardLookupCode.trim() !== '' && (() => {
                const q = giftCardLookupCode.trim().toUpperCase();
                const card = giftCards.find((g) => g.code.toUpperCase() === q);
                if (!card) {
                  return <p className="mt-1 text-[10px] text-gray-400">No gift card found for &ldquo;{q}&rdquo;</p>;
                }
                const holder = findCustomerByPhone(card.customerPhone);
                return (
                  <div className="mt-1.5 flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-[10px]">
                    <span className="text-gray-700 truncate">
                      <span className="font-bold text-gray-900">{card.customerName}</span> · {getCurrency().symbol} {card.amount.toLocaleString('en-US')}
                      {holder ? ` (Wallet: ${getCurrency().symbol} ${Math.round(holder.creditBalance).toLocaleString('en-US')})` : ''}
                    </span>
                    <span className={`shrink-0 ml-2 rounded px-1.5 py-0.5 font-bold ${card.status === 'Active' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                      {card.status}
                    </span>
                  </div>
                );
              })()}
            </div>

            {/* Action Buttons */}
            {(() => {
              const handleSettleOrder = (asCredit = false) => {
                // Validate order before punching
                const validationResult = validateOrderBeforePunch(
                  unifiedOrder.orderItems,
                  unifiedOrder.orderType,
                  unifiedOrder.customerName,
                  unifiedOrder.tableNumber,
                  unifiedOrder.riderName,
                  unifiedOrder.deliveryAddress,
                  unifiedOrder.takeawayPhone,
                  unifiedOrder.deliveryPhone
                );

                // Block save if validation fails
                if (!validationResult.isValid) {
                  alert(formatValidationErrors(validationResult.errors));
                  return;
                }

                // Stored discount cap (defense in depth): above the free limit
                // needs a manager approval for THIS exact discount.
                if (subtotal > 0 && discountAmount > (subtotal * FREE_DISCOUNT_PCT) / 100) {
                  const key = unifiedOrder.discount ? `${unifiedOrder.discount.type}:${unifiedOrder.discount.value}` : '';
                  if (discountApprovedKey !== key) {
                    alert(`Discount exceeds the free ${FREE_DISCOUNT_PCT}% limit and was not manager-approved.\nReduce the discount, or apply it again and enter a manager PIN.`);
                    return;
                  }
                }

                // The credit ledger tracks dues per customer, so a credit sale
                // without a phone would vanish from the ledger — block it.
                const activePhone =
                  activeCustomerPhone ||
                  (unifiedOrder.orderType === 'dine-in'
                    ? unifiedOrder.dineInPhone
                    : unifiedOrder.orderType === 'delivery'
                    ? unifiedOrder.deliveryPhone
                    : unifiedOrder.takeawayPhone);
                if (asCredit && !activePhone) {
                  alert('Customer phone is required for a credit sale — the Credit Ledger tracks dues per customer.');
                  return;
                }

                // A credit sale puts the whole remaining total on account, so the
                // limit is checked here — before any order number is allocated.
                if (asCredit && total > 0) {
                  const creditCust = findCustomerByPhone(activePhone);
                  const owedNow = creditCust ? Math.max(0, -creditCust.creditBalance) : 0;
                  const limit = creditCust ? creditCust.creditLimit : DEFAULT_CREDIT_LIMIT;
                  if (limit > 0 && owedNow + total > limit) {
                    const rs = (n: number) => `${getCurrency().symbol} ${Math.round(n).toLocaleString('en-US')}`;
                    alert(
                      `Credit limit exceeded for ${creditCust?.name ?? 'this customer'}.\n\n` +
                      `Outstanding: ${rs(owedNow)}\nThis bill: ${rs(total)}\n` +
                      `Credit limit: ${rs(limit)}\n\n` +
                      `Available for credit: ${rs(Math.max(0, limit - owedNow))}`
                    );
                    return;
                  }
                }

                // Resolve the identity to SETTLE, reusing an existing number
                // wherever one already exists so paying never renumbers or
                // leaves a gap:
                const liveDraft = liveDraftRef.current;
                let finalOrderNumber: number;
                let settleToken: number;
                let settleBusinessDate: string;
                if (liveDraft) {
                  finalOrderNumber = liveDraft.orderNumber;
                  settleToken = liveDraft.tokenNumber;
                  settleBusinessDate = liveDraft.businessDate;
                } else if (pendingLiveKey) {
                  const existing = completedOrders.find(
                    (o) => `${o.orderNumber}-${o.createdAt}` === pendingLiveKey,
                  );
                  const parsedNo = Number(pendingLiveKey.split('-')[0]);
                  settleBusinessDate =
                    existing && typeof existing.businessDate === 'string'
                      ? existing.businessDate
                      : computeBusinessDate(Date.now());
                  const derived = nextOrderIdentity(completedOrders, heldOrders, settleBusinessDate);
                  finalOrderNumber =
                    existing && Number.isFinite(existing.orderNumber)
                      ? existing.orderNumber
                      : Number.isFinite(parsedNo) && parsedNo > 0
                        ? parsedNo
                        : derived.orderNumber;
                  settleToken =
                    existing && typeof existing.tokenNumber === 'number' && existing.tokenNumber > 0
                      ? existing.tokenNumber
                      : derived.tokenNumber;
                } else {
                  const derived = nextOrderIdentity(completedOrders, heldOrders);
                  finalOrderNumber = derived.orderNumber;
                  settleToken = derived.tokenNumber;
                  settleBusinessDate = derived.businessDate;
                }

                // Build the deduction order applied on successful payment.
                const deductionOrderId = `BP-${String(finalOrderNumber).padStart(5, '0')}`;
                const saleOrderForDeduction = {
                  id: deductionOrderId,
                  items: unifiedOrder.orderItems.map((item) => ({
                    productName: item.productName,
                    name: item.name,
                    variant: item.variant,
                    quantity: item.quantity,
                    isDeal: !!(item.dealItems && item.dealItems.length > 0),
                    dealComponents: item.dealComponents,
                  })),
                };

                let cashAmount = 0;
                let onlineAmount = 0;
                let cardAmount = 0;
                let changeAmount = 0;

                // Credit sale = Pay Now with nothing received: tender stays 0,
                // so remaining = total and the order lands UNPAID with credit.
                if (!asCredit) {
                  cashAmount = paymentMethod === 'cash' ? (parseFloat(cashReceived) || 0) : paymentMethod === 'split' ? (parseFloat(splitCash) || 0) : 0;
                  onlineAmount = paymentMethod === 'online' ? (parseFloat(cashReceived) || 0) : paymentMethod === 'split' ? (parseFloat(splitOnline) || 0) : 0;
                  cardAmount = paymentMethod === 'card' ? (parseFloat(cashReceived) || 0) : paymentMethod === 'split' ? (parseFloat(splitCard) || 0) : 0;
                }

                const totalPaid = cashAmount + onlineAmount + cardAmount;
                const remaining = total - totalPaid;
                changeAmount = remaining < 0 ? Math.abs(remaining) : 0;

                // Credit button = formal credit sale: credit=remaining, ledger transaction.
                // Pay Now no amount = plain unpaid bill: credit=0, no transaction.
                const creditAmount = asCredit && remaining > 0 ? remaining : 0;

                const currentDate = settleBusinessDate;
                const finalToken = settleToken;

                const orderCreatedAt = pendingLiveKey
                  ? completedOrders.find((o) => `${o.orderNumber}-${o.createdAt}` === pendingLiveKey)?.createdAt ?? Date.now()
                  : Date.now();

                const completedSnapshot: PosOrder & { status: 'PAID' | 'UNPAID' | 'PARTIAL' } = {
                  businessDate: currentDate,
                  id: deductionOrderId,
                  // Who punched it: the signed-in operator, read by Live Orders
                  // and Order History in place of their old invented cashier names.
                  cashier: operatorName,
                  shiftId: getOpenShift()?.id,
                  items: unifiedOrder.orderItems.map(item => ({
                    id: item.id,
                    name: item.name,
                    category: item.category,
                    price: item.price,
                    quantity: item.quantity,
                    total: item.total,
                    notes: item.notes,
                    dealItems: item.dealItems,
                    dealComponents: item.dealComponents,
                    productName: item.productName,
                    variant: item.variant,
                    course: item.course,
                    fired: item.course ? (unifiedOrder.firedCourses ?? []).includes(item.course) : undefined,
                  })),
                  total: total,
                  subtotal: subtotal,
                  createdAt: orderCreatedAt,
                  discount: unifiedOrder.discount ? {
                    type: unifiedOrder.discount.type,
                    value: unifiedOrder.discount.value,
                    amount: discountAmount
                  } : undefined,
                  discountId: unifiedOrder.discount?.id,
                  // Stamped even at 0%: the tax report reads an explicit zero as
                  // "taxed at zero", which is not the same claim as a missing field.
                  tax: orderTax,
                  serviceCharge: orderService.amount > 0 ? orderService.amount : undefined,
                  serviceChargeRate: orderService.rate > 0 ? orderService.rate : undefined,
                  cash: cashAmount,
                  online: onlineAmount,
                  card: cardAmount,
                  change: changeAmount,
                  credit: creditAmount,
                  originalCredit: creditAmount,
                  paidCredit: 0,
                  timestamp: new Date().toLocaleString(),
                  orderNumber: finalOrderNumber,
                  tokenNumber: finalToken,
                  orderType: unifiedOrder.orderType!,
                  paymentMethod,
                  status: totalPaid >= total
                    ? 'PAID'
                    : totalPaid === 0
                    ? 'UNPAID'
                    : 'PARTIAL',
                  kitchenStatus: 'new' as const,
                  tableNumber:
                    unifiedOrder.orderType === 'dine-in'
                      ? unifiedOrder.tableNumber || undefined
                      : undefined,
                  waiterName: unifiedOrder.waiterName || undefined,
                  customerName: unifiedOrder.customerName || undefined,
                  customerPhone: activeCustomerPhone || undefined,
                  dineInPhone:
                    unifiedOrder.orderType === 'dine-in'
                      ? unifiedOrder.dineInPhone || undefined
                      : undefined,
                  takeawayPhone:
                    unifiedOrder.orderType === 'takeaway'
                      ? unifiedOrder.takeawayPhone || undefined
                      : undefined,
                  takeawayAddress:
                    unifiedOrder.orderType === 'takeaway'
                      ? unifiedOrder.takeawayAddress || undefined
                      : undefined,
                  riderName:
                    unifiedOrder.orderType === 'delivery'
                      ? unifiedOrder.riderName || undefined
                      : undefined,
                  deliveryFee:
                    unifiedOrder.orderType === 'delivery'
                      ? parseFloat(unifiedOrder.deliveryFee) || 0
                      : undefined,
                  deliveryPhone:
                    unifiedOrder.orderType === 'delivery'
                      ? unifiedOrder.deliveryPhone || undefined
                      : undefined,
                  deliveryAddress:
                    unifiedOrder.orderType === 'delivery'
                      ? unifiedOrder.deliveryAddress || undefined
                      : undefined,
                };

                // Atomic completion: deduct stock first (idempotent by
                // deductionOrderId). On throw or shortfall, roll the partial
                // deduction back and block — nothing persists, cart intact.
                let deductionPreview: ReturnType<typeof applySaleDeduction>;
                try {
                  deductionPreview = applySaleDeduction(
                    { id: deductionOrderId, items: saleOrderForDeduction.items },
                    operatorName,
                  );
                } catch (err) {
                  console.error('[inventory] applySaleDeduction failed:', err);
                  try { reverseSaleDeduction(deductionOrderId, operatorName); } catch (rollbackErr) { console.error('[inventory] deduction rollback failed:', rollbackErr); }
                  alert('Stock could not be updated — sale not completed. Please try again.');
                  return;
                }
                if (deductionPreview.hasShortage) {
                  try { reverseSaleDeduction(deductionOrderId, operatorName); } catch (rollbackErr) { console.error('[inventory] deduction rollback failed:', rollbackErr); }
                  alert('Stock could not be updated — sale not completed. Please try again.');
                  return;
                }
                setLastCompletedOrder(completedSnapshot);

                // Record the customer for EVERY sale that carries a phone — not
                // just credit sales — so the CRM directory, spend stats and
                // segments track unpaid bills too. The ledger row stays
                // credit-gated inside recordCustomerOrder (it only writes
                // "Credit Used" when order.credit > 0), so an unpaid bill gets a
                // customer record but no ledger entry.
                if (activePhone) {
                  try {
                    recordCustomerOrder({
                      orderNumber: finalOrderNumber,
                      phone: activePhone,
                      customerName: unifiedOrder.customerName || undefined,
                      address:
                        unifiedOrder.orderType === 'delivery'
                          ? unifiedOrder.deliveryAddress
                          : unifiedOrder.orderType === 'takeaway'
                          ? unifiedOrder.takeawayAddress
                          : undefined,
                      total: total,
                      credit: creditAmount,
                      items: unifiedOrder.orderItems.map((it) => ({
                        name: it.name,
                        quantity: it.quantity,
                      })),
                      orderType: unifiedOrder.orderType || 'till',
                      staffName: operatorName,
                    });
                  } catch (err) {
                    console.error('[crm] recordCustomerOrder failed:', err);
                  }
                  if (whatsapp.autoSendReceipt) {
                    void sendReceiptImageToCustomerWhatsApp(
                      activePhone,
                      {
                        reference: invoiceLabel(finalOrderNumber),
                        lines: unifiedOrder.orderItems.map((it) => ({
                          name: it.name,
                          quantity: it.quantity,
                          amount: (it.price ?? 0) * (it.quantity || 1),
                        })),
                        discount: completedSnapshot.discount?.amount,
                        tax: completedSnapshot.tax?.amount,
                        total,
                        currency: getCurrency().symbol,
                        table: unifiedOrder.tableNumber || undefined,
                        customerName: unifiedOrder.customerName || undefined,
                        customerPhone: activePhone,
                        orderType:
                          unifiedOrder.orderType === 'dine-in'
                            ? 'Dine-In'
                            : unifiedOrder.orderType === 'takeaway'
                            ? 'Takeaway'
                            : 'Delivery',
                        paymentMethod: paymentMethod.charAt(0).toUpperCase() + paymentMethod.slice(1),
                      },
                      whatsapp,
                    ).catch((err) => {
                      console.error('[whatsapp] auto receipt image handoff failed:', err);
                    });
                  }
                }

                let persistedOk = true;
                try {
                  persistedOk = setCompletedOrders((prev) => {
                  if (pendingLiveKey) {
                    return prev.map((o) =>
                      `${o.orderNumber}-${o.createdAt}` === pendingLiveKey
                        ? {
                            ...completedSnapshot,
                            kitchenStatus:
                              typeof o.kitchenStatus === 'string' ? o.kitchenStatus : completedSnapshot.kitchenStatus,
                            completedAt: o.completedAt,
                            tableNumber:
                              completedSnapshot.tableNumber ??
                              (typeof o.tableNumber === 'string' ? o.tableNumber : undefined),
                          }
                        : o,
                    );
                  }
                  return [completedSnapshot, ...prev];
                  });
                } catch (err) {
                  // Persist failed after deduction: give the stock back and
                  // block completion (no silent success).
                  console.error('[pos] order persist failed:', err);
                  try { reverseSaleDeduction(deductionOrderId, operatorName); } catch (rollbackErr) { console.error('[inventory] deduction rollback failed:', rollbackErr); }
                  alert('Stock could not be updated — sale not completed. Please try again.');
                  return;
                }
                // Quota proof: persistOrders reported failure (localStorage
                // write swallowed inside pos-store) — same rollback+block.
                if (!persistedOk) {
                  console.error('[pos] order persist reported failure (storage write failed).');
                  try { reverseSaleDeduction(deductionOrderId, operatorName); } catch (rollbackErr) { console.error('[inventory] deduction rollback failed:', rollbackErr); }
                  alert('Stock could not be updated — sale not completed. Please try again.');
                  return;
                }
                // Read-back verification: the new order must be present in the
                // store snapshot (a throw alone does not prove the save).
                if (!getOrders().some((o) => o.id === deductionOrderId)) {
                  try { reverseSaleDeduction(deductionOrderId, operatorName); } catch (rollbackErr) { console.error('[inventory] deduction rollback failed:', rollbackErr); }
                  alert('Stock could not be updated — sale not completed. Please try again.');
                  return;
                }
                setPendingLiveKey(null);
                // Drawer kick on cash tender (paired serial printer only;
                // best-effort — a missing/kickless unit never blocks the sale).
                if (cashAmount > 0) {
                  void (async () => {
                    try {
                      const devices = await listPairedDevices();
                      const dev = devices[0];
                      if (dev) await writeToDevice(dev, new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]));
                    } catch {
                      /* drawer kick is best-effort */
                    }
                  })();
                }
                liveDraftRef.current = null;
                // Generating the bill ends every booking holding this table right
                // now — paid, part-paid or walked out on account alike — so the
                // reservation detail under Table Number empties with it. A bill
                // taken from Live Orders carries no id, so the store matches those
                // by the table and the moment the bill was rung.
                if (unifiedOrder.orderType === 'dine-in') {
                  try {
                    closeReservationsOnBill({
                      reservationId: unifiedOrder.reservationId,
                      tableNumber: unifiedOrder.tableNumber,
                    });
                  } catch (err) {
                    console.error('[reservations] close on bill failed:', err);
                  }
                }
                {
                  const typeLabel = unifiedOrder.orderType === 'dine-in' ? 'Dine In' : unifiedOrder.orderType === 'takeaway' ? 'Takeaway' : 'Delivery';
                  const isCreditSale = completedSnapshot.status === 'UNPAID' && completedSnapshot.credit > 0;
                  const statusLabel = completedSnapshot.status === 'PAID' ? 'Paid' : completedSnapshot.status === 'UNPAID' ? (isCreditSale ? 'Credited' : 'Unpaid') : 'Partial';
                  const methodLabel = isCreditSale ? 'Credit' : paymentMethod.charAt(0).toUpperCase() + paymentMethod.slice(1);
                  const itemCount = unifiedOrder.orderItems.length;
                  let extra = '';
                  if (changeAmount > 0) extra = ` • Refund ${getCurrency().symbol} ${changeAmount.toFixed(0)}`;
                  const notifType = completedSnapshot.status === 'PAID' ? 'paid' : completedSnapshot.status === 'UNPAID' ? 'unpaid' : 'partial';
                  const pendingForMeta = completedSnapshot.status === 'PAID' ? 0 : Math.max(0, remaining);
                  addNotification(
                    notifType,
                    `${typeLabel} Order • ${statusLabel}`,
                    `Order BP-${String(finalOrderNumber).padStart(5, '0')} • ${itemCount} item${itemCount === 1 ? '' : 's'} • ${getCurrency().symbol} ${total.toFixed(0)} • ${methodLabel}${extra}`,
                    {
                      orderTypeLabel: `${typeLabel} Order`,
                      orderNoLabel: `BP-${String(finalOrderNumber).padStart(5, '0')}`,
                      orderNumber: finalOrderNumber,
                      itemCount,
                      methodLabel: `${methodLabel} Payment`,
                      total,
                      pending: pendingForMeta,
                      status: completedSnapshot.status,
                      tableLabel:
                        unifiedOrder.orderType === 'dine-in'
                          ? formatTableLabel(unifiedOrder.tableNumber) || undefined
                          : undefined,
                    },
                  );
                }

                setCashReceived('');
                setSplitCash('');
                setSplitOnline('');
                setSplitCard('');
                setPaymentMethod('cash');
                setDiscountType('percentage');
                setDiscountInput('');

                setShowPaymentModal(false);
                resetOrder();
              };

              return (
                <div className="flex gap-3 pt-[9px] mb-[9px]">
                  <button 
                    type="button"
                    onClick={() => handleSettleOrder(true)}
                    className="flex-1 py-2.5 px-3 border-2 border-gray-200 hover:border-black rounded-lg font-semibold text-xs transition-all duration-150 text-black hover:bg-gray-50"
                  >
                    Credit
                  </button>
                  <button 
                    type="button"
                    onClick={() => handleSettleOrder()}
                    className="flex-1 py-2.5 px-3 bg-black text-white rounded-lg font-semibold text-xs hover:bg-gray-900 transition-all duration-150"
                  >
                    Pay Now
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      </div>
    )}

  {/* Discount Modal */}
  {showDiscountModal && (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50" onClick={() => setShowDiscountModal(false)}>
      <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-lg bg-white shadow-2xl" style={{ zoom: 0.93 }} onClick={(e) => e.stopPropagation()}>
        {/* Modal Header */}
          <div className="flex shrink-0 items-center justify-between px-4 py-[15px] bg-black text-white rounded-t-lg">
          <h2 className="font-bold text-[14px] ml-[4px] text-white">Apply Discount</h2>
          <button 
            onClick={() => setShowDiscountModal(false)}
            className="text-white hover:text-gray-300 text-lg transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Modal Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4">
          {/* Tabs */}
          <div className="flex gap-2">
            <button
              onClick={() => {
                setDiscountTab('percentage');
                setDiscountType('percentage');
                setDiscountInput('');
              }}
              className={`flex-1 py-[11px] rounded-lg font-semibold text-xs transition-all ${
                discountTab === 'percentage'
                  ? 'bg-black text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              Percentage (%)
            </button>
            <button
              onClick={() => {
                setDiscountTab('fixed');
                setDiscountType('fixed');
                setDiscountInput('');
              }}
              className={`flex-1 py-[11px] rounded-lg font-semibold text-xs transition-all ${
                discountTab === 'fixed'
                  ? 'bg-black text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              Fixed Amount
            </button>
          </div>

          {/* Input Field */}
          <input
            type="number"
            value={discountInput}
            onChange={(e) => {
              setDiscountApprovedKey(null);
              const value = e.target.value;
              if (discountType === 'percentage') {
                // Cap percentage discount at 100%
                const numValue = parseFloat(value);
                if (numValue > 100) {
                  setDiscountInput('100');
                } else if (value === '' || numValue >= 0) {
                  setDiscountInput(value);
                }
              } else {
                // For fixed amount, cap at subtotal
                const numValue = parseFloat(value);
                if (numValue > subtotal) {
                  setDiscountInput(subtotal.toFixed(2));
                } else if (value === '' || numValue >= 0) {
                  setDiscountInput(value);
                }
              }
            }}
            placeholder={discountType === 'percentage' ? 'Enter % (e.g. 15)' : 'Enter amount (e.g. 50)'}
            className="w-full px-3 py-[11px] border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-black bg-white text-[13px]"
          />

          {/* Quick Buttons */}
          <div className="grid grid-cols-4 gap-2">
            {discountType === 'percentage' ? (
              <>
                <button
                  onClick={() => setDiscountInput('5')}
                  className="py-2.5 border border-gray-300 rounded-lg font-semibold text-xs hover:bg-gray-50 transition-colors"
                >
                  5%
                </button>
                <button
                  onClick={() => setDiscountInput('10')}
                  className="py-2.5 border border-gray-300 rounded-lg font-semibold text-xs hover:bg-gray-50 transition-colors"
                >
                  10%
                </button>
                <button
                  onClick={() => setDiscountInput('15')}
                  className="py-2.5 border border-gray-300 rounded-lg font-semibold text-xs hover:bg-gray-50 transition-colors"
                >
                  15%
                </button>
                <button
                  onClick={() => setDiscountInput('20')}
                  className="py-2.5 border border-gray-300 rounded-lg font-semibold text-xs hover:bg-gray-50 transition-colors"
                >
                  20%
                </button>
                <button
                  onClick={() => setDiscountInput('25')}
                  className="py-2.5 border border-gray-300 rounded-lg font-semibold text-xs hover:bg-gray-50 transition-colors"
                >
                  25%
                </button>
                <button
                  onClick={() => setDiscountInput('30')}
                  className="py-2.5 border border-gray-300 rounded-lg font-semibold text-xs hover:bg-gray-50 transition-colors"
                >
                  30%
                </button>
                <button
                  onClick={() => setDiscountInput('50')}
                  className="py-2.5 border border-gray-300 rounded-lg font-semibold text-xs hover:bg-gray-50 transition-colors"
                >
                  50%
                </button>
                <button
                  onClick={async () => {
                    const ok = await requestManagerPin('Manager Approval Required', 'Enter manager PIN to use a 100% discount.');
                    if (!ok) return;
                    setDiscountApprovedKey('percentage:100');
                    setDiscountInput('100');
                  }}
                  className="py-2.5 border border-gray-300 rounded-lg font-semibold text-xs hover:bg-gray-50 transition-colors"
                >
                  100%
                </button>
              </>
            ) : (
              <>
                {[50, 100, 150, 200, 250, 300, 500, subtotal].map((amount) => (
                  <button
                    key={amount}
                    onClick={() => setDiscountInput(amount.toFixed(2))}
                    className="py-2.5 border border-gray-300 rounded-lg font-semibold text-xs hover:bg-gray-50 transition-colors"
                  >
                    {amount.toFixed(0)}
                  </button>
                ))}
              </>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex gap-3 pt-2">
            <button
              onClick={() => {
                const hadDiscount = !!unifiedOrder.discount;
                setDiscountInput('');
                setDiscountApprovedKey(null);
                updateOrder({ discount: null });
                setShowDiscountModal(false);
                if (hadDiscount) {
                  addNotification('discount-removed', 'Discount Removed', 'The discount was removed from the current order.');
                }
              }}
              className="flex-1 py-2.5 border border-gray-300 rounded-lg font-semibold text-xs hover:bg-gray-50 transition-colors"
            >
              Clear
            </button>
            <button
              onClick={async () => {
                if (discountInput) {
                  const value = parseFloat(discountInput);
                  const amount = discountType === 'percentage' ? (subtotal * value) / 100 : value;
                  const key = `${discountType}:${value}`;
                  if (subtotal > 0 && amount > (subtotal * FREE_DISCOUNT_PCT) / 100 && discountApprovedKey !== key) {
                    const ok = await requestManagerPin('Manager Approval Required', `Discount above ${FREE_DISCOUNT_PCT}% needs a manager PIN.`);
                    if (!ok) return;
                    setDiscountApprovedKey(key);
                  }
                  updateOrder({
                    discount: {
                      type: discountType,
                      value
                    }
                  });
                  addNotification('discount', 'Discount Applied', `${discountType === 'percentage' ? `${discountInput}%` : `${getCurrency().symbol} ${discountInput}`} discount applied to the current order.`);
                }
                setDiscountInput('');
                setShowDiscountModal(false);
              }}
              className="flex-1 py-2.5 bg-black text-white rounded-lg font-semibold text-xs hover:bg-gray-900 transition-colors"
            >
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  )}

  {/* Held Orders Drawer */}
  {showHeldOrdersModal && (
    <>
      {/* Overlay */}
      <div
        className="fixed inset-0 bg-black/40 z-40"
        onClick={() => setShowHeldOrdersModal(false)}
      />

      {/* Drawer - Left Side */}
      <div className="fixed inset-0 z-50 flex items-center" onClick={() => setShowHeldOrdersModal(false)}>
        <style>{`
          .scrollbar-hide::-webkit-scrollbar {
            display: none;
          }
          .scrollbar-hide {
            -ms-overflow-style: none;
            scrollbar-width: none;
          }
          @keyframes slideInFromLeft {
            from {
              transform: translateX(-100%);
            }
            to {
              transform: translateX(0);
            }
          }
          .drawer-slide-in {
            animation: slideInFromLeft 0.3s ease-out;
          }
        `}</style>
        <div className="bg-white shadow-2xl w-96 overflow-hidden flex flex-col transform transition-all duration-300 ease-out drawer-slide-in" style={{ maxWidth: 'calc(100vw - 20px)', width: '450px', height: drawerHZ, marginTop: drawerTopZ, marginBottom: 'auto', marginLeft: '10px', marginRight: '-15px', borderRadius: 'var(--radius-sm)', zoom: 0.93 }} onClick={(e) => e.stopPropagation()}>
        {/* Modal Header */}
        <div className="flex items-center justify-between px-4 py-[15px] bg-black text-white">
          <h2 className="font-bold text-[14px] ml-[4px]">Held Orders ({heldOrders.length})</h2>
          <button 
                onClick={() => setShowHeldOrdersModal(false)}
                className="text-white hover:text-gray-300 text-lg transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Modal Content */}
        {heldOrders.length === 0 ? (
          <div className="flex-1 px-8 pt-2 pb-4 flex items-center justify-center text-center h-full">
            <p className="text-[11px] font-medium text-slate-500">No held orders yet</p>
          </div>
        ) : (
                  <div className="px-6 py-4 space-y-3 flex-1 overflow-y-auto scrollbar-hide" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
            {heldOrders.map((order) => (
              <div key={order.id} className="p-4 border border-gray-200 rounded-lg bg-gray-50 hover:bg-gray-100 transition-colors">
                <div className="flex items-start justify-between mb-3">
                  <div className="flex-1">
                    <h4 className="font-semibold text-[13px] text-slate-900">{order.type}</h4>
                    <div className="flex items-center gap-3 mt-1 text-[11px] text-gray-600">
                      <span>{order.time}</span>
                      <span>•</span>
                      <span>{order.orderItems.length} {order.orderItems.length === 1 ? 'item' : 'items'}</span>
                      {order.type === 'Dine-in' && order.tableNumber && (
                        <>
                          <span>•</span>
                          <span>{order.tableNumber}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {order.type === 'Dine-in' && dineInTables.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setTransferringHoldId((curr) => (curr === order.id ? null : order.id))
                        }
                        title="Move Table"
                        className="flex items-center rounded-md border border-gray-300 bg-white px-2 py-1 text-[10px] font-semibold text-gray-800 transition-colors hover:border-black hover:bg-gray-100"
                      >
                        Move
                      </button>
                    )}
                    {heldOrders.length > 1 && (
                      <button type="button" onClick={() => setMergingHoldId((curr) => (curr === order.id ? null : order.id))} title="Merge into another held order" className="flex items-center rounded-md border border-gray-300 bg-white px-2 py-1 text-[10px] font-semibold text-gray-800 transition-colors hover:border-black hover:bg-gray-100">
                        Merge
                      </button>
                    )}
                    <button
                  onClick={() => {
                  // Atomically restore the ENTIRE unified order state exactly as it was held
                  const { id, type, time, total, subtotal, discountAmount, invoiceLabel, ...orderState } = order;
                  updateOrder(orderState);
                  // CRITICAL: re-attach the held ticket's ORIGINAL identity to the
                  // live draft so recall → edit → pay reuses the same invoice
                  // number and token instead of minting a fresh one (which would
                  // orphan the held number and leave a permanent gap).
                  const recalledOrderNumber = invoiceNumberOf(invoiceLabel);
                  if (recalledOrderNumber > 0) {
                    liveDraftRef.current = {
                      orderNumber: recalledOrderNumber,
                      tokenNumber:
                        typeof order.tokenNumber === 'number' && order.tokenNumber > 0
                          ? order.tokenNumber
                          : nextOrderIdentity(completedOrders, heldOrders).tokenNumber,
                      createdAt: Date.now(),
                      businessDate:
                        typeof order.businessDate === 'string'
                          ? order.businessDate
                          : computeBusinessDate(Date.now()),
                    };
                  }
                  // Point Pay at the kitchen's mirrored card. Without this the
                  // settle handler falls through to inserting a second row and
                  // strands the mirror as a phantom UNPAID ticket.
                  const recalledMirror = completedOrders.find(
                    (o) => o.onHold === true && o.orderNumber === recalledOrderNumber,
                  );
                  setPendingLiveKey(
                    recalledMirror ? `${recalledMirror.orderNumber}-${recalledMirror.createdAt}` : null,
                  );
                  setHeldOrders(heldOrders.filter(o => o.id !== order.id));
                  setShowHeldOrdersModal(false);
                  addNotification('recall', 'Order Recalled', `${order.type} order with ${order.orderItems.length} ${order.orderItems.length === 1 ? 'item' : 'items'} restored from hold.`, undefined, invoiceLabelWithTable(invoiceLabel, order.orderType, order.tableNumber));
                  }}
                      aria-label={`Edit ${order.invoiceLabel}`}
                      title="Edit"
                      className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"
                    >
                      <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                    </button>
                    <button
                      onClick={() => {
                        setHeldOrders(heldOrders.filter(o => o.id !== order.id));
                        // The ticket is gone, so its kitchen mirror must go with
                        // it — otherwise the pass keeps a ticket nobody will pay.
                        removeHeldDineInMirror(invoiceNumberOf(order.invoiceLabel));
                        addNotification('delete-hold', 'Held Order Deleted', `${order.type} order with ${order.orderItems.length} ${order.orderItems.length === 1 ? 'item' : 'items'} was discarded.`);
                      }}
                      aria-label={`Delete ${order.invoiceLabel}`}
                      title="Delete"
                      className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-red-50"
                    >
                      <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                    </button>
                  </div>
                </div>
        <div className="pt-2 border-t border-gray-200">
          <p className="text-[11px] text-gray-700">
            {order.orderItems.map((item: OrderItem, idx: number) => (
              <span key={item.id}>
                {idx > 0 && ', '}
                ({item.quantity}x) {item.name}{(() => { const on = invoiceNumberOf(order.invoiceLabel); const createdAt = (order as { createdAt?: number }).createdAt; return on > 0 && createdAt && kdsDoneMap[itemDoneKey({ orderNumber: on, createdAt }, idx)] ? <Check className="inline-block w-3 h-3 ml-0.5 text-green-600" aria-label="Ready" /> : null; })()}
              </span>
            ))}
                  </p>
                  {order.discount && (
                    <p className="text-[10px] text-gray-600 mt-1">
                      Discount: {order.discount.type === 'percentage' ? `${order.discount.value}%` : `${getCurrency().symbol} ${order.discount.value}`}
                    </p>
                  )}
                  {transferringHoldId === order.id && order.type === 'Dine-in' && (() => {
                    const busyTables = new Set(
                      heldOrders
                        .filter((h) => h.id !== order.id && h.type === 'Dine-in' && h.tableNumber)
                        .map((h) => String(h.tableNumber)),
                    );
                    const freeTables = dineInTables.filter(
                      (t) => String(t.name) !== String(order.tableNumber) && !busyTables.has(String(t.name)),
                    );
                    return (
                      <div className="mt-2.5 rounded-md border border-gray-200 bg-white p-2">
                        <p className="text-[10px] font-bold uppercase text-gray-500 mb-1.5">
                          Move {order.tableNumber || 'Order'} to table:
                        </p>
                        {freeTables.length === 0 ? (
                          <p className="text-[10px] text-gray-400">No free tables available</p>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {freeTables.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => {
                                  const nextTable = t.name;
                                  const updatedHold = { ...order, tableNumber: nextTable };
                                  setHeldOrders(
                                    heldOrders.map((h) => (h.id === order.id ? updatedHold : h)),
                                  );
                                  upsertHeldDineInMirror(updatedHold);
                                  setTransferringHoldId(null);
                                  addNotification(
                                    'table-transfer',
                                    'Table Transferred',
                                    `${order.invoiceLabel} moved from ${order.tableNumber || 'unassigned'} to ${nextTable}.`,
                                    undefined,
                                    invoiceLabelWithTable(order.invoiceLabel, 'dine-in', nextTable),
                                  );
                                }}
                                className="rounded border border-gray-300 bg-gray-50 px-2 py-1 text-[10px] font-semibold text-gray-800 hover:border-black hover:bg-black hover:text-white transition-colors"
                              >
                                {t.name}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  {mergingHoldId === order.id && (
                    <div className="mt-2.5 rounded-md border border-gray-200 bg-white p-2">
                      <p className="text-[10px] font-bold uppercase text-gray-500 mb-1.5">
                        Merge {order.invoiceLabel} into:
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {heldOrders.filter((h) => h.id !== order.id).map((h) => (
                          <button key={h.id} type="button" onClick={() => { const mergedItems = [...order.orderItems, ...h.orderItems]; const newSubtotal = mergedItems.reduce((s: number, i: { total: number }) => s + i.total, 0); const updated = { ...order, orderItems: mergedItems, subtotal: newSubtotal, total: newSubtotal - (order.discountAmount || 0) }; setHeldOrders(heldOrders.filter((x) => x.id !== h.id).map((x) => (x.id === order.id ? updated : x))); if (order.type === 'Dine-in') { try { upsertHeldDineInMirror(updated); } catch { /* best-effort */ } } if (h.type === 'Dine-in') { try { removeHeldDineInMirror(invoiceNumberOf(h.invoiceLabel)); } catch { /* best-effort */ } } setMergingHoldId(null); addNotification('merge', 'Orders Merged', `${h.invoiceLabel} merged into ${order.invoiceLabel}.`); }} className="rounded border border-gray-300 bg-gray-50 px-2 py-1 text-[10px] font-semibold text-gray-800 hover:border-black hover:bg-black hover:text-white transition-colors">
                            {h.invoiceLabel} · {h.orderItems.length} items
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        </div>
      </div>
    </>
  )}

  {/* Accessibility Settings Panel */}
  <AccessibilitySettingsModal
    open={showAccessibilityModal}
    onClose={() => setShowAccessibilityModal(false)}
    textScale={textScale}
    setTextScale={setTextScale}
    highContrast={highContrast}
    setHighContrast={setHighContrast}
    dyslexiaFont={dyslexiaFont}
    setDyslexiaFont={setDyslexiaFont}
    reduceMotion={reduceMotion}
    setReduceMotion={setReduceMotion}
    tabletMode={tabletMode}
    setTabletMode={setTabletMode}
  />

  {/* History Modal - Delivery Time Picker */}
  {showHistoryModal && (
    <>
      {/* Overlay */}
      <div 
        className="fixed inset-0 bg-black/40 z-40"
        onClick={() => setShowHistoryModal(false)}
      />
      
      {/* Drawer - Left Side */}
      <div className="fixed inset-0 z-50 flex items-center" onClick={() => setShowHistoryModal(false)}>
        <style>{`
          .scrollbar-hide::-webkit-scrollbar {
            display: none;
          }
          .scrollbar-hide {
            -ms-overflow-style: none;
            scrollbar-width: none;
          }
          @keyframes slideInFromLeft {
            from {
              transform: translateX(-100%);
            }
            to {
              transform: translateX(0);
            }
          }
          .drawer-slide-in {
            animation: slideInFromLeft 0.3s ease-out;
          }
        `}</style>
        <div className="bg-white shadow-2xl w-96 overflow-hidden flex flex-col transform transition-all duration-300 ease-out drawer-slide-in" style={{ maxWidth: 'calc(100vw - 20px)', width: '450px', height: drawerHZ, marginTop: drawerTopZ, marginBottom: 'auto', marginLeft: '10px', marginRight: '-15px', borderRadius: 'var(--radius-sm)', zoom: 0.93 }} onClick={(e) => e.stopPropagation()}>
          {/* Modal Header */}
          <div className="flex items-center justify-between px-4 py-[15px] bg-black text-white">
            <h2 className="font-bold text-[14px] ml-[4px]">Order History ({completedOrders.length})</h2>
            <button 
              onClick={() => setShowHistoryModal(false)}
              className="text-white hover:text-gray-300 text-lg transition-colors"
            >
              ✕
            </button>
          </div>

          {/* Search and Filters */}
          <div className="px-4 py-3 border-b border-gray-200 bg-white">
            <div className="flex items-center gap-2">
              <div className="relative w-[70%] shrink-0">
                <svg className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-600 pointer-events-none" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input 
                  type="text" 
                  placeholder="Search by order ID..." 
                  value={historySearchTerm}
                  onChange={(e) => setHistorySearchTerm(e.target.value)}
                  className="w-full h-9 pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-black focus:border-transparent bg-white hover:border-gray-400 transition-colors placeholder:text-gray-500 placeholder:font-medium"
                />
              </div>
            <div className="flex-1">
              <FloatingSelect
                value={historyFilter}
                placeholder="All orders"
                ariaLabel="Filter orders by type"
                filterTrigger
                hideCheck
                className="h-9"
                options={[
                  { value: 'ALL', label: 'All' },
                  { value: 'POS', label: 'Pos' },
                  { value: 'ONLINE', label: 'Online' },
                ]}
                onChange={(v) => setHistoryFilter(v as 'ALL' | 'POS' | 'ONLINE')}
              />
            </div>
            </div>
          </div>

          {/* History Content */}
          <div className="flex-1 overflow-y-auto px-5 py-4 scrollbar-hide flex flex-col gap-2 h-full">
            {completedOrders.length === 0 ? (
  <div className="px-8 pt-2 pb-4 flex items-center justify-center text-center h-full">
    <p className="text-[11px] font-medium text-slate-500">No order history yet</p>
  </div>
            ) : (
              <>
                {completedOrders
                  .filter(order => {
                    // Filter by order type. POS covers everything rung up at the
                    // till (dine-in AND takeaway); ONLINE is delivery. The old
                    // mapping compared against 'dine-in' only, so takeaway tickets
                    // matched NEITHER tab and disappeared from the drawer entirely —
                    // meaning a cancelled takeaway order could never be reached to
                    // be reversed or refunded.
                    if (historyFilter !== 'ALL') {
                      const isOnline = order.orderType === 'delivery';
                      if (historyFilter === 'ONLINE' ? !isOnline : isOnline) return false;
                    }
                    // Filter by search term
                    if (historySearchTerm && !String(order.orderNumber).padStart(5, '0').includes(historySearchTerm)) {
                      return false;
                    }
                    return true;
                  })
                  .map((order, index) => (
                  <div 
                    key={index} 
                    onClick={() => {
                      setSelectedHistoryOrder(order);
                    }}
                    className="p-3 rounded-lg w-full flex justify-between items-start gap-4 transition-all hover:bg-gray-50 cursor-pointer hover:shadow-md border border-gray-200">
                    <div className="flex-1 flex flex-col gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <p className="font-bold text-gray-900 text-[11px]">BP-{String(order.orderNumber).padStart(5, '0')}</p>
                          {(order.status === 'UNPAID' || order.status === 'PARTIAL') && (() => {
                            const leftToPay = owedOnOrder(order);
                            return (
                              <p className="text-[10px] font-bold text-orange-600 whitespace-nowrap">
                                (Left: {getCurrency().symbol} {leftToPay.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                              </p>
                            );
                          })()}
                        </div>
                        {/* Secondary line shows the real identity of the order.
                            It used to print CUST-{orderNumber} padded to 4, which
                            was just the ORD- invoice number above reprinted with
                            different padding (ORD-00001 / CUST-0001) — never an
                            actual customer id. Show token + who the order is for
                            instead, so it carries information the invoice line
                            doesn't already. */}
                        <p className="text-[10px] text-gray-600">
                          {(() => {
                            // customerName / riderName reach PosOrder through its
                            // open index signature, so they are `unknown` — narrow
                            // to a printable string before using them.
                            const asText = (v: unknown) =>
                              typeof v === 'string' && v.trim() ? v.trim() : null;
                            const rawWho =
                              asText(order.customerName) ??
                              (order.orderType === 'delivery' ? asText(order.riderName) : null);
                            const who = rawWho && !/^Customer\b/i.test(rawWho) ? rawWho : null;
                            return [
                              order.tokenNumber
                                ? `Token ${String(order.tokenNumber).padStart(2, '0')}`
                                : null,
                              order.orderType === 'dine-in' && order.tableNumber
                                ? `Table ${String(order.tableNumber).replace(/\D/g, '') || order.tableNumber}`
                                : null,
                              who,
                              `${order.items.length} item${order.items.length > 1 ? 's' : ''}`,
                            ]
                              .filter(Boolean)
                              .join(' · ');
                          })()}
                        </p>
                      </div>
                      <div className="flex gap-1 w-fit" style={{ marginBottom: '-0.2px' }}>
                  <span className="px-2.5 py-1.5 bg-black text-white text-[10px] font-semibold rounded-lg uppercase">
                    {order.orderType === 'dine-in' ? 'DINE-IN' : order.orderType === 'takeaway' ? 'TAKEAWAY' : 'DELIVERY'}
                  </span>
                  {order.status !== 'REVERSED' && order.status !== 'REFUNDED' && (
                    <span className="px-2.5 py-1.5 bg-black text-white text-[10px] font-semibold rounded-lg uppercase">
                      {order.paymentMethod === 'cash' ? 'CASH' : order.paymentMethod === 'card' ? 'CARD' : order.paymentMethod === 'online' ? 'ONLINE' : 'SPLIT'}
                    </span>
                  )}
                  {(() => {
                    // An unpaid ticket carrying credit reads as CREDITED (blue),
                    // mirroring the Order History screen's badge rule.
                    const isCredited =
                      order.status === 'UNPAID' &&
                      (((order.credit as number) ?? 0) > 0 ||
                        ((order.paidCredit as number) ?? 0) > 0 ||
                        (order.paymentMethod as string) === 'credit');
                    const statusLabel = isCredited ? 'CREDITED' : order.status;
                    const statusBg =
                      order.status === 'REFUNDED' || order.status === 'CANCELLED'
                        ? 'bg-red-600'
                        : order.status === 'PAID'
                        ? 'bg-green-600'
                        : order.status === 'REVERSED'
                        ? 'bg-orange-600'
                        : isCredited
                        ? 'bg-blue-600'
                        : 'bg-yellow-600';

                    return (
                      <span className={`px-2.5 py-1.5 text-white text-[10px] font-semibold rounded-lg uppercase ${statusBg}`}>
                        {statusLabel}
                      </span>
                    );
                  })()}
                      </div>
                    </div>
                    
                    <div className="flex-1 flex flex-col gap-2 items-end">
                      <div className="text-right space-y-1">
                        <p className="font-bold text-gray-900 text-[11px]">₨{order.total.toLocaleString()}</p>
                        <p className="text-[10px] text-gray-500">{new Date(order.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                      </div>
                  {/* Action buttons container - only show if not REVERSED or REFUNDED */}
                  {order.status !== 'REVERSED' && order.status !== 'REFUNDED' && (
                    <div className="flex gap-1 items-center flex-wrap justify-end">

                      {/* Pay Button - only show for UNPAID or PARTIAL */}
                      {(order.status === 'UNPAID' || order.status === 'PARTIAL') && (
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            setPaymentHistoryOrder({
                              ...order,
                              index,
                              pending: owedOnOrder(order),
                            });
                            setShowPaymentHistoryModal(true);
                            setHistoryPaymentAmount('');
                            setHistoryPaymentMethod('cash');
                          }}
                          className="px-2 py-1.5 bg-green-600 text-white text-[10px] font-semibold rounded-lg uppercase hover:bg-green-700 transition-colors">
                          Pay Now
                        </button>
                      )}
                      
                      {/* Reverse Button - only show for UNPAID or PARTIAL */}
                      {canReverseOrder(order) && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button 
                              onClick={async (e) => {
                                // Without this the click ALSO bubbles to the row's
                                // onClick and opens the receipt detail view, which
                                // hid the fact that the reversal below had failed.
                                e.stopPropagation();
                                const previewAmt = previewReversibleAmount(order);
                                if (!window.confirm(`Reverse this order?\n${getCurrency().symbol} ${previewAmt.toFixed(2)} will be returned.\nStock will come back. / اسٹاک واپس آ جائے گا`)) return;
                                const pinOk = await requestManagerPin('Manager Approval Required', `Enter manager PIN to reverse ${getCurrency().symbol} ${previewAmt.toFixed(2)}.`);
                                if (!pinOk) return;
                                const result = reverseOrder(order, operatorName);
                                if (!result.success) {
                                  alert(result.message);
                                  return;
                                }
                                // REVERSAL RETURNS STOCK: put the exact consumed
                                // ingredient quantities back into their original
                                // FIFO batches (refunds deliberately do NOT do
                                // this — refunded food is assumed already made).
                                  if (order.id != null) {
                                    try {
                                      reverseSaleDeduction(order.id, operatorName);
                                    } catch (error) {
                                      console.error('[v0] Stock return skipped on reverse:', error);
                                    }
                                  }
                                  // Revert customer spend in CRM
                                  const custPhone = order.dineInPhone || order.deliveryPhone || order.takeawayPhone || order.customerPhone;
                                  if (custPhone) {
                                    try {
                                      reverseCustomerOrder({
                                        orderNumber: order.orderNumber,
                                        phone: custPhone,
                                        total: order.total || 0,
                                        staffName: operatorName,
                                      });
                                    } catch (err) {
                                      console.error('[crm] reverseCustomerOrder failed on reverse:', err);
                                    }
                                  }
                                if (result.updatedOrder) {
                                  // COMMIT FIRST, SYNC THE RECEIPT AFTER.
                                  // This used to live inside the try/catch BELOW the
                                  // awaited receipt update, so if that call threw the
                                  // reversal was silently abandoned and the ticket
                                  // stayed as it was. A ticket cancelled from the
                                  // over-time / live-order drawer has no stored
                                  // receipt to patch, so it threw every single time —
                                  // which is exactly why a CANCELLED order could
                                  // never be reversed from this drawer. The status
                                  // write is the source of truth and must never
                                  // depend on the receipt side-effect succeeding.
                                  //
                                  // Write back by ORDER IDENTITY, never by list
                                  // position: `index` counts the FILTERED / searched
                                  // rows rendered above, but the store is unfiltered,
                                  // so using it rewrote a DIFFERENT order. Matching on
                                  // orderNumber + createdAt is the same key the admin
                                  // history table and the store's own cancelOrder /
                                  // markOrderComplete use. Functional updater so it
                                  // can't act on a stale array.
                                  const settled = result.updatedOrder;
                                  setCompletedOrders((prev) =>
                                    prev.map((o) =>
                                      o.orderNumber === order.orderNumber && o.createdAt === order.createdAt
                                        ? (settled as unknown as typeof o)
                                        : o,
                                    ),
                                  );
                                  setSelectedHistoryOrder(settled);
                                  {
                                    const ru = settled;
                                    const extentLabel = ru.reversalStatus === 'PARTIAL' ? 'Partial' : 'Full';
                                    const amt = (ru.reversalAmount ?? 0).toFixed(0);
                                    addNotification(
                                      'reversed',
                                      `${extentLabel} Reversal`,
                                      `${getCurrency().symbol} ${amt} returned before settlement.`,
                                      undefined,
                                      invoiceLabelWithTable(
                                        `BP-${String(ru.orderNumber ?? order.orderNumber).padStart(5, '0')}`,
                                        ru.orderType ?? order.orderType,
                                        ru.tableNumber ?? order.tableNumber,
                                      ),
                                    );
                                  }

                                  // Best-effort receipt sync. A cancelled ticket may
                                  // have no receipt on file; that is not a failure of
                                  // the reversal, so it only logs.
                                  try {
                                    const delay = ReceiptUpdateService.getRecommendedDelay(
                                      order.status,
                                      settled.status
                                    );
                                    await ReceiptUpdateService.updateReceiptWithDelay(
                                      order,
                                      settled,
                                      { delayMs: delay }
                                    );
                                  } catch (error) {
                                    console.error('[v0] Receipt sync failed after reverse (order still reversed):', error);
                                  }
                                }
                              }}
                              className="px-1.5 py-1.5 flex items-center gap-1 rounded-lg border border-gray-300 text-orange-600 hover:bg-orange-50 transition-all duration-150 cursor-pointer">
                              <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/reverse-blrLGrCSLfi9kHQ8MLmPG8Mt7iqjXE.png" alt="Reverse" className="w-4 h-4 brightness-0 saturate-200" style={{ filter: 'invert(42%) sepia(89%) saturate(1474%) hue-rotate(2deg) brightness(104%) contrast(104%)' }} />
                              <span className="text-[10px] font-semibold">منسوخ کریں Reverse</span>
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>Reverse Order</p>
                          </TooltipContent>
                        </Tooltip>
                      )}
                      
                      {/* Refund Button - show for PAID and PARTIAL orders */}
                      {canRefundOrder(order) && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button 
                              onClick={async (e) => {
                                e.stopPropagation();
                                const previewAmt = previewRefundableAmount(order);
                                if (!window.confirm(`Refund this order?\n${getCurrency().symbol} ${previewAmt.toFixed(2)} will be returned.\nStock will NOT come back. / اسٹاک واپس نہیں آئے گا`)) return;
                                const pinOk = await requestManagerPin('Manager Approval Required', `Enter manager PIN to refund ${getCurrency().symbol} ${previewAmt.toFixed(2)}.`);
                                if (!pinOk) return;
                                const result = refundOrder(order, operatorName);
                                if (!result.success) {
                                  alert(result.message);
                                  return;
                                }
                                if (result.updatedOrder && order.id != null) {
                                  const tendered = order.amountReceived ?? ((order.cash ?? 0) + (order.online ?? 0) + (order.card ?? 0));
                                  const paidAmount = Math.min(tendered, order.total || 0);
                                  const refundRatio = paidAmount > 0
                                    ? (result.updatedOrder.refundAmount ?? 0) / paidAmount
                                    : 1;
                                  // Guarded: a cancelled ticket may have no consumed
                                  // stock on record; that must not block the refund.
                                  try {
                                    recordRefundWastage(
                                      order.id,
                                      `${order.id}-${result.updatedOrder.refundedAt instanceof Date ? result.updatedOrder.refundedAt.getTime() : Date.now()}`,
                                      refundRatio,
                                      operatorName,
                                    );
                                  } catch (error) {
                                    console.error('[v0] Wastage record skipped on refund:', error);
                                  }
                                }
                                if (result.updatedOrder) {
                                  // COMMIT FIRST, SYNC THE RECEIPT AFTER — same fix
                                  // as the Reverse handler above. The write-back used
                                  // to sit after an awaited receipt patch, so a
                                  // cancelled ticket (which has no stored receipt)
                                  // threw and the refund was silently dropped.
                                  // Identity-matched write-back: the filtered row
                                  // index must never be used against the full store.
                                  const settled = result.updatedOrder;
                                  setCompletedOrders((prev) =>
                                    prev.map((o) =>
                                      o.orderNumber === order.orderNumber && o.createdAt === order.createdAt
                                        ? (settled as unknown as typeof o)
                                        : o,
                                    ),
                                  );
                                  setSelectedHistoryOrder(settled);
                                  {
                                    const ru = settled;
                                    const extentLabel = ru.refundStatus === 'PARTIAL' ? 'Partial' : 'Full';
                                    const amt = (ru.refundAmount ?? 0).toFixed(0);
                                    addNotification(
                                      'refunded',
                                      `${extentLabel} Refund`,
                                      `${getCurrency().symbol} ${amt} returned to the customer.`,
                                      undefined,
                                      invoiceLabelWithTable(
                                        `BP-${String(ru.orderNumber ?? order.orderNumber).padStart(5, '0')}`,
                                        ru.orderType ?? order.orderType,
                                        ru.tableNumber ?? order.tableNumber,
                                      ),
                                    );
                                  }

                                  // Best-effort receipt sync; never blocks the refund.
                                  try {
                                    const delay = ReceiptUpdateService.getRecommendedDelay(
                                      order.status,
                                      settled.status
                                    );
                                    await ReceiptUpdateService.updateReceiptWithDelay(
                                      order,
                                      settled,
                                      { delayMs: delay }
                                    );
                                  } catch (error) {
                                    console.error('[v0] Receipt sync failed after refund (order still refunded):', error);
                                  }
                                }
                              }}
                              className="px-1.5 py-1.5 flex items-center gap-1 rounded-lg border border-gray-300 text-red-600 hover:bg-red-50 transition-all duration-150 cursor-pointer">
                              <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                              <span className="text-[10px] font-semibold">واپس Refund</span>
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>Refund Order ({getCurrency().symbol} {order.total.toFixed(2)})</p>
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                  )}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Payment Modal for History Orders - Same UI as Main Payment Modal */}
      {showPaymentHistoryModal && paymentHistoryOrder && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={() => setShowPaymentHistoryModal(false)}>
          <div className="flex h-[min(770px,88vh)] w-full max-w-md flex-col overflow-hidden rounded-lg bg-white shadow-2xl" style={{ zoom: 0.93 }} onClick={(e) => e.stopPropagation()}>
            {/* Modal Header */}
                <div className="flex shrink-0 items-center justify-between px-4 py-[15px] rounded-t-lg bg-black text-white">
              <h2 className="font-bold text-[14px] ml-[4px] text-white">Payment</h2>
              <button 
                onClick={() => {
                  setShowPaymentHistoryModal(false);
                  setPaymentHistoryOrder(null);
                }}
                className="text-white hover:text-gray-300 text-lg transition-colors"
              >
                ✕
              </button>
            </div>

            {/* Modal Content */}
          <div className="flex-1 overflow-y-auto px-6 pt-5 pb-1 space-y-3">
              {/* Bill Summary */}
              <div className="bg-white rounded-lg py-2 px-5 text-black text-center mb-4 -mt-2">
                <p className="text-gray-600 text-[11px] font-semibold tracking-widest mb-1">Pending Amount</p>
                <p className="text-xl font-bold">{getCurrency().symbol} {paymentHistoryOrder.pending.toFixed(2)}</p>
              </div>


              {/* Payment Method Tabs */}
              <div className="flex gap-2 border-2 border-gray-200 rounded-lg p-1">
                {(['split', 'cash', 'online', 'card'] as const).map((method) => (
                  <button
                    key={method}
                    onClick={() => setHistoryPaymentMethod(method)}
                    className={`flex-1 py-2.5 px-3 rounded-lg font-semibold text-xs transition-all duration-200 ${
                      historyPaymentMethod === method
                        ? 'bg-black text-white'
                        : 'bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {method === 'cash' ? 'Cash' : method === 'card' ? 'Card' : method === 'split' ? 'Split' : 'Online'}
                  </button>
                ))}
              </div>

              {/* Quick Amount Buttons */}
              {historyPaymentMethod === 'cash' && (
                <div>
                  <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2">Quick Amounts</p>
                  <div className="grid grid-cols-3 gap-2">
                    <button 
                      onClick={() => setHistoryPaymentAmount(paymentHistoryOrder.pending.toFixed(2))}
                      className="py-2.5 px-3.5 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-xs transition-all duration-150 hover:shadow-md"
                    >
                      {getCurrency().symbol} {paymentHistoryOrder.pending.toFixed(2)}
                    </button>
                    <button 
                      onClick={() => setHistoryPaymentAmount('500')}
                      className="py-2.5 px-3.5 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-xs transition-all duration-150 hover:shadow-md"
                    >
                      {getCurrency().symbol} 500.00
                    </button>
                    <button 
                      onClick={() => setHistoryPaymentAmount('1000')}
                      className="py-2.5 px-3.5 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-xs transition-all duration-150 hover:shadow-md"
                    >
                      {getCurrency().symbol} 1,000.00
                    </button>
                  </div>
                </div>
              )}

              {/* Cash Received Input */}
              {historyPaymentMethod === 'cash' && (
                <div>
                  <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2 flex items-center justify-between">
                    <span>Amount To Pay</span>
                    {historyPaymentAmount && (
                      <span className={parseFloat(historyPaymentAmount) > paymentHistoryOrder.pending ? 'text-green-600' : parseFloat(historyPaymentAmount) < paymentHistoryOrder.pending ? 'text-red-600' : 'text-gray-600'}>
                        {parseFloat(historyPaymentAmount) > paymentHistoryOrder.pending 
                          ? `(Excess: ${getCurrency().symbol} ${(parseFloat(historyPaymentAmount) - paymentHistoryOrder.pending).toFixed(2)})` 
                          : parseFloat(historyPaymentAmount) < paymentHistoryOrder.pending 
                          ? `(Remaining: ${getCurrency().symbol} ${(paymentHistoryOrder.pending - parseFloat(historyPaymentAmount)).toFixed(2)})` 
                          : ''}
                      </span>
                    )}
                  </p>
                  <input 
                    type="number"
                    value={historyPaymentAmount}
                    onChange={(e) => setHistoryPaymentAmount(e.target.value)}
                    placeholder={`Max: ${paymentHistoryOrder.pending.toFixed(2)}`}
                    className="w-full px-3.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                  />
                </div>
              )}

              {/* Online Payment Input */}
              {historyPaymentMethod === 'online' && (
                <div className="space-y-3">
                  <div>
                    <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2">Quick Amounts</p>
                    <div className="grid grid-cols-3 gap-2">
                      <button 
                        onClick={() => setHistoryPaymentAmount(paymentHistoryOrder.pending.toFixed(2))}
                        className="py-2.5 px-3.5 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-xs transition-all duration-150 hover:shadow-md"
                      >
                        {getCurrency().symbol} {paymentHistoryOrder.pending.toFixed(2)}
                      </button>
                      <button 
                        onClick={() => setHistoryPaymentAmount('500')}
                        className="py-2.5 px-3.5 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-xs transition-all duration-150 hover:shadow-md"
                      >
                        {getCurrency().symbol} 500.00
                      </button>
                      <button 
                        onClick={() => setHistoryPaymentAmount('1000')}
                        className="py-2.5 px-3.5 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-xs transition-all duration-150 hover:shadow-md"
                      >
                        {getCurrency().symbol} 1,000.00
                      </button>
                    </div>
                  </div>
                  <div>
                    <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2">Amount To Pay</p>
                    <input 
                      type="number"
                      value={historyPaymentAmount}
                      onChange={(e) => setHistoryPaymentAmount(e.target.value)}
                      placeholder={`Max: ${paymentHistoryOrder.pending.toFixed(2)}`}
                      className="w-full px-3.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                    />
                  </div>
                </div>
              )}

              {/* Card Payment Input */}
              {historyPaymentMethod === 'card' && (
                <div className="space-y-3">
                  <div>
                    <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2">Quick Amounts</p>
                    <div className="grid grid-cols-3 gap-2">
                      <button 
                        onClick={() => setHistoryPaymentAmount(paymentHistoryOrder.pending.toFixed(2))}
                        className="py-2.5 px-3.5 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-xs transition-all duration-150 hover:shadow-md"
                      >
                        {getCurrency().symbol} {paymentHistoryOrder.pending.toFixed(2)}
                      </button>
                      <button 
                        onClick={() => setHistoryPaymentAmount('500')}
                        className="py-2.5 px-3.5 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-xs transition-all duration-150 hover:shadow-md"
                      >
                        {getCurrency().symbol} 500.00
                      </button>
                      <button 
                        onClick={() => setHistoryPaymentAmount('1000')}
                        className="py-2.5 px-3.5 border-2 border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-400 font-semibold text-xs transition-all duration-150 hover:shadow-md"
                      >
                        {getCurrency().symbol} 1,000.00
                      </button>
                    </div>
                  </div>
                  <div>
                    <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2">Amount To Pay</p>
                    <input 
                      type="number"
                      value={historyPaymentAmount}
                      onChange={(e) => setHistoryPaymentAmount(e.target.value)}
                      placeholder={`Max: ${paymentHistoryOrder.pending.toFixed(2)}`}
                      className="w-full px-3.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                    />
                  </div>
                </div>
              )}

              {/* Split Payment Inputs */}
              {historyPaymentMethod === 'split' && (
                <div className="space-y-2">
                  <div className="flex gap-3">
                    <div className="flex-1">
                      <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2">Cash</p>
                      <input 
                        type="number"
                        value={historySplitCash}
                        onChange={(e) => setHistorySplitCash(e.target.value)}
                        placeholder="Enter cash amount"
                        className="w-full px-3.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                      />
                    </div>
                    <div className="flex-1">
                      <p className="text-gray-700 text-[11px] font-semibold tracking-wide mb-2">Online</p>
                      <input 
                        type="number"
                        value={historySplitOnline}
                        onChange={(e) => setHistorySplitOnline(e.target.value)}
                        placeholder="Enter online amount"
                        className="w-full px-3.5 py-2.5 border-2 border-gray-200 rounded-lg focus:outline-none focus:border-black focus:ring-4 focus:ring-gray-200 text-xs transition-all"
                      />
                    </div>
                  </div>
                  {(() => {
                    const cash = parseFloat(historySplitCash) || 0;
                    const online = parseFloat(historySplitOnline) || 0;
                    const paid = cash + online;
                    const remaining = paymentHistoryOrder.pending - paid;
                    return (
                      <div className={`p-[11px] rounded-lg border-2 ${remaining > 0 ? 'bg-orange-50 border-orange-200' : 'bg-green-50 border-green-200'}`}>
                        <div className="text-[11px] flex justify-between mb-[7px] text-gray-700">
                          <span className="font-medium">Total Paid</span>
                          <span className="font-semibold">{getCurrency().symbol} {paid.toFixed(2)}</span>
                        </div>
                        <div className={`text-[11px] flex justify-between font-bold ${remaining > 0 ? 'text-orange-700' : 'text-green-700'}`}>
                          <span>{remaining > 0 ? 'Remaining' : 'Excess'}</span>
                          <span>{getCurrency().symbol} {Math.abs(remaining).toFixed(2)}</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Compact Gift Card Code Lookup at Checkout */}
            <div className="pt-1 border-t border-gray-100">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={giftCardLookupCode}
                  onChange={(e) => setGiftCardLookupCode(e.target.value.toUpperCase())}
                  placeholder="Check Gift Card code (optional, e.g. GC-...)"
                  className="flex-1 rounded-lg border border-gray-200 px-3 py-1.5 text-[11px] font-mono font-semibold text-gray-900 focus:border-black focus:outline-none uppercase"
                />
                {giftCardLookupCode && (
                  <button
                    type="button"
                    onClick={() => setGiftCardLookupCode('')}
                    className="text-[10px] font-semibold text-gray-500 hover:text-black px-1.5"
                  >
                    Clear
                  </button>
                )}
              </div>
              {giftCardLookupCode.trim() !== '' && (() => {
                const q = giftCardLookupCode.trim().toUpperCase();
                const card = giftCards.find((g) => g.code.toUpperCase() === q);
                if (!card) {
                  return <p className="mt-1 text-[10px] text-gray-400">No gift card found for &ldquo;{q}&rdquo;</p>;
                }
                const holder = findCustomerByPhone(card.customerPhone);
                return (
                  <div className="mt-1.5 flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-[10px]">
                    <span className="text-gray-700 truncate">
                      <span className="font-bold text-gray-900">{card.customerName}</span> · {getCurrency().symbol} {card.amount.toLocaleString('en-US')}
                      {holder ? ` (Wallet: ${getCurrency().symbol} ${Math.round(holder.creditBalance).toLocaleString('en-US')})` : ''}
                    </span>
                    <span className={`shrink-0 ml-2 rounded px-1.5 py-0.5 font-bold ${card.status === 'Active' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                      {card.status}
                    </span>
                  </div>
                );
              })()}
            </div>

            {/* Action Buttons */}
              <div className="flex gap-2 pt-4 pb-4">
                <button
                  type="button"
                  onClick={() => {
                    // Credit = tag the whole outstanding amount as credited (same
                    // completion path as Pay Now, but no money tendered): the order
                    // keeps UNPAID status yet carries credit, so the history card
                    // shows CREDITED, the Credit History drawer lists it, and a
                    // "Credit Used" row lands in the CRM ledger. Any amount typed
                    // into the modal is ignored — Credit always credits the full
                    // remaining, matching the checkout payment modal's behavior.
                    const target = completedOrders[paymentHistoryOrder.index];
                    const pendingOf = paymentHistoryOrder.pending;
                    if (target && pendingOf > 0) {
                      const phone =
                        target.customerPhone ||
                        target.dineInPhone ||
                        target.deliveryPhone ||
                        target.takeawayPhone ||
                        target.phone ||
                        (target as { customer?: { phone?: string } }).customer?.phone;
                      if (!phone) {
                        alert('Customer phone is required for a credit sale — the Credit Ledger tracks dues per customer.');
                        return;
                      }
                      const cust = findCustomerByPhone(phone) || upsertCustomer({ phone });
                      // Write the ledger row FIRST — the ticket is only tagged
                      // CREDITED if the balance actually moved. A rejected write
                      // (credit limit / blacklisted) must not create order debt
                      // with no balance behind it.
                      const creditTxn = cust
                        ? addCreditTransaction({
                            customerId: cust.id,
                            type: 'Credit Used',
                            amount: pendingOf,
                            description: `Order #${target.orderNumber} credited from Cashier history`,
                            orderId: target.orderNumber,
                            staffName: operatorName,
                          })
                        : undefined;
                      if (!creditTxn) {
                        alert(`Credit rejected for Order #${target.orderNumber} — check the customer's credit status. The ticket stays as is.`);
                        return;
                      }
                      const updatedOrder = {
                        ...target,
                        credit: pendingOf,
                        originalCredit: target.originalCredit ?? pendingOf,
                      };
                      setCompletedOrders(completedOrders.map((o, i) => (i === paymentHistoryOrder.index ? updatedOrder : o)));
                      setSelectedHistoryOrder(updatedOrder);
                    }
                    setShowPaymentHistoryModal(false);
                    setPaymentHistoryOrder(null);
                  }}
                  className="flex-1 py-2.5 px-3 border-2 border-gray-200 hover:border-black rounded-lg font-semibold text-xs transition-all duration-150 text-black hover:bg-gray-50"
                >
                  Credit
                </button>
                <button
                  onClick={() => {
                    let paymentAmount = 0;
                    const tender: { cash?: number; card?: number; online?: number } = {};

                    if (historyPaymentMethod === 'split') {
                      const cashAmount = parseFloat(historySplitCash) || 0;
                      const onlineAmount = parseFloat(historySplitOnline) || 0;
                      const cardAmount = parseFloat(historySplitCard) || 0;
                      paymentAmount = cashAmount + onlineAmount + cardAmount;
                      tender.cash = cashAmount;
                      tender.online = onlineAmount;
                      tender.card = cardAmount;
                    } else {
                      paymentAmount = parseFloat(historyPaymentAmount) || paymentHistoryOrder.pending;
                      if (historyPaymentMethod === 'cash') tender.cash = paymentAmount;
                      else if (historyPaymentMethod === 'card') tender.card = paymentAmount;
                      else if (historyPaymentMethod === 'online') tender.online = paymentAmount;
                    }

                    // Plain settlement - a payment settles THIS order only.
                    // Full coverage flips it to PAID; a short payment leaves it
                    // PARTIAL with the remainder still owed on the ticket.
                    if (paymentAmount > 0) {
                      const target = completedOrders[paymentHistoryOrder.index];
                      const pendingOf = target ? owedOnOrder(target) : 0;
                      const applied = Math.min(pendingOf, paymentAmount);

                      const nextOrders = completedOrders.map((o, i) => {
                        if (i !== paymentHistoryOrder.index) return o;
                        const remaining = pendingOf - applied;
                        const settled = {
                          ...o,
                          status: remaining === 0 ? ('PAID' as const) : ('PARTIAL' as const),
                          cash: (o.cash ?? 0) + (tender.cash ?? 0),
                          card: (o.card ?? 0) + (tender.card ?? 0),
                          online: (o.online ?? 0) + (tender.online ?? 0),
                          paidCredit: ((o.paidCredit as number) ?? 0) + (o.credit != null ? applied : 0),
                        };
                        return o.credit != null ? { ...settled, credit: remaining } : settled;
                      });
                      const updatedOrder = nextOrders[paymentHistoryOrder.index];
                      setCompletedOrders(nextOrders);
                      setSelectedHistoryOrder(updatedOrder);

                      // If this ticket had credit, record the payment in CRM ledger
                      if (target && (target.credit != null && target.credit > 0) && applied > 0) {
                        const phone = target.customerPhone || target.dineInPhone || target.deliveryPhone || target.takeawayPhone || target.phone || (target as { customer?: { phone?: string } }).customer?.phone;
                        if (phone) {
                          const cust = findCustomerByPhone(phone) || upsertCustomer({ phone });
                          const payTxn = cust
                            ? addCreditTransaction({
                                customerId: cust.id,
                                type: 'Payment Received',
                                amount: applied,
                                description: `Order #${target.orderNumber} credit settled in Cashier`,
                                orderId: target.orderNumber,
                                staffName: operatorName,
                              })
                            : undefined;
                          if (!payTxn) {
                            alert(`Payment ledger write rejected for Order #${target.orderNumber} — the ticket is settled but the CRM ledger row was NOT recorded. Check the customer's status.`);
                          }
                        }
                      }
                    }

                    setShowPaymentHistoryModal(false);
                    setPaymentHistoryOrder(null);
                    setHistoryPaymentAmount('');
                    setHistorySplitCash('');
                    setHistorySplitOnline('');
                    setHistorySplitCard('');
                  }}
                  className="flex-1 py-2.5 px-3 bg-black text-white rounded-lg font-semibold text-xs hover:bg-gray-900 transition-all duration-150"
                >
                  Pay Now
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )}

    {/* Manager PIN Gate for approval-flagged discount rules */}
    <ManagerPinDialog
      open={!!pinRule}
      title="Manager Approval Required"
      subtitle={pinRule ? `Enter manager PIN to apply "${pinRule.name}"` : undefined}
      onApprove={() => {
        if (pinRule) {
          applyDiscountRule(pinRule);
          setDiscountApprovedKey(`${pinRule.type}:${pinRule.value}`);
          setPinRule(null);
        }
      }}
      onCancel={() => setPinRule(null)}
    />

    {/* Promise-based Manager PIN gate (discount >10%, reverse, refund) */}
    <ManagerPinDialog
      open={!!pinGate}
      title={pinGate?.title}
      subtitle={pinGate?.subtitle}
      onApprove={() => {
        pinGate?.resolve(true);
        setPinGate(null);
      }}
      onCancel={() => {
        pinGate?.resolve(false);
        setPinGate(null);
      }}
    />

    {/* Cashier Keyboard Shortcuts Modal */}
    <CashierShortcutsModal
      open={showShortcutsModal}
      onClose={() => setShowShortcutsModal(false)}
    />

    {/* Variant / Size Selection Modal */}
    <VariantSelectionModal
      product={variantProduct}
      onClose={() => setVariantProduct(null)}
      onSelectVariant={addVariantToOrder}
    />

    {/* Deal Choice Selection Modal — one picker per at-till choice, generic
        (works for pizza flavours, drinks, sides, anything the deal defines) */}
    {dealProduct && (() => {
      const dealItems = getDealItems(dealProduct.id);
      const choiceSlots = dealChoiceSlots(dealProduct.id);
      const choiceCount = choiceSlots.length;
      // Only slots that offer a REAL choice (2+ products) need a cashier tap.
      // Single-option slots are auto-filled (see effect above) and hidden below,
      // so they never block the button.
      const pickerSlots = choiceSlots.filter((s) => s.options.length > 1);
      const allSelected = choiceSlots.every(
        (slot, i) => slot.options.length <= 1 || Boolean(dealFlavours[i]),
      );
      // Build the "Deal includes" summary. Choice slots are expanded in item
      // order, so we walk a cursor over dealFlavours to read the actually
      // selected product for each unit and group identical selections into a
      // single quantity line (e.g. "(4x) Coke") instead of a generic "Choice".
      let choiceCursor = 0;
      const dealIncludeLines: { qty: number; label: string }[] = [];
      for (const item of dealItems) {
        if (item.choice) {
          const groups: { name: string; qty: number }[] = [];
          for (let k = 0; k < item.qty; k++) {
            const chosen = dealFlavours[choiceCursor++];
            const name = chosen
              ? `${chosen}${item.size ? ` (${item.size})` : ''}`
              : describeItem(item);
            const existing = groups.find((g) => g.name === name);
            if (existing) existing.qty += 1;
            else groups.push({ name, qty: 1 });
          }
          for (const g of groups) dealIncludeLines.push({ qty: g.qty, label: g.name });
        } else {
          dealIncludeLines.push({ qty: item.qty, label: item.label });
        }
      }
      return (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
          onClick={() => setDealProduct(null)}
        >
          <div
            className="flex h-[min(770px,88vh)] w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-white shadow-2xl"
            style={{ zoom: 0.93 }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex shrink-0 items-center justify-between bg-black px-4 py-3">
              <div>
                <h3 className="text-sm font-bold text-white">{dealProduct.name}</h3>
                <p className="text-[11px] text-white/60">
                  {pickerSlots.length === 0
                    ? 'Confirm deal contents'
                    : pickerSlots.length > 1
                      ? `Make ${pickerSlots.length} selections`
                      : 'Make a selection'}
                </p>
              </div>
              <button
                onClick={() => setDealProduct(null)}
                className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white transition-colors"
                aria-label="Close"
              >
                &times;
              </button>
            </div>

            {/* Modal Content */}
            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {/* Deal contents list */}
              <div className="space-y-2">
                <label className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  Deal includes
                </label>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <ul className="space-y-1.5">
                    {dealIncludeLines.map((line, idx) => (
                      <li key={idx} className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                        <span className="inline-flex h-6 min-w-[2.25rem] items-center justify-center rounded-lg bg-black px-1.5 text-[11px] font-bold text-white">
                          {`(${line.qty}x)`}
                        </span>
                        {line.label}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Choice pickers, one per at-till selection the deal defines.
                  Each slot carries its own options (pizza flavours, drinks,
                  sides, ...) so the same modal drives any kind of deal. */}
              {choiceSlots.map((slot, i) => {
                // Single-option (or empty) slots need no cashier decision — they
                // are auto-selected and shown in the "Deal includes" list above
                // as a quantity, so we don't render a picker for them.
                if (slot.options.length <= 1) return null;
                // Number repeated pickers by their position among the VISIBLE
                // (multi-option) slots that share the same label.
                const sameLabelPickers = choiceSlots.filter(
                  (s) => s.options.length > 1 && s.label === slot.label,
                ).length;
                const ordinal =
                  sameLabelPickers > 1
                    ? choiceSlots
                        .slice(0, i + 1)
                        .filter((s) => s.options.length > 1 && s.label === slot.label).length
                    : 0;
                const heading = `${slot.label}${ordinal ? ` ${ordinal}` : ''}`;
                return (
                  <div key={i} className="space-y-2">
                    <label className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                      {heading}
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {slot.options.map((option) => {
                        const selected = dealFlavours[i] === option;
                        return (
                          <button
                            key={option}
                            onClick={() => {
                              const next = [...dealFlavours];
                              next[i] = option;
                              setDealFlavours(next);
                            }}
                            className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                              selected
                                ? 'border-black bg-black text-white'
                                : 'border-gray-200 bg-white text-gray-900 hover:border-gray-400'
                            }`}
                          >
                            {option}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Modal Footer */}
            <div className="shrink-0 border-t border-gray-100 p-4">
              <button
                onClick={() => addDealToOrder(dealProduct, dealFlavours.slice(0, choiceCount))}
                disabled={!allSelected}
                className="flex w-full items-center justify-center rounded-lg bg-black px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-gray-800 disabled:cursor-not-allowed disabled:bg-gray-300"
              >
                Add to order · {getCurrency().symbol} {dealProduct.price}
              </button>
            </div>
          </div>
        </div>
      );
    })()}
  </div>
  );
}
