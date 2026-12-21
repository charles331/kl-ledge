// The machine mark on a session row (issue #160, docs/mockups/ledge-same-repo-machines.html, card 1).
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { LangProvider } from '../src/i18n/lang';
import { MachineTag } from '../src/shell/sidebar/Tree';

afterEach(cleanup);

const tag = (session: Parameters<typeof MachineTag>[0]['session'], lang: 'en' | 'fr' = 'en') =>
  render(<LangProvider lang={lang}><MachineTag session={session} /></LangProvider>).container.querySelector('.st-mtag');

describe('the machine mark', () => {
  it('is absent for a session on this machine', () => {
    expect(tag(fakeSession('otto', { cwd: '/w/ledge' }))).toBeNull();
  });

  it('names the other machine, with its path in the tooltip', () => {
    const el = tag({ ...fakeSession('vm:otto', { cwd: '/w/ledge' }), machineId: 'vm', machineName: 'VM' });
    expect(el).toHaveTextContent(/^VM$/);
    expect(el).not.toHaveClass('off');
    expect(el).toHaveAttribute('title', 'Runs on VM · /w/ledge');
  });

  it('turns hollow, with its own tooltip, once the machine dropped', () => {
    const el = tag({ ...fakeSession('vm:otto', { cwd: '/w/ledge' }), machineId: 'vm', machineName: 'VM', offline: true }, 'fr');
    expect(el).toHaveClass('off');
    expect(el).toHaveAttribute('title', 'VM est déconnectée');
  });
});
