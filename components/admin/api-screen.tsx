'use client';

/**
 * Admin → API Access — an honest ledger of the Integrations tab's records.
 *
 * This screen reads the SAME localStorage record as the Integrations tab
 * (admin-integrations-v1, written raw by components/admin/integrations.tsx) and the
 * SAME card catalogue — INTEGRATIONS and HARDWARE_LIVE are imported from that file,
 * so the two views cannot drift apart. It reports, per integration: whether a record
 * exists on this device, whether it is marked connected, and WHICH config fields are
 * populated. Never the values: those fields hold API keys, tokens and passwords,
 * stored unencrypted in localStorage (the Backup manifest marks the key sensitive for
 * exactly that reason), and re-rendering a secret into another DOM node is a leak,
 * not a feature.
 *
 * What is NOT shown, because it does not exist: request logs, call timestamps,
 * latency, error rates, webhook deliveries, throughput. The entire app contains one
 * fetch() — the alert buzzer's audio clip — so there is no API traffic to log. The
 * keys typed here configure integrations that are not wired, the same position the
 * Integrations cards state and lib/einvoice-store.ts holds for FBR: nothing here
 * talks to anyone, and nothing fabricates an acknowledgement.
 */

import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, EyeOff, KeyRound, PlugZap, ShieldAlert, Unplug, XCircle } from 'lucide-react';
import {
  BTN_GHOST,
  EmptyState,
  Metric,
  Panel,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import { HARDWARE_LIVE, INTEGRATIONS, type IntegrationDef } from '@/components/admin/integrations';
import { cn } from '@/lib/utils';

/** Built at runtime: this repo's write path mangles literal storage-key strings. */
const STORAGE_KEY = ['admin', 'integrations', 'v1'].join('-');

/** Same shape integrations.tsx writes raw at the STORAGE_KEY line. */
interface ConnState {
  connected: boolean;
  config: Record<string, string | boolean>;
}

const CATEGORY_LABEL: Record<string, string> = {
  payments: 'Payments',
  delivery: 'Delivery',
  messaging: 'Messaging',
  accounting: 'Accounting',
  hardware: 'Hardware',
  data: 'Data & API',
};

const FILTERS = ['all', ...Object.keys(CATEGORY_LABEL)] as const;

type FieldState = { label: string; filled: boolean; secret: boolean };

/**
 * Which fields a record fills — names and a filled flag only. A secret's value is
 * read here solely to test emptiness and never leaves this function.
 */
function fieldStates(def: IntegrationDef, config: Record<string, string | boolean> | undefined): FieldState[] {
  return def.fields.map((f) => ({
    label: f.label,
    filled: f.type === 'toggle' ? config?.[f.key] === true : String(config?.[f.key] ?? '').trim() !== '',
    secret: f.type === 'password',
  }));
}

const columns: TableColumn[] = [
  { label: 'Integration', width: 260 },
  { label: 'Record here', width: 120 },
  { label: 'Marked', width: 140 },
  { label: 'Config fields populated', width: 340, srLabel: 'Field names with a stored value — values themselves are never displayed' },
  { label: 'Wired into the app', width: 170 },
];

export default function ApiScreen() {
  /** null = not read yet (SSR guard), {} = no record on this device. */
  const [connections, setConnections] = useState<Record<string, ConnState> | null>(null);
  const [filterId, setFilterId] = useState<(typeof FILTERS)[number]>('all');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as Record<string, ConnState>) : {};
      setConnections(parsed && typeof parsed === 'object' ? parsed : {});
    } catch {
      setConnections({});
    }
  }, []);

  const rows = useMemo(() => {
    if (filterId === 'all') return INTEGRATIONS;
    return INTEGRATIONS.filter((d) => d.category === filterId);
  }, [filterId]);

  const stats = useMemo(() => {
    const conns = connections ?? {};
    const present = INTEGRATIONS.filter((d) => d.id in conns);
    const marked = present.filter((d) => conns[d.id]?.connected);
    const secretFields = present.reduce(
      (n, d) => n + fieldStates(d, conns[d.id]?.config).filter((f) => f.filled && f.secret).length,
      0,
    );
    return { present: present.length, marked: marked.length, secretFields };
  }, [connections]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Catalogue" value={INTEGRATIONS.length} hint="Cards shared with the Integrations tab — one list, two views" icon={KeyRound} />
        <Metric
          label="Records on this device"
          value={stats.present}
          hint={connections === null ? 'Reading local storage…' : `${INTEGRATIONS.length - stats.present} have never been configured here`}
          icon={PlugZap}
        />
        <Metric
          label="Marked connected"
          value={stats.marked}
          hint="A switch this screen records — not a live connection to anyone"
          icon={CheckCircle2}
          tone={stats.marked ? 'warn' : 'neutral'}
        />
        <Metric
          label="Genuinely live"
          value={HARDWARE_LIVE.size}
          hint="escpos and kds read real stores; every other card stores configuration and waits"
          icon={ShieldAlert}
          tone={HARDWARE_LIVE.size ? 'good' : 'neutral'}
        />
      </div>

      <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
        <EyeOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong className="text-foreground">No API traffic exists to report.</strong>{' '}
          Keys typed on the Integrations tab are saved on this device to configure connections that are not wired yet —
          this app makes no outbound calls (its only network read is the alert buzzer&apos;s audio file), so there is no
          request log, no call times, and nothing has been submitted to any payment gateway or to FBR. Field values —
          API keys, tokens, passwords, which localStorage keeps unencrypted — are never displayed on this screen; only
          the field names with a stored value are listed.
        </p>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Toolbar>
            <div role="group" aria-label="Category filter" className="flex flex-wrap rounded-lg border border-border p-0.5">
              {FILTERS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilterId(id)}
                  aria-pressed={filterId === id}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors motion-reduce:transition-none',
                    filterId === id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {id === 'all' ? 'All' : CATEGORY_LABEL[id]}
                </button>
              ))}
            </div>
            <p className="ml-auto text-[11px] text-muted-foreground">
              {stats.marked === 0 ? 'Nothing marked connected on this device' : `${stats.marked} of ${INTEGRATIONS.length} marked connected`}
            </p>
          </Toolbar>

          <Panel
            title="Integration ledger"
            subtitle="One row per card the Integrations tab offers, read from the same record on this device."
            className="min-h-0 flex-1"
          >
            {connections === null ? (
              <EmptyState
                icon={KeyRound}
                title="Reading this device"
                description="Connection records live in localStorage, which only exists in the browser. The ledger fills in as soon as this tab has read it."
              />
            ) : (
              <Table columns={columns} caption="Integration records stored on this device — status and field names only, never values" ariaLabel="Integration ledger">
                {rows.map((d) => {
                  const rec = connections[d.id];
                  const fields = fieldStates(d, rec?.config);
                  const filledCount = fields.filter((f) => f.filled).length;
                  const live = HARDWARE_LIVE.has(d.id);
                  return (
                    <tr key={d.id} className={TABLE_ROW}>
                      <td className={TABLE_CELL}>
                        <div className="flex items-center gap-2">
                          <d.icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-foreground">{d.name}</p>
                            <p className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">{CATEGORY_LABEL[d.category]}</p>
                          </div>
                        </div>
                      </td>
                      <td className={TABLE_CELL}>
                        {rec ? (
                          <StatusChip tone="idle" label="On device" icon={PlugZap} />
                        ) : (
                          <span className="text-[11px] text-muted-foreground">never configured</span>
                        )}
                      </td>
                      <td className={TABLE_CELL}>
                        {live ? (
                          <span title="The app's behaviour is driven by its real stores, not by a record here">
                            <StatusChip tone="good" label="Real store" icon={PlugZap} />
                          </span>
                        ) : !rec ? (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        ) : rec.connected ? (
                          <StatusChip tone="warn" label="Switch on" icon={CheckCircle2} />
                        ) : (
                          <StatusChip tone="idle" label="Switch off" icon={Unplug} />
                        )}
                      </td>
                      <td className={TABLE_CELL}>
                        {!rec ? (
                          <span className="text-[11px] text-muted-foreground">
                            {d.fields.length === 0 ? 'no fields on this card' : 'nothing typed yet'}
                          </span>
                        ) : d.fields.length === 0 ? (
                          <span className="text-[11px] text-muted-foreground">
                            configured where it lives — {d.linkTo ? d.linkTo.label : 'another screen'}
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1">
                            {fields.map((f) => (
                              <span
                                key={f.label}
                                title={f.secret ? (f.filled ? 'A value is stored for this field — not shown on screen' : 'Left blank') : undefined}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset',
                                  f.filled
                                    ? f.secret
                                      ? 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900'
                                      : 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-900'
                                    : 'bg-muted text-muted-foreground ring-border',
                                )}
                              >
                                {f.label}
                                {f.secret && f.filled && <KeyRound className="h-2.5 w-2.5" aria-hidden="true" />}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className={TABLE_CELL}>
                        {live ? (
                          <span className="text-[11px] leading-relaxed text-muted-foreground">
                            {d.id === 'escpos' ? 'routes and pays tickets' : 'splits the kitchen board'}
                          </span>
                        ) : (
                          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" /> config only — not wired
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Panel>
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          <Panel
            title="What “connected” means here"
            subtitle="Read this before trusting a green chip on the Integrations tab."
          >
            <div className="flex flex-col gap-3 p-4 text-[11.5px] leading-relaxed text-muted-foreground">
              <p>
                Flipping a card to <strong className="text-foreground">Connected</strong> writes a local record; it opens
                no connection. Only the two hardware entries drive behaviour today — the printer routes pay tokens per
                station from Settings&apos; own store, and kitchen stations split the display. The other {INTEGRATIONS.length - HARDWARE_LIVE.size}{' '}
                cards wait for a real integration to be built.
              </p>
              <p>
                The Backup manifest lists this record as{' '}
                <strong className="text-foreground">“may hold API keys”</strong> and sensitive, so an excluded-key
                snapshot can leave these credentials out on purpose.
              </p>
            </div>
          </Panel>

          <Panel title="Secret hygiene" subtitle="What this device stores for the fields marked sensitive on the cards.">
            <div className="flex flex-col gap-3 p-4 text-[11.5px] leading-relaxed text-muted-foreground">
              <p>
                {connections === null
                  ? 'Waiting for the first read of local storage.'
                  : `${stats.secretFields} secret field${stats.secretFields === 1 ? '' : 's'} hold${stats.secretFields === 1 ? 's' : ''} a value on this device right now. Their names appear in the ledger; their contents never do.`}
              </p>
              <p>
                localStorage is plaintext: anyone with this machine, or a backup that includes this key, can read those
                values. Keep production keys out of this browser unless the integration becomes real — then they belong
                server-side, where a screen can show only that a credential exists.
              </p>
              <p>
                Nothing has been submitted anywhere on the strength of these settings: no payment has travelled through
                a gateway here, no webhook has fired, and no e-invoice has reached FBR (lib/einvoice-store.ts says the
                same of its register).
              </p>
            </div>
          </Panel>

          <Panel title="Where this data comes from" subtitle="One record, two views — no third copy.">
            <ul className="flex flex-col gap-2 p-2 text-[11px]">
              <li className="rounded-lg border border-border bg-background/60 p-3 text-muted-foreground">
                <span className="font-mono text-foreground">{STORAGE_KEY}</span> — written raw by the Integrations
                tab whenever a card is connected, disconnected, or saved; this screen only reads it.
              </li>
              <li className="rounded-lg border border-border bg-background/60 p-3 text-muted-foreground">
                Printer stations and kitchen stations come from their live stores (<span className="font-mono">BusinessSettings.printers</span>{' '}
                and the KDS settings key), not from this record — which is why those two cards can honestly say “live”.
              </li>
            </ul>
          </Panel>

          <p className="px-1 pb-1 text-[10.5px] leading-relaxed text-muted-foreground">
            A per-device view by design: connections live in this browser only, so another till or laptop will show a
            different ledger. There is no central state for it to disagree with.
          </p>
        </Scroll>
      </div>
    </div>
  );
}
