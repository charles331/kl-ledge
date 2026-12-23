/** Where « OpenRig › Topologie » puts the coordinator, the teams' frames, their seats and the owner, with the mockup's sizes. */

export interface LayoutTeam { rig: string; seats: { seat: string; name: string }[]; delegates: { from: string; to: string }[] }
export interface Box { x: number; y: number; w: number; h: number }
export interface MapFrame { rig: string; box: Box; head: string | null; seats: { seat: string; box: Box }[]; folded: number }
export interface MapLayout { width: number; height: number; coordinator: Box; you: Box; zone: Box; frames: MapFrame[] }
export interface Flow { from: string; to: string; count: number; width: number }

const SEAT_W = 112, SEAT_H = 46, COL_GAP = 56, PAD = 11;
const FRAME_W = 2 * SEAT_W + COL_GAP + 2 * PAD, FOLDED_H = 62, FRAME_GAP = 14;
/** A frame's title takes `TITLE_H`, then the head, `HEAD_GAP`, and the other seats two by two. */
const TITLE_H = 30, HEAD_GAP = 14, ROW_GAP = 12;
/** The machine's zone starts at `ZONE_X`, `ZONE_Y` and holds the frames `ZONE_PAD` inside it, with `MARGIN` left after it. */
const ZONE_X = 8, ZONE_Y = 18, ZONE_PAD = 14, MARGIN = 10;
const COORDINATOR_Y = 38, FRAMES_Y = 120, YOU_GAP = 56, FOOT = 10;
/** Under this, the two columns of frames would be too small to read. */
const NARROW = 424;

/** The seat that delegates and is not delegated to, else the first one, so that a cycle or a team without links still has a head. */
export function headOf(team: LayoutTeam): string | null {
  const ids = new Set(team.seats.map(s => s.seat));
  const links = team.delegates.filter(d => d.from !== d.to && ids.has(d.from) && ids.has(d.to));
  const head = team.seats.find(s => links.some(d => d.from === s.seat) && !links.some(d => d.to === s.seat));
  return (head ?? team.seats[0])?.seat ?? null;
}

function frameOf(team: LayoutTeam, x: number, y: number, folds: boolean): MapFrame {
  const head = headOf(team);
  if (folds) return { rig: team.rig, box: { x, y, w: FRAME_W, h: FOLDED_H }, head, seats: [], folded: team.seats.length };
  const at = (seat: string, sx: number, sy: number) => ({ seat, box: { x: sx, y: sy, w: SEAT_W, h: SEAT_H } });
  const others = team.seats.filter(s => s.seat !== head);
  const under = y + TITLE_H + SEAT_H + HEAD_GAP;
  const seats = head ? [at(head, x + (FRAME_W - SEAT_W) / 2, y + TITLE_H)] : [];
  others.forEach((s, i) => seats.push(at(s.seat, i % 2 ? x + FRAME_W - PAD - SEAT_W : x + PAD, under + Math.floor(i / 2) * (SEAT_H + ROW_GAP))));
  const rows = Math.ceil(others.length / 2);
  const h = TITLE_H + SEAT_H + (rows ? HEAD_GAP + rows * (SEAT_H + ROW_GAP) - ROW_GAP : 0) + PAD;
  return { rig: team.rig, box: { x, y, w: FRAME_W, h }, head, seats, folded: 0 };
}

/** `width` is the room the map has, `fold` the number of seats over which a team becomes one line, unless `open` names its rig. */
export function layoutMap(teams: LayoutTeam[], o: { width: number; fold: number; open?: ReadonlySet<string> }): MapLayout {
  const columns = o.width < NARROW ? 1 : 2;
  const zone = columns * FRAME_W + (columns - 1) * FRAME_GAP + 2 * ZONE_PAD;
  const centred = (y: number): Box => ({ x: ZONE_X + (zone - SEAT_W) / 2, y, w: SEAT_W, h: SEAT_H });
  const frames: MapFrame[] = [];
  let top = FRAMES_Y, bottom = FRAMES_Y;
  teams.forEach((team, i) => {
    const column = i % columns;
    if (i > 0 && column === 0) top = bottom + FRAME_GAP;
    const frame = frameOf(team, ZONE_X + ZONE_PAD + column * (FRAME_W + FRAME_GAP), top, team.seats.length > o.fold && !o.open?.has(team.rig));
    frames.push(frame);
    bottom = Math.max(bottom, top + frame.box.h);
  });
  const you = centred(bottom + YOU_GAP);
  return {
    width: ZONE_X + zone + MARGIN, height: you.y + SEAT_H + FOOT, coordinator: centred(COORDINATOR_Y), you,
    zone: { x: ZONE_X, y: ZONE_Y, w: zone, h: bottom + ZONE_PAD - ZONE_Y }, frames
  };
}

/** One link per direction between two seats, thicker with the tasks it carries, in the order the tasks name them first. */
export function flowOf(tasks: { from: string; to: string }[]): Flow[] {
  const links = new Map<string, Flow>();
  for (const { from, to } of tasks) {
    // A task a seat gave to itself has no line to draw.
    if (from === to) continue;
    const key = JSON.stringify([from, to]);
    const count = (links.get(key)?.count ?? 0) + 1;
    links.set(key, { from, to, count, width: 1 + count * 1.3 });
  }
  return [...links.values()];
}
