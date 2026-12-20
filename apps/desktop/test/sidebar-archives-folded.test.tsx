import { afterEach, describe, expect, it } from 'vitest';
import { useState } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Session } from '@ledge/protocol';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { LangProvider } from '../src/i18n/lang';
import { Archives } from '../src/shell/sidebar/Archives';

afterEach(cleanup);

const nova = fakeSession('old', { name: 'Nova', cwd: '/w/pay', state: 'exited', archivedAt: '2026-10-18T10:00:00.000Z' });
const otto = fakeSession('otto', { name: 'Otto', cwd: '/w/ledge' });

/** The section as the sidebar holds it: folded at first, its state kept by the parent. */
function Held({ current }: { current: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <LangProvider lang="en">
      <Archives archived={[nova]} current={current} projectName={() => ''} project={() => null} open={open} onOpenChange={setOpen}
        onRead={() => {}} onRestore={() => {}} onResume={() => {}} onDelete={() => {}} allowed={() => true} onMenu={() => {}} paused />
    </LangProvider>
  );
}
const toggle = () => screen.getByRole('button', { name: /Archives/ });

describe('Archives folded by default (#129)', () => {
  it('stays folded when the app opens on an archive', () => {
    render(<Held current={nova.id} />);
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: /Reread Nova/ })).toBeNull();
  });

  it('stays folded when an archive is read from elsewhere (a tab, the palette)', () => {
    const { rerender } = render(<Held current={otto.id} />);
    rerender(<Held current={nova.id} />);
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  });

  it('only its header unfolds it, and then the archive being read is marked', async () => {
    render(<Held current={nova.id} />);
    await userEvent.setup().click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /Reread Nova/ })).toHaveAttribute('aria-current', 'page');
  });
});
