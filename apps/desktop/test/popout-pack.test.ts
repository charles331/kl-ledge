// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { mirrorRoot } from '../src/ide/popout';

it('a detached window wears the pack, follows a change of pack and drops it', async () => {
  const from = document.implementation.createHTMLDocument(), to = document.implementation.createHTMLDocument();
  const root = from.documentElement, there = to.documentElement;
  root.setAttribute('data-theme', 'dark'); root.setAttribute('data-pack', ''); root.setAttribute('data-pack-floor', '');
  const stop = mirrorRoot(to, from);
  expect(there.getAttributeNames()).toEqual(expect.arrayContaining(['data-theme', 'data-pack', 'data-pack-floor']));
  root.removeAttribute('data-pack-floor'); root.setAttribute('data-pack-table', '');
  await new Promise(r => setTimeout(r));
  expect(there.hasAttribute('data-pack-floor')).toBe(false); expect(there.hasAttribute('data-pack-table')).toBe(true);
  stop();
});
