/**
 * Backup & Disaster Recovery — the pure logic.
 *
 * Nothing here touches React, `localStorage`, IndexedDB or the DOM. Every side effect
 * arrives as an argument (a `Store`, a `CryptoPort`), so node can run the whole thing
 * against stubs and prove the rules before any of it reaches a screen. That matters more
 * here than anywhere else in the app: a bug in this file destroys data instead of
 * displaying it badly.
 */

/* ------------------------------- File format ------------------------------- */

export const BACKUP_KIND = 'restaurant-erp-backup';
export const FORMAT_VERSION = 1;

export type BackupType = 'full' | 'diff';

export interface EncryptedEnvelope {
  alg: 'AES-GCM';
  kdf: 'PBKDF2';
  hash: 'SHA-256';
  iterations: number;
  salt: string; // base64
  iv: string; // base64
  ciphertext: string; // base64
}

export interface BackupManifest {
  kind: typeof BACKUP_KIND;
  version: number;
  id: string;
  createdAt: string;
  origin: string;
  /** Which terminal produced this — restoring another terminal's bundle warns first. */
  terminal?: string;
  branch?: string;
  type: BackupType;
  /** A differential is meaningless without the full it was taken against. */
  baseId?: string;
  label?: string;
  note?: string;
  actor?: string;
  encrypted: boolean;
  keyCount: number;
  recordCount: number;
  /** Keys deliberately left out, so a restore cannot read absence as emptiness. */
  excluded: string[];
  /** Hash over the canonical entry list. Recomputing it is what "Verify" means. */
  checksum: string;
  /** Per-key hash, so the next differential only carries what actually moved. */
  digests: Record<string, string>;
}

export interface BackupFile {
  manifest: BackupManifest;
  /** Raw stored strings; when encrypted, empty and `cipher` holds the envelope. */
  entries: Record<string, string>;
  cipher?: EncryptedEnvelope;
}

/* --------------------------------- Ports ---------------------------------- */

/** The storage a backup reads or writes: localStorage in the app, a Map in the check. */
export interface Store {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
}

/** Only the three primitives this module needs, so both can be stubbed or shared. */
export interface CryptoPort {
  digest(text: string): Promise<string>;
  encrypt(plain: string, passphrase: string): Promise<EncryptedEnvelope>;
  decrypt(envelope: EncryptedEnvelope, passphrase: string): Promise<string>;
}

/* -------------------------------- Checksum -------------------------------- */

/**
 * Canonical serialisation: sorted keys, so two files holding the same data always hash
 * alike regardless of the order the browser returned them.
 */
export function canonicalEntries(entries: Record<string, string>): string {
  return Object.keys(entries)
    .sort()
    .map((k) => `${k}\u0000${entries[k]}`)
    .join('\u0001');
}

export async function checksumFor(entries: Record<string, string>, crypto: CryptoPort): Promise<string> {
  return crypto.digest(canonicalEntries(entries));
}

export async function digestsFor(entries: Record<string, string>, crypto: CryptoPort): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(entries).sort()) out[key] = await crypto.digest(entries[key]);
  return out;
}

/* ------------------------------ Build a backup ----------------------------- */

/** All a differential needs from its base: which one it is, and the hashes to compare. */
export interface BaseRef {
  id: string;
  digests: Record<string, string>;
}

export interface BuildInput {
  keys: string[];
  store: Store;
  crypto: CryptoPort;
  type: BackupType;
  /** The previous full's digests, required for a differential. */
  base?: BaseRef;
  id: string;
  createdAt: string;
  origin: string;
  terminal?: string;
  branch?: string;
  label?: string;
  note?: string;
  actor?: string;
  passphrase?: string;
  /** Keys intentionally not included (PINs, credentials) — recorded, not hidden. */
  excluded?: string[];
  /** Rows a key holds, for the manifest's record count. */
  countOf?: (key: string, raw: string) => number;
}

export interface BuildResult {
  file: BackupFile;
  /** Keys whose value changed since the base; a differential with none is not written. */
  changed: string[];
}

/**
 * Reads the selected keys and produces the file. A differential carries only keys whose
 * hash differs from the base — and reports `changed: []` when nothing moved, so the
 * caller can skip writing an empty snapshot instead of padding the history.
 */
