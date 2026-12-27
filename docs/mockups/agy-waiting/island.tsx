// The island's real component. The build adds `say` (the sentence after the name) and the note under the request.
import { createRoot } from 'react-dom/client';
import '../../../apps/overlay/src/styles/base.css';
import { Island, type Card } from '../../../apps/overlay/src/surface/Island';
import { applySkin } from '@ledge/ui/skin';
import { LangProvider } from '../../../apps/overlay/src/i18n/lang';
import { CUT, HIDDEN, MCP_SAYS, W, question } from './words';
const lang = (window as any).__mk.lang as 'fr' | 'en', w = W[lang].island;
applySkin({ theme: (window as any).__mk.theme });
const noop = () => {};
const base = { provider: 'google', project: 'boutique', inDesktop: true as const };
const cards = [
  { ...base, id: 'a', kind: 'permission', who: 'Nova', branch: 'feat/seo', say: w.permissionSay, tool: W[lang].says, cmd: MCP_SAYS, note: w.permission },
  { ...base, id: 'b', kind: 'question', who: 'Iris', branch: 'feat/carte', text: question(lang), note: w.question },
  { ...base, id: 'c', kind: 'permission', who: 'Hugo', branch: 'chore/annee', tool: 'Bash', cmd: `${CUT.join('\n')}\n${W[lang].hidden(HIDDEN)}`, note: w.cut(HIDDEN) }
] as unknown as Card[];
const more = [
  { ...cards[0], tool: undefined, cmd: undefined },
  { ...cards[1], text: undefined, note: w.unsaid },
  { ...cards[2], cmd: `${CUT.join('\n')}\n${W[lang].hidden(1)}`, note: w.cut(1) }
] as unknown as Card[];
const P = LangProvider as any;
createRoot(document.getElementById('root')!).render(<P lang={lang}><div className="isl">{((window as any).__mk.more ? more : cards).map(c => <div key={c.id} className="isl-one" id={`isl-${c.id}`}>
  <Island card={c} phase="open" more={0} ack={null} quick onDecide={noop} onReply={noop} onLater={noop} onOpen={noop} {...({} as any)} /></div>)}</div></P>);
