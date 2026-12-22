import { createContext, useContext } from 'react';
import { isNative } from './state';

/** Whether a session's documents open (its document cards, the paths its messages link, a request's source file). Windows
 *  without WSL leaves them out for this PC's sessions (docs/mockups/ledge-windows-native.md §7: their paths and reads are
 *  Linux-only today); SessionPage sets it, everything under it reads it. */
export const DocumentsOpen = createContext(true);
export const useDocumentsOpen = (): boolean => useContext(DocumentsOpen);

/** A session's documents open unless it runs on this PC in native mode. */
export const documentsOpenFor = (machineId: string | undefined): boolean => !(isNative() && (machineId ?? 'local') === 'local');
