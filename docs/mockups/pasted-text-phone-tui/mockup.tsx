// Mockup: pasted text in the person's prompts on the phone and in `ledge tui` (docs/mockups/ledge-pasted-text.md).
// The phone screens are the mobile app's real header, field, buttons, reply view and copy; the pasted block in the person's
// bubble and its words (../pasted-text/words.ts) are what this mockup proposes. The TUI figures are its lines as it would
// draw them. The prompts are split by the rule of ../pasted-text/paste.ts, the same as Desktop's figures.
import { useState, type JSX, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { parseReply } from '@ledge/ui/reply/parse';
import { copy, lang as phoneLang } from '../../../apps/mobile/src/copy';
import { QUICK_REPLIES } from '../../../apps/mobile/src/model/thread';
import { DetailHeader } from '../../../apps/mobile/src/ui/kit/Controls';
import { MessageField } from '../../../apps/mobile/src/ui/MessageField';
import { ReplyView } from '../../../apps/mobile/src/ui/ReplyView';
import { chipClass, iconButtonClass } from '../../../apps/mobile/src/ui/Button';
import { Icon } from '../../../apps/mobile/src/ui/icons';
import { FOLD_SHOW, folds, oneLineOf, pastedParts, type Part } from '../pasted-text/paste';
import { SAMPLES, WORDS, type Lang } from '../pasted-text/words';

type Theme = 'dark' | 'light';
const q = new URLSearchParams(location.search);
const lang: Lang = phoneLang === 'en' ? 'en' : 'fr';
const theme: Theme = q.get('theme') === 'light' ? 'light' : 'dark';
const only = q.get('only');
const fr = lang === 'fr';
const N = WORDS[lang];
const S = SAMPLES[lang];

/** A prompt cut by the PC past 8,192 characters (`THREAD_TEXT_MAX`): its paste never closes. */
const CUT = S.long.replace(/\n<\/pasted_content[^\n]*$/, '').split('\n').slice(0, 22).join('\n');

/* ───────────── The phone ───────────── */

const Clip = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M9 4h6v3H9z" /><path d="M9 5.5H6.5v15h11v-15H15" />
  </svg>
);