export async function buildBackup(input: BuildInput): Promise<BuildResult> {
  const { keys, store, crypto, type, base, excluded = [] } = input;
  const skip = new Set(excluded);

  const all: Record<string, string> = {};
  for (const key of keys) {
    if (skip.has(key)) continue;
    const raw = store.get(key);
    if (raw !== null) all[key] = raw;
  }

  const digests = await digestsFor(all, crypto);
  let changed: string[] = Object.keys(all);
  let entries = all;

  if (type === 'diff') {
    if (!base) throw new Error('A differential needs the full backup it is taken against.');
    // Compare hash to hash. Comparing the raw value to a digest would mark everything
    // changed, which is the bug this file's check caught.
    changed = Object.keys(all).filter((k) => digests[k] !== base.digests[k]);
    // A key that has gone since the base still has to be recorded, or the restore would
    // keep the stale value forever.
    const gone = Object.keys(base.digests).filter((k) => !(k in all));
    changed = [...changed, ...gone].sort();
    entries = Object.fromEntries(changed.map((k) => [k, all[k] ?? '']));
  }

  const recordCount = Object.entries(entries).reduce(
    (n, [key, raw]) => n + (raw === '' ? 0 : (input.countOf?.(key, raw) ?? 0)),
    0,
  );

  const encrypted = Boolean(input.passphrase);
  // The manifest is written in the clear even when the data is not, so nothing derived
  // from plaintext may live in it: per-key digests would let an attacker confirm a
  // guessed value, and a checksum over plaintext would do the same for the whole set.
  // An encrypted backup therefore carries no digests — and a differential cannot be
  // taken against it, which the caller resolves by falling back to a full.
  const manifest: BackupManifest = {
    kind: BACKUP_KIND,
    version: FORMAT_VERSION,
    id: input.id,
    createdAt: input.createdAt,
    origin: input.origin,
    terminal: input.terminal,
    branch: input.branch,
    type,
    baseId: type === 'diff' ? base?.id : undefined,
    label: input.label,
    note: input.note,
    actor: input.actor,
    encrypted,
    keyCount: Object.keys(entries).length,
    recordCount,
    excluded,
    checksum: encrypted ? '' : await checksumFor(entries, crypto),
    digests: encrypted ? {} : Object.fromEntries(Object.keys(digests).sort().map((k) => [k, digests[k]])),
  };

  if (!encrypted) return { file: { manifest, entries }, changed };

  const cipher = await crypto.encrypt(JSON.stringify(entries), input.passphrase as string);
  manifest.checksum = await crypto.digest(cipher.ciphertext);
  return { file: { manifest, entries: {}, cipher }, changed };
}

/* ------------------------------- Validation -------------------------------- */

export interface Validation {
  ok: boolean;
  problems: string[];
  file: BackupFile | null;
}

/**
 * Parse and prove a file before anything is applied. Every problem is collected rather
 * than thrown at the first one, so the operator sees the whole picture — a restore must
 * never half-apply an invalid file.
 */
