import { useI18n } from '../../../i18n/lang';

/** The words of an error code as the board says them (`errors`), the code itself when it has none. A read (the board, the archive, a
 *  card's detail) says `stopped` where a gesture says `openrig_stopped`: the same words. */
export function useErrorText(): (code: string | undefined) => string {
  const { t } = useI18n();
  const e = t.ide.openrigPage.missions.errors;
  return code => (code ? e[code === 'stopped' ? 'openrig_stopped' : code] ?? code : '');
}

/** Why the board or its archive could not be read, in place of it: the machine or its Ledge first, then OpenRig stopped by its owner, as
 *  the sidebar's menu and Topologie say it; anything else is an OpenRig that does not answer. */
export function useReadError(): (code: string) => string {
  const { t } = useI18n();
  const e = t.ide.openrigPage.missions.errors;
  return code => (code === 'offline' ? t.openrig.offline : code === 'outdated' ? t.openrig.outdated : code === 'stopped' ? e.openrig_stopped : e.unreachable) ?? code;
}
