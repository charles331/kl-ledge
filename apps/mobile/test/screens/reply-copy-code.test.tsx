import { act, fireEvent, render, screen } from '@testing-library/react';
import { parseMarkdown } from '@ledge/ui/documents/mdast';
import { parseReply } from '@ledge/ui/reply/parse';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLang } from '../../src/copy';
import { ReplyView } from '../../src/ui/ReplyView';

const reply = 'Le typecheck repasse.\n\nPour le relancer seul :\n\n```sh\npnpm --filter desktop typecheck\n```\n\nEt `inline`.';

// #71 part 2: an agent's reply on the phone (ledge-phone-copy-code-*.png): each code block carries a copy button, always shown.
describe('a code block in a reply on the phone', () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });
  afterEach(() => { vi.useRealTimers(); setLang('fr'); });

  it('has one button, none on inline code, and copies the code as written', async () => {
    const { container } = render(<ReplyView doc={parseReply(reply)} />);
    expect(container.querySelectorAll('pre')).toHaveLength(1);
    const button = screen.getByRole('button', { name: 'Copier le code' });
    await act(async () => { fireEvent.click(button); });
    expect(writeText).toHaveBeenLastCalledWith('pnpm --filter desktop typecheck');
  });

  it('says « Copié » in the button for 1.5 s after the last tap, announced politely, its name unchanged', async () => {
    vi.useFakeTimers();
    const { container } = render(<ReplyView doc={parseReply(reply)} />);
    const button = screen.getByRole('button', { name: 'Copier le code' });
    const live = container.querySelector('[aria-live="polite"]')!;
    await act(async () => { fireEvent.click(button); });
    expect(button.textContent).toBe('Copié');
    expect(live.textContent).toBe('Copié');
    act(() => { vi.advanceTimersByTime(1000); });
    await act(async () => { fireEvent.click(button); });
    act(() => { vi.advanceTimersByTime(1499); });
    expect(button.textContent).toBe('Copié');
    expect(button.getAttribute('aria-label')).toBe('Copier le code');
    act(() => { vi.advanceTimersByTime(1); });
    expect(button.textContent).toBe('');
    expect(live.textContent).toBe('');
  });

  it('copies the block as written, trailing spaces and blank lines kept as Desktop does, while showing it as before', async () => {
    const md = 'Les données :\n\n```text\nnom  \tvaleur  \n\nfin   \n\n```';
    const { container } = render(<ReplyView doc={parseReply(md)} />);
    expect(container.querySelector('pre')!.textContent).toBe('nom  \tvaleur  \n\nfin');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copier le code' })); });
    const desktop = (parseMarkdown(md).children.find(n => n.type === 'code') as { value: string }).value;
    expect(desktop).toBe('nom  \tvaleur  \n\nfin   \n');
    expect(writeText).toHaveBeenLastCalledWith(desktop);
  });

  it('copies a four-backtick block whole, its inner ``` lines included, as Desktop does', async () => {
    const md = 'Le README :\n\n````md\nouter\n```js\ninner\n```\nend\n````';
    const { container } = render(<ReplyView doc={parseReply(md)} />);
    expect(container.querySelectorAll('pre')).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copier le code' })); });
    const desktop = (parseMarkdown(md).children.find(n => n.type === 'code') as { value: string }).value;
    expect(desktop).toBe('outer\n```js\ninner\n```\nend');
    expect(writeText).toHaveBeenLastCalledWith(desktop);
  });

  it('copies a block holding a four-space ``` whole, as Desktop does', async () => {
    const md = 'Le script :\n\n```\nstart\n    ```\nend\n```';
    const { container } = render(<ReplyView doc={parseReply(md)} />);
    expect(container.querySelectorAll('pre')).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copier le code' })); });
    const desktop = (parseMarkdown(md).children.find(n => n.type === 'code') as { value: string }).value;
    expect(desktop).toBe('start\n    ```\nend');
    expect(writeText).toHaveBeenLastCalledWith(desktop);
  });

  it('stays quiet when the clipboard refuses', async () => {
    writeText.mockImplementation(() => Promise.reject(new Error('denied')));
    render(<ReplyView doc={parseReply(reply)} />);
    const button = screen.getByRole('button', { name: 'Copier le code' });
    await act(async () => { fireEvent.click(button); });
    expect(button.textContent).toBe('');
  });

  it('speaks English', async () => {
    setLang('en');
    render(<ReplyView doc={parseReply(reply)} />);
    const button = screen.getByRole('button', { name: 'Copy the code' });
    await act(async () => { fireEvent.click(button); });
    expect(button.textContent).toBe('Copied');
  });
});
