import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MarkdownDocument, ThreadMarkdown } from '../src/documents/markdown';
import { testI18n } from './fixtures';

const { LangProvider } = testI18n;
const text = 'Pour relancer :\n\n```sh\npnpm --filter desktop test:e2e -- e2e/workspace.spec.ts\n```\n\nEt `inline`.\n\n```\nligne 1\n\nligne 3\n```';

// #71: the session thread's fenced blocks carry a copy button (ledge-thread-copy-code.html); other users of ThreadMarkdown do not.
describe('ThreadMarkdown copyCode', () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('puts one button on each fenced block, none on inline code, and none without the option', () => {
    const { container, unmount } = render(<LangProvider lang="fr"><ThreadMarkdown text={text} copyCode /></LangProvider>);
    expect(container.querySelectorAll('.md-code > pre')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Copier le code' })).toHaveLength(2);
    unmount();
    const plain = render(<LangProvider lang="fr"><ThreadMarkdown text={text} /></LangProvider>);
    expect(plain.container.querySelector('.md-code')).toBeNull();
    expect(plain.container.querySelectorAll('button')).toHaveLength(0);
  });

  it('copies the code as written, without the fence language or the final newline', async () => {
    render(<LangProvider lang="fr"><ThreadMarkdown text={text} copyCode /></LangProvider>);
    const [first, second] = screen.getAllByRole('button', { name: 'Copier le code' });
    await act(async () => { fireEvent.click(first!); });
    expect(writeText).toHaveBeenLastCalledWith('pnpm --filter desktop test:e2e -- e2e/workspace.spec.ts');
    await act(async () => { fireEvent.click(second!); });
    expect(writeText).toHaveBeenLastCalledWith('ligne 1\n\nligne 3');
  });

  it('says « Copié » for 1.5 s, in its title and a polite live region, its name unchanged', async () => {
    vi.useFakeTimers();
    const { container } = render(<LangProvider lang="fr"><ThreadMarkdown text={text} copyCode /></LangProvider>);
    const button = screen.getAllByRole('button', { name: 'Copier le code' })[0]!;
    const live = container.querySelector('.md-code-live')!;
    expect(live.getAttribute('aria-live')).toBe('polite');
    await act(async () => { fireEvent.click(button); });
    expect(button.getAttribute('title')).toBe('Copié');
    expect(button.getAttribute('aria-label')).toBe('Copier le code');
    expect(button.classList.contains('done')).toBe(true);
    expect(live.textContent).toBe('Copié');
    act(() => { vi.advanceTimersByTime(1499); });
    expect(button.getAttribute('title')).toBe('Copié');
    act(() => { vi.advanceTimersByTime(1); });
    expect(button.getAttribute('title')).toBe('Copier le code');
    expect(button.classList.contains('done')).toBe(false);
    expect(live.textContent).toBe('');
  });

  it('restarts the 1.5 s on a second copy, so « Copié » lasts 1.5 s after the last click', async () => {
    vi.useFakeTimers();
    render(<LangProvider lang="fr"><ThreadMarkdown text={text} copyCode /></LangProvider>);
    const button = screen.getAllByRole('button', { name: 'Copier le code' })[0]!;
    await act(async () => { fireEvent.click(button); });
    act(() => { vi.advanceTimersByTime(1000); });
    await act(async () => { fireEvent.click(button); });
    act(() => { vi.advanceTimersByTime(1499); });
    expect(button.getAttribute('title')).toBe('Copié');
    expect(button.classList.contains('done')).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(button.getAttribute('title')).toBe('Copier le code');
  });

  it('fails silently when the clipboard refuses', async () => {
    writeText.mockImplementation(() => Promise.reject(new Error('denied')));
    render(<LangProvider lang="fr"><ThreadMarkdown text={text} copyCode /></LangProvider>);
    const button = screen.getAllByRole('button', { name: 'Copier le code' })[0]!;
    await act(async () => { fireEvent.click(button); });
    expect(button.getAttribute('title')).toBe('Copier le code');
  });

  it('speaks English', async () => {
    render(<LangProvider lang="en"><ThreadMarkdown text={text} copyCode /></LangProvider>);
    const button = screen.getAllByRole('button', { name: 'Copy the code' })[0]!;
    await act(async () => { fireEvent.click(button); });
    expect(button.getAttribute('title')).toBe('Copied');
  });
});

// #71 part 2: every document opened in Desktop's reader beside the thread (the plan and the others) carries the same button.
describe('MarkdownDocument copyCode', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(() => Promise.resolve()) }, configurable: true });
  });

  it('puts the button on its fenced blocks only with the option', async () => {
    const none = () => {};
    const { container, unmount } = render(<LangProvider lang="fr"><MarkdownDocument text={text} onDocument={none} onHeadings={none} copyCode /></LangProvider>);
    expect(container.querySelectorAll('.ledge-document .md-code > pre')).toHaveLength(2);
    const button = screen.getAllByRole('button', { name: 'Copier le code' })[0]!;
    await act(async () => { fireEvent.click(button); });
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('pnpm --filter desktop test:e2e -- e2e/workspace.spec.ts');
    expect(button.getAttribute('title')).toBe('Copié');
    unmount();
    const plain = render(<LangProvider lang="fr"><MarkdownDocument text={text} onDocument={none} onHeadings={none} /></LangProvider>);
    expect(plain.container.querySelector('.md-code')).toBeNull();
  });
});
