// The phone's and `ledge tui`'s figures. The phone's are the mobile app's real header, cards, notices, buttons and copy; the
// TUI's are its lines as packages/ledge/src/tui draws them, in its palette.
import type { JSX, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { copy } from '../../../apps/mobile/src/copy';
import { Badge } from '../../../apps/mobile/src/ui/Badge';
import { buttonClass } from '../../../apps/mobile/src/ui/Button';
import { BackHeader } from '../../../apps/mobile/src/ui/Header';
import { MobileBot } from '../../../apps/mobile/src/ui/MobileBot';
import { Notice } from '../../../apps/mobile/src/ui/Notice';
import { Icon } from '../../../apps/mobile/src/ui/icons';
import { RequestCard } from '../../../apps/mobile/src/ui/kit/Controls';
import { Pill } from '../../../apps/mobile/src/ui/kit/marks';
import { kitButtonClass } from '../../../apps/mobile/src/ui/kit/Controls';
import './phone.css';
import { CUT, HIDDEN, MCP_SAYS, W as WORDS, question } from './words';
const mk = (window as any).__mk as { lang: 'fr' | 'en'; view: 'phone' | 'tui' };
const lang = mk.lang, fr = lang === 'fr', A = WORDS[lang], w = A.phone, L = copy.terminal.live2;

function Phone({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <figure className="mk-fig" id={`tel-${id}`}><figcaption>{title}</figcaption><div className="mk-phone"><div className="mk-screen"><div className="mk-status"><span>12:14</span><span>● ● ●</span></div><div className="app flex flex-col">{children}</div></div></div></figure>;
}
const WHO = {
  nova: { name: 'Nova', task: fr ? 'Audit du référencement' : 'Search audit', branch: 'feat/seo' },
  iris: { name: 'Iris', task: fr ? 'Page de la carte' : 'Menu page', branch: 'feat/carte' },
  hugo: { name: 'Hugo', task: fr ? 'Script de fin d’année' : 'Year-end script', branch: 'chore/annee' }
};
const Code = ({ children, says }: { children: ReactNode; says?: boolean }) => <div className="my-3.5 rounded-control border border-line bg-well p-3.5">{says && <p className="mb-1 text-small text-muted">{A.says}</p>}<pre className="font-mono text-small leading-[1.8] break-words whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</pre></div>;
const Gap = () => <span className="mk-gap">{A.hidden(HIDDEN)}</span>;
type Kind = 'unread' | 'question' | 'cut';
function Request({ who, kind, access }: { who: keyof typeof WHO; kind: Kind; access: 'type' | 'read' | 'none' }) {
  const s = WHO[who], q = kind === 'question', k = q ? 'question' : 'permission';
  return <>
    <BackHeader title={copy.detail.heading[k]} fallback={{ name: 'sessions' }} label={copy.detail.back} link={{ fresh: true, pc: 'PC' } as any} />
    <main className="min-h-0 flex-1 overflow-y-auto pb-[22px]">
      <div className="mt-4 flex items-start gap-3 rounded-card border border-line bg-surface p-3.5"><MobileBot tool="agy" seed={who} state={q ? 'waiting_input' : 'waiting_permission'} />
        <div className="min-w-0 flex-1"><strong className="block text-body">{s.task}</strong><p className="mt-0.5 text-meta text-muted">{s.name} · {copy.tools.agy}</p><p className="mt-0.5 text-meta text-muted">boutique · <code className="font-mono text-[.9em]">{s.branch}</code></p></div></div>
      <div className="mt-[22px] mb-3"><Badge kind={k} /><h1 className="mt-2.5 text-display leading-[1.25] font-semibold tracking-[-1px]">{q ? question(lang) : kind === 'cut' ? copy.detail.commandTitle : w.permissionTitle(s.name)}</h1></div>
      {kind === 'unread' && <Code says>{MCP_SAYS}</Code>}
      {kind === 'cut' && <Code>{CUT.join('\n')}{'\n'}<Gap /></Code>}
      <p className="text-body">{q ? w.question : kind === 'cut' ? w.cut(HIDDEN) : w.permission}</p>
    </main>
    <footer className="flex flex-none flex-col gap-2.5 border-t border-line bg-bg pt-3 pb-4">
      {access !== 'none' && <a href="#" className={buttonClass({ variant: 'primary', block: true })}><Icon name="terminal" />{A.openTerminal}</a>}
      {kind === 'cut' && <button type="button" className={buttonClass({ block: true })}>{A.deny}</button>}
      {kind !== 'cut' && <button type="button" className={buttonClass({ variant: 'ghost', block: true })}>{A.desktop.hide}</button>}
      <p className="text-center text-small text-muted">{access === 'type' ? w.canType : access === 'read' ? w.canRead : w.noTerminal}</p>
    </footer>
  </>;
}
const TERM = ['MCP', '─'.repeat(44), '', 'google-search-console/get_capabilities', '', 'Allow calling this tool?', '> 1. Yes, allow tool call', '  2. Yes, and always allow tool', '  3. Yes, and always allow tool (Persist…)', '  4. No, deny tool call', '', '  ↑/↓ Navigate · tab Amend', 'esc to cancel'];
function Terminal() {
  return <>
    <BackHeader title="Nova" fallback={{ name: 'sessions' }} label={copy.detail.back} link={{ fresh: true, pc: 'PC' } as any} />
    <main className="flex min-h-0 flex-1 flex-col pt-2"><div className="flex h-9 flex-none items-center gap-2 rounded-t-card border border-b-0 border-line bg-term-bg px-3 text-[12px] text-term-fg"><span className="font-mono">boutique</span><span className="rounded-[6px] px-2 py-0.5 font-medium text-ok">{L.status.live}</span><span className="flex-1" /><span className="font-mono">120 × 40</span></div>
      <pre className="min-h-0 flex-1 overflow-hidden rounded-b-card border border-t-0 border-line bg-term-bg p-2 font-mono text-[11px] leading-[16px] text-term-fg">{TERM.join('\n')}</pre></main>
    <footer className="flex flex-none items-center gap-3 pt-2.5 pb-4"><span className="min-w-0 flex-1 text-small text-muted">{L.alsoInThread}</span><button type="button" className={buttonClass({ size: 'sm', className: 'flex-none' })}><Icon name="keyboard" />{L.hold}</button></footer>
  </>;
}
function List() {
  const card = (who: keyof typeof WHO, q: boolean) => <RequestCard tone={q ? 'ask' : 'perm'} tool="agy" name={WHO[who].name} where={`boutique · ${WHO[who].branch}`} age="1 min" pill={<Pill tone={q ? 'ask' : 'perm'}>{copy.cards.pill[q ? 'question' : 'permission']}</Pill>}
    actions={<a href="#" className={kitButtonClass({ size: 'sm', className: 'self-start' })}><Icon name="terminal" className="size-4" />{A.openTerminal}</a>}>
    <p className="text-body">{q ? question(lang) : w.permission}</p>{q && <p className="mt-1 text-small text-muted">{w.question}</p>}</RequestCard>;
  return <><div className="mk-push"><b>Ledge</b><span>Nova · {w.push}</span></div><div className="mk-push"><b>Ledge</b><span>Iris · {w.pushQuestion}</span></div><div className="mt-6 flex flex-col gap-3">{card('nova', false)}{card('iris', true)}</div></>;
}
const Gone = () => <><BackHeader title={copy.gone.header} fallback={{ name: 'sessions' }} label={copy.detail.back} link={{ fresh: true, pc: 'PC' } as any} /><main className="flex-1 pt-7"><Notice title={copy.gone.titleElsewhere}><p>{copy.gone.body}</p></Notice></main></>;
const T = fr ? ['Notification, puis la carte dans les sessions', 'Accord non lu, frappe permise depuis le téléphone', 'Question non lue, terminal en lecture seule', 'Commande incomplète', 'Le terminal ouvert, écran d’aujourd’hui', 'Une fois répondu, écran d’aujourd’hui']
  : ['Notification, then the card among the sessions', 'Unread approval, typing allowed from the phone', 'Unread question, read-only terminal', 'Incomplete command', 'The terminal open, today’s screen', 'Once answered, today’s screen'];
const phones = <>
  <Phone id="liste" title={T[0]!}><List /></Phone><Phone id="accord" title={T[1]!}><Request who="nova" kind="unread" access="type" /></Phone>
  <Phone id="question" title={T[2]!}><Request who="iris" kind="question" access="read" /></Phone><Phone id="commande" title={T[3]!}><Request who="hugo" kind="cut" access="type" /></Phone>
  <Phone id="terminal" title={T[4]!}><Terminal /></Phone><Phone id="repondu" title={T[5]!}><Gone /></Phone></>;

/* ── ledge tui ── */
type Seg = [string, string?]; const COLS = 100; const len = (s: Seg[]) => s.reduce((n, [t]) => n + [...t].length, 0);
const rows = (r: Seg[][]) => r.map((l, i) => <span key={i}>{l.map(([t, c], k) => <span key={k} className={c}>{t}</span>)}{'\n'}</span>);
const box = (title: string, lines: Seg[][], c = 'line'): Seg[][] => { const h = ` ${title.toUpperCase()} `; return [[['╭─', c], [h, c === 'line' ? 'dim' : c], ['─'.repeat(COLS - 3 - h.length) + '╮', c]], ...lines.map(l => [['│ ', c], ...l, [' '.repeat(Math.max(0, COLS - 4 - len(l)))], [' │', c]] as Seg[]), [['╰' + '─'.repeat(COLS - 2) + '╯', c]]]; };
const btn = (l: string, k: string, p = false): Seg[] => [[` ${l} `, p ? 'btnp' : 'btn'], [`${k} `, p ? 'btnp dim' : 'btn dim'], ['  ']];
const u = A.tui, head = fr ? { a: 'Votre accord', q: 'Question', s: 'depuis 1 min', wants: 'veut exécuter', back: 'retour', write: 'écrire', term: 'terminal', att: 'attacher (tmux)' } : { a: 'Needs you', q: 'Question', s: 'for 1 min', wants: 'wants to run', back: 'back', write: 'write', term: 'terminal', att: 'attach (tmux)' };
function Tui({ id, title, name, lines, buttons, q, note, toast }: { id: string; title: string; name: string; lines: Seg[][]; buttons: Seg[]; q?: boolean; note: string; toast?: string }): JSX.Element {
  return <figure className="mk-fig tui" id={`tui-${id}`}><figcaption>{title}</figcaption><pre>{rows(box(`${q ? head.q : head.a} · ${head.s}`, [...lines, [[note]], [['']], buttons], q ? 'yellow' : 'red'))}{toast && <span className="dim"> {toast}{'\n'}</span>}<span className="tb"> {[['esc', head.back], ['t', head.term], ['a', head.att]].map(([k, l]) => <span key={k}><span className="key">{k}</span><span className="dim"> {l}  </span></span>)}</span></pre></figure>;
  void name;
}
const TT = fr ? ['Accord non lu ; après un appui sur y, la ligne du bas le rappelle', 'Question non lue', 'Commande incomplète'] : ['Unread approval; after pressing y, the bottom line says so', 'Unread question', 'Incomplete command'];
const tuis = <>
  <Tui id="accord" title={TT[0]!} name="Nova" lines={[[[u.waits('Nova')]], [[`${A.says} : `.replace(' :', fr ? ' :' : ':'), 'dim'], [MCP_SAYS, 'bold']]]} note={u.permission} buttons={[...btn(A.openTerminal, 'a', true), ...btn(u.hide, 'x')]} toast={u.toast('Nova')} />
  <Tui id="question" title={TT[1]!} q name="Iris" lines={[[[u.asks('Iris')]], [[question(lang), 'bold']]]} note={u.question} buttons={[...btn(A.openTerminal, 'a', true), ...btn(u.hide, 'x')]} />
  <Tui id="commande" title={TT[2]!} name="Hugo" lines={[[[`Hugo ${head.wants} `], ['(Bash)', 'dim'], [fr ? ' :' : ':']], ...CUT.map(c => [['  ' + c, 'bold']] as Seg[]), [['  ' + A.hidden(HIDDEN), 'yellow']]]} note={u.cut(HIDDEN)} buttons={[...btn(A.openTerminal, 'a', true), ...btn(A.deny, 'n')]} /></>;
createRoot(document.getElementById('root')!).render(<div className="mk-main">{mk.view === 'tui' ? tuis : phones}</div>);
