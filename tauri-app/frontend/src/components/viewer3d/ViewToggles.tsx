/// Toggles de visibilité en overlay dans les viewers (A3.1) — deux
/// micro-boutons dans la famille des contrôles de vue (top/front/side) :
/// T = trajectoires, I = objets idle. L'état actif est teinté accent,
/// le raccourci clavier est rappelé dans le title. Même composant en
/// toolbar 3D et en coin du radar — un seul geste à apprendre.
import React from 'react';
import { Waypoints, Eye, Box } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';

export const ViewToggles: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const traj = useGraphStore((s) => s.viewerTrajectories);
  const setTraj = useGraphStore((s) => s.setViewerTrajectories);
  const idle = useGraphStore((s) => s.viewerShowIdle);
  const setIdle = useGraphStore((s) => s.setViewerShowIdle);
  const zones = useGraphStore((s) => s.viewerShowZones);
  const setZones = useGraphStore((s) => s.setViewerShowZones);
  const cls = (on: boolean) =>
    `${compact ? 'px-1 py-0.5' : 'px-1.5 py-0.5'} text-[10px] rounded flex items-center gap-0.5 transition-colors ${
      on ? 'bg-stagespace-accent text-white' : 'bg-gray-800/70 text-gray-400 hover:text-gray-200'
    }`;
  return (
    <>
      <button
        className={cls(traj)}
        onClick={() => setTraj(!traj)}
        title={`Trajectories — move paths in 3D viewers (T) — currently ${traj ? 'on' : 'off'}`}
      >
        <Waypoints size={10} />{!compact && ' Traj'}
      </button>
      <button
        className={cls(idle)}
        onClick={() => setIdle(!idle)}
        title={`Show idle objects — tracks not in a move stay visible (I) — currently ${idle ? 'on' : 'off'}`}
      >
        <Eye size={10} />{!compact && ' Idle'}
      </button>
      <button
        className={cls(zones)}
        onClick={() => setZones(!zones)}
        title={`Show zone wireframes — spatial effect regions (Z) — currently ${zones ? 'on' : 'off'}`}
      >
        <Box size={10} />{!compact && ' Zones'}
      </button>
    </>
  );
};
