import { useState, type JSX } from 'react';
import { SeatAskSchema, type SeatAsk, type Tool } from '@ledge/protocol';
import { Button } from '@ledge/ui/ui/Button';
import { useI18n } from '../../../i18n/lang';
import { useModels } from '../../../launch/useModels';
import { Choice, GestureFoot, keyOf, SeatDialog, useGesture, type SeatProps } from './seat';

const TOOLS: Record<string, Tool> = { 'claude-code': 'claude', codex: 'codex' };
/** An id the gesture can carry: it takes fewer signs than a launch does. */
const carried = (model: string): boolean => SeatAskSchema.safeParse({ kind: 'model', model, when: 'next' } satisfies SeatAsk).success;

/** « Changer de modèle » (mockup `topo-modele`): saved for the seat's next resume, or applied now by a restart. */
export function ModelDialog(p: SeatProps): JSX.Element { return <Body key={keyOf(p)} {...p} />; }

function Body(p: SeatProps): JSX.Element {
  const { t } = useI18n();
  const c = t.ide.openrigPage.topology.seat, m = c.model;
  const { model: saved, specModel, runtime } = p.seat;
  const g = useGesture(p);
  const list = useModels(p.client, p.machine, Object.hasOwn(TOOLS, runtime) ? TOOLS[runtime]! : null);
  const [model, setModel] = useState(saved && carried(saved) ? saved : '');
  const [chosen, setWhen] = useState<'next' | 'now'>('next');
  // « Tout de suite » stops the agent, which OpenRig refuses for one it did not start.
  const when = g.adopted ? 'next' : chosen;
  const ids = [...new Set([saved, specModel, ...list.models.map(x => x.id)])].filter((x): x is string => !!x && carried(x));
  const still = g.running !== null || g.over;
  return (
    <SeatDialog title={m.title(p.seat.name)} doc={p.doc} onClose={p.onClose}>
      <div className="topo-f">
        <label><span>{m.label}</span>
          <select value={model} disabled={still} onChange={e => setModel(e.target.value)}>
            {!(saved && carried(saved)) && <option value="" disabled>{saved ?? m.unset}</option>}
            {ids.map(id => <option key={id}>{id}</option>)}
          </select>
        </label>
        {(saved || specModel) && <small>{[saved && m.saved(saved), specModel && m.spec(specModel)].filter(Boolean).join(' ')}</small>}
        {list.status === 'loading' && !still ? <small role="status">{t.launch.modelsLoading}</small> : list.error && <small>{m.unread}</small>}
      </div>
      <fieldset className="topo-os" disabled={still}>
        <Choice name="topo-when" checked={when === 'next'} title={m.next} note={m.nextNote} onChoose={() => setWhen('next')} />
        <Choice name="topo-when" checked={when === 'now'} disabled={g.adopted} title={m.now} note={g.adopted ? c.said.adopted : m.nowNote} onChoose={() => setWhen('now')} />
      </fieldset>
      <GestureFoot p={p} g={g} action={<Button variant="primary" disabled={still || !model || (when === 'next' && model === saved)} onClick={() => void g.go({ kind: 'model', model, when })}>{m.go}</Button>} />
    </SeatDialog>
  );
}
