import { createSoundPrefs } from '@ledge/ui/sounds/preferences';
export * from '@ledge/ui/sounds/preferences';

// The island has no sound settings of its own: it follows Desktop's (`desktop.sounds`, `desktop.notify`, off until turned on),
// the only ones a screen sets. Its old `ledge.sounds` key, on by default and set by nothing, kept it playing with the sounds off.
export const { loadFinished, loadSounds, setFinished, setSounds, resetSoundPrefsForTests, useSoundPrefs } = createSoundPrefs('desktop', { finishedKey: 'desktop.notify', enabled: false });
