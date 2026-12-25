import { createContext, useContext } from 'react';
import type { Mockup, MockupFile } from '@ledge/protocol';
import { useI18n } from '../i18n/lang';
import { openFolder, openUrlChecked, windowsPath } from '../tauri/bridge';
import type { WorkspaceStore } from '../workspace/store';

/** What the mockup gestures need from the app: its toast and its workspace (App provides it around the IDE). */
export interface MockupsEnv { notify(text: string): void; store: WorkspaceStore | null }
export const MockupsContext = createContext<MockupsEnv>({ notify: () => {}, store: null });

export interface MockupActions {
  /** « Navigateur », « Ouvrir dans le navigateur »: the served page in the Windows browser; a failure is a 6 s toast (card 6). */
  browser(m: Mockup | MockupFile): Promise<void>;
  /** « Copier le chemin »: the absolute path as Windows opens it (`\\wsl.localhost\<distro>\…`), or as it is on another machine. */
  copy(m: Mockup | MockupFile): void;
  /** « Ouvrir le dossier » (card 5): a canvas's folder in the Windows Explorer; a failure is a 6 s toast. */
  folder(m: Mockup): Promise<void>;
}

/** The row's and the preview's gestures, with the app's toast: one hook for the session's tab and the mission card's Livrables.
 *  `remote`: the mockups are on another machine, whose files this PC's Windows has no path for. */
export function useMockupActions(remote = false): MockupActions {
  const { notify } = useContext(MockupsContext);
  const c = useI18n().t.mockups;
  return {
    async browser(m) {
      if (!m.url) return;
      // Windows' own reason is technical (« open url: … »): the mockup's words say it plainly.
      if (await openUrlChecked(m.url)) notify(c.browserFailed(c.windowsSilent));
    },
    copy(m) {
      void (async () => {
        const path = remote ? m.path : await windowsPath(m.path);
        if (!navigator.clipboard) return;
        await navigator.clipboard.writeText(path);
        notify(c.copied(path));
      })().catch(() => {});
    },
    async folder(m) {
      const dir = m.dir ?? m.path.slice(0, m.path.lastIndexOf('/'));
      if (!dir) return;
      if (await openFolder(dir)) notify(c.folderFailed(c.windowsSilent));
    }
  };
}
