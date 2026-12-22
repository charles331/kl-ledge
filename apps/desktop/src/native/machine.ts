import { isNative } from './state';

/** This PC's machine as Windows without WSL names it (docs/mockups/ledge-windows-native.md §6): the daemon's untouched default
 *  « Local » reads « Ce PC » / « This PC »; a name the person gave stays. Any other machine, or WSL mode, keeps its label. */
export function machineLabel(id: string, label: string, thisPc: string): string {
  return isNative() && id === 'local' && label === 'Local' ? thisPc : label;
}
