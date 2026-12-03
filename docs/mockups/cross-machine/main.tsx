// Spec #81 (sessions across machines) as a design mockup: the sender from another machine in Desktop's session thread and in
// `ledge tui` (and on the phone, only if Guillaume wants it), the tasks given to another machine in Desktop's Tasks view, and
// Settings › Machines (« Nom de cette machine », the identity-change choice). The real stylesheet, Settings cards, buttons and
// toast of Ledge Desktop; the thread and task rows are drawn with the real classes of MessageCard, NoticeLine and TasksPane.
// Nothing here is app code; the bar at the top is a mockup control, outside the window.
import { useEffect, useId, useState, type JSX, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@ledge/ui/ui/Button';
import { Kbd } from '@ledge/ui/ui/Kbd';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import '../../../apps/desktop/src/styles/app.css';
import '../../../apps/desktop/src/styles/atelier-skin.css';
import '../../../apps/desktop/src/styles/atelier-tree.css';
import '../../../apps/desktop/src/styles/thread-cowork.css';
import '../../../apps/desktop/src/styles/rtabs.css';
import { applyAccent } from '@ledge/ui/accent';
import { applySkin } from '@ledge/ui/skin';
import { LangProvider, useI18n } from '../../../apps/desktop/src/i18n/lang';
import { loadMessages, type Lang } from '../../../apps/desktop/src/i18n/messages';
import { Card, Row } from '../../../apps/desktop/src/settings/controls';
import { Toast } from '../../../apps/desktop/src/shell/Toast';
import { SHELL_ICONS } from '../../../apps/desktop/src/shell/icons';
import './cross-machine.css';

/* ── The new strings (everything else comes from the real catalogue, t.*). ── */

const NEW = {
  fr: {
    // The sender: the name, then its machine in parentheses, muted; the address to type as the tooltip.
    address: (a: string) => `Adresse : ${a}`,
    waiting: (m: string) => `En attente : ${m} n’est pas joignable`,
    waitingTip: (m: string) => `Gardé par Ledge, envoyé dès que ${m} répond. Jeté au bout de 7 jours.`,
    dropped: {
      expired: (to: string, m: string) => `Message à ${to} jeté : ${m} injoignable depuis 7 jours`,
      identity: (to: string, m: string) => `Message à ${to} jeté : la nouvelle identité de ${m} a été acceptée sans l’envoyer`,
      removed: (to: string, m: string) => `Message à ${to} jeté : ${m} a été retirée de vos machines`
    },
    taskExpired: (id: string, m: string) => `Tâche ${id} expirée sur ${m} avant que son résultat te parvienne`,
    taskChange: { taken: (id: string) => `${id} prise`, done: (id: string) => `${id} terminée` },
    // Tasks view: the giver's copy of a task given to another machine.
    noNews: (m: string, since: string) => `sans nouvelles de ${m} depuis ${since}`,
    lost: 'résultat probablement perdu',
    seenAt: (time: string) => `état vu à ${time}`,
    noNewsWell: (m: string, since: string) => `Sans nouvelles de ${m} depuis ${since}. La tâche avance peut-être là-bas : son état se met à jour quand ${m} répond.`,
    lostWell: (m: string, since: string) => `Sans nouvelles de ${m} depuis ${since}. ${m} ne garde une tâche close que 90 jours : son résultat est probablement perdu. Le prochain lien le dira.`,
    expiredLog: (m: string) => `expirée sur ${m} avant que son résultat te parvienne`,
    // Settings › Machines.
    nameCard: 'Cette machine',
    nameCardHint: 'Le nom que les autres machines donnent à celle-ci.',
    nameLabel: 'Nom de cette machine',
    nameHint: (example: string) => <>Les sessions des autres machines lui écrivent à <code>{example}</code>. Lettres sans accent, chiffres, point, tiret ou souligné ; 32 au plus.</>,
    nameEmpty: (host: string) => <>Vide : <code>{host}</code>, le nom d’hôte de la machine.</>,
    nameBad: (ch: string) => `« ${ch} » n’est pas permis : lettres sans accent, chiffres, point, tiret ou souligné, sans espace ni « : ».`,
    save: 'Enregistrer',
    nameSaved: (n: string) => `Nom enregistré : ${n}. Les autres machines le verront à leur prochain lien.`,
    identity: (m: string) => `${m} a changé d’identité. Ledge ne lui envoie plus rien tant que vous n’avez pas choisi.`,
    identityWhy: 'Cela arrive après une réinstallation de Ledge, un ~/.ledge effacé, ou un alias SSH qui pointe vers une autre machine. Si vous ne reconnaissez pas ce changement, ne choisissez rien.',
    before: 'Avant', now: 'Maintenant',
    pending: (n: number, m: string) => (n === 0 ? `Rien n’attend d’être envoyé à ${m}.` : n === 1 ? `1 élément attend d’être envoyé à ${m}.` : `${n} éléments attendent d’être envoyés à ${m}.`),
    acceptSend: (n: number) => (n === 1 ? 'Accepter et envoyer l’élément' : `Accepter et envoyer les ${n} éléments`),
    acceptDrop: (n: number) => (n === 1 ? 'Accepter et jeter l’élément' : `Accepter et jeter les ${n} éléments`),
    acceptOnly: 'Accepter la nouvelle identité',
    accepted: (m: string, n: number) => (n === 0 ? `Nouvelle identité de ${m} acceptée.` : `Nouvelle identité de ${m} acceptée : ${n} éléments envoyés.`),
    changed: 'Identité changée',
    // Phone, only if Guillaume wants it.
    phoneMessage: 'Message', phoneTask: 'Tâche',
    ifWanted: 'Non retenu · choix de Guillaume (2026-12-02) : le téléphone ne change pas'
  },
  en: {
    address: (a: string) => `Address: ${a}`,
    waiting: (m: string) => `Waiting: ${m} cannot be reached`,
    waitingTip: (m: string) => `Kept by Ledge, sent as soon as ${m} answers. Dropped after 7 days.`,
    dropped: {
      expired: (to: string, m: string) => `Message to ${to} dropped: ${m} unreachable for 7 days`,
      identity: (to: string, m: string) => `Message to ${to} dropped: ${m}’s new identity was accepted without sending it`,
      removed: (to: string, m: string) => `Message to ${to} dropped: ${m} was removed from your machines`
    },
    taskExpired: (id: string, m: string) => `Task ${id} expired on ${m} before its result reached you`,
    taskChange: { taken: (id: string) => `${id} taken`, done: (id: string) => `${id} done` },
    noNews: (m: string, since: string) => `no news from ${m} since ${since}`,
    lost: 'result probably lost',
    seenAt: (time: string) => `state seen at ${time}`,
    noNewsWell: (m: string, since: string) => `No news from ${m} since ${since}. The task may be moving there: its state updates when ${m} answers.`,
    lostWell: (m: string, since: string) => `No news from ${m} since ${since}. ${m} keeps a closed task for 90 days only: its result is probably lost. The next link will tell.`,
    expiredLog: (m: string) => `expired on ${m} before its result reached you`,
    nameCard: 'This machine',
    nameCardHint: 'The name other machines give this one.',
    nameLabel: 'Name of this machine',
    nameHint: (example: string) => <>Sessions on other machines write to it as <code>{example}</code>. Letters without accents, digits, dot, dash or underscore; 32 at most.</>,
    nameEmpty: (host: string) => <>Empty: <code>{host}</code>, the machine’s host name.</>,
    nameBad: (ch: string) => `“${ch}” is not allowed: letters without accents, digits, dot, dash or underscore, no space or “:”.`,
    save: 'Save',
    nameSaved: (n: string) => `Name saved: ${n}. Other machines will see it at their next link.`,
    identity: (m: string) => `${m} changed identity. Ledge sends it nothing until you choose.`,
    identityWhy: 'This happens after Ledge is reinstalled, ~/.ledge is wiped, or the SSH alias points to another machine. If you do not recognise this change, choose nothing.',
    before: 'Before', now: 'Now',
    pending: (n: number, m: string) => (n === 0 ? `Nothing is waiting to be sent to ${m}.` : n === 1 ? `1 item is waiting to be sent to ${m}.` : `${n} items are waiting to be sent to ${m}.`),
    acceptSend: (n: number) => (n === 1 ? 'Accept and send the item' : `Accept and send the ${n} items`),
    acceptDrop: (n: number) => (n === 1 ? 'Accept and drop the item' : `Accept and drop the ${n} items`),
    acceptOnly: 'Accept the new identity',
    accepted: (m: string, n: number) => (n === 0 ? `${m}’s new identity accepted.` : `${m}’s new identity accepted: ${n} items sent.`),
    changed: 'Identity changed',
    phoneMessage: 'Message', phoneTask: 'Task',
    ifWanted: 'Not chosen · Guillaume’s choice (2026-12-02): the phone does not change'
  }
};
type N = (typeof NEW)['fr'];

/* ── Scenarios ── */

type Scenario = 'threadVm' | 'threadPc' | 'tui' | 'phone' | 'tasks' | 'taskNoNews' | 'taskLost' | 'taskExpired' | 'tasksVm'
  | 'name' | 'nameEmpty' | 'nameBad' | 'nameSaved' | 'identity' | 'identityOne' | 'identityNone' | 'identityDone';
type Place = 'thread' | 'tui' | 'phone' | 'tasks' | 'machines';
const SCENARIOS: readonly { id: Scenario; label: string; place: Place }[] = [
  { id: 'threadVm', label: '1 · Fil de VM-test', place: 'thread' },
  { id: 'threadPc', label: '2 · Fil de Nova', place: 'thread' },
  { id: 'tui', label: '3 · TUI', place: 'tui' },
  { id: 'phone', label: '4 · Téléphone (non retenu)', place: 'phone' },
  { id: 'tasks', label: '5 · Tâches (PC)', place: 'tasks' },
  { id: 'taskNoNews', label: '6 · Sans nouvelles', place: 'tasks' },
  { id: 'taskLost', label: '7 · Probablement perdu', place: 'tasks' },
  { id: 'taskExpired', label: '8 · Expirée', place: 'tasks' },
  { id: 'tasksVm', label: '9 · Tâches (VM)', place: 'tasks' },
  { id: 'name', label: '10 · Nom', place: 'machines' },
  { id: 'nameEmpty', label: '11 · Nom vide', place: 'machines' },
  { id: 'nameBad', label: '12 · Nom refusé', place: 'machines' },
  { id: 'nameSaved', label: '13 · Nom enregistré', place: 'machines' },
  { id: 'identity', label: '14 · Identité changée', place: 'machines' },
  { id: 'identityOne', label: '15 · … 1 élément', place: 'machines' },
  { id: 'identityNone', label: '16 · … rien en attente', place: 'machines' },
  { id: 'identityDone', label: '17 · Acceptée', place: 'machines' }
];

/** A session's name with its machine, as every front shows a sender from another machine: « Nova (PC) », the machine muted,
 *  the address to type (`PC:Nova`) as the tooltip. */
function Who({ name, machine, n }: { name: string; machine: string | null; n: N }): JSX.Element {
  if (!machine) return <strong>{name}</strong>;
  return <strong className="xm-who" title={n.address(`${machine}:${name}`)}>{name}<span className="xm-machine"> ({machine})</span></strong>;
}

/* ── Desktop: a session's thread (Thread.tsx's rail rows, MessageCard's and NoticeLine's markup) ── */

function Received({ name, machine, text, time, link, n }: { name: string; machine: string | null; text: ReactNode; time: string; link: boolean; n: N }): JSX.Element {
  const { t } = useI18n();
  const tm = t.session.message;
  return (
    <li className="r message-row received">
      <span className="n node" aria-hidden="true"><Icon d={SHELL_ICONS.restore} size={12} /></span>
      <div className="message-card received" role="article">
        <span className="who message-route">{tm.from} <Who name={name} machine={machine} n={n} />
          {link && <> · <button type="button" className="lnk message-link">{tm.seeTheirs}</button></>}
        </span>
        <div className="message-body"><p>{text}</p></div>
      </div>
      <span className="tm">{time}</span>
    </li>
  );
}

function Sent({ name, machine, text, time, status, n }: { name: string; machine: string | null; text: ReactNode; time: string; status: 'delivered' | 'waiting'; n: N }): JSX.Element {
  const { t } = useI18n();
  const tm = t.session.message;
  const label = status === 'waiting' ? n.waiting(machine ?? '') : tm.delivered;
  return (
    <li className="r message-row sent">
      <span className="n node" aria-hidden="true"><Icon d={SHELL_ICONS.mail} size={12} /></span>
      <div className="message-card sent" role="article">
        <span className="who message-route">{tm.to} <Who name={name} machine={machine} n={n} /> · <span className={status === 'waiting' ? 'message-read xm-waiting' : 'message-read'} title={status === 'waiting' ? n.waitingTip(machine ?? '') : label}>
          <i aria-hidden="true">{status === 'waiting' ? '…' : '✓'}</i>{label}</span>
        </span>
        <div className="message-body"><p>{text}</p></div>
      </div>
      <span className="tm">{time}</span>
    </li>
  );
}

function Notice({ title, summary, time, warn, task, kicker }: { title: ReactNode; summary?: string; time: string; warn?: boolean; task?: boolean; kicker?: string }): JSX.Element {
  const { t } = useI18n();
  const tn = t.session.notice;
  return (
    <li className="r notice-row">
      <span className="n node" aria-hidden="true"><Icon d={SHELL_ICONS.mail} size={12} /></span>
      <div className={['notice-line', warn && 'warn', task && 'notice-task'].filter(Boolean).join(' ')} role="note">
        <div className="notice-head">
          <span className="notice-kicker"><Icon d={SHELL_ICONS.mail} size={12} />{kicker ?? (task ? tn.task : tn.kicker)}</span>
          <span className="notice-title">{title}</span>
          {task && <><span className="spacer" /><button type="button" className="message-link">{tn.seeTask}<Icon d={ICONS.chevronRight.d} size={12} /></button></>}
        </div>
        {summary && <blockquote className="notice-summary">{summary}</blockquote>}
      </div>
      <span className="tm">{time}</span>
    </li>
  );
}

function ThreadPage({ s, lang }: { s: Scenario; lang: Lang }): JSX.Element {
  const n = NEW[lang];
  const fr = lang === 'fr';
  const head = s === 'threadVm'
    ? { name: 'VM-test', where: fr ? 'sur VM · vu depuis Ledge Desktop du PC' : 'on VM · seen from the PC’s Ledge Desktop' }
    : { name: 'Nova', where: fr ? 'sur PC (cette machine)' : 'on PC (this machine)' };
  return (
    <div className="xm-session">
      <header className="xm-session-head"><strong>{head.name}</strong><span>{head.where}</span></header>
      <div className="messages session-thread">
        <div className="cw">
          <ol className="cw-col">
            <li className="turn cw-turn current">
              <ol className="turn-rows">
                {s === 'threadVm' ? <>
                  <Received name="Nova" machine="PC" link time="18:32" n={n}
                    text={fr ? 'Peux-tu relancer les migrations sur la base de test et me dire si la 0042 passe ?' : 'Can you rerun the migrations on the test database and tell me whether 0042 goes through?'} />
                  <Notice task time="18:33" title={<>{fr ? 'Tâche de ' : 'Task from '}<Who name="Nova" machine="PC" n={n} /></>}
                    summary={fr ? 't-41 · Vérifier les migrations de la base de test' : 't-41 · Check the test database migrations'} />
                  <Sent name="Nova" machine="PC" status="delivered" time="18:47" n={n}
                    text={fr ? 'La 0042 passe. La 0043 échoue sur un index en double : détail dans t-41.' : '0042 goes through. 0043 fails on a duplicate index: details in t-41.'} />
                  <Received name="Bob" machine="NAS" link={false} time="18:52" n={n}
                    text={fr ? 'Les sauvegardes de cette nuit sont faites, tu peux arrêter la base.' : 'Tonight’s backups are done, you can stop the database.'} />
                </> : <>
                  <Sent name="VM-test" machine="VM" status="delivered" time="18:32" n={n}
                    text={fr ? 'Peux-tu relancer les migrations sur la base de test et me dire si la 0042 passe ?' : 'Can you rerun the migrations on the test database and tell me whether 0042 goes through?'} />
                  <Notice task time="18:35" title={<>{fr ? 'Tâche de ' : 'Task from '}<Who name="VM-test" machine="VM" n={n} /></>} summary={n.taskChange.taken('t-41')} />
                  <Notice task time="18:47" title={<>{fr ? 'Tâche de ' : 'Task from '}<Who name="VM-test" machine="VM" n={n} /></>}
                    summary={`${n.taskChange.done('t-41')} : ${fr ? 'la 0043 échoue sur un index en double.' : '0043 fails on a duplicate index.'}`} />
                  <Received name="VM-test" machine="VM" link time="18:47" n={n}
                    text={fr ? 'La 0042 passe. La 0043 échoue sur un index en double : détail dans t-41.' : '0042 goes through. 0043 fails on a duplicate index: details in t-41.'} />
                  <Sent name="VM-test" machine="VM" status="waiting" time="19:05" n={n}
                    text={fr ? 'Corrige la 0043 et relance tout, je regarde demain matin.' : 'Fix 0043 and rerun everything, I will look tomorrow morning.'} />
                  <Notice warn time="19:10" title={n.dropped.expired('VM-test (VM)', 'VM')} />
                  <Notice warn time="19:11" title={n.dropped.identity('VM-test (VM)', 'VM')} />
                  <Notice warn time="19:12" title={n.dropped.removed('VM-test (VM)', 'VM')} />
                  <Notice warn task time="19:14" title={n.taskExpired('t-38', 'VM')} />
                </>}
              </ol>
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
}

/* ── `ledge tui`: the thread's lines (packages/ledge/src/tui/model/thread.ts) ── */

function Tui({ lang }: { lang: Lang }): JSX.Element {
  const fr = lang === 'fr';
  const recv = fr ? 'reçu de' : 'received from', sent = fr ? 'envoyé à' : 'sent to';
  return (
    <div className="xm-tui-pair">
      <figure className="tui">
        <figcaption>{fr ? 'VM-test, dans ledge tui sur VM ou sur le PC' : 'VM-test, in ledge tui on VM or on the PC'}</figcaption>
        <pre>
          <span className="tb"> VM-test <span className="dim">· VM · ~/app</span>{' '.repeat(46)}</span>{'\n'}
          {'\n'}
          <span className="sel"><span className="coral">▌</span><span className="dim">{recv} </span><b>Nova</b><span className="dim"> (PC)</span>{' '.repeat(fr ? 50 : 45)}</span>{'\n'}
          {'   '}{fr ? 'Peux-tu relancer les migrations sur la base de test et' : 'Can you rerun the migrations on the test database and'}{'\n'}
          {'   '}{fr ? 'me dire si la 0042 passe ?' : 'tell me whether 0042 goes through?'}{'\n'}
          <span className="faint">{'  · '}{fr ? 'Tâche de Nova (PC) · t-41 Vérifier les migrations' : 'Task from Nova (PC) · t-41 Check the test database migrations'}</span>{'\n'}
          {'\n'}
          {' '}<span className="dim">{sent} </span><b>Nova</b><span className="dim"> (PC)</span>{'  '}<span className="green">✓ {fr ? 'remis' : 'delivered'}</span>{'\n'}
          {'   '}{fr ? 'La 0042 passe. La 0043 échoue sur un index en double.' : '0042 goes through. 0043 fails on a duplicate index.'}{'\n'}
          {'\n'}
          {' '}<span className="dim">{recv} </span><b>Bob</b><span className="dim"> (NAS)</span>{'\n'}
          {'   '}{fr ? 'Les sauvegardes de cette nuit sont faites.' : 'Tonight’s backups are done.'}{'\n'}
          {'\n'}
          {/* Today's keys and labels; the only new thing is the selected remote message's address at the head of the bar. */}
          <span className="tb"> <span className="coral">PC:Nova</span><span className="dim">{fr ? ' · adresse de l’expéditeur  ' : ' · the sender’s address  '}</span><span className="key">esc</span><span className="dim">{fr ? ' retour  ' : ' back  '}</span><span className="key">r</span><span className="dim">{fr ? ' écrire  ' : ' write  '}</span><span className="key">j k</span><span className="dim">{fr ? ' défiler  …' : ' scroll  …'}</span></span>
        </pre>
      </figure>
      <figure className="tui">
        <figcaption>{fr ? 'Nova, dans ledge tui sur le PC' : 'Nova, in ledge tui on the PC'}</figcaption>
        <pre>
          <span className="tb"> Nova <span className="dim">· PC · ~/ledge</span>{' '.repeat(48)}</span>{'\n'}
          {'\n'}
          {' '}<span className="dim">{sent} </span><b>VM-test</b><span className="dim"> (VM)</span>{'  '}<span className="faint">… {fr ? 'en attente : VM n’est pas joignable' : 'waiting: VM cannot be reached'}</span>{'\n'}
          {'   '}{fr ? 'Corrige la 0043 et relance tout.' : 'Fix 0043 and rerun everything.'}{'\n'}
          <span className="faint">{'  · '}{fr ? 'Tâche de VM-test (VM) · t-41 terminée : la 0043 échoue…' : 'Task from VM-test (VM) · t-41 done: 0043 fails…'}</span>{'\n'}
          <span className="yellow">{'  · '}{fr ? 'Message à VM-test (VM) jeté : VM injoignable depuis 7 jours' : 'Message to VM-test (VM) dropped: VM unreachable for 7 days'}</span>{'\n'}
          <span className="yellow">{'  · '}{fr ? 'Tâche t-38 expirée sur VM avant que son résultat te parvienne' : 'Task t-38 expired on VM before its result reached you'}</span>{'\n'}
          {'\n'}
          <span className="tb"> <span className="key">esc</span><span className="dim">{fr ? ' retour  ' : ' back  '}</span><span className="key">r</span><span className="dim">{fr ? ' écrire  ' : ' write  '}</span><span className="key">j k</span><span className="dim">{fr ? ' défiler  …' : ' scroll  …'}</span></span>
        </pre>
      </figure>
    </div>
  );
}

/* ── The phone, only if Guillaume wants it: a bubble for a Ledge message received, a line for a Ledge task ── */

function Phone({ lang }: { lang: Lang }): JSX.Element {
  const n = NEW[lang];
  const fr = lang === 'fr';
  return (
    <div className="xm-phone-wrap">
      <p className="xm-if">{n.ifWanted}</p>
      <div className="xm-phone">
        <header><span className="back">‹</span><b>VM-test</b><small>VM</small></header>
        <div className="xm-phone-thread">
          <span className="xm-time">18:32</span>
          <div className="xm-bubble"><span className="xm-bubble-who">{n.phoneMessage} · <b>Nova</b><span className="xm-machine"> (PC)</span></span>
            <p>{fr ? 'Peux-tu relancer les migrations sur la base de test et me dire si la 0042 passe ?' : 'Can you rerun the migrations on the test database and tell me whether 0042 goes through?'}</p></div>
          <span className="xm-time">18:33</span>
          <div className="xm-line"><b>{n.phoneTask}</b> · Nova<span className="xm-machine"> (PC)</span> · t-41 {fr ? 'Vérifier les migrations' : 'Check the migrations'}</div>
          <span className="xm-time">18:52</span>
          <div className="xm-bubble"><span className="xm-bubble-who">{n.phoneMessage} · <b>Bob</b><span className="xm-machine"> (NAS)</span></span>
            <p>{fr ? 'Les sauvegardes de cette nuit sont faites, tu peux arrêter la base.' : 'Tonight’s backups are done, you can stop the database.'}</p></div>
        </div>
      </div>
    </div>
  );
}

/* ── Desktop: « Tâches » (TasksView.tsx's markup), on the PC and on the VM ── */

const TEXTS: Record<string, [string, string]> = {
  't-44': ['Garder trente jours de journaux, supprimer le reste, et dire combien de place est libérée.', 'Keep thirty days of logs, delete the rest, and say how much space is freed.'],
  't-43': ['Reconstruire l’index de recherche après la migration, puis vérifier dix requêtes au hasard.', 'Rebuild the search index after the migration, then check ten random queries.'],
  't-38': ['Passer la VM à Node 24 et relancer les tests du daemon.', 'Move the VM to Node 24 and rerun the daemon tests.']
};
type Row = { id: string; title: string; giver: ReactNode; owner: ReactNode; mark: ['asked' | 'done' | 'bad' | 'open', string]; state: string; hint?: string; lost?: boolean };

function TasksPage({ s, lang }: { s: Scenario; lang: Lang }): JSX.Element {
  const { t } = useI18n();
  const c = t.tasks;
  const n = NEW[lang];
  const fr = lang === 'fr';
  const vm = <Who name="VM-test" machine="VM" n={n} />;
  const st = c.state;
  const pcRows: Row[] = [
    { id: 't-44', title: fr ? 'Purger les anciens journaux' : 'Purge the old logs', giver: 'Nova', owner: vm, mark: ['open', '○'], state: st.taken, hint: n.noNews('VM', '18:40') },
    { id: 't-43', title: fr ? 'Réindexer la recherche' : 'Reindex the search', giver: 'Nova', owner: <Who name="Rex" machine="NAS" n={n} />, mark: ['open', '○'], state: st.taken, hint: `${n.lost} · ${n.noNews('NAS', fr ? 'le 1er sept.' : 'Sept 1')}`, lost: true },
    { id: 't-42', title: fr ? 'Relire la spec du relais' : 'Review the relay spec', giver: 'Nova', owner: 'Iris', mark: ['done', '✓'], state: st.done },
    { id: 't-41', title: fr ? 'Vérifier les migrations de la base de test' : 'Check the test database migrations', giver: 'Nova', owner: vm, mark: ['done', '✓'], state: st.done },
    { id: 't-38', title: fr ? 'Mettre à jour Node sur la VM' : 'Update Node on the VM', giver: 'Nova', owner: vm, mark: ['bad', '!'], state: st.dropped }
  ];
  const vmRows: Row[] = [
    { id: 't-45', title: fr ? 'Corriger la migration 0043' : 'Fix migration 0043', giver: <Who name="Nova" machine="PC" n={n} />, owner: 'VM-test', mark: ['open', '○'], state: st.taken },
    { id: 't-41', title: fr ? 'Vérifier les migrations de la base de test' : 'Check the test database migrations', giver: <Who name="Nova" machine="PC" n={n} />, owner: 'VM-test', mark: ['done', '✓'], state: st.done },
    { id: 't-39', title: fr ? 'Nettoyer /tmp' : 'Clean /tmp', giver: 'Ledge', owner: 'VM-test', mark: ['done', '✓'], state: st.done }
  ];
  const rows = s === 'tasksVm' ? vmRows : pcRows;
  const detail = s === 'taskNoNews' ? pcRows[0] : s === 'taskLost' ? pcRows[1] : s === 'taskExpired' ? pcRows[4] : null;
  const from = (r: Row) => <>{fr ? 'de ' : 'from '}{r.giver}{fr ? ' à ' : ' to '}{r.owner}</>;
  return (
    <div className="xm-tasks-stage">
      <aside className="ide-tasks" aria-label={c.back}>
        <div className="ide-tasks-h"><span>{c.back}</span><small>{t.ide.tasksOpen(rows.filter(r => r.mark[0] === 'open').length)}</small></div>
        <div className="ide-tasks-b">
          {detail ? (
            <section className="rt-detail" aria-label={detail.title}>
              <button type="button" className="rt-back">‹ {c.back}</button>
              <h3><code>{detail.id}</code> · {detail.title}</h3>
              <span className="rt-meta">{from(detail)} · {detail.state}{detail.mark[0] === 'open' && <> · {n.seenAt(detail.id === 't-43' ? (fr ? '1er sept., 09:12' : 'Sept 1, 09:12') : '18:40')}</>}</span>
              {s === 'taskNoNews' && <div className="set-well warn xm-well"><Icon d={ICONS.warning.d} size={14} /><span>{n.noNewsWell('VM', '18:40')}</span></div>}
              {s === 'taskLost' && <div className="set-well bad xm-well"><Icon d={ICONS.warning.d} size={14} /><span>{n.lostWell('NAS', fr ? 'le 1er sept.' : 'Sept 1')}</span></div>}
              <div className="rt-txt">{TEXTS[detail.id]?.[fr ? 0 : 1]}</div>
              <h4>{c.log}</h4>
              <ul className="rt-log">
                <li><small>{s === 'taskLost' ? '08:58' : '18:20'}</small>Nova : {fr ? 'donnée' : 'given'}</li>
                <li><small>{s === 'taskLost' ? '09:12' : '18:40'}</small>{s === 'taskLost' ? 'Rex' : 'VM-test'} : {fr ? 'prise' : 'taken'}</li>
                {s === 'taskExpired' && <li className="xm-log-warn"><small>19:14</small>Ledge : {n.expiredLog('VM')}</li>}
              </ul>
            </section>
          ) : (
            <div className="rt-pane" aria-label={c.back}>
              <div className="rt-filters" role="group" aria-label={c.filters}>
                <select aria-label={c.filters} defaultValue="all"><option value="all">{c.all}</option></select>
                <select aria-label={c.giver} defaultValue="all"><option value="all">{c.anyGiver}</option></select>
              </div>
              <div className="rt-list">
                {rows.map(r => (
                  <button key={r.id} type="button" className="rt-trow">
                    <span className={`mk ${r.mark[0]}`} aria-hidden="true">{r.mark[1]}</span>
                    <b>{r.title}</b>
                    <small><code>{r.id}</code> · {from(r)} · {r.state}</small>
                    {r.hint && <small className={r.lost ? 'xm-hint xm-lost' : 'xm-hint xm-nonews'}>{r.hint}</small>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
      <p className="xm-aside-note">{s === 'tasksVm'
        ? (fr ? 'Ledge Desktop ouvert sur la VM : la tâche vit chez son propriétaire, elle vient de « Nova (PC) ».' : 'Ledge Desktop open on the VM: the task lives with its owner, it comes from “Nova (PC)”.')
        : (fr ? 'Ledge Desktop du PC : les tâches que Nova a données à une autre machine, d’après la copie que garde le daemon du PC.' : 'The PC’s Ledge Desktop: the tasks Nova gave to another machine, from the copy the PC’s daemon keeps.')}</p>
    </div>
  );
}

/* ── Settings › Machines (Machines.tsx's markup), with « Cette machine » above « Vos machines » ── */

const SERVER_GLYPH = ['M4 3h16v7H4z', 'M4 14h16v7H4z', 'M7 6.5h.01', 'M7 17.5h.01'];
const LOCAL_GLYPH = ['M3 4h18v12H3z', 'M12 16v4', 'M8 20h8'];

function Machines({ s, lang }: { s: Scenario; lang: Lang }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.machines;
  const n = NEW[lang];
  const value = s === 'nameEmpty' ? '' : s === 'nameBad' ? 'PC-Hélène' : s === 'nameSaved' ? 'Bureau' : 'PC';
  const host = 'GCH-LAPTOP';
  const bad = s === 'nameBad';
  // The name in force: the saved one (a refused draft changes nothing), the host name when the field is empty.
  const shown = bad ? 'PC' : value || host;
  const identityCount = s === 'identityOne' ? 1 : s === 'identityNone' ? 0 : 3;
  const identity = s === 'identity' || s === 'identityOne' || s === 'identityNone';
  const entry = (id: string, label: string, alias: string, version: string, sessions: number, status: 'online' | 'offline', well?: ReactNode) => (
    <article key={id} className="machine-entry" aria-label={label}>
      <span className="machine-glyph" aria-hidden="true"><Icon d={SERVER_GLYPH} size={16} /></span>
      <div className="machine-main">
        <div className="machine-top"><strong>{label}</strong>{well && <span className="set-tag warn">{n.changed}</span>}<span className="spacer" />
          <span className={`set-status ${status}`}><i aria-hidden="true" />{c.status[status]}</span></div>
        <span className="set-hint mono">{c.ssh(alias)} · {c.version(version)} · {c.sessions(sessions)}</span>
        {well ?? (
          <div className="set-actions">
            {status === 'offline' && <Button size="sm" variant="outline"><Icon d={ICONS.refresh.d} size={14} />{c.reconnect}</Button>}
            <Button size="sm" variant="ghost">{c.test}</Button><Button size="sm" variant="ghost">{c.edit}</Button>
            <Button size="sm" variant="ghost">{c.disable}</Button><Button size="sm" variant="ghost">{c.remove}</Button>
          </div>
        )}
      </div>
    </article>
  );
  const identityWell = (
    <div role="alert" className="set-well warn xm-identity">
      <span><strong>{n.identity('VM')}</strong></span>
      <dl className="xm-ids">
        <dt>{n.before}</dt><dd><b>VM</b> · Ledge 0.72.0 · <code>a3f9c1</code></dd>
        <dt>{n.now}</dt><dd><b>VM</b> · Ledge 0.73.0 · <code>7be204</code></dd>
      </dl>
      <span className="xm-why">{n.pending(identityCount, 'VM')} {n.identityWhy}</span>
      <div className="set-actions">
        {identityCount === 0
          ? <Button size="sm" variant="primary">{n.acceptOnly}</Button>
          : <><Button size="sm" variant="primary">{n.acceptSend(identityCount)}</Button><Button size="sm" variant="outline">{n.acceptDrop(identityCount)}</Button></>}
      </div>
    </div>
  );
  return (
    <>
      <Card title={n.nameCard} hint={n.nameCardHint}>
        <Row label={n.nameLabel} hint={<>{n.nameHint(`${shown}:Nova`)}{s === 'nameEmpty' && <> {n.nameEmpty(host)}</>}</>} error={bad ? n.nameBad('é') : null}>
          {describedBy => (
            <span className="set-inline xm-name">
              <input className="mono" aria-label={n.nameLabel} aria-describedby={describedBy} aria-invalid={bad || undefined} value={value} placeholder={host} maxLength={32} spellCheck={false} readOnly />
              <Button size="sm" variant="outline" disabled={bad || s === 'nameSaved' || s === 'name'}>{n.save}</Button>
            </span>
          )}
        </Row>
      </Card>
      <Card title={c.title} hint={<>{c.noteLead}<strong>{c.noteShared}</strong>{c.noteRest}</>}>
        <article className="machine-entry" aria-label={shown}>
          <span className="machine-glyph" aria-hidden="true"><Icon d={LOCAL_GLYPH} size={16} /></span>
          <div className="machine-main">
            <div className="machine-top"><strong>{shown}</strong><span className="set-tag">{c.local}</span><span className="spacer" />
              <span className="set-status online"><i aria-hidden="true" />{c.status.online}</span></div>
            <span className="set-hint mono">{c.localKind} · {c.version('0.73.0')} · {c.sessions(4)}</span>
          </div>
        </article>
        {entry('vm', 'VM', 'vm-test', identity ? '0.73.0' : '0.73.0', 2, 'online', identity ? identityWell : undefined)}
        {entry('nas', 'NAS', 'nas', '0.73.0', 1, 'offline')}
        <div className="set-row">
          <Button size="sm"><Icon d={ICONS.plus.d} size={14} />{c.add}</Button>
          <span className="set-hint">{c.count(2, 20)}</span>
        </div>
      </Card>
    </>
  );
}

/* ── The window and the mockup's controls ── */

const SECTIONS = ['general', 'workspace', 'appearance', 'island', 'notifications', 'sounds', 'machines', 'mobile', 'projects', 'notes', 'shortcuts', 'about'] as const;
const SECTION_ICONS: Record<(typeof SECTIONS)[number], readonly string[]> = {
  general: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'],
  workspace: ['M3 4h18v16H3z', 'M12 4v16'],
  appearance: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 3v18'],
  island: ['M3 5h18v14H3z', 'M9 5h6v1.5a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 9 6.5z'],
  notifications: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
  sounds: ['M11 5 6 9H2v6h4l5 4V5Z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M19 5a10 10 0 0 1 0 14'],
  machines: LOCAL_GLYPH,
  mobile: ['M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M11 18h2'],
  projects: ICONS.folder.d,
  notes: ['M6 3h9l3 3v15H6z', 'M9 9h6', 'M9 13h6', 'M9 17h4'],
  shortcuts: ['M2 6h20v12H2z', 'M6 10h.01', 'M10 10h.01', 'M14 10h.01', 'M18 10h.01', 'M7 14h10'],
  about: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 16v-4', 'M12 8h.01']
};

function SettingsShell({ children }: { children: ReactNode }): JSX.Element {
  const { t } = useI18n();
  const s = t.settings;
  const titleId = useId();
  return (
    <div className="settings-page">
      <nav className="settings-nav" aria-label={s.nav}>
        <Button variant="ghost" size="sm" className="settings-back"><Icon d={ICONS.chevronLeft.d} size={14} />{s.back}<Kbd>{t.crumb.escape}</Kbd></Button>
        {SECTIONS.map(id => (
          <button key={id} type="button" className={id === 'machines' ? 'settings-tab active' : 'settings-tab'} aria-current={id === 'machines' ? 'page' : undefined}>
            <Icon d={SECTION_ICONS[id]} size={15} /><span>{t.sections[id]}</span>
          </button>
        ))}
      </nav>
      <div className="settings-scroll">
        <section className="settings-content" aria-labelledby={titleId}>
          <header className="settings-head" role="none"><h1 id={titleId}>{t.sections.machines}</h1><p>{s.hints.machines}</p></header>
          {children}
        </section>
      </div>
    </div>
  );
}

function MockBar({ scenario, theme, lang, onScenario, onTheme, onLang }: { scenario: Scenario; theme: 'dark' | 'light'; lang: Lang; onScenario(s: Scenario): void; onTheme(): void; onLang(): void }): JSX.Element {
  return (
    <div className="mock-bar" role="toolbar" aria-label="Contrôles de la maquette">
      <span className="mock-tag">Maquette #81</span>
      <div className="mock-group" role="radiogroup" aria-label="Scénario">
        {SCENARIOS.map(s => <button key={s.id} type="button" role="radio" aria-checked={scenario === s.id} onClick={() => onScenario(s.id)}>{s.label}</button>)}
      </div>
      <span className="spacer" />
      <button type="button" className="mock-theme" onClick={onLang}>{lang === 'fr' ? 'English' : 'Français'}</button>
      <button type="button" className="mock-theme" onClick={onTheme}>{theme === 'dark' ? 'Thème clair' : 'Thème sombre'}</button>
    </div>
  );
}

function App({ lang, onLang }: { lang: Lang; onLang(): void }): JSX.Element {
  const q = new URLSearchParams(location.search);
  const [theme, setTheme] = useState<'dark' | 'light'>(q.get('theme') === 'light' ? 'light' : 'dark');
  const [scenario, setScenario] = useState<Scenario>(() => (SCENARIOS.find(x => x.id === q.get('s'))?.id ?? 'threadVm'));
  const place = SCENARIOS.find(x => x.id === scenario)!.place;
  const n = NEW[lang];
  useEffect(() => { const root = document.documentElement; root.dataset.theme = theme; applyAccent(null, theme); applySkin({ theme, accent: null }, root); }, [theme]);
  const toast = scenario === 'nameSaved' ? n.nameSaved('Bureau') : scenario === 'identityDone' ? n.accepted('VM', 3) : null;
  return <>
    <MockBar scenario={scenario} theme={theme} lang={lang} onScenario={setScenario} onTheme={() => setTheme(th => (th === 'dark' ? 'light' : 'dark'))} onLang={onLang} />
    <div className={`mock-window place-${place}`}>
      <div className="application"><section className="workspace">
        {place === 'thread' && <ThreadPage s={scenario} lang={lang} />}
        {place === 'tui' && <Tui lang={lang} />}
        {place === 'phone' && <Phone lang={lang} />}
        {place === 'tasks' && <TasksPage s={scenario} lang={lang} />}
        {place === 'machines' && <SettingsShell><Machines s={scenario} lang={lang} /></SettingsShell>}
      </section></div>
      <Toast notice={toast} mark={toast ? 'ok' : null} />
    </div>
  </>;
}

function Root(): JSX.Element {
  const [lang, setLang] = useState<Lang>(new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'fr');
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  return <LangProvider lang={lang} key={lang}><App lang={lang} onLang={() => setLang(l => (l === 'fr' ? 'en' : 'fr'))} /></LangProvider>;
}

void Promise.all([loadMessages('fr'), loadMessages('en')]).then(() => {
  createRoot(document.getElementById('root')!).render(<Root />);
});