function Pasted({ p, opened = false }: { p: Extract<Part, { kind: 'pasted' }>; opened?: boolean }): JSX.Element {
  const long = folds(p);
  const [open, setOpen] = useState(opened);
  return (
    <section className="pa-block" aria-label={!p.lines ? N.ariaEmpty : p.cut ? N.ariaCut : N.aria(p.lines)}>
      <span className={p.lines ? 'pa-label' : 'pa-label pa-empty'}><Clip />{!p.lines ? N.empty : p.cut ? N.labelCut : N.label(p.lines)}</span>
      {p.lines > 0 && <pre className={long && !open ? 'pa-text folded' : 'pa-text'}>{p.text}</pre>}
      {long && <button type="button" className="pa-more" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chevron" />{open ? N.fold : N.showAll}</button>}
    </section>
  );
}

/** The person's bubble (screens/Thread.tsx, `me`): with a paste, its parts in order; without, the text as today. */
function Me({ text, open = false, cut = false }: { text: string; open?: boolean; cut?: boolean }): JSX.Element {
  const parts = pastedParts(text);
  const pasted = parts.some(p => p.kind === 'pasted');
  return (
    <div className="flex flex-col items-end gap-1">
      <div className={`max-w-[94%] rounded-2xl rounded-br-[4px] bg-raised p-3.5 text-body [overflow-wrap:anywhere] ${pasted ? `pa-me ${parts.some(p => p.kind === 'pasted' && p.lines > 0) ? 'w-[94%]' : ''}` : 'whitespace-pre-wrap'}`}>
        {pasted ? parts.map((p, i) => p.kind === 'typed' ? <p key={i} className="pa-typed">{p.text}</p> : <Pasted key={i} p={p} opened={open} />) : text}
      </div>
      {cut && <div className="text-meta text-muted">{copy.thread.cut}</div>}
    </div>
  );
}
const Agent = ({ text }: { text: string }) => (
  <div className="flex flex-col items-start gap-1">
    <article aria-label={copy.thread.agentLabel} className="max-w-[94%] rounded-2xl rounded-bl-[4px] border border-line bg-surface p-3.5 text-body [overflow-wrap:anywhere]">
      <ReplyView doc={parseReply(text)} />
    </article>
  </div>
);
const Tools = ({ names, n }: { names: string[]; n: number }) => (
  <div className="rounded-lg border border-line font-mono text-small leading-4 text-muted">
    <div className="flex h-[34px] w-full items-center gap-1.5 px-2.5 text-left font-sans text-[12.5px]">
      <Icon name="chevron" className="size-3.5" />
      <span className="min-w-0 truncate">{copy.sessions.toolsNamed(n, names.join(', '))}</span>
    </div>
  </div>
);
const Time = ({ label }: { label: string }) => <div className="text-center font-mono text-meta text-muted">{label}</div>;
const noImages = { items: [], add() {}, remove() {}, ready: true, ids: () => [], error: null } as never;

function Phone({ name, sub, children }: { name: string; sub: string; children: ReactNode }): JSX.Element {
  const C = copy.thread.composer;
  return (
    <div className="mk-phone">
      <div className="mk-screen">
        <div className="mk-status"><span>12:14</span><span>● ● ●</span></div>
        <div className="app flex flex-col">
          <DetailHeader back={<span className={iconButtonClass({ className: '-ml-2' })}><Icon name="back" /></span>} tool="claude" name={name} dot="idle" sub={sub}
            more={<span className={iconButtonClass({ className: 'text-muted' })}><Icon name="more" /></span>} />
          <main className="flex min-h-0 flex-1 flex-col justify-end gap-3.5 overflow-hidden pt-5 pb-4">{children}</main>
          <footer className="flex-none border-t border-line bg-bg px-[18px] pt-2 pb-3">
            <div className="flex items-center gap-1.5 pb-2 text-meta text-ok"><i className="inline-block size-1.5 flex-none rounded-full bg-current" />{C.status.idle}</div>
            <div role="group" aria-label={C.quickLabel} className="flex gap-1.5 overflow-x-auto pb-2 [scrollbar-width:none]">
              {QUICK_REPLIES.map(x => <button key={x} type="button" className={`${chipClass()} whitespace-nowrap`}>{x}</button>)}
            </div>
            <MessageField id="draft" label={C.label(name)} sendLabel={C.send(name)} value="" onChange={() => {}} onSend={() => {}} canSend={false}
              oneLine images={noImages} placeholder={C.placeholder.idle(name)} />
          </footer>
        </div>
      </div>
    </div>
  );
}

type Shot = { id: string; title: string; caption: string; node: JSX.Element };
const phones: Shot[] = [
  { id: 'tel-court', title: fr ? '1 · Un court collage, entre deux phrases' : '1 · A short paste, between two sentences',
    caption: fr ? 'Les mots tapés restent du texte normal ; le collage est un bloc à part, en chasse fixe, sous « Collé · 3 lignes ».' : 'The typed words stay plain text; the paste is a block of its own, in mono, under “Pasted · 3 lines”.',
    node: <Phone name="Rex" sub="fix/relay-push"><Time label="09:56" /><Me text={S.short} /><Tools n={2} names={['Grep', 'Read']} /><Agent text={S.shortReply} /></Phone> },
  { id: 'tel-long', title: fr ? '2 · Un long collage, replié' : '2 · A long paste, folded',
    caption: fr ? 'Au-delà de 8 lignes ou de 800 caractères : ses 5 premières lignes, puis « Tout afficher ».' : 'Past 8 lines or 800 characters: its first 5 lines, then “Show all”.',
    node: <Phone name="Rex" sub="fix/relay-push"><Time label="10:06" /><Me text={S.long} /><Tools n={2} names={['Read', 'Grep']} /><Agent text={S.longReply} /></Phone> },
  { id: 'tel-deplie', title: fr ? '3 · Déplié' : '3 · Unfolded',
    caption: fr ? 'Tout le collage ; « Replier » revient aux 5 premières lignes.' : 'The whole paste; “Fold” goes back to the first 5 lines.',
    node: <Phone name="Rex" sub="fix/relay-push"><Me text={S.long} open /></Phone> },
  { id: 'tel-plusieurs', title: fr ? '4 · Plusieurs collages dans une consigne' : '4 · Several pastes in one instruction',
    caption: fr ? 'Chaque collage a son bloc, à sa place entre les mots tapés.' : 'Each paste has its block, in its place between the typed words.',
    node: <Phone name="Rex" sub="fix/relay-push"><Me text={S.several} /><Tools n={1} names={['Read']} /><Agent text={S.severalReply} /></Phone> },
  { id: 'tel-seul', title: fr ? '5 · Une consigne qui n’est qu’un collage' : '5 · An instruction that is only a paste',
    caption: fr ? 'La bulle ne tient que le bloc.' : 'The bubble holds the block alone.',
    node: <Phone name="Rex" sub="fix/relay-push"><Agent text={S.severalReply} /><Time label="10:26" /><Me text={S.only} /><Tools n={1} names={['Grep']} /><Agent text={S.onlyReply} /></Phone> },
  { id: 'tel-coupe', title: fr ? '6 · Un collage raccourci par le PC' : '6 · A paste shortened by the PC',
    caption: fr ? 'Le PC n’envoie au téléphone que les 8 192 premiers caractères : le bloc va jusqu’à la coupure, replié comme les autres, sous « Collé » sans nombre de lignes, et « Message raccourci » suit la bulle, comme aujourd’hui.' : 'The PC sends the phone only the first 8,192 characters: the block runs to the cut, folded like the others, under “Pasted” with no line count, and “Message shortened” follows the bubble, as today.',
    node: <Phone name="Rex" sub="fix/relay-push"><Time label="10:06" /><Me text={CUT} cut /></Phone> },
  { id: 'tel-vide', title: fr ? '10 · Une consigne qui n’est qu’un collage vide' : '10 · An instruction that is only an empty paste',
    caption: fr ? 'Rien que des lignes blanches : la bulle garde le libellé seul, « Collé · vide ». À côté de mots tapés, un collage vide disparaît.' : 'Only blank lines: the bubble keeps the label alone, “Pasted · empty”. Beside typed words, an empty paste disappears.',
    node: <Phone name="Mila" sub="main"><Time label="11:40" /><Me text={S.blank} /><Agent text={S.blankReply} /></Phone> }
];

/* ───────────── `ledge tui` ───────────── */

type Seg = [string, string?];
const W = 100;
const len = (segs: Seg[]) => segs.reduce((n, [t]) => n + [...t].length, 0);
const line = (left: Seg[], right: Seg[] = []): Seg[] => right.length ? [...left, [' '.repeat(Math.max(1, W - 1 - len(left) - len(right)))], ...right] : left;
const R = (rows: Seg[][], sel?: [number, number]) => rows.map((r, i) => (<span key={i}>
  <span className={sel && i >= sel[0] && i <= sel[1] ? 'sel' : undefined}>{r.map(([t, c = ''], k) => { const cls = c.split(' '); const bold = cls.includes('b'); const name = cls.filter(x => x !== 'b').join(' ') || undefined;
    return <span key={k} className={name}>{bold ? <b>{t}</b> : t}</span>; })}</span>{'\n'}</span>
));
/** A text's rows at `width`, broken between words. */
const wrap = (text: string, width: number): string[] => {
  const rows: string[] = [''];
  for (const w of text.split(' ')) { const last = rows.at(-1)!; if (last && last.length + 1 + w.length > width) rows.push(w); else rows[rows.length - 1] = last ? `${last} ${w}` : w; }
  return rows;
};
const prose = (text: string): Seg[][] => text.replaceAll('`', '').split('\n').flatMap(l => wrap(l, W - 4)).map(r => [['  ' + r]]);
const you = (clock: string): Seg[] => [[fr ? 'Vous' : 'You', 'coral b'], [`  ${clock}`, 'faint']];
const BAR: Seg = ['  │ ', 'coral'];
/** A paste in the TUI: « collé · N lignes » on its rule, then its lines as they are (no Markdown), a long line going on under
 *  ↪; past 8 lines, the first 5 and « … N lignes de plus · espace déplier » unless unfolded. */
const paste = (p: Extract<Part, { kind: 'pasted' }>, open = false): Seg[][] => {
  const all = p.text.split('\n');
  const shown = folds(p) && !open ? all.slice(0, FOLD_SHOW) : all;
  if (!p.lines) return [[BAR, [N.tagEmpty, 'faint']]];
  const rows: Seg[][] = [[BAR, [N.tag(p.lines), 'faint']]];
  for (const l of shown) {
    if (!l) { rows.push([['  │', 'coral']]); continue; }
    // Broken at the last space that fits, the spaces inside the line kept (a log's columns).
    const chunks: string[] = []; let rest = l;
    while (rest.length > W - 6) { const cut = rest.lastIndexOf(' ', W - 6); const at = cut > 0 ? cut : W - 6; chunks.push(rest.slice(0, at)); rest = rest.slice(at).replace(/^ /, ''); }
    chunks.push(rest);
    chunks.forEach((c, k) => rows.push([BAR, ...(k ? [['↪ ', 'faint'] as Seg] : []), [c, 'dim']]));
  }
  if (shown.length < all.length) rows.push([BAR, [`… ${N.more(all.length - shown.length)}`, 'faint']]);
  return rows;
};
const promptRows = (clock: string, text: string, open = false): Seg[][] =>
  [you(clock), ...pastedParts(text).flatMap(p => p.kind === 'typed' ? prose(p.text) : paste(p, open))];
const bar = (crumb: string): JSX.Element => <span className="tb"> {crumb}</span>;
const keys = (k: [string, string][]): JSX.Element => <span className="tb"> {k.map(([a, b], i) => <span key={i}><span className="key">{a}</span><span className="dim"> {b}  </span></span>)}</span>;
const READ_KEYS: [string, string][] = fr ? [['esc', 'retour'], ['r', 'écrire'], ['j k', 'défiler'], ['espace', 'déplier'], ['d', 'diffs'], ['t', 'terminal']] : [['esc', 'back'], ['r', 'write'], ['j k', 'scroll'], ['space', 'unfold'], ['d', 'diffs'], ['t', 'terminal']];
const CRUMB = 'ledge › ⎇ fix/relay-push › Rex · WSL';
const actions = (n: number): Seg[] => [['  ▸ ', 'faint'], [fr ? `${n} ${n === 1 ? 'action' : 'actions'}` : `${n} ${n === 1 ? 'action' : 'actions'}`, 'dim']];
/** A past exchange folded to one line (tui/model/thread.ts, `foldedLine`): the prompt with each paste as « [collé · N lignes] ». */
const folded = (clock: string, text: string, n: number, reply: string): Seg[] => {
  const said = [oneLineOf(text, N.tag), `${n} actions`, reply.replaceAll('`', '')].join(' · ');
  const head = `▸ ${clock}  `;
  const room = W - 1 - head.length;
  return [[head, 'faint'], [said.length > room ? `${said.slice(0, room - 1)}…` : said, 'faint']];
};

function TuiFil(): JSX.Element {
  const long = promptRows('10:06', S.long);
  const rows: Seg[][] = [
    folded('09:56', S.short, 2, S.shortReply), [['']],
    ...long, actions(2), ...prose(S.longReply), [['']],
    ...promptRows('10:16', S.several), actions(1), ...prose(S.severalReply)
  ];
  return <pre>{bar(CRUMB)}{'\n'}{'\n'}{R(rows, [2, 1 + long.length])}{'\n'}{keys(READ_KEYS)}</pre>;
}

function TuiCourt(): JSX.Element {
  const rows: Seg[][] = [
    ...promptRows('09:56', S.short), actions(2), ...prose(S.shortReply), [['']],
    ...promptRows('10:26', S.only), actions(1), ...prose(S.onlyReply)
  ];
  return <pre>{bar(CRUMB)}{'\n'}{'\n'}{R(rows)}{'\n'}{keys(READ_KEYS)}</pre>;
}

function TuiDeplie(): JSX.Element {
  const long = promptRows('10:06', S.long, true);
  return <pre>{bar(CRUMB)}{'\n'}{'\n'}{R(long, [0, long.length - 1])}{'\n'}{keys(READ_KEYS)}</pre>;
}

const tuis: Shot[] = [
  { id: 'tui-court', title: fr ? '7 · ledge tui : un court collage, et une consigne qui n’est qu’un collage' : '7 · ledge tui: a short paste, and an instruction that is only a paste',
    caption: fr ? 'Le collage suit un filet « │ » à la couleur de « Vous », sous « collé · N lignes » ; ses lignes s’affichent telles quelles, sans mise en forme Markdown. Les mots tapés autour restent du texte normal.' : 'The paste runs along a “│” rule in the colour of “You”, under “pasted · N lines”; its lines show as they are, with no Markdown. The typed words around it stay plain text.',
    node: <TuiCourt /> },
  { id: 'tui-fil', title: fr ? '8 · ledge tui : un long collage replié, plusieurs collages, un échange replié' : '8 · ledge tui: a long paste folded, several pastes, a folded exchange',
    caption: fr ? 'Au-delà de 8 lignes : les 5 premières, puis « … 29 lignes de plus · espace déplier » ; espace le déplie quand la consigne est sélectionnée. Sur la ligne d’un échange replié, chaque collage devient « [collé · N lignes] ».' : 'Past 8 lines: the first 5, then “… 29 more lines · space unfolds”; space unfolds it when the instruction is selected. On a folded exchange’s line, each paste becomes “[pasted · N lines]”.',
    node: <TuiFil /> },
  { id: 'tui-deplie', title: fr ? '9 · ledge tui : le long collage déplié' : '9 · ledge tui: the long paste unfolded',
    caption: fr ? 'Toutes ses lignes ; une ligne trop longue continue sous « ↪ ». Espace le replie.' : 'All its lines; a line too long goes on under “↪”. Space folds it.',
    node: <TuiDeplie /> },
  { id: 'tui-vide', title: fr ? '11 · ledge tui : une consigne qui n’est qu’un collage vide' : '11 · ledge tui: an instruction that is only an empty paste',
    caption: fr ? '« Vous », puis le filet avec « collé · vide » seul.' : '“You”, then the rule with “pasted · empty” alone.',
    node: <pre>{bar('ledge › ⎇ main › Mila · WSL')}{'\n'}{'\n'}{R([...promptRows('11:40', S.blank), ...prose(S.blankReply)])}{'\n'}{keys(READ_KEYS)}</pre> }
];

/* ───────────── The page ───────────── */

function Page(): JSX.Element {
  const go = (k: string, v: string) => { const n = new URLSearchParams(location.search); n.set(k, v); location.search = n.toString(); };
  const all = [...phones.map(p => ({ ...p, kind: 'phone' })), ...tuis.map(t => ({ ...t, kind: 'tui' }))].filter(x => !only || x.id === only);
  return (
    <>
      {!only && (
        <div className="mk-bar">
          <b>{fr ? 'Ledge · texte collé : téléphone et ledge tui' : 'Ledge · pasted text: phone and ledge tui'}</b>
          <span className="mk-seg" role="radiogroup">{(['dark', 'light'] as const).map(t => <button key={t} type="button" role="radio" aria-checked={theme === t} onClick={() => go('theme', t)}>{t === 'dark' ? (fr ? 'Sombre' : 'Dark') : (fr ? 'Clair' : 'Light')}</button>)}</span>
          <span className="mk-seg" role="radiogroup">{(['fr', 'en'] as const).map(l => <button key={l} type="button" role="radio" aria-checked={lang === l} onClick={() => go('lang', l)}>{l.toUpperCase()}</button>)}</span>
          <span className="mk-fill" />
          <span className="text-meta text-muted">{fr ? 'À valider par Guillaume · fiche ledge-pasted-text.md' : 'For Guillaume’s approval · sheet ledge-pasted-text.md'}</span>
        </div>
      )}
      <div className="mk-main">
        {all.map(x => (
          <figure key={x.id} id={x.id} className={`mk-fig ${x.kind === 'tui' ? 'tui' : ''}`}>
            <figcaption><b>{x.title}</b><br />{x.caption}</figcaption>
            {x.node}
          </figure>
        ))}
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Page />);
