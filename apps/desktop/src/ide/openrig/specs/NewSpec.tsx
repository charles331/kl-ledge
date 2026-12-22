import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import { useOpenRigGoals } from '@ledge/fleet/openrigGoals';
import { readOpenRigSpec } from '@ledge/fleet/openrigSpecs';
import type { SpecEntry } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { nameProblem } from './acting';
import { CopyDone, NameField, useSpecCopy, useTaken, type CopyProps } from './Duplicate';
import { groupSpecs } from './model';
import { Refused, useAlive, useSay, Window } from './window';

/** OpenRig's own smallest team. */
const SMALL = 'starter';
type How = 'from' | 'small' | 'ask';

/** « + Nouvelle » (#164, `#spec-nouvelle`): a new spec is always a copy of another one, or asked of the coordinator. `receives`: the
 *  coordinator takes requests now; `onSent`: one went to it. */
export function NewSpec(p: CopyProps & { receives: boolean; onSent(): void }): JSX.Element {
  const { client, machine, editor, receives } = p;
  const { t } = useI18n();
  const c = t.ide.openrigPage.specActions, k = c.fresh;
  const id = useId();
  const { specs, names, whole } = useTaken(client, machine);
  const readable = specs.filter(s => !s.unreadable && s.group !== 'ledge');
  const small = readable.find(s => s.group === 'builtin' && s.name === SMALL);
  const [how, setHow] = useState<How>('from');
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState('');
  const groups = groupSpecs(readable), source: SpecEntry | undefined = how === 'small' ? small : readable.find(s => s.id === picked) ?? groups[0]?.specs[0];
  const copy = useSpecCopy(p);

  const [members, setMembers] = useState('');
  const smallId = small?.id;
  useEffect(() => {
    if (!smallId) return;
    let wanted = true;
    void readOpenRigSpec(client, machine, smallId).then(r => { if (wanted && r.detail) setMembers(r.detail.pods.flatMap(x => x.members.map(m => m.id)).join(', ')); });
    return () => { wanted = false; };
  }, [client, machine, smallId]);

  const goals = useOpenRigGoals(client, how === 'ask' ? machine : null);
  const say = useSay(k.errors), alive = useAlive();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Sent again after an unknown end, the same words are the same request.
  const sent = useRef<{ text: string; goalId: string } | null>(null);

  if (copy.made) return <CopyDone title={k.title} made={copy.made} frame={p} editor={editor} />;
  const busy = copy.busy || sending, asks = how === 'ask';
  const off = busy || !p.up || (asks ? !receives || !text.trim() : !source || nameProblem(name.trim(), names) !== null);
  const send = async () => {
    const words = text.trim();
    setSending(true); setFailed(null);
    const r = await goals.send(words, undefined, sent.current?.text === words ? sent.current.goalId : undefined);
    sent.current = { text: words, goalId: r.goalId };
    if (!alive.current) { p.notify(r.ok ? k.sent : say(r.error)); return; }
    setSending(false);
    if (r.ok) { p.onSent(); p.onClose(); } else setFailed(say(r.error));
  };
  const go = () => { if (off) return; if (asks) void send(); else void copy.run({ spec: source!.id }, name.trim()); };
  const option = (value: How, title: string, sub: string, inside?: ReactNode) => (
    <div className="spd-o">
      <label><input type="radio" name={id} checked={how === value} onChange={() => { setHow(value); setFailed(null); copy.forget(); }} /><span>{title}</span><small>{sub}</small></label>
      {how === value && inside}
    </div>
  );
  const error = asks ? failed : copy.failed;
  return (
    <Window title={k.title} frame={p} onGo={go} foot={<>
      <Button variant="primary" disabled={off} onClick={go}>{asks ? (sending ? k.sending : k.send) : copy.busy ? c.copy.going : k.go}</Button>
      <Button onClick={p.onClose}>{busy ? t.close : c.cancel}</Button>
    </>}>
      <fieldset className="spd-all" disabled={busy}>
        <div className="spd-os" role="radiogroup" aria-label={k.how}>
          {option('from', k.from, k.fromText, groups.length > 0 ? (
            <select aria-label={k.which} value={source?.id ?? ''} onChange={e => setPicked(e.target.value)}>
              {groups.map(g => <optgroup key={g.group} label={t.ide.openrigPage.specs.groups[g.group]}>{g.specs.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>)}
            </select>
          ) : whole && <p>{k.none}</p>)}
          {small && option('small', k.small, k.smallText(members))}
          {receives && option('ask', k.ask, k.askText)}
        </div>
        {asks ? <div className="spd-f"><label htmlFor={`${id}-want`}>{k.want}</label><textarea id={`${id}-want`} rows={3} value={text} onChange={e => { setText(e.target.value); setFailed(null); }} /></div>
          : <NameField value={name} names={copy.busy ? [] : names} whole={whole} onChange={v => { setName(v); copy.forget(); }} />}
      </fieldset>
      {error !== null ? <Refused>{error}</Refused> : !p.up && <Refused>{c.needsOpenrig}</Refused>}
    </Window>
  );
}
