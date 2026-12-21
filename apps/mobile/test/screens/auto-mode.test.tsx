import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PhonePending } from '@ledge/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAssertion, platformAvailable } from '../../src/link/webauthn';
import { RequestDetail } from '../../src/screens/RequestDetail';
import { pending, session } from '../model/fixtures';
import { snapshot } from '../state/helpers';
import { setup } from './setup';

// « Autoriser et passer en mode auto » on the phone (docs/mockups/ledge-claude-auto-mode.md §2.3; design-ux e65743a3 for the
// device check): only where Claude's dialog offers it and this phone can sign; the tap opens the device's prompt at once.

vi.mock('../../src/link/webauthn', () => ({ platformAvailable: vi.fn(), createCredential: vi.fn(), getAssertion: vi.fn() }));
beforeEach(() => {
  vi.mocked(platformAvailable).mockResolvedValue(true);
  vi.mocked(getAssertion).mockReset();
  Object.defineProperty(globalThis.navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 15)', configurable: true });
});

const assertion = { id: 'AQ', clientDataJSON: 'AQI', authenticatorData: 'Aw', signature: 'BAU' };
const challenge = { type: 'confirm.challenge' as const, purpose: 'decide' as const, challenge: 'Y2hhbGw', rpId: 'relay.example', credentialId: 'AQ', expiresInMs: 60_000 };
const BUTTON = 'Autoriser et passer en mode auto';
const LINE = 'Autorise cette demande et passe toute la session de Rex en mode auto : Claude Code décidera seul des demandes suivantes. Ledge ne te les présentera plus.';
const command = (extra: Partial<PhonePending> = {}) => pending({ kind: 'permission', text: 'pnpm test -- push', tool: 'Bash', autoMode: true, ...extra });

function opened(p: PhonePending, device = true) {
  const t = setup();
  t.deliver({ ...snapshot([session('a', { name: 'Rex', tool: 'claude', state: 'waiting_permission', pending: p })]), ...(device ? { device: { confirm: true } } : {}) } as never);
  render(<RequestDetail store={t.store} sessionId="a" requestKey={p.key} />);
  return t;
}
const footerText = () => [...document.querySelectorAll('footer button, footer p')].map(e => e.textContent);

