import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import { App } from '../src/App';

class SilentSocket {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  readyState = 0;
  send() {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

describe('App theme', () => {
  beforeEach(() => { vi.stubGlobal('WebSocket', SilentSocket); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('defaults to dark, and Ctrl+Alt+T switches Desktop’s theme', () => {
    localStorage.clear();
    render(<App />);
    expect(document.documentElement.dataset.theme).toBe('dark');
    fireEvent.keyDown(window, { key: 't', ctrlKey: true, altKey: true });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('desktop.theme')).toBe('light');
  });

  it('wears Desktop’s theme and follows it', () => {
    localStorage.clear();
    localStorage.setItem('desktop.theme', 'light');
    localStorage.setItem('ledge.theme', 'dark');   // the island's former key no longer counts
    render(<App />);
    expect(document.documentElement.dataset.theme).toBe('light');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'desktop.theme', newValue: 'dark' })); });
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

});
