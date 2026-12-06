import type { JSX } from 'react';
import { DEFAULT_ISLAND_PREFS } from '@ledge/protocol';
import { FIXED_SHORTCUTS } from '@ledge/ui/globalShortcuts';
import { Button } from '@ledge/ui/ui/Button';
import { Kbd } from '@ledge/ui/ui/Kbd';
import { useI18n } from '../i18n/lang';
import { Card, Row } from './controls';
import { inactive, useShortcutsStatus } from './globalShortcuts';
import { shownKeys } from './Island';
import type { SettingsContext } from './SettingsPage';

/** Settings › Keyboard shortcuts (mockup docs/mockups/ledge-shortcuts.html, states 1 and 2): the ones the island registers across
 *  Windows (the reopen shortcut, set in Settings › Island where « Edit » goes, then Ctrl Alt N and Ctrl Alt T), each said « Inactif »
 *  when Windows did not give it to the island at startup; the island's own keys on an open card; then the app's own table
 *  (`t.shortcuts.rows`, Ctrl , first as in the mockup) and, with the IDE on, its tab keys (`t.shortcuts.ide`). */
export function Shortcuts({ ctx }: { ctx: SettingsContext }): JSX.Element {
  const { t } = useI18n();
  const c = t.settings.shortcuts;
  const status = useShortcutsStatus();
  const stored = (ctx.island ?? DEFAULT_ISLAND_PREFS).shortcut;
  const keys = shownKeys(stored, t.settings.island.keyNames);
  const rows = [...t.shortcuts.rows.filter(([k]) => k === 'Ctrl ,'), ...t.shortcuts.rows.filter(([k]) => k !== 'Ctrl ,')];
  const off = { reopen: inactive(status, 'reopen', stored), newSession: inactive(status, 'newSession', FIXED_SHORTCUTS.newSession), theme: inactive(status, 'theme', FIXED_SHORTCUTS.theme) };
  const tag = (on: boolean) => (on ? <span className="set-tag warn">{c.inactive}</span> : null);
  const warn = (on: boolean) => (on ? <span className="set-warn">{c.inactiveHint}</span> : undefined);
  return (
    <>
      <Card title={c.global} hint={c.globalNote}>
        <Row label={c.globalRows.island} hint={warn(off.reopen)}>
          <span className="set-inline"><Kbd>{keys}</Kbd>{tag(off.reopen)}
            <Button size="sm" variant="ghost" aria-label={c.editLabel} onClick={() => ctx.dispatch({ type: 'settings', section: 'island' })}>{c.edit}</Button></span>
        </Row>
        <Row label={c.globalRows.newSession} hint={warn(off.newSession)}><span className="set-inline"><Kbd>{FIXED_SHORTCUTS.newSession}</Kbd>{tag(off.newSession)}</span></Row>
        <Row label={c.globalRows.theme} hint={warn(off.theme)}><span className="set-inline"><Kbd>{FIXED_SHORTCUTS.theme}</Kbd>{tag(off.theme)}</span></Row>
      </Card>
      <Card title={c.island} hint={c.islandNote(keys)}>
        <Row label={c.islandRows.yn}><Kbd>Y / N</Kbd></Row>
        <Row label={c.islandRows.digits}><Kbd>1…9</Kbd></Row>
        <Row label={c.islandRows.open}><Kbd>O</Kbd></Row>
        <Row label={c.islandRows.dnd} hint={c.islandRows.dndHint}><Kbd>D</Kbd></Row>
        <Row label={c.islandRows.esc}><Kbd>{t.crumb.escape}</Kbd></Row>
      </Card>
      <Card title={c.title}>
        {rows.map(([k, label], i) => <Row key={i} label={label}><Kbd>{k}</Kbd></Row>)}
      </Card>
      <Card title={t.shortcuts.ide.title}>
        {t.shortcuts.ide.rows.map(([k, label], i) => <Row key={i} label={label}><Kbd>{k}</Kbd></Row>)}
      </Card>
      <p className="set-footnote">{c.note}</p>
    </>
  );
}
