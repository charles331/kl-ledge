import { beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { DEFAULT_DICTATION, resetDictationPrefsForTests, useDictationPrefs } from '../src/voice/prefs';

beforeEach(() => { localStorage.clear(); resetDictationPrefsForTests(); });

describe('dictation prefs', () => {
  it('defaults when storage is empty or corrupt', () => {
    expect(renderHook(() => useDictationPrefs()).result.current.prefs).toEqual(DEFAULT_DICTATION);
    localStorage.setItem('ledge.dictation', '{not json');
    resetDictationPrefsForTests();
    expect(renderHook(() => useDictationPrefs()).result.current.prefs).toEqual(DEFAULT_DICTATION);
  });

  it('ignores unknown keys and wrongly typed values', () => {
    localStorage.setItem('ledge.dictation', JSON.stringify({ enabled: true, model: 'huge', surprise: 1, vocabulary: ['Ledge', 3] }));
    resetDictationPrefsForTests();
    const { prefs } = renderHook(() => useDictationPrefs()).result.current;
    expect(prefs).toEqual({ ...DEFAULT_DICTATION, enabled: true, vocabulary: ['Ledge'] });
    expect(prefs).not.toHaveProperty('surprise');
  });

  it('setPrefs persists and notifies other hooks', () => {
    const a = renderHook(() => useDictationPrefs());
    const b = renderHook(() => useDictationPrefs());
    act(() => a.result.current.setPrefs({ enabled: true, lang: 'fr' }));
    expect(b.result.current.prefs).toMatchObject({ enabled: true, lang: 'fr', model: 'turbo' });
    expect(JSON.parse(localStorage.getItem('ledge.dictation')!)).toMatchObject({ enabled: true, lang: 'fr' });
  });
});
