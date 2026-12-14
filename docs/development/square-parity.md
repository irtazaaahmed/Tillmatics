# Tillmatics restaurant POS parity and implementation register

Reviewed: 14 December 2026. Scope: Square's current US restaurant offering and the restaurant ERP needs in this project. Features, plans, hardware and regional availability differ; this is not a claim about every Square product or country.

## What the comparison changes

Square already documents coursing, seat/item bill splits, station-based KDS, offline payment handling, online ordering, loyalty, staff management and multi-location operations. Advanced restaurant inventory is also offered through MarketMan. Treat those as competitive baseline capabilities, not unique inventions. A Tillmatics screen, status field or store does not prove the full workflow works.

The 55-family matrix separates observed implementation from acceptance. PARTIAL means existing code should be reused and completed; NOT VERIFIED means inspection has not established the complete feature, not a definitive statement that no implementation exists. GAP is used for architectural gaps supported by inspected code. BLOCKED EXTERNAL requires actual provider/jurisdiction access. Nothing is marked production-complete from source presence alone.

Primary references:
- [Restaurant capabilities](https://squareup.com/us/en/restaurants/capabilities)
- [Restaurant features and plans](https://squareup.com/us/en/point-of-sale/restaurants/pricing)
- [Current order and payment capabilities](https://squareup.com/help/us/en/article/8421-new-order-and-pay-capabilities-with-square-for-restaurants)
- [Quick-service workflows and offline-payment limitations](https://squareup.com/us/en/restaurants/quick-service)

## Existing foundations to extend

Cashier checkout and split tenders; table transfers; catalog and variants; recipe inventory, receiving, batches, wastage and purchasing; shifts and drawer workflow; customer credit, loyalty, coupons and gift cards; reservations and catering; kitchen progress; rider registers and payouts; reviewed accounting; local e-invoice records; backups; diagnostics; reports; customer and collection displays; recommendation calculations. Preserve their data and working behavior.

## Verified gaps with immediate consequences

- Business records still use browser stores; current sale safeguards do not establish a durable cross-store database transaction across process failure.
- The inspected API tree has desktop health and WhatsApp sending, not an authenticated restaurant command service. Browser storage events are not cross-device synchronization.
- Outlet-store explicitly documents configuration-only outlets. This is not genuine multi-branch transaction ownership.
- Audit history is capped at 200 and coalesces repeated actions. It cannot substantiate complete immutable business-event replay.
- Printer routing and serial dispatch do not establish an end-to-end persistent job ledger or physical paper confirmation.
- E-invoice-store explicitly makes no authority API request. A local queued record is not a submitted or accepted tax invoice.
- No selected official payment or marketplace adapter was verified. Electronic tender entry is not gateway authorization or settlement confirmation.

## Authorized execution order

Respect the previously specified gate order. Do not substitute a large UI build for transaction correctness.

0. Finish backup/reconciliation/desktop gate (F01). Retain protected snapshot and current unrelated work.
1. Prove and time waiter -> kitchen -> payment -> stock -> ledger -> close, including offline, restart and duplicate submission. Record failures honestly. Benchmark runner is currently not established.
2. Extend event history behind existing stores (F07); no storage migration yet.
3. Migrate pos-orders only with repository/IPC, dual comparison, interruption and rollback gates (F02).
4. Migrate remaining groups separately with checksums and read-only legacy recovery.
5. Implement authenticated authoritative commands and retries (F03).
6. Complete trusted permissions, bound approvals and restore drills (F04/F05).
7. Complete the accounting contract and reconciliation (F34/F29).
8. Cashier priority pack: Ever/Current response ordering, blind close, provider sandbox, consent-safe receipt delivery.
9. Kitchen/waiter/rider coordination; then owner intelligence; then rewind, forecast and isolated scenarios; then observation-only automation.
10. Expand online channels, integrations and true multi-branch operations only after their dependencies pass.

The user's earlier desktop/database/sync/permissions/backup/printing/dine-in/modifier roadmap is retained within these dependencies. No broad replacement of existing stores is authorized by this register before its migration gates.

## Current gate

Step 0 is still BLOCKED. The native recovery check was rerun during this audit and again exited with Process failed to launch. Its cause has not been established; do not assert native success or attribute it definitively to the environment. Previous browser-check logs are historical and cannot certify the subsequently changed application. A native Electron --version probe also exits 2147483651 (0x80000003) without printing a version, before application code is exercised. This narrows the investigation to native runtime startup but does not establish the cause.

The current Overview component changed during the audit to an empty container. The overview-source check now fails its money-tier mounting assertion. Preserve these concurrent edits and resolve their intent before accepting the dashboard workflow. Desktop recovery unit checks and desktop runtime unit checks pass, but do not establish native startup. The full browser workflow was not rerun or claimed passed.

The historical order-trend failure expected uppercase tooltip text; the assertion now accepts the same date case-insensitively, without changing the chart or expected figures.

No provider credentials or taxpayer identity have been requested because dependent integration work has not begun. Before that work, obtain the selected provider, merchant sandbox/test access, official callback contract and jurisdiction-specific tax requirements. Never put credentials in this register.

## Release rules and rollback

Each family needs its matrix acceptance workflow, tests and actual evidence before acceptance. Provider-backed and hardware-backed capabilities require real acknowledgements or honest unknown states. Existing local snapshots and source checkpoints remain the rollback basis; make a fresh recovery copy before migration/restore and never overwrite newer trading data. The current worktree contains unrelated edits and concurrent commits; review and checkpoint those before any integration or publication. No force-push, destructive reset or live-data seeding.
