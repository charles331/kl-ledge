import { Fragment, type ReactNode } from 'react';
import type { TokenAbsence } from '@ledge/fleet';
import { useI18n } from '../i18n/lang';

const NPM = 'npm i -g @paradow/ledge && systemctl --user restart ledge-daemon';
const GIT = 'cd <your Ledge clone> && git pull && pnpm install && pnpm --filter @paradow/ledge build && systemctl --user restart ledge-daemon';

/** A catalogue sentence with its `{name}` holes filled with code; a hole without a value stays as written. */
function withCode(text: string, values: Record<string, string>): ReactNode {
  return text.split(/(\{\w+\})/).map((part, i) => {
    const value = /^\{\w+\}$/.test(part) ? values[part.slice(1, -1)] : undefined;
    return value === undefined ? <Fragment key={i}>{part}</Fragment> : <code key={i}>{value}</code>;
  });
}

/**
 * Ledge Desktop's `wsl.exe` read found no daemon token (mockup docs/mockups/daemon-not-found). Read as root, it is almost
 * always a distro made with `wsl --import`: the notice gives the wsl.conf fix. Otherwise the app cannot tell a daemon
 * that never ran from another distro or an old daemon, and sends to `ledge setup`, which can. The commands are not translated.
 */
export function DaemonNotFound({ absence }: { absence: TokenAbsence }) {
  const { t } = useI18n();
  const c = t.daemonNotFound;
  if (absence.user === 'root') {
    const distro = absence.distro ?? c.root.distro;
    return (
      <div className="set-well warn" role="alert" style={{ margin: '12px 16px 0' }}>
        <strong>{c.root.title}</strong>
        <span>{withCode(c.root.body, { distro, user: 'root', import: 'wsl --import', conf: '/etc/wsl.conf' })}</span>
        <code style={{ display: 'block', whiteSpace: 'pre', padding: '4px 8px' }}>{`[user]\ndefault=${c.root.yourUser}`}</code>
        <span>{withCode(c.root.then, { distro })}</span>
        <code>{`wsl --terminate ${distro}`}</code>
      </div>
    );
  }
  const known = absence.user !== undefined && absence.distro !== undefined;
  return (
    <div className="set-well warn" role="alert" style={{ margin: '12px 16px 0' }}>
      <strong>{c.other.title}</strong>
      <span>{withCode(known ? c.other.body : c.other.bodyUnknown, { distro: absence.distro ?? '', user: absence.user ?? '', setup: 'ledge setup' })}</span>
      <span>{c.other.older}</span>
      <code>{NPM}</code>
      <span>{c.other.git}</span>
      <code>{GIT}</code>
    </div>
  );
}
