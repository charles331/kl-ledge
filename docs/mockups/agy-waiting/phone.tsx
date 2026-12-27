// The phone's and `ledge tui`'s figures. The phone's are the mobile app's real header, cards, notices, buttons and copy; the
// TUI's are its lines as packages/ledge/src/tui draws them, in its palette.
import type { JSX, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { copy } from '../../../apps/mobile/src/copy';
import { Badge } from '../../../apps/mobile/src/ui/Badge';
import { TabBar } from '../../../apps/mobile/src/shell/Shell';
import { buttonClass } from '../../../apps/mobile/src/ui/Button';
import { BackHeader } from '../../../apps/mobile/src/ui/Header';
import { MobileBot } from '../../../apps/mobile/src/ui/MobileBot';
import { Notice } from '../../../apps/mobile/src/ui/Notice';
import { Icon } from '../../../apps/mobile/src/ui/icons';
import { Card, Line } from '../../../apps/mobile/src/ui/kit/Box';
import { Dot, RuntimeTag } from '../../../apps/mobile/src/ui/kit/marks';
import { kitButtonClass, RequestCode } from '../../../apps/mobile/src/ui/kit/Controls';
import './phone.css';
import { CUT, HIDDEN, MCP_SAYS, W as WORDS, question } from './words';
const mk = (window as any).__mk as { lang: 'fr' | 'en'; view: 'phone' | 'tui' | 'petit'; more: boolean };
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
function Request({ who, kind, access, unsaid = false }: { who: keyof typeof WHO; kind: Kind; access: 'type' | 'read' | 'none'; unsaid?: boolean }) {
  const s = WHO[who], q = kind === 'question', k = q ? 'question' : 'permission';
  return <>
    <BackHeader title={copy.detail.heading[k]} fallback={{ name: 'sessions' }} label={copy.detail.back} link={{ fresh: true, pc: 'PC' } as any} />
    <main className="min-h-0 flex-1 overflow-y-auto pb-[22px]">
      <div className="mt-4 flex items-start gap-3 rounded-card border border-line bg-surface p-3.5"><MobileBot tool="agy" seed={who} state={q ? 'waiting_input' : 'waiting_permission'} />
        <div className="min-w-0 flex-1"><strong className="block text-body">{s.task}</strong><p className="mt-0.5 text-meta text-muted">{s.name} · {copy.tools.agy}</p><p className="mt-0.5 text-meta text-muted">boutique · <code className="font-mono text-[.9em]">{s.branch}</code></p></div></div>
      <div className="mt-[22px] mb-3"><Badge kind={k} /><h1 className="mt-2.5 text-display leading-[1.25] font-semibold tracking-[-1px]">{q ? (unsaid ? w.questionTitle(s.name) : question(lang)) : kind === 'cut' ? copy.detail.commandTitle : w.permissionTitle(s.name)}</h1></div>
      <p className="text-body">{q ? (unsaid ? w.unsaid : w.question) : kind === 'cut' ? w.cut(HIDDEN) : w.permission}</p>
      {kind === 'unread' && !unsaid && <Code says>{MCP_SAYS}</Code>}
      {kind === 'cut' && <Code>{CUT.join('\n')}{'\n'}<Gap /></Code>}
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
/** One notification before and after: the second takes the first one's place (same tag). */
const PushEnd = () => <><p className="mt-6 text-meta text-muted">{fr ? 'Pendant l’attente' : 'While it waits'}</p><div className="mk-push"><b>Ledge</b><span>Nova · {w.push}</span></div>
  <p className="mt-6 text-meta text-muted">{fr ? 'À la fin, à la même place' : 'When it ends, in the same place'}</p><div className="mk-push"><b>{w.pushEnded('Nova')}</b></div></>;
/** The app's closing screen (Result.tsx) as it is. An unread request has its own title and body, the header « Demande »
 *  and no check: Ledge does not know whether it was answered. */
function Gone({ who, unread, headline }: { who: keyof typeof WHO; unread: boolean; headline: string }) {
  const s = WHO[who];
  return <><BackHeader title={unread ? copy.gone.header : copy.result.header} fallback={{ name: 'sessions' }} label={copy.detail.back} link={{ fresh: true, pc: 'PC' } as any} />
    <main className="min-h-0 flex-1 overflow-y-auto pb-[22px]"><div className="flex flex-col items-start gap-4 pt-7">
      {!unread && <div className="grid size-14 place-items-center rounded-full border border-ok/20 bg-ok/10 text-ok"><Icon name="check" className="size-[26px]" /></div>}
      <span className="flex items-center gap-2 text-meta font-medium tracking-[0.4px] text-muted"><MobileBot tool="agy" seed={who} state="idle" /><span className="[overflow-wrap:anywhere]">{s.name} · {s.task}</span></span>
      <h1 className="text-display leading-[1.25] font-semibold tracking-[-1px] [overflow-wrap:anywhere]">{unread ? w.ended : copy.gone.titleElsewhere}</h1>
      <p className="text-body text-muted">{unread ? w.endedBody : copy.gone.body}</p>
      <div className="w-full"><Notice title={headline}><p className="text-muted [overflow-wrap:anywhere]">boutique · <code className="font-mono text-[.9em]">{s.branch}</code></p></Notice></div>
      <a href="#" className={buttonClass({ variant: 'primary', block: true })}>{copy.result.back}</a><a href="#" className={buttonClass({ block: true })}>{copy.result.thread(s.name)}</a>
    </div></main></>;
}
const T = fr ? ['Notifications, puis la liste d’aujourd’hui', 'La carte, en bas du fil de chaque session', 'Accord non lu, frappe permise depuis le téléphone', 'Question non lue, terminal en lecture seule', 'Commande incomplète', 'Le terminal ouvert, écran d’aujourd’hui', 'Demande non lue ouverte, qui se termine', 'La notification d’une demande non lue, à la fin', 'Les autres demandes : texte d’aujourd’hui']
  : ['Notifications, then today’s list', 'The card, at the foot of each session’s thread', 'Unread approval, typing allowed from the phone', 'Unread question, read-only terminal', 'Incomplete command', 'The terminal open, today’s screen', 'Unread request open when it ends', 'An unread request’s notification when it ends', 'Every other request: today’s text'];
/* ── Where the app shows a request, and the states agy may leave bare ── */
/** The list as it is today: a row says the state and opens the thread. Nothing changes in it. */
function RealList() {
  const L2 = copy.sessions.line;
  const row = (who: keyof typeof WHO, q: boolean) => <Line key={who} href="#" lead={<><Dot state={q ? 'ask' : 'perm'} /><RuntimeTag tool="agy" /></>} title={<b className="font-semibold">{WHO[who].name}</b>}
    sub={q ? <span className="text-attention">{copy.cards.pill.question}</span> : L2.permission} {...(q ? {} : { subTone: 'perm' as const })} meta={WHO[who].branch} />;
  return <><div className="mk-push"><b>Ledge</b><span>Nova · {w.push}</span></div><div className="mk-push"><b>Ledge</b><span>Iris · {w.pushQuestion}</span></div><div className="mt-6 rounded-lg border border-line bg-surface">{row('nova', false)}{row('iris', true)}{row('hugo', false)}</div></>;
}
/** The thread's card (SessionCard, `inThread`) when only the terminal answers: its head and its code block, then one button. */
function ThreadCard({ who, kind, unsaid = false, n = HIDDEN }: { who: keyof typeof WHO; kind: Kind; unsaid?: boolean; n?: number }) {
  const q = kind === 'question', name = WHO[who].name;
  return <Card tone={q ? 'ask' : 'perm'}>
    <a href="#" className="-m-1 flex min-w-0 items-center gap-[7px] rounded-md p-1"><Dot state={q ? 'ask' : 'perm'} /><b className="min-w-0 truncate font-semibold">{q ? copy.cards.pill.question : kind === 'cut' ? copy.cards.line.permission : w.permissionTitle(name)}</b><span className="flex-1" /><span className="font-mono text-small whitespace-nowrap text-muted">1 min</span></a>
    {kind === 'cut' && <a href="#" className="flex flex-col items-start gap-1.5"><span className="block w-full"><RequestCode>{CUT.join('\n')}</RequestCode></span><span className="font-mono text-small">{<span className="mk-gap">{A.hidden(n)}</span>}</span></a>}
    {!unsaid && kind === 'unread' && <a href="#" className="block"><RequestCode>{MCP_SAYS}</RequestCode></a>}
    {!unsaid && q && <a href="#" className="block text-body">{question(lang)}</a>}
    <p className="text-small text-muted">{kind === 'cut' ? w.cut(n) : q ? (unsaid ? w.unsaid : w.question) : w.permission}</p>
    <a href="#" className={kitButtonClass({ size: 'sm', className: 'self-start' })}><Icon name="terminal" className="size-4" />{A.openTerminal}</a>
  </Card>;
}
const Cards = ({ children }: { children: ReactNode }) => <main className="flex flex-1 flex-col gap-4 overflow-y-auto pt-4">{children}</main>;
const phones = <>
  <Phone id="liste" title={T[0]!}><RealList /></Phone>
  <Phone id="fil" title={T[1]!}><Cards><ThreadCard who="nova" kind="unread" /><ThreadCard who="iris" kind="question" /><ThreadCard who="hugo" kind="cut" /></Cards></Phone>
  <Phone id="accord" title={T[2]!}><Request who="nova" kind="unread" access="type" /></Phone>
  <Phone id="question" title={T[3]!}><Request who="iris" kind="question" access="read" /></Phone><Phone id="commande" title={T[4]!}><Request who="hugo" kind="cut" access="type" /></Phone>
  <Phone id="terminal" title={T[5]!}><Terminal /></Phone><Phone id="notif-fin" title={T[7]!}><PushEnd /></Phone><Phone id="terminee" title={T[6]!}><Gone who="nova" unread headline={MCP_SAYS} /></Phone><Phone id="repondu" title={T[8]!}><Gone who="hugo" unread={false} headline={CUT[0]!} /></Phone></>;
const TP = fr ? ['Sans texte d’agy, ou une seule ligne cachée', 'Question sans texte, demande ouverte'] : ['No text from agy, or one hidden line', 'Question with no text, request open'];
const phonesMore = <>
  <Phone id="fil-sans-texte" title={TP[0]!}><Cards><ThreadCard who="nova" kind="unread" unsaid /><ThreadCard who="iris" kind="question" unsaid /><ThreadCard who="hugo" kind="cut" n={1} /></Cards></Phone>
  <Phone id="question-sans-texte" title={TP[1]!}><Request who="iris" kind="question" access="type" unsaid /></Phone></>;

/* ── A small phone, 390 × 664, the tab bar included: the actions pinned ── */
/** The warning comes before the command or agy's text, so that the session, the warning and the actions stay in view however long that is. */
function Small({ id, title, who, kind, code, says = MCP_SAYS, access = 'type' }: { id: string; title: string; who: keyof typeof WHO; kind: Kind; code?: string[]; says?: string; access?: 'type' | 'read' }) {
  const s = WHO[who], q = kind === 'question', k = q ? 'question' : 'permission';
  const why = <p data-why className="text-body">{q ? w.question : kind === 'cut' ? w.cut(HIDDEN) : w.permission}</p>;
  const what = kind === 'cut' ? <Code>{(code ?? CUT).join('\n')}{'\n'}<Gap /></Code> : q ? null : <Code says>{says}</Code>;
  return <figure className="mk-fig" id={`petit-${id}`}><figcaption>{title}</figcaption><div className="mk-phone"><div className="mk-screen mk-small"><div className="app flex flex-col">
    <BackHeader title={copy.detail.heading[k]} fallback={{ name: 'sessions' }} label={copy.detail.back} link={{ fresh: true, pc: 'PC' } as any} />
    <div className="flex min-h-0 flex-1 flex-col">
      <main className="min-h-0 flex-1 overflow-y-auto pb-[22px]">
        <div data-who className="mt-4 flex items-start gap-3 rounded-card border border-line bg-surface p-3.5"><MobileBot tool="agy" seed={who} state={q ? 'waiting_input' : 'waiting_permission'} />
          <div className="min-w-0 flex-1"><strong className="block text-body">{s.task}</strong><p className="mt-0.5 text-meta text-muted">{s.name} · {copy.tools.agy}</p><p className="mt-0.5 text-meta text-muted">boutique · <code className="font-mono text-[.9em]">{s.branch}</code></p></div></div>
        <div className="mt-[22px] mb-3"><Badge kind={k} /><h1 className="mt-2.5 text-display leading-[1.25] font-semibold tracking-[-1px]">{q ? question(lang) : kind === 'cut' ? copy.detail.commandTitle : w.permissionTitle(s.name)}</h1></div>
        {why}{what}
      </main>
      <footer className="flex flex-none flex-col gap-2.5 border-t border-line bg-bg pt-3 pb-4">
        <a href="#" data-open className={buttonClass({ variant: 'primary', block: true })}><Icon name="terminal" />{A.openTerminal}</a>
        {kind === 'cut' ? <button type="button" className={buttonClass({ block: true })}>{A.deny}</button> : <button type="button" className={buttonClass({ variant: 'ghost', block: true })}>{A.desktop.hide}</button>}
        <p className="text-center text-small text-muted">{access === 'type' ? w.canType : w.canRead}</p>
      </footer>
    </div>
    <TabBar route={{ name: 'request' } as any} active="sessions" badges={{ sessions: { text: '3', tone: 'red' } }} />
  </div></div></div></figure>;
}
const LONG = ['date +%Y', ...Array.from({ length: 11 }, (_, i) => `echo ligne ${i + 1}`)];
const TS = fr ? ['Commande incomplète', 'La même, commande plus longue', 'Accord non lu', 'Le même, texte d’agy plus long', 'Question, terminal en lecture seule'] : ['Incomplete command', 'The same, a longer command', 'Unread approval', 'The same, a longer text from agy', 'Question, read-only terminal'];
const smalls = <><Small id="commande" title={TS[0]!} who="hugo" kind="cut" /><Small id="longue" title={TS[1]!} who="hugo" kind="cut" code={LONG} /><Small id="accord" title={TS[2]!} who="nova" kind="unread" /><Small id="accord-long" title={TS[3]!} who="nova" kind="unread" says={`${MCP_SAYS}_for_the_whole_site_and_all_pages`} /><Small id="question" title={TS[4]!} who="iris" kind="question" access="read" /></>;

/* ── ledge tui ── */
type Seg = [string, string?]; /** What the seven keys and « ? aide » take in French; in a narrower terminal `fitKeys` drops the last keys and keeps « ? aide », as today. */
const COLS = 120; const len = (s: Seg[]) => s.reduce((n, [t]) => n + [...t].length, 0);
const rows = (r: Seg[][]) => r.map((l, i) => <span key={i}>{l.map(([t, c], k) => <span key={k} className={c}>{t}</span>)}{'\n'}</span>);
const box = (title: string, lines: Seg[][], c = 'line'): Seg[][] => { const h = ` ${title.toUpperCase()} `; return [[['╭─', c], [h, c === 'line' ? 'dim' : c], ['─'.repeat(COLS - 3 - h.length) + '╮', c]], ...lines.map(l => [['│ ', c], ...l, [' '.repeat(Math.max(0, COLS - 4 - len(l)))], [' │', c]] as Seg[]), [['╰' + '─'.repeat(COLS - 2) + '╯', c]]]; };
const btn = (l: string, k: string, p = false): Seg[] => [[` ${l} `, p ? 'btnp' : 'btn'], [`${k} `, p ? 'btnp dim' : 'btn dim'], ['  ']];
const u = A.tui, head = fr ? { a: 'Votre accord', q: 'Question', s: 'depuis 1 min', wants: 'veut exécuter', back: 'retour', write: 'écrire', term: 'terminal', att: 'attacher (tmux)', scroll: 'défiler', space: 'espace', unfold: 'déplier', diffs: 'diffs', stop: 'interrompre', help: 'aide' } : { a: 'Needs you', q: 'Question', s: 'for 1 min', wants: 'wants to run', back: 'back', write: 'write', term: 'terminal', att: 'attach (tmux)', scroll: 'scroll', space: 'space', unfold: 'unfold', diffs: 'diffs', stop: 'interrupt', help: 'help' };
function Tui({ id, title, name, lines, buttons, q, note, toast }: { id: string; title: string; name: string; lines: Seg[][]; buttons: Seg[]; q?: boolean; note: string; toast?: string }): JSX.Element {
  return <figure className="mk-fig tui" id={`tui-${id}`}><figcaption>{title}</figcaption><pre>{rows(box(`${q ? head.q : head.a} · ${head.s}`, [...lines, [[note]], [['']], buttons], q ? 'yellow' : 'red'))}{toast && <span className="dim"> {toast}{'\n'}</span>}<span className="tb"> {[['esc', head.back], ['t', head.term], ['a', head.att], ['j k', head.scroll], [head.space, head.unfold], ['d', head.diffs], ['i', head.stop], ['?', head.help]].map(([k, l]) => <span key={k}><span className="key"> {k} </span><span className="dim"> {l}  </span></span>)}</span></pre></figure>;
  void name;
}
const TT = fr ? ['Accord non lu ; après un appui sur y, la ligne du bas le rappelle', 'Question non lue', 'Commande incomplète'] : ['Unread approval; after pressing y, the bottom line says so', 'Unread question', 'Incomplete command'];
const tuis = <>
  <Tui id="accord" title={TT[0]!} name="Nova" lines={[[[u.waits('Nova')]], [[`${A.says} : `.replace(' :', fr ? ' :' : ':'), 'dim'], [MCP_SAYS, 'bold']]]} note={u.permission} buttons={[...btn(A.openTerminal, 'a', true), ...btn(u.hide, 'x')]} toast={u.toast('Nova')} />
  <Tui id="question" title={TT[1]!} q name="Iris" lines={[[[u.asks('Iris')]], [[question(lang), 'bold']]]} note={u.question} buttons={[...btn(A.openTerminal, 'a', true), ...btn(u.hide, 'x')]} />
  <Tui id="commande" title={TT[2]!} name="Hugo" lines={[[[`Hugo ${head.wants} `], ['(Bash)', 'dim'], [fr ? ' :' : ':']], ...CUT.map(c => [['  ' + c, 'bold']] as Seg[]), [['  ' + A.hidden(HIDDEN), 'yellow']]]} note={u.cut(HIDDEN)} buttons={[...btn(A.openTerminal, 'a', true), ...btn(A.deny, 'n')]} /></>;
const TM = fr ? ['agy n’a rien annoncé : accord', 'agy n’a rien annoncé : question', 'Une seule ligne cachée'] : ['agy said nothing: approval', 'agy said nothing: question', 'One hidden line'];
const tuisMore = <>
  <Tui id="accord-sans-texte" title={TM[0]!} name="Nova" lines={[[[u.waits('Nova')]]]} note={u.permission} buttons={[...btn(A.openTerminal, 'a', true), ...btn(u.hide, 'x')]} />
  <Tui id="question-sans-texte" title={TM[1]!} q name="Iris" lines={[[[u.asks('Iris')]]]} note={u.unsaid} buttons={[...btn(A.openTerminal, 'a', true), ...btn(u.hide, 'x')]} />
  <Tui id="une-ligne" title={TM[2]!} name="Hugo" lines={[[[`Hugo ${head.wants} `], ['(Bash)', 'dim'], [fr ? ' :' : ':']], ...CUT.map(c => [['  ' + c, 'bold']] as Seg[]), [['  ' + A.hidden(1), 'yellow']]]} note={u.cut(1)} buttons={[...btn(A.openTerminal, 'a', true), ...btn(A.deny, 'n')]} /></>;
createRoot(document.getElementById('root')!).render(<div className="mk-main">{mk.view === 'petit' ? smalls : mk.view === 'tui' ? (mk.more ? tuisMore : tuis) : mk.more ? phonesMore : phones}</div>);
