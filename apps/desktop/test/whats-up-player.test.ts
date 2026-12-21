import { describe, expect, it } from 'vitest';
import { clipsOf, clock, footerOf, itemText, startPlayer, stepPlayer, type PlayerEvent, type PlayerState } from '../src/whats-up/player';

const run = (s: PlayerState, ...es: PlayerEvent[]) => es.reduce(stepPlayer, s);

describe('the « What’s up ? » playback', () => {
  it('starts on the first clip, playing', () => {
    expect(startPlayer(4)).toEqual({ index: 0, count: 4, playing: true, ended: false, seen: [], broken: [] });
  });

  it('chains the clips at their end (D3), the seen ones checked, and stays on the last one’s last frame', () => {
    const s = run(startPlayer(3), { type: 'ended' }, { type: 'ended' });
    expect(s).toMatchObject({ index: 2, playing: true, seen: [0, 1] });
    const end = stepPlayer(s, { type: 'ended' });
    expect(end).toMatchObject({ index: 2, playing: false, ended: true });
    expect(stepPlayer(end, { type: 'toggle' })).toMatchObject({ playing: true, ended: false });
  });

  it('Suivant, Précédente and the list move, within bounds', () => {
    const s = run(startPlayer(3), { type: 'next' });
    expect(s).toMatchObject({ index: 1, seen: [0] });
    expect(run(s, { type: 'prev' })).toMatchObject({ index: 0, seen: [0, 1] });
    expect(run(startPlayer(3), { type: 'prev' })).toEqual(startPlayer(3));
    expect(run(startPlayer(3), { type: 'go', index: 2 }, { type: 'next' })).toMatchObject({ index: 2 });
    expect(run(startPlayer(3), { type: 'go', index: 7 })).toEqual(startPlayer(3));
  });

  it('Space pauses and plays', () => {
    expect(run(startPlayer(2), { type: 'toggle' })).toMatchObject({ playing: false });
    expect(run(startPlayer(2), { type: 'toggle' }, { type: 'toggle' })).toMatchObject({ playing: true });
  });

  it('an unreadable clip stops, cannot be played, and the navigation goes on (state 5)', () => {
    const s = run(startPlayer(3), { type: 'error' });
    expect(s).toMatchObject({ playing: false, broken: [0] });
    expect(stepPlayer(s, { type: 'toggle' })).toBe(s);
    expect(run(s, { type: 'next' })).toMatchObject({ index: 1, playing: true });
    expect(run(s, { type: 'next' }, { type: 'prev' })).toMatchObject({ index: 0, playing: false });
  });

  it('the footer: Fermer alone for one clip, Terminer on the last, Passer and Suivant before (states 1 to 3)', () => {
    expect(footerOf(startPlayer(1))).toEqual({ single: true, prev: false, skip: false, primary: 'close' });
    expect(footerOf(startPlayer(4))).toEqual({ single: false, prev: false, skip: true, primary: 'next' });
    expect(footerOf(run(startPlayer(4), { type: 'go', index: 1 }))).toEqual({ single: false, prev: true, skip: true, primary: 'next' });
    expect(footerOf(run(startPlayer(4), { type: 'go', index: 3 }))).toEqual({ single: false, prev: true, skip: false, primary: 'finish' });
  });

  it('flattens the releases newest first, each in its order, and picks the text’s language (D7)', () => {
    const it = (id: string, en?: boolean) => ({ id, title: `t-${id}`, text: `x-${id}`, video: `${id}.mp4`, ...(en ? { en: { title: `T-${id}`, text: `X-${id}` } } : {}) });
    const clips = clipsOf([{ version: '0.80.0', items: [it('a', true), it('b')] }, { version: '0.79.0', items: [it('c')] }]);
    expect(clips.map(c => `${c.version}/${c.item.id}`)).toEqual(['0.80.0/a', '0.80.0/b', '0.79.0/c']);
    expect(itemText(clips[0]!.item, 'en')).toEqual({ title: 'T-a', text: 'X-a' });
    expect(itemText(clips[1]!.item, 'en')).toEqual({ title: 't-b', text: 'x-b' });
    expect(itemText(clips[0]!.item, 'fr')).toEqual({ title: 't-a', text: 'x-a' });
    expect([clock(0), clock(34.9), clock(102), clock(Number.NaN)]).toEqual(['0:00', '0:34', '1:42', '0:00']);
  });
});