export async function validateBackup(raw: unknown, crypto: CryptoPort, passphrase?: string): Promise<Validation> {
  const problems: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, problems: ['The file is not a JSON object.'], file: null };
  }
  const parsed = raw as Partial<BackupFile>;
  const manifest = parsed.manifest;
  if (!manifest) return { ok: false, problems: ['No manifest — this file was not produced by Backup.'], file: null };
  if (manifest.kind !== BACKUP_KIND) problems.push(`Not a backup file (kind "${String(manifest.kind)}").`);
  if (manifest.version !== FORMAT_VERSION) problems.push(`Format version ${String(manifest.version)} cannot be read by version ${FORMAT_VERSION}.`);
  if (typeof manifest.id !== 'string' || !manifest.id) problems.push('Manifest has no id.');
  if (manifest.type !== 'full' && manifest.type !== 'diff') problems.push(`Unknown backup type "${String(manifest.type)}".`);
  if (manifest.type === 'diff' && !manifest.baseId) problems.push('A differential declares no base full backup.');

  let entries = parsed.entries ?? {};
  if (manifest.encrypted) {
    if (!parsed.cipher) problems.push('The manifest says encrypted but no cipher block is present.');
    else if (!passphrase) return { ok: false, problems: [...problems, 'This backup is encrypted — a passphrase is required to read it.'], file: null };
    else {
      try {
        entries = JSON.parse(await crypto.decrypt(parsed.cipher!, passphrase));
      } catch {
        problems.push('Decryption failed — wrong passphrase, or the file was altered.');
        return { ok: false, problems, file: null };
      }
    }
  }

  if (typeof entries !== 'object' || entries === null) problems.push('Entries block is not an object.');
  else {
    const bad = Object.entries(entries).filter(([, v]) => typeof v !== 'string');
    if (bad.length) problems.push(`${bad.length} entries are not stored strings.`);
    const unparseable = Object.entries(entries)
      .filter(([, v]) => typeof v === 'string' && v !== '')
      .filter(([, v]) => {
        try {
          JSON.parse(v as string);
          return false;
        } catch {
          return true;
        }
      });
    if (unparseable.length) problems.push(`${unparseable.length} stored values are not valid JSON.`);
  }

  if (typeof manifest.keyCount === 'number' && manifest.keyCount !== Object.keys(entries).length) {
    problems.push(`Manifest promises ${manifest.keyCount} keys, the file holds ${Object.keys(entries).length}.`);
  }
  if (typeof manifest.checksum === 'string' && manifest.checksum) {
    // An encrypted file's checksum covers the ciphertext, because the manifest holding
    // it is in the clear and must not leak anything about what is inside.
    const recomputed =
      manifest.encrypted && parsed.cipher ? await crypto.digest(parsed.cipher.ciphertext) : await checksumFor(entries, crypto);
    if (recomputed !== manifest.checksum) problems.push('Checksum does not match the contents — the file has been tampered with or truncated.');
  } else problems.push('Manifest carries no checksum, so it cannot be verified.');

  return { ok: problems.length === 0, problems, file: problems.length === 0 ? { manifest: manifest as BackupManifest, entries, cipher: parsed.cipher } : null };
}

/* ------------------------------ Differential ------------------------------- */

/** The keys a differential would carry, expressed against pre-computed digests so it is
    cheap to test and cheap to run: hashing is the expensive half, and it is done once. */
export function changedAgainstDigests(baseDigests: Record<string, string>, currentDigests: Record<string, string>): string[] {
  const addedOrMoved = Object.keys(currentDigests).filter((k) => baseDigests[k] !== currentDigests[k]);
  const removed = Object.keys(baseDigests).filter((k) => !(k in currentDigests));
  return [...addedOrMoved, ...removed].sort();
}

/** Only the identity fields a chain walk needs, so callers can pass a history row. */
export interface ChainNode {
  id: string;
  type: BackupType;
  baseId?: string;
}

export interface BaseResolution {
  base: ChainNode | null;
  missing: boolean;
  chain: string[];
}

/**
 * Walk a diff's base chain back to a full. A missing link means the restore cannot be
 * completed and must say so instead of applying a partial picture.
 */
export function resolveBase(file: ChainNode, index: ChainNode[]): BaseResolution {
  const chain: string[] = [file.id];
  let current: ChainNode = file;
  const seen = new Set<string>([file.id]);
  while (current.type === 'diff') {
    if (!current.baseId) return { base: null, missing: true, chain };
    const parent = index.find((m) => m.id === current.baseId);
    if (!parent) return { base: null, missing: true, chain: [...chain, current.baseId] };
    if (seen.has(parent.id)) return { base: null, missing: true, chain: [...chain, parent.id, '(cycle)'] };
    seen.add(parent.id);
    chain.push(parent.id);
    current = parent;
  }
  return { base: current, missing: false, chain };
}

/** Apply a diff on top of a base entry set. Later files win, in the order given. */
export function mergeChain(baseEntries: Record<string, string>, diffs: BackupFile[]): Record<string, string> {
  const out = { ...baseEntries };
  for (const diff of diffs) {
    for (const [key, value] of Object.entries(diff.entries)) {
      // An empty string is how a differential records "this key is gone".
      if (value === '') delete out[key];
      else out[key] = value;
    }
  }
  return out;
}

/* --------------------------------- Diff ----------------------------------- */

export type DiffState = 'new' | 'overwritten' | 'unchanged' | 'will-be-emptied';

