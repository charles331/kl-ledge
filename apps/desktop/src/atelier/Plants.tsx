import type { JSX } from 'react';
import { packProps, packWears, usePack } from '@ledge/ui/pack';
import { useTheme } from '../shell/theme';
import { plantsFor, type Species, type Spot } from './plantSpots';

/** The mockup's plant drawings (decor.tsx), unchanged: purely decorative, aria-hidden, never interactive. */
const SPECIES: Record<Species, () => JSX.Element> = {
  monstera: () => <span className="p-monstera"><i /><i /><i /><i /><i /><b /></span>,
  fern: () => <span className="p-fern">{[0, 1, 2, 3, 4, 5, 6].map(k => <i key={k} />)}<b /></span>,
  snake: () => <span className="p-snake"><i /><i /><i /><i /><b /></span>,
  ficus: () => <span className="p-ficus"><i /><i /><i /><i /><em /><b /></span>,
  succulent: () => <span className="p-succulent"><i /><i /><i /><i /><i /><b /></span>
};

const seedOf = (id: string) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
/** One or two plants on a table's rug, species and spots picked from the project id (stable, different per table). */
export function Plants({ projectId, left, width, avoid }: { projectId: string; left: string; width: number; avoid: readonly Spot[] }): JSX.Element {
  const pack = usePack();
  const theme = useTheme();
  const props = packWears(pack, theme) ? packProps(pack) : [];
  return (
    <div className="plants" aria-hidden="true" style={{ left, width }}>
      {(props.length > 0 ? plantsFor(projectId, [...avoid, 'ml', 'mr'], 3) : plantsFor(projectId, avoid)).map(({ spot, species, flip }, i) => {
        if (props.length > 0) return <span key={spot} className={`plant-spot pack-prop spot-${spot}${flip ? ' flip' : ''}`}><span><img src={props[(seedOf(projectId) + i) % props.length]} alt="" /></span></span>;
        const Kind = SPECIES[species];
        return <span key={spot} className={`plant-spot spot-${spot}${flip ? ' flip' : ''}`}><Kind /></span>;
      })}
    </div>
  );
}
