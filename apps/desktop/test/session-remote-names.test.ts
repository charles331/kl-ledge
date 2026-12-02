// « voir son fil » on a sender from another machine (#81): which Desktop machine an address's machine part names.
import { describe, expect, it } from 'vitest';
import type { PeerStatus } from '@ledge/protocol';
import { machineNamed, machineNames } from '../src/session/remote';

const out = (address: string, label = address): PeerStatus => ({ address, label, direction: 'out', state: 'linked', rows: [] });

describe('machineNames / machineNamed', () => {
  it('a label the daemon writes as the address names its machine, in a local thread', () => {
    const names = machineNames({ name: 'PC', machines: [out('VM')] }, [{ id: 'local', label: 'Local' }, { id: 'vm', label: 'VM' }]);
    expect(machineNamed('VM', 'local', names)).toBe('vm');
    expect(machineNamed('NAS', 'local', names)).toBeUndefined();
  });

  it('a label that cannot be an address: the daemon writes the id, which names the machine', () => {
    const names = machineNames({ name: 'PC', machines: [out('vm_1', 'VM dev')] }, [{ id: 'local', label: 'Local' }, { id: 'vm_1', label: 'VM dev' }]);
    expect(machineNamed('vm_1', 'local', names)).toBe('vm_1');
    expect(machineNamed('VM dev', 'local', names)).toBeUndefined();
  });

  it('two machines with one label: the daemon writes each by its id, and a label alone is never guessed', () => {
    const machines = [{ id: 'local', label: 'Local' }, { id: 'vm_a', label: 'VM' }, { id: 'vm_b', label: 'VM' }];
    expect(machineNamed('vm_a', 'local', machineNames({ name: 'PC', machines: [out('vm_a', 'VM'), out('vm_b', 'VM')] }, machines))).toBe('vm_a');
    expect(machineNamed('VM', 'local', machineNames({ name: 'PC', machines: [out('VM')] }, machines))).toBeUndefined();
  });

  it('a machine that declared this one is not a machine Desktop follows', () => {
    const names = machineNames({ name: 'PC', machines: [{ ...out('NAS'), direction: 'in' }] }, [{ id: 'local', label: 'Local' }, { id: 'nas', label: 'NAS' }]);
    expect(machineNamed('NAS', 'local', names)).toBeUndefined();
  });

  it('in another machine’s thread, only this machine’s own name is known: it names the local machine', () => {
    const names = machineNames({ name: 'PC', machines: [out('VM'), out('NAS')] }, [{ id: 'local', label: 'Local' }, { id: 'vm', label: 'VM' }, { id: 'nas', label: 'NAS' }]);
    expect(machineNamed('PC', 'vm', names)).toBe('local');
    // The VM names NAS as it likes: this daemon's name for NAS says nothing there.
    expect(machineNamed('NAS', 'vm', names)).toBeUndefined();
    expect(machineNamed('PC', 'local', names)).toBeUndefined();
    expect(machineNamed('PC', 'vm', machineNames(null, []))).toBeUndefined();
  });
});