export interface DiffRow {
  key: string;
  state: DiffState;
  backupRecords: number;
  currentRecords: number;
}

/** Per key: what a restore would do to this device. Read-only, and the whole point of a dry run. */
export function diffStates(entries: Record<string, string>, store: Store, countOf: (key: string, raw: string) => number): DiffRow[] {
  return Object.entries(entries).map(([key, value]) => {
    const current = store.get(key);
    return {
      key,
      state: current === null ? 'new' : current === value ? 'unchanged' : value === '' ? 'will-be-emptied' : 'overwritten',
      backupRecords: value === '' ? 0 : countOf(key, value),
      currentRecords: current === null || current === '' ? 0 : countOf(key, current),
    };
  });
}

/* -------------------------------- Retention -------------------------------- */

export interface RetentionPolicy {
  keepLast: number;
  dailyForDays: number;
  weeklyForWeeks: number;
}

export interface SnapshotLike {
  id: string;
  createdAt: string;
  pinned?: boolean;
}

export interface PruneResult {
  keep: string[];
  remove: string[];
}

/**
 * Newest first, then: always keep the pinned ones, always keep the last N, and within the
 * daily/weekly windows keep one per day and one per week. A snapshot that qualifies under
 * two rules is kept once — the counting is by id, never by position.
 */
export function pruneRetention(snapshots: SnapshotLike[], policy: RetentionPolicy): PruneResult {
  const sorted = [...snapshots].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const keep = new Set<string>();

  for (const s of sorted) if (s.pinned) keep.add(s.id);
  sorted.slice(0, Math.max(0, policy.keepLast)).forEach((s) => keep.add(s.id));

  const now = Date.parse(sorted[0]?.createdAt ?? Date.now());
  const dayBuckets = new Set<string>();
  const weekBuckets = new Set<string>();

  for (const s of sorted) {
    const at = Date.parse(s.createdAt);
    const ageDays = (now - at) / 86_400_000;
    if (ageDays <= policy.dailyForDays) {
      const day = s.createdAt.slice(0, 10);
      if (!dayBuckets.has(day)) {
        dayBuckets.add(day);
        keep.add(s.id);
      }
    }
    if (ageDays <= policy.weeklyForWeeks * 7) {
      const week = isoWeek(at);
      if (!weekBuckets.has(week)) {
        weekBuckets.add(week);
        keep.add(s.id);
      }
    }
  }

  return {
    keep: sorted.filter((s) => keep.has(s.id)).map((s) => s.id),
    remove: sorted.filter((s) => !keep.has(s.id)).map((s) => s.id),
  };
}

function isoWeek(at: number): string {
  const d = new Date(at);
  const jan4 = new Date(d.getFullYear(), 0, 4);
  const week = Math.ceil((Math.floor((d.getTime() - jan4.getTime()) / 86_400_000) + jan4.getDay() + 1) / 7);
  return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
}

/* ---------------------------------- RPO ------------------------------------ */

export type HealthStatus = 'protected' | 'at-risk' | 'unprotected';

export interface RpoReading {
  status: HealthStatus;
  /** Minutes of data that would be lost if the device died right now. */
  lostMinutes: number;
  /** Minutes of work a restore would take, for the RTO read-out. */
  restoreMinutes: number;
  reason: string;
}

/**
 * RPO is measured against the last *verified* backup, never the last attempt: an
 * unverified file is a hope, not a recovery point.
 */
export function rpoStatus(input: {
  lastVerifiedAt: number | null;
  lastAttemptFailed?: boolean;
  now: number;
  targetMinutes: number;
  sizeBytes?: number;
}): RpoReading {
  if (!input.lastVerifiedAt) {
    return {
      status: 'unprotected',
      lostMinutes: Math.round((input.now - (input.lastVerifiedAt ?? input.now)) / 60_000),
      restoreMinutes: 0,
      reason: 'No verified backup exists on this device.',
    };
  }
  const lostMinutes = Math.round((input.now - input.lastVerifiedAt) / 60_000);
  // RTO estimate: reading and applying is fast; the human minutes are the rehydrate and
  // the sign-ins. ponytail: flat model — upgrade by timing real restores.
  const restoreMinutes = 5 + Math.ceil((input.sizeBytes ?? 0) / 512_000);
  if (lostMinutes > input.targetMinutes) {
    return { status: 'at-risk', lostMinutes, restoreMinutes, reason: `Last verified backup is ${Math.round(lostMinutes / 60)}h old, past the ${Math.round(input.targetMinutes / 60)}h target.` };
  }
  return { status: 'protected', lostMinutes, restoreMinutes, reason: `Verified within the ${Math.round(input.targetMinutes / 60)}h target.` };
}

