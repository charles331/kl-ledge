import { createContext, useContext, type JSX } from 'react';
import { ProjectMachineTag } from '../shell/sidebar/Tree';

/** Another machine's project, by its id in the tree (`machine:id`): that machine's label; null for this PC's. */
export const ProjectMachines = createContext<(projectId: string) => string | null>(() => null);

/** The machine mark after the name of another machine's project, wherever the atelier names a project (design-ux,
 *  qitem-20261221194014: the atelier and the tree never contradict each other). Nothing for this PC's. */
export function ProjectMark({ id }: { id: string }): JSX.Element | null {
  const label = useContext(ProjectMachines)(id);
  return label ? <ProjectMachineTag label={label} /> : null;
}
