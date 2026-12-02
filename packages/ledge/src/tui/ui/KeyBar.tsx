import { Box, Text } from 'ink';
import { cells } from '../model/cells.js';
import { C } from '../theme.js';

type Key = readonly [string, string];
/** What the bar says before its keys about the element selected: a value in coral, then what it is, dim (« PC:Nova · adresse de
 *  l’expéditeur », docs/mockups/ledge-cross-machine.html scenario 3). */
export type Lead = { value: string; what: string };
/** The cells a lead takes with the gap after it. */
export const leadCells = (l: Lead) => cells(`${l.value} · ${l.what}`) + 2;
const itemCells = ([k, label]: Key) => cells(` ${k} `) + cells(` ${label}`);

/** The keys that fit in `width` cells: the last ones go first, `help` always stays (at the end). */
export function fitKeys(keys: readonly Key[], width: number, help: Key | null): Key[] {
  const list = keys.filter(k => k[0] !== help?.[0]);
  const fits = (l: readonly Key[]) => 1 + l.reduce((n, x, i) => n + itemCells(x) + (i ? 2 : 0), 0) <= width - 1;
  const tail = help ? [help] : [];
  while (list.length && !fits([...list, ...tail])) list.pop();
  return [...list, ...tail];
}

/** The keys of the screen, on one line at the bottom: `key label`. */
export function KeyBar({ keys, lead }: { keys: readonly Key[]; lead?: Lead }) {
  return (
    <Box paddingX={1} columnGap={2} height={1} overflow="hidden">
      {lead ? <Box flexShrink={0}><Text wrap="truncate"><Text color={C.coral}>{lead.value}</Text><Text color={C.dim}> · {lead.what}</Text></Text></Box> : null}
      {keys.map(([k, label]) => (
        <Box key={k} flexShrink={0}><Text wrap="truncate"><Text color={C.fg} backgroundColor={C.key}> {k} </Text><Text color={C.dim}> {label}</Text></Text></Box>
      ))}
    </Box>
  );
}