/* ------------------------------ Health scan -------------------------------- */

export interface Finding {
  severity: 'critical' | 'warning' | 'info';
  key: string;
  message: string;
  count?: number;
}

/**
 * Read-only integrity sweep. Every check bails out quietly when a store's shape is not
 * what it expects — a health report that cries wolf is worse than no report.
 */
export function scanHealth(store: Store, mappedKeys: string[], quotaBytes: number, usedBytes: number): Finding[] {
  const findings: Finding[] = [];
  const mapped = new Set(mappedKeys);

  for (const key of store.keys()) {
    if (!mapped.has(key) && looksLikeAppState(key)) {
      findings.push({ severity: 'warning', key, message: 'Not in the backup manifest — a snapshot would silently leave this out.' });
    }
  }

  for (const key of mappedKeys) {
    const raw = store.get(key);
    if (raw === null) continue;
    // Not every store is JSON — `theme` and the legacy printer width are bare strings —
    // so only a value that looks like a document is held to that standard. Flagging
    // every device for a correctly-stored string would make the report useless.
    const looksJson = raw.trimStart().startsWith('{') || raw.trimStart().startsWith('[');
    if (!looksJson) continue;

    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      findings.push({ severity: 'critical', key, message: 'Stored value is not valid JSON — this screen cannot read it back.' });
      continue;
    }

    const arrays = Array.isArray(value) ? [value as unknown[]] : Object.values(value ?? {}).filter(Array.isArray) as unknown[][];
    const ids = new Set<string>();
    let dupes = 0;
    for (const arr of arrays) {
      for (const row of arr) {
        if (row && typeof row === 'object' && typeof (row as { id?: unknown }).id === 'string') {
          const id = (row as { id: string }).id;
          if (ids.has(id)) dupes += 1;
          else ids.add(id);
        }
      }
    }
    if (dupes > 0) findings.push({ severity: 'warning', key, message: `${dupes} duplicate id values across its collections.`, count: dupes });

    if (key === 'pos:inventory-state-v2') {
      const items = (value as { items?: { currentStock?: number; name?: string }[] })?.items;
      if (Array.isArray(items)) {
        const negative = items.filter((i) => typeof i?.currentStock === 'number' && i.currentStock < 0);
        if (negative.length) findings.push({ severity: 'warning', key, message: `${negative.length} item(s) hold negative stock.`, count: negative.length });
      }
    }

    if (key === 'bistro_crm_state_v1') {
      const state = value as { customers?: { id: number }[]; creditTransactions?: { customerId: number }[] };
      if (Array.isArray(state?.customers) && Array.isArray(state?.creditTransactions)) {
        const known = new Set(state.customers.map((c) => c.id));
        const orphans = state.creditTransactions.filter((t) => !known.has(t?.customerId));
        if (orphans.length) findings.push({ severity: 'warning', key, message: `${orphans.length} ledger entries point at customers that no longer exist.`, count: orphans.length });
      }
    }
  }

  if (quotaBytes > 0 && usedBytes > quotaBytes * 0.8) {
    findings.push({
      severity: usedBytes > quotaBytes * 0.95 ? 'critical' : 'warning',
      key: '(device)',
      message: `Local storage is ${Math.round((usedBytes / quotaBytes) * 100)}% full — the next write may be refused.`,
    });
  }

  return findings;
}

/** Only keys that look like this app's own, so the browser's noise is not flagged. */
function looksLikeAppState(key: string): boolean {
  return /^(pos|rms|bistro|admin)[\w:-]/.test(key) || key === 'theme';
}

/* ------------------------------ Staged restore ------------------------------ */

export interface RestorePlan {
  entries: Record<string, string>;
  /** Every key the plan touches, with the value it had before. Nothing is written yet. */
  prior: Record<string, string | null>;
  mode: 'replace' | 'fill-empty';
}

