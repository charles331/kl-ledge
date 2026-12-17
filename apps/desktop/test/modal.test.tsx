import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { LangProvider } from '../src/i18n/lang';
import { Modal } from '../src/shell/Modal';

const setup = () => {
  const onClose = vi.fn();
  render(<LangProvider lang="en"><Modal title="New session" onClose={onClose}><textarea aria-label="First message" defaultValue="a long first message" /></Modal></LangProvider>);
  const backdrop = document.querySelector('.modal-backdrop')!;
  return { onClose, backdrop, field: screen.getByRole('textbox', { name: 'First message' }) };
};

describe('Modal backdrop', () => {
  it('closes on a press that starts and ends on the backdrop', () => {
    const { onClose, backdrop } = setup();
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open when a selection started in a field is released on the backdrop', () => {
    const { onClose, backdrop, field } = setup();
    // The browser sends the click to the common ancestor of the press and the release: the backdrop itself.
    fireEvent.pointerDown(field);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'New session' })).toBeInTheDocument();
  });

  it('stays open on a click inside the box', () => {
    const { onClose, field } = setup();
    fireEvent.pointerDown(field);
    fireEvent.click(field);
    expect(onClose).not.toHaveBeenCalled();
  });
});
