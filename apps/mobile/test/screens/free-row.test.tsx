import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Thread } from '../../src/screens/Thread';
import { pending, session } from '../model/fixtures';
import { snapshot } from '../state/helpers';
import { setup } from './setup';

// Claude Code's own free-text row (« Type something else » since 2.1.353) only moves its cursor: the card offers no button for it.
describe('a question\'s card at the foot of the thread', () => {
  it('offers no button for Claude Code\'s free-text row; the options after it keep their number', () => {
    const t = setup();
    t.deliver(snapshot([session('a', { name: 'Kai', tool: 'claude', state: 'waiting_input',
      pending: pending({ kind: 'question', text: 'Quelle taille ?', options: ['S', 'Type something else', 'Chat about this'], riskReason: 'question' }) })]));
    render(<Thread store={t.store} sessionId="a" storage={t.storage} />);
    expect(screen.queryByRole('button', { name: /Type something/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Chat about this' }));
    expect(t.of('session.reply')).toMatchObject([{ id: 'a', text: '3' }]);
  });
});
