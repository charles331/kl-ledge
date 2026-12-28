import { useId, type JSX } from 'react';
import type { PhoneHarnessUsage, UsageHarness, UsageWindow } from '@ledge/protocol';
import { GEMINI_WASHES, HARNESS_PROVIDER, PROVIDER_MARKS } from '@ledge/ui/logos/providers';
import { copy } from '../copy';
import { reached, resetIsDate, resetLabel, shownUsage, span, USAGE_SHOWN_MS, usageTone } from '../model/usage';

/** A harness's logo: its provider's own mark (Claude's spark in its orange, Gemini's in its colours; OpenAI's and Cursor's follow the text colour). */
export function HarnessLogo({ harness, size = 14 }: { harness: UsageHarness; size?: number }): JSX.Element {
  const grad = `agy-${useId().replace(/:/g, '')}`;
  const { d, fill, rule } = PROVIDER_MARKS[HARNESS_PROVIDER[harness]];
  if (harness === 'agy') {
    return (
      <svg className="harness-agy inline-block flex-none" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <defs>
          {GEMINI_WASHES.map((w, i) => (
            <linearGradient key={i} id={`${grad}-g${i}`} gradientUnits="userSpaceOnUse" x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2}>
              <stop stopColor={w.color} /><stop offset={w.end} stopColor={w.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        <path d={d} fill={fill} />
        {GEMINI_WASHES.map((_, i) => <path key={i} d={d} fill={`url(#${grad}-g${i})`} />)}
      </svg>
    );
  }
  return <svg className={`harness-${harness} inline-block flex-none`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={d} fill={fill} fillRule={rule} /></svg>;
}

/** A window's label: « 5 h », « Semaine », « Mois », a model, or a pool (« Cursor », « Autres », « Claude/GPT 5 h », « Claude/GPT sem. »). */
export function windowLabel(w: UsageWindow): string {
  const P = copy.limits;
  switch (w.kind) {
    case 'five_hour': return P.five;
    case 'seven_day': return P.week;
    case 'month': return P.month;
    case 'pool':
      if (w.pool === 'third_party_5h') return P.poolThird5;
      if (w.pool === 'third_party_week') return P.poolThirdWeek;
      return w.pool === 'other' ? P.poolOther : P.poolCursor;
    default: return P.model(w.model ?? '');
  }
}

/** Inside Antigravity CLI's grouped list, the third-party rows sit under their own sub-header and read « 5 h » / « Semaine ». */
function agyRowLabel(w: UsageWindow): string {
  const P = copy.limits;
  if (w.kind === 'pool') {
    if (w.pool === 'third_party_5h') return P.five;
    if (w.pool === 'third_party_week') return P.week;
  }
  return windowLabel(w);
}

const TONE_BG = { '': '', amber: 'bg-attention', red: 'bg-approval' } as const;
export const TONE_TEXT = { '': '', amber: 'text-attention', red: 'text-approval' } as const;

/** The gauge of a window: neutral under the PC's threshold, amber past it, red once reached. */
export function UsageGauge({ pct, alert }: { pct: number; alert: number | null }): JSX.Element {
  const tone = usageTone(pct, alert);
  return (
    <span className="block h-[5px] overflow-hidden rounded-[2px]" style={{ background: 'var(--u-track)' }}>
      <span className={`block h-full rounded-[2px] ${TONE_BG[tone]}`} style={{ width: `${Math.min(100, pct)}%`, ...(tone ? {} : { background: 'var(--u-gauge)' }) }} />
    </span>
  );
}

function Row({ label, w, now, alert, roomy = false }: { label: string; w: UsageWindow; now: number; alert: number | null; /** Réglages › Usage: the reset said whole (#40 D9). */ roomy?: boolean }) {
  const P = copy.limits;
  const tone = usageTone(w.pct, alert);
  const at = w.resetsAt ? resetLabel(w.resetsAt, now) : null;
  return (
    <div className={`grid ${roomy ? 'grid-cols-[58px_minmax(0,1fr)_auto]' : 'grid-cols-[58px_1fr_128px]'} items-center gap-2 py-[3px] text-small`}>
      <span>{label}</span>
      <UsageGauge pct={w.pct} alert={alert} />
      <span className={`${roomy ? 'whitespace-nowrap' : 'truncate'} font-mono text-[12px]`}>
        <b className={`font-medium ${TONE_TEXT[tone]}`}>{copy.percent(w.pct)}</b>
        {at && <small className="ml-1.5 text-[11px] text-muted">{reached(w) ? (w.resetsAt && resetIsDate(w.resetsAt, now) ? P.resumesOn(at) : P.resumes(at)) : `↺ ${at}`}</small>}
      </span>
    </div>
  );
}

/** A compact row's name (Q89): the harness's short name and its window, a model's week by the model's name; none for Cursor's pools. */
function compactLabel(harness: string, w: UsageWindow): string | null {
  const P = copy.limits;
  const name = P.harnessShort[harness] ?? harness;
  switch (w.kind) {
    case 'five_hour': return `${name} ${P.five}`;
    case 'seven_day': return `${name} ${P.weekShort}`;
    case 'month': return `${name} ${P.monthShort}`;
    case 'model': return `${P.model(w.model ?? name)} ${P.weekShort}`;
    default: return null;
  }
}

type CompactRow = { key: string; label: string } & ({ w: UsageWindow; dim: boolean } | { sentence: string; amber: boolean });


/** « LIMITES » in « Le point » (docs/mockups/ledge-harness-usage.html, phone 1): per harness its logo, then each window's
 *  percent and reset; reading, expired, old or unreachable say so. Nothing when the PC gives no limits. */
export function Limits({ usage: given, now, alert, fresh = true, heading = true }: { usage: readonly PhoneHarnessUsage[]; now: number; alert: number | null; fresh?: boolean;
  /** « LIMITES » over the rows, and its narrow value column; Réglages › Usage has its own title and the room (#40 D9). */ heading?: boolean }): JSX.Element | null {
  const P = copy.limits;
  const usage = shownUsage(given, now, fresh);
  if (!usage.length) return null;
  const freshRead = (i: number) => given[i]!.readAt !== null && now - Date.parse(given[i]!.readAt!) <= USAGE_SHOWN_MS;
  // « Non lue »: Cursor answered without the limit (status ok, no window); the values' age is judged on the given reading.
  const unread = (i: number) => given[i]!.harness === 'cursor' && given[i]!.status === 'ok' && given[i]!.windows.length === 0 && freshRead(i);
  // PAYG: Antigravity CLI answered ok with no fixed quota windows; the values' age is judged on the given reading.
  const agyNoQuota = (i: number) => given[i]!.harness === 'agy' && given[i]!.status === 'ok' && given[i]!.windows.length === 0 && freshRead(i);
  return (
    <div role="group" aria-label={P.limitsLabel} className="flex flex-col">
      {heading && <h3 className="mt-1 text-meta tracking-[.4px] text-muted">{P.limits}</h3>}
      {usage.map((h, i) => {
        const age = h.readAt ? span(now - Date.parse(h.readAt)) : null;
        const dim = h.status === 'stale' || h.status === 'unreachable';
        const agyGrouped = h.harness === 'agy' && h.windows.some(w => w.kind === 'pool');
        const gemini = agyGrouped ? h.windows.filter(w => w.kind !== 'pool') : [];
        const third = agyGrouped ? h.windows.filter(w => w.kind === 'pool') : [];
        return (
          <div key={h.harness} data-harness={h.harness} className="flex flex-col">
            <div className="mt-1.5 mb-0.5 flex items-baseline gap-1.5 text-small font-semibold"><HarnessLogo harness={h.harness} />{P.harness[h.harness] ?? h.harness}</div>
            {h.status === 'loading' && <p className="py-1 text-small text-muted">{P.loading}</p>}
            {h.status === 'expired' && <p className="py-1 text-small text-attention">{P.notOnPc(P.harness[h.harness] ?? h.harness)}</p>}
            {h.status === 'ok' && unread(i) && <p className="py-1 text-small text-muted">{P.unread}</p>}
            {h.status === 'ok' && agyNoQuota(i) && <p className="py-1 text-small text-muted">{P.agyNoQuota}</p>}
            {h.status !== 'loading' && h.status !== 'expired' && h.windows.length > 0 && (
              <div className={dim ? 'opacity-50' : undefined}>
                {agyGrouped ? (
                  <>
                    {gemini.length > 0 && (
                      <>
                        <div className="mt-1 mb-0.5 text-[10.5px] tracking-[.5px] text-muted uppercase">{P.grpGemini}</div>
                        {gemini.map(w => <Row key={`${w.kind}:${w.model ?? w.pool ?? ''}`} label={windowLabel(w)} w={w} now={now} alert={alert} roomy={!heading} />)}
                      </>
                    )}
                    <div className="mt-1 mb-0.5 text-[10.5px] tracking-[.5px] text-muted uppercase">{P.grpThird}</div>
                    {third.map(w => <Row key={`${w.kind}:${w.model ?? w.pool ?? ''}`} label={agyRowLabel(w)} w={w} now={now} alert={alert} roomy={!heading} />)}
                  </>
                ) : h.windows.map(w => <Row key={`${w.kind}:${w.model ?? w.pool ?? ''}`} label={windowLabel(w)} w={w} now={now} alert={alert} roomy={!heading} />)}
              </div>
            )}
            {h.status === 'stale' && age && <p className="py-1 text-small text-attention">{P.stale(age)}</p>}
            {h.status === 'unreachable' && <p className="py-1 text-small text-attention">{age ? P.unreach(age) : P.unreachNever}</p>}
          </div>
        );
      })}
    </div>
  );
}