describe('allow and switch to auto mode, on the phone', () => {
  it('after « Toujours », its line under the buttons; the tap signs the prepared challenge and sends accept + toAuto', async () => {
    vi.mocked(getAssertion).mockResolvedValue(assertion);
    const t = opened(command());
    // Whether this phone can sign is known once its authenticator answered.
    await screen.findByRole('button', { name: BUTTON });
    const order = footerText();
    expect(order.indexOf(BUTTON)).toBe(order.findIndex(x => x?.startsWith('Toujours')) + 1);
    expect(order.indexOf(LINE)).toBeGreaterThan(order.indexOf(BUTTON));
    // The challenge is asked as soon as the choice shows; until it comes, the button waits.
    await waitFor(() => expect(t.of('confirm.prepare')).toMatchObject([{ purpose: 'decide', id: 'a', expect: { key: 'p1' } }]));
    expect(screen.getByRole('button', { name: BUTTON })).toBeDisabled();
    act(() => t.deliver(challenge));
    await waitFor(() => expect(screen.getByRole('button', { name: BUTTON })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: BUTTON }));
    await waitFor(() => expect(t.of('session.decide')).toHaveLength(1));
    expect(t.of('session.decide')).toMatchObject([{ id: 'a', decision: 'accept', toAuto: true, assertion, expect: { key: 'p1', kind: 'permission' } }]);
    // « Demande traitée », with what the session now is.
    act(() => t.deliver({ type: 'operation.result', op: t.of('session.decide')[0]!.op, status: 'applied' }));
    expect(await screen.findByText('Rex est maintenant en mode auto : Claude Code décidera seul de ses prochaines demandes, qui ne passeront plus par Ledge.')).toBeInTheDocument();
  });

  it('« Autoriser » still allows this request only, with no device check', async () => {
    const t = opened(command());
    fireEvent.click(screen.getByRole('button', { name: 'Autoriser' }));
    await waitFor(() => expect(t.of('session.decide')).toHaveLength(1));
    expect(t.of('session.decide')[0]).not.toHaveProperty('toAuto');
    act(() => t.deliver({ type: 'operation.result', op: t.of('session.decide')[0]!.op, status: 'applied' }));
    await screen.findByText('Autorisation prise en compte');
    expect(screen.queryByText(/maintenant en mode auto/)).toBeNull();
  });

  it('a cancelled prompt sends nothing and says so; the next tap opens it again', async () => {
    vi.mocked(getAssertion).mockResolvedValueOnce('cancelled').mockResolvedValueOnce(assertion);
    const t = opened(command());
    await waitFor(() => expect(t.of('confirm.prepare')).toHaveLength(1));
    act(() => t.deliver(challenge));
    await waitFor(() => expect(screen.getByRole('button', { name: BUTTON })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: BUTTON }));
    expect(await screen.findByText('Vérification annulée. Rien n’a été envoyé.')).toBeInTheDocument();
    expect(t.of('session.decide')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: BUTTON }));
    await waitFor(() => expect(t.of('session.decide')).toMatchObject([{ toAuto: true }]));
  });

  it('a failed check says so and prepares a new challenge', async () => {
    vi.mocked(getAssertion).mockRejectedValueOnce(new Error('NotAllowed'));
    const t = opened(command());
    await waitFor(() => expect(t.of('confirm.prepare')).toHaveLength(1));
    act(() => t.deliver(challenge));
    await waitFor(() => expect(screen.getByRole('button', { name: BUTTON })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: BUTTON }));
    expect(await screen.findByText('La vérification de l’appareil n’a pas abouti. Rien n’a été envoyé. Réessaie.')).toBeInTheDocument();
    await waitFor(() => expect(t.of('confirm.prepare')).toHaveLength(2));
    expect(t.of('session.decide')).toEqual([]);
  });

  it('an expired challenge is said, and a new one is prepared for the next tap', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const t = opened(command());
      await waitFor(() => expect(t.of('confirm.prepare')).toHaveLength(1));
      act(() => t.deliver({ ...challenge, expiresInMs: 1_000 }));
      await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
      expect(screen.getByText('La vérification a expiré. Recommence.')).toBeInTheDocument();
      await waitFor(() => expect(t.of('confirm.prepare')).toHaveLength(2));
    } finally { vi.useRealTimers(); }
  });

  it('neither the button nor its line where the dialog does not offer it, or where this phone cannot sign', async () => {
    opened(command({ autoMode: undefined }));
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    expect(screen.getByRole('button', { name: /^Toujours/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: BUTTON })).toBeNull();
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it('a PC that does not check the device: no choice, and nothing prepared', async () => {
    const t = opened(command(), false);
    // Long enough for the authenticator's answer, which shows the choice where it can be signed.
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    expect(screen.queryByRole('button', { name: BUTTON })).toBeNull();
    expect(screen.queryByText(LINE)).toBeNull();
    expect(t.of('confirm.prepare')).toEqual([]);
  });

  it('a phone without a platform authenticator: no choice', async () => {
    vi.mocked(platformAvailable).mockResolvedValue(false);
    opened(command());
    // Long enough for the authenticator's answer, which shows the choice where it can be signed.
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    expect(screen.queryByRole('button', { name: BUTTON })).toBeNull();
  });
});

describe('a footer taller than half the screen', () => {
  // jsdom lays nothing out: the footer's height and the screen's are given, as a 664 px iPhone 13 in Safari would.
  function sized(footer: number, screenHeight = 664) {
    Object.defineProperty(globalThis, 'innerHeight', { value: screenHeight, configurable: true });
    return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return { height: this.tagName === 'FOOTER' ? footer : 0, width: 0, top: 0, left: 0, bottom: 0, right: 0, x: 0, y: 0, toJSON() {} } as DOMRect;
    });
  }
  it('is no longer pinned: the whole screen scrolls as one (design-ux 0220c963)', async () => {
    const spy = sized(387);
    try {
      opened(command());
      await screen.findByRole('button', { name: BUTTON });
      expect(document.querySelector('[data-scroll="page"]')).not.toBeNull();
    } finally { spy.mockRestore(); }
  });
  it('under half, it stays pinned as before', async () => {
    const spy = sized(300);
    try {
      opened(command());
      await screen.findByRole('button', { name: BUTTON });
      expect(document.querySelector('[data-scroll="page"]')).toBeNull();
    } finally { spy.mockRestore(); }
  });
});
