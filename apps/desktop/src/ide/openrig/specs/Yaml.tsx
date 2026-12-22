import type { JSX } from 'react';
import type { SpecDetail } from '@ledge/protocol';
import { useI18n } from '../../../i18n/lang';
import { excerptOf } from './model';

/** The file as it is written. */
export const Yaml = ({ text }: { text: string }): JSX.Element => <pre className="inf-code spc-code" tabIndex={0}>{text}</pre>;

/** A file Ledge cannot read as a spec: why, and where. */
export function Broken({ entry, yaml }: Pick<SpecDetail, 'entry' | 'yaml'>): JSX.Element {
  const c = useI18n().t.ide.openrigPage.specs.broken;
  const { line, message } = entry.unreadable ?? { message: '' };
  const why = Object.hasOwn(c.why, message) ? c.why[message]! : message;
  const near = line === undefined ? '' : excerptOf(yaml, line);
  return (
    <>
      <div className="inf-bar bad" role="alert"><span><b>{c.title}</b> {line === undefined ? why : c.line(line, why)}</span></div>
      {near && <Yaml text={near} />}
      <p className="spc-note">{c.again}</p>
    </>
  );
}