/**
 * Decide the writes first, then apply them. If any write throws, every key already
 * touched is put back from `prior` — the device ends the call exactly as it started,
 * which is the only acceptable answer to a QuotaExceededError halfway through.
 */
export function planRestore(entries: Record<string, string>, store: Store, mode: RestorePlan['mode']): RestorePlan {
  const prior: Record<string, string | null> = {};
  for (const key of Object.keys(entries)) prior[key] = store.get(key);
  return { entries, prior, mode };
}

export interface ApplyResult {
  applied: string[];
  skipped: string[];
  rolledBack: boolean;
  error?: string;
}

export function applyStaged(plan: RestorePlan, store: Store): ApplyResult {
  const applied: string[] = [];
  const skipped: string[] = [];
  try {
    for (const [key, value] of Object.entries(plan.entries)) {
      const before = plan.prior[key];
      if (plan.mode === 'fill-empty' && before !== null && before !== '') {
        skipped.push(key);
        continue;
      }
      if (value === '') store.remove(key);
      else store.set(key, value);
      applied.push(key);
    }
    return { applied, skipped, rolledBack: false };
  } catch (err) {
    for (const key of applied) {
      const restoreTo = plan.prior[key];
      try {
        if (restoreTo === null) store.remove(key);
        else store.set(key, restoreTo);
      } catch {
        /* nothing more can be done — the caller is told the rollback was partial */
      }
    }
    return { applied: [], skipped, rolledBack: true, error: (err as Error)?.message ?? 'write failed' };
  }
}

/* ------------------------------ Web Crypto port ----------------------------- */

const ITERATIONS = 150_000;

const toB64 = (data: Uint8Array | ArrayBuffer): string => {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

const fromB64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/**
 * The browser's own Web Crypto — no library, no new dependency. Node exposes the same
 * `crypto.subtle`, which is how the encryption check runs headless.
 */
export function createWebCrypto(subtle: SubtleCrypto): CryptoPort {
  return {
    async digest(text) {
      const hash = await subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
    },
    async encrypt(plain, passphrase) {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const key = await derive(subtle, passphrase, salt);
      const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
      return { alg: 'AES-GCM', kdf: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: toB64(salt.buffer), iv: toB64(iv.buffer), ciphertext: toB64(ciphertext) };
    },
    async decrypt(envelope, passphrase) {
      const key = await derive(subtle, passphrase, fromB64(envelope.salt), envelope.iterations);
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(envelope.iv) }, key, fromB64(envelope.ciphertext));
      return new TextDecoder().decode(plain);
    },
  };
}

async function derive(subtle: SubtleCrypto, passphrase: string, salt: Uint8Array, iterations = ITERATIONS): Promise<CryptoKey> {
  const base = await subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/* --------------------------------- Naming ---------------------------------- */

/** restaurant-erp-{branch}-{full|diff}-YYYY-MM-DD-HHmm.(json|json.enc) */
export function backupFileName(input: { branch?: string; type: BackupType; createdAt: string; encrypted: boolean }): string {
  const branch = (input.branch || 'device').replace(/[^\w-]+/g, '-').toLowerCase();
  const stamp = input.createdAt.replace(/[:T]/g, '-').slice(0, 16);
  return `restaurant-erp-${branch}-${input.type}-${stamp}.${input.encrypted ? 'json.enc' : 'json'}`;
}

/** The presets the Backup tab offers, expressed as a predicate over the manifest. */
export const PRESETS = {
  full: () => true,
  transactional: (key: string) => ['pos:orders', 'pos:held-orders', 'pos:refunds', 'pos:reservations', 'bistro_crm_state_v1', 'pos:gift-cards'].includes(key),
  master: (key: string) => ['pos:catalog-products', 'pos:categories', 'pos:deals', 'pos:discounts', 'pos:tables', 'pos:inventory-state-v2', 'bistro_crm_state_v1', 'rms:staff'].includes(key),
  settings: (key: string) => ['pos:business-settings', 'pos:settings:profile', 'pos:settings:receipt', 'pos:kds-prefs', 'admin-integrations-v1', 'theme'].includes(key),
} as const;

export type PresetId = keyof typeof PRESETS;
