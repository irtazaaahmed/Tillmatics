'use client';

// Versioned localStorage envelope for the Staff module.
//
// Every store here used to be written as a bare JSON value, so a future shape
// change could only be handled by wiping what the venue had saved — which is
// how a payroll history disappears. Wrapping each value in { v, data } lets a
// read migrate the old shape forward instead of discarding it.
//
// Values written before versioning existed carry no envelope at all and are
// read as schema 0. Nothing is ever thrown away on a parse failure: a corrupt
// key reads as empty and the next write replaces it.

export const SCHEMA_V = 1;

export interface Envelope<T> {
  v: number;
  data: T;
}

/**
 * Conversion steps, keyed by the version they upgrade FROM. v0 -> v1 changed no
 * shape (it only added the envelope), so there is nothing to convert yet; a step
 * is appended here the day a field's meaning moves.
 */
const STEPS: Record<number, (data: unknown) => unknown> = {};

function migrate(from: number, data: unknown): unknown {
  let cur = data;
  for (let v = from; v < SCHEMA_V; v++) {
    const step = STEPS[v];
    if (step) cur = step(cur);
  }
  return cur;
}

export function wrap<T>(data: T): string {
  return JSON.stringify({ v: SCHEMA_V, data } satisfies Envelope<T>);
}

/** Read a stored value, migrating any older schema on the way out. */
export function unwrap<T>(raw: string | null | undefined, key?: string): { v: number; data: T | null } {
  if (!raw) return { v: SCHEMA_V, data: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Non-empty but unparseable: warn with the key name so a corrupt roster
    // (which then reads as empty) is visible in logs instead of silent.
    console.warn(`[staff-storage] Stored value for key "${key ?? 'unknown'}" is not valid JSON — treating as empty.`);
    return { v: 0, data: null };
  }
  const isEnvelope =
    !!parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    typeof (parsed as Envelope<T>).v === 'number' &&
    'data' in (parsed as Envelope<T>);
  if (isEnvelope) {
    const env = parsed as Envelope<T>;
    return { v: env.v, data: migrate(env.v, env.data) as T };
  }
  return { v: 0, data: migrate(0, parsed) as T };
}

/** Convenience for callers that only want the value. */
export function readStored<T>(raw: string | null | undefined, fallback: T, key?: string): T {
  const { data } = unwrap<T>(raw, key);
  return data ?? fallback;
}
