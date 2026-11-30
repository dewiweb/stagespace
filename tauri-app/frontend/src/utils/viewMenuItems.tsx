/// Items "vue" des menus contextuels viewers (A3.2) — toggles
/// trajectoires/idle accessibles au clic-droit sur le canvas vide,
/// en plus du menu View et des raccourcis T/I. Une seule liste
/// partagée : radar 2D et scène 3D ne divergent pas.
import type { ContextMenuItem } from '../components/ui/ContextMenu';
import { useGraphStore } from '../store/useGraphStore';

export function buildViewMenuItems(): ContextMenuItem[] {
  const gs = useGraphStore.getState();
  return [
    {
      label: `${gs.viewerTrajectories ? '✓ ' : ''}Trajectories (T)`,
      onClick: () => gs.setViewerTrajectories(!gs.viewerTrajectories),
    },
    {
      label: `${gs.viewerShowIdle ? '✓ ' : ''}Show idle objects (I)`,
      onClick: () => gs.setViewerShowIdle(!gs.viewerShowIdle),
    },
    {
      label: `${gs.viewerShowZones ? '✓ ' : ''}Show zones (Z)`,
      onClick: () => gs.setViewerShowZones(!gs.viewerShowZones),
    },
  ];
}
