import { useEffect, useRef, useState } from 'react';
import { Button } from '@ledge/ui/ui/Button';
import { Icon, ICONS } from '@ledge/ui/ui/icons';
import { useI18n } from '../i18n/lang';
import { openUrl, restartNativeDaemon, watchNativeDaemon } from '../tauri/bridge';
import { isNative, type NativeDaemonState } from './state';

/** The log the supervisor writes, as a user's PC names it (the mockup's fixed text; LEDGE_HOME moves it only on a developer's). */
const LOG = '%USERPROFILE%\\.ledge\\desktop.log';
/** The « sans WSL » installer, latest release (the release's alias, mockup §9). */
export const NO_WSL_SETUP = 'https://github.com/kl-ledge/ledge/releases/latest/download/Ledge.Desktop_x64-no-wsl-setup.exe';

/** The normal installer on a PC with no WSL (mockup §9, scene 9): it says so and offers the « sans WSL » one, instead of a daemon
 *  that keeps stopping (the supervisor still retries behind it). */
export function NoWslNotice() {
  const { t } = useI18n();
  const n = t.native.noWsl;
  return (
    <div className="set-well warn" role="alert" style={{ margin: '12px 16px 0', flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', textAlign: 'left' }}>
      <Icon d={ICONS.warning.d} size={14} />
      <span style={{ flex: 1 }}><strong>{n.title}</strong><br />{n.body}</span>
      <Button size="sm" variant="primary" onClick={() => openUrl(NO_WSL_SETUP)}>{n.download}</Button>
    </div>
  );
}

/** The daemon Desktop runs on this PC (native mode only; always `null` in WSL mode). `onRestarted` runs when it comes back
 *  after having stopped, for the « Ledge a redémarré » notice. */
export function useNativeDaemon(onRestarted: () => void): NativeDaemonState | null {
  const [state, setState] = useState<NativeDaemonState | null>(null);
  const restarted = useRef(onRestarted);
  restarted.current = onRestarted;
  useEffect(() => {
    if (!isNative()) return;
    let stopped = false;
    return watchNativeDaemon(next => {
      // Back after a stop, through a new start or straight: the sessions kept running, and the notice says so.
      if (next?.state === 'stopped') stopped = true;
      else if (next?.state === 'running' && stopped) { stopped = false; restarted.current(); }
      setState(next);
    });
  }, []);
  return state;
}

/** Whole seconds left until `at`, at least 1, counted down each second. */
function useSecondsTo(at: number | null): number {
  const left = () => (at === null ? 0 : Math.max(1, Math.ceil((at - Date.now()) / 1000)));
  const [s, setS] = useState(left);
  useEffect(() => {
    setS(left());
    if (at === null) return;
    const id = setInterval(() => setS(left()), 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);
  return s;
}

/** The notice above the editor while this PC's daemon is not there (mockup scenes 1 and 8): starting, or stopped with the
 *  seconds before Desktop restarts it and « Relancer maintenant ». Nothing once it runs. */
export function NativeNotice({ state }: { state: NativeDaemonState | null }) {
  const { t } = useI18n();
  const n = t.native;
  const seconds = useSecondsTo(state?.state === 'stopped' ? state.retryAt : null);
  if (state?.state === 'starting') return (
    <div className="set-well" role="status" style={{ margin: '12px 16px 0' }}>
      <span className="ledge-spin"><Icon d={ICONS.refresh.d} size={14} /></span>
      <span><strong>{n.start.title}</strong><br />{n.start.body}</span>
    </div>
  );
  if (state?.state === 'stopped') return (
    <div className="set-well warn" role="alert" style={{ margin: '12px 16px 0', flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', textAlign: 'left' }}>
      <Icon d={ICONS.warning.d} size={14} />
      <span><strong>{n.down.title}</strong><br />{n.down.body(seconds)}<br />{n.down.log} <code>{LOG}</code></span>
      <Button size="sm" variant="outline" onClick={restartNativeDaemon}>{n.down.now}</Button>
    </div>
  );
  return null;
}
