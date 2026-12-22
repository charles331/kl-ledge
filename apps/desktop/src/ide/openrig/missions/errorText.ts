import { useI18n } from '../../../i18n/lang';

/** The words of an error code as the board says them (`errors`), the code itself when it has none. */
export function useErrorText(): (code: string | undefined) => string {
  const { t } = useI18n();
  const e = t.ide.openrigPage.missions.errors;
  return code => (code ? e[code] ?? code : '');
}
