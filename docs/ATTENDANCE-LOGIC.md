# Attendance Module — Complete Logic

**Status: accurate to the code as of 2026-09-21.** Every claim below is traceable to a
file and line. Where the system is not yet built, it says so in §9 rather than describing
an intention as if it were behaviour.

Every screen — Day sheet, Month rollup, Leave view, Payroll, the staff drawer, the CSV
export — reads the same three engines. No screen does arithmetic of its own, so one rule
change updates every figure everywhere at once.

| Engine | File | Owns |
| --- | --- | --- |
| A — lateness & the price of a day | `lib/attendance-rule.ts` | `minutesLate`, `lateDayCut`, `lateDeductionFor`, `dayBasisFor`, `plannedHoursOf`, `stampLateness`, `dayCutLabel`, `lateLabel` |
| B — leave allowance & absence pricing | `lib/attendance-policy.ts` | `paidLeaveKeySet`, `leaveQuotaUsage`, `paidSplitOfRequest`, `overlappingLeave`, `absenceDayCut`, `absenceCutIndex` |
| C — payroll | `lib/staff-store.ts` → `payrollForScope` | composes A + B + D into an itemised payslip line |
| D — overtime | `lib/overtime-rule.ts` | `overtimeForDay`, `overtimeForPeriod`, `dayKindFor`, `otHourlyBasis`, `roundOtMinutes` |
| E — effective-dated pay | `lib/salary-history.ts` | `rateOn`, `salariedBasePay`, `perDayOf`, `revisionsInside` |

---

## 1. The building blocks

### What one day is worth — `dayBasis`

`dayBasisFor(member, plannedHours)` — `lib/attendance-rule.ts:66`

| Employment type | One day equals |
| --- | --- |
| `salaried` (Monthly) | `monthlySalary ÷ 26` — `WORKING_DAYS_PER_MONTH`, `staff-data.ts:768` |
| `daily` | their `dailyRate`, flat |
| `hourly` | `hourlyRate × plannedHours` for that shift |

Every late cut and every absence cut is a fraction of this number. Nothing is a flat
rupee figure anywhere in the module.

Note the asymmetry: planned shift hours change an **hourly** member's day, and change
nothing for a salaried one — a salaried day is always salary ÷ 26 whatever the shift was.
The claim you will see in code comments ("the same 40 minutes cost less on a 6-hour shift
than a 10-hour one") is therefore only true for hourly staff.

### The shift window

Lateness is judged against the planned start of the `ShiftWindow` resolved **at the
moment of clock-in** — `resolveWindow()` (`lib/attendance-rule.ts:115`), which picks the
single assigned window, or, when someone holds several, the one nearest the actual
arrival measured around the clock. Never against the cached `staff.shiftStart`, which is
why retuning a shift's hours later cannot re-charge a past day.

### The rate in force on that day

`rateOn(member, date, history)` (`lib/salary-history.ts`) answers what the person was paid
**on the day being priced**, not today. With no revision history it returns the live
record, which is why every existing payslip is unchanged. See §7.

---

## 2. Late logic

### Step 1 — measure

```
minutesLate = clockIn − plannedStart        // never negative
```

`minutesLate()` (`lib/attendance-rule.ts:36`) wraps the clock: an arrival that reads
*earlier* than the start by more than twelve hours is the following morning of a night
shift, not thirteen hours early. Arriving early counts as on time.

### Step 2 — grace

```
if minutesLate <= graceMin → status "on-time", cut 0
```

`statusForArrival()` sets the label; `lateDayCut()` returns 0. Inside grace there is no
late badge and no charge.

### Step 3 — the ladder

```
lateDayCut(lateMin, rule):
  if lateMin <= rule.graceMin        → 0
  first slab where lateMin <= upToMin → that slab's dayCut
  past every slab                     → the LAST slab's dayCut
```

**Grace is not subtracted.** The raw minutes late are compared against the slab ceiling.
A 40-minute arrival against a 10-minute grace is compared as **40**, not 30.

Each slab's cut is a free-typed percentage, 0–100%. The rung labels shown in the UI start
at `graceMin + 1` (`slabRangeLabel`), and `sanitizeRule` (`lib/staff-store.ts`) **drops
any slab whose ceiling is at or below the grace**, so a "0–15 min" rung cannot coexist
with a 10-minute grace.

Factory default (`DEFAULT_LATENESS_RULE`, `staff-data.ts:616`):

| Label shown | Slab ceiling | Cut |
| --- | --- | --- |
| `11–30 min` | 30 | ¼ day |
| `31–60 min` | 60 | ½ day |
| `61–120 min` | 120 | ¾ day |
| `over 120 min` | 1440 | full day |

The dialog clamps the last rung's **minutes** to 1440 so the ladder always covers the day.
It never touches that rung's **cut** — if you set the top rung to 60%, then being
three hours late costs 60% of a day, not 100%. "Past the last slab = full day" is only
true because the default says so.

### Step 4 — rupees

```
lateDeduction = dayCutFraction × dayBasisFor(member, that day's planned hours)
```

priced per record, at that day's rate (§7), by `lateDeductionFor()`
(`lib/attendance-rule.ts:89`) — which returns 0 for `absent`, `leave` and `holiday`
rows, because §3 owns those days. **Late and absent never stack.**

### Worked example — and the trap

Salaried, `monthlySalary` 26,000, no hourly rate → dayBasis = 26,000 ÷ 26 = **Rs 1,000**.
Default ladder, grace 10. Clock-in 40 minutes after the planned start.

- Correct: compare 40 → first slab with `40 <= upToMin` is 60 → **½ day → Rs 500**.
- The trap: subtracting grace gives 30 → slab 30 → ¼ day → Rs 250. **The system does not
  do this.**

Same 40 minutes for a waiter on `hourlyRate` 200: a 6-hour window is a day of Rs 1,200 →
Rs 600; a 10-hour window is Rs 2,000 → Rs 1,000.

### Labels

`dayCutLabel()` (`lib/attendance-rule.ts:188`) is the only wording: 0 → "No cut",
0.25/0.5/0.75 → "¼ / ½ / ¾ day", ≥ 1 → "full day", anything else → "N% of a day".
Every tooltip, table cell and payslip line quotes it, so a number is never shown without
its rule.

---

## 3. Absence logic

Absence deductions apply to **salaried staff only**. Hourly and daily-wage staff are paid
for time worked, so an absent day is simply unpaid — charging them again would bill the
venue twice for nothing. `payrollForScope` leaves `absentDeduction` at 0 for both
(`lib/staff-store.ts`).

An *absence record* is `status === 'absent' || status === 'leave'` — `isAbsenceRecord()`.
Holidays never deduct.

### Step 1 — ordinals per calendar month

`absenceCutIndex(attendance, leave, policy)` (`lib/attendance-policy.ts:240`) numbers each
employee's unpaid absences 1st, 2nd, 3rd… **per calendar month, computed from the whole
attendance set**, not from the payroll window on screen. Running payroll on the 15th
cannot restart the count, and an absence in week 1 still counts against an escalation set
at the 3rd.

### Steps 2–3 — forgiveness and escalation

```
absenceDayCut(nthUnpaid, policy):              // lib/attendance-policy.ts:225
  if forgiveFirst && nthUnpaid <= 1 → 0
  if escalateFrom > 0 && nthUnpaid >= escalateFrom → escalateCut
  else → dayCut
```

`nthUnpaid` is **1-based**. `sanitizePolicy` reads `escalateFrom` of 0 **or 1** as
"escalation off", because a rule that fires on the first absence is not an escalation.

### Step 4 — paid leave is excluded first

A day covered by the allowance is skipped before it is ever numbered: `paidLeaveKeySet()`
is consulted and the day is not counted, not numbered and not charged. That is what stops
approved leave from consuming someone's forgiveness or tripping their escalation.

### Worked example

Rule: `dayCut` ½, `forgiveFirst` on, `escalateFrom` 3, `escalateCut` full. Salaried
26,000 → per-day Rs 1,000. Absent on the 2nd, 9th, 15th, 20th; none covered by leave.

| Ordinal | Date | Cut | Cost |
| --- | --- | --- | --- |
| 1st | 2nd | forgiven | Rs 0 — sheet says "Absence forgiven by the policy" |
| 2nd | 9th | ½ day | Rs 500 |
| 3rd | 15th | escalated → full | Rs 1,000 |
| 4th | 20th | escalated → full | Rs 1,000 |
| | | **month** | **Rs 2,500** |

---

## 4. Leave interaction

- Quotas are per **employee, per leave type, per calendar year** —
  `leaveQuota: { annual: 12, sick: 8, emergency: 3 }` by default. `unpaid` has no quota
  and is never paid.
- `grants()` expands every approved, marked-paid request into individual days, groups
  them by `staff | type | year`, sorts **oldest first**, and grants the first `quota` of
  them as paid. The rest are exhausted.
- A request straddling 30 Dec → 1 Jan draws on **both years**, because the days are
  grouped by their own year, not the request's start.
- Days beyond the allowance are not rejected — the leave is still granted, but those days
  are unpaid and go through §3 exactly like an absence, including its ordinal.
- `paidSplitOfRequest()` is called **before** approval so the manager reads
  "2 of this request's 7 days falls beyond it — unpaid" rather than discovering it on a
  payslip, and `overlappingLeave()` warns when two approved requests cover the same day.

### Worked example

Sick quota 8 for 2026, seven earlier approved sick days already used. A new request for
7 days, all later in the year than those seven: ranks 8…14 → **1 paid, 6 unpaid**. The 6
unpaid days are then priced by the absence ladder, each at its own ordinal and its own
day's rate.

---

## 5. Overtime logic

### Step 1 — worked hours

```
totalHours = (clockOut − clockIn)          // rounded to 0.1 h
```

That is the whole of it — `components/staff/staff-management.tsx:3319`. **Breaks are not
subtracted.** `Shift.breakMins` (`staff-data.ts:505`) exists on the roster record but no
code reads it; `effectiveShiftHours()` (`lib/staff-store.ts:685`) returns
`actualHours ?? shiftHours(start, end)`. See §9.

### Step 2 — the split

```
overtimeMinutesOf(totalHours, rule) = max(0, (totalHours − dailyThresholdHours) × 60)
```

`dailyThresholdHours` defaults to 8. There is **no weekly-hours threshold** — see §9.

### Step 3 — the rate, in the right order

```
otHourlyBasis(hourlyRate, plannedHours, dayBasis):     // lib/overtime-rule.ts
  if hourlyRate > 0            → hourlyRate            // explicit rate always wins
  else if dayBasis > 0         → dayBasis ÷ (plannedHours || 8)
  else                         → 0
```

The fallback exists because a salaried or daily-wage member may have no hourly rate at
all — and the engine that used to compute `overtimeHours × hourlyRate(0) × 1.5` paid
those people **nothing** for working late. `dayBasis` is supplied by the payroll engine,
so the fallback is one day of their own pay spread over the hours that day planned.

### Step 4 — the multiplier for the kind of day

```
multiplierFor(dayKind):  holiday → publicHolidayMultiplier
                         rest    → restDayMultiplier
                         normal  → multiplier
```

`dayKindFor(date, daysAvailable, holidays)`: a **public** or **closed** holiday makes the
day a holiday and *outranks* a rest day; an **optional** holiday does not; otherwise a
weekday outside the member's `daysAvailable` is a rest day, and everything else is
ordinary.

The stored default sets all three multipliers to **1.5×**, so nothing is premium until
the owner raises it. The dialog offers "Pay 2× for rest days and holidays"
(`PREMIUM_OVERTIME_RULE`) as a one-click starting point.

### Step 5 — rounding, caps, approval

Applied in this order inside `overtimeForDay()`:

```
raw     = (totalHours − threshold) × 60
rounded = floor(raw / roundingMin) × roundingMin     // 0 = exact. FLOORS, never nearest.
capped  = min(rounded, maxOtPerDayHours × 60)        // 0 = unlimited
paid    = requireApproval ? min(capped, approvedMinutes) : capped
amount  = paid / 60 × basis × multiplier
```

Rounding deliberately **floors** — 95 minutes at a 15-minute step pays 90, never 105 — so
a step can never hand out money nobody worked.

`overtimeForPeriod()` then applies `maxOtPerMonthHours` **from the last day backwards**,
so the hours worked first are the hours that get paid, and reports what it removed as
`cappedMinutes`.

Unapproved overtime is not hidden: the day still reports the minutes worked, the payslip
line carries `otUnpaidMinutes`, and a warning is attached.

### Worked example — and the difference the rate priority makes

Salaried chef, `monthlySalary` 60,000, `hourlyRate` 350 (as the demo data has), worked
10 h on an ordinary day, threshold 8, multiplier 1.5.

- **Actual:** basis = 350 (explicit rate wins) → 2 h × 350 × 1.5 = **Rs 1,050**.
- If the rate were derived from salary instead: 60,000 ÷ 26 ÷ 8 = 288.46 → Rs 865.38.
  The system does **not** do this while an hourly rate is set.
- Same chef with `hourlyRate` 0: basis = (60,000 ÷ 26) ÷ 8 = 288.46 → **Rs 865.38**.

With the 2× preset on a rostered-off day: 2 h × 350 × 2 = Rs 1,400, which the payslip
splits into Rs 1,050 "Overtime at 1.5×" and Rs 350 "Rest-day premium at 2×" — the premium
is separated by `premiumOf()` in `payrollForScope`, and is exactly Rs 0 while all three
multipliers are equal.

---

## 6. How one day reads on screen

The Day sheet's **Cost today** column is `dayCutOf()`
(`components/staff/staff-management.tsx:3050`) and is **deductions only**, in this order:

1. the lateness ladder, if it charges; else
2. the absence fraction from `absenceCutIndex`, if the day is charged; else
3. Rs 0 with the reason "Absence forgiven by the policy".

Overtime is earnings, not cost, and has **no column on the Day sheet yet** — it exists
only inside payroll and the drawer. So a day's line is *not*
`late OR absent − OT + premium`; it is `late OR absent`, and the tooltip names which:

```
"Late by 40 min — ½ day cut"
"Day not worked — full day cut"
"Leave beyond the allowance — ¾ day cut"
"Absence forgiven by the policy"
```

---

## 7. Effective-dated pay

Every figure above is computed at **the rate in force on the day being priced**, not
today's rate. `rateOn(member, date, history)` returns the newest revision whose
`effectiveFrom` is on or before that date; if the date precedes every revision it uses
the **earliest known** rate rather than the live record, because the live record already
carries the newer money.

For salaried staff, `salariedBasePay()` (`lib/salary-history.ts`):

- **No revision inside the period** → the flat monthly figure. Byte-identical to what the
  engine paid before history existed, which is why adding this moved nothing.
- **A revision lands inside** → the period is split at that date and accrued day by day
  against each day's own month length.

Example: 52,000 → 60,000 effective 16 September, 30-day month.
`15 × 52,000/30 + 15 × 60,000/30` = **Rs 56,000**, and the payslip carries the warning
"Pay changed inside this period — priced at both rates". An absence on the 9th is then
charged at 52,000 ÷ 26 = Rs 2,000, while an absence on the 20th costs 60,000 ÷ 26 =
Rs 2,307.69. Same rule, same person, different day, different price.

---

## 8. Month rollup and payroll

`payrollForScope()` produces one itemised line per member per window — a calendar month
(`monthScope`) or an arbitrary range (`rangeScope`); the engine treats both identically.

```
gross = regularPay + overtimePay + bonus
net   = max(0, gross − absentDeduction − lateDeduction − advance − extraDeduction)
```

`regularPay` is assembled per record for hourly and daily staff (so each day's own rate
applies) and by `salariedBasePay()` for salaried staff. `net` is **clamped at zero**: a
month of heavy cuts cannot produce a negative payslip, and the over-deduction is absorbed
silently. That is deliberate, and worth knowing before anyone builds on top of it.

The line carries `earnings[]` and `deductions[]`, each with a `why` written by the engine,
plus `warnings[]`. **The UI prints these and never adds them up** — `Σ earnings −
Σ deductions` is the net by construction, so a payslip cannot disagree with the screen
that made it.

Finalised runs freeze their lines into `PayrollRun`, so history does not recompute when
attendance or rates are edited later.

---

## 9. What is NOT built (do not document this as behaviour)

| Claim you may have seen | Actual state |
| --- | --- |
| "worked hours minus unpaid break" | No break tracking. `totalHours = out − in`. `Shift.breakMins` is written by nobody and read by nobody. |
| "public holiday overtime at 2×" | The multiplier and `dayKindFor` exist, but **there is no holiday calendar editor** — `holidays` is always empty, so a day can never be classified `holiday`. Rest-day premium *is* reachable (it comes from `daysAvailable`). |
| "unapproved overtime is not paid until approved" | `requireApproval` is in the dialog and enforced by the engine, but **there is no request/approve screen**, so `approvedOtMinutes` is always 0 — switching it on currently zeroes everyone's overtime. The dialog warns in amber. |
| "salary revisions" | The engine, the store and `applySalaryRevision()` exist; **no dialog creates a revision yet**, so history is empty in practice and §7 is dormant. |
| "weekly overtime threshold" | Not implemented. Computing it naively double-pays hours already counted as daily overtime. |
| "the day sheet shows overtime" | No OT column on the Day sheet yet. |
| "printable payslip" | Not built. |
| Exceptions view | Still the placeholder in the Attendance tab. |

---

## 10. The non-negotiables

1. Lateness is stamped once, at clock-in, by `stampLateness()` against the resolved shift window. No other path may write it.
2. Grace is compared, never subtracted.
3. Late and absent never stack on the same day.
4. Absence ordinals count the whole calendar month, from the whole attendance set.
5. A day covered by the leave allowance is not an unpaid absence — not counted, not numbered, not charged.
6. Absence deductions are salaried-only.
7. Overtime basis is the explicit hourly rate when there is one, and one day's pay over the planned hours when there is not.
8. Rounding floors.
9. Every day is priced at the rate effective under it; a period with no change inside it pays the flat figure.
10. `net` is clamped at 0, and every line's `Σ earnings − Σ deductions` equals its own net.
11. No hardcoded PINs, rates or legal thresholds — rules are editable data, clamped on save by `sanitizeRule` / `sanitizePolicy` / `sanitizeOvertimeRule`.
12. With every rule at its default and no history, these engines reproduce the pre-v2 payroll exactly. That is enforced by `node __tests__/payroll-v2.check.mjs` (28 checks) and `node __tests__/attendance-policy.check.mjs` (29 checks).

---

## 11. Where things are stored

localStorage, one envelope per store: `{"v":1,"data":…}` (`lib/staff-storage.ts`), so a
future shape change migrates instead of wiping. Values written before versioning read as
schema 0 and survive. Keys: `rms:staff`, `rms:staff-attendance`, `rms:staff-leave`,
`rms:staff-adjustments`, `rms:staff-lateness-rule`, `rms:staff-attendance-policy`,
`rms:staff-overtime-rule`, `rms:staff-overtime-requests`, `rms:staff-salary-history`,
`rms:staff-holidays`, `rms:staff-payroll-paid`, `rms:staff-payroll-runs`,
`rms:staff-activity`, plus the shift and permission stores.

Gates in the UI: `Manage Staff` (record edits, leave decisions), `Manage Schedule`
(roll generation), `Process Payroll` (running payroll).
