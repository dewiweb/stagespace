/// Items du menu contextuel zone (scène 3D) — parallèle exact du menu
/// objet : les ops live de la zone accessibles là où on la voit. Enable/
/// Disable est l'interaction live première (busking sans détruire) ;
/// Edit délègue au panneau FX via le store (le viewer ne connaît pas le
/// panneau) ; Remove est immédiat — le clic menu est délibéré, contrairement
/// au × du panneau voisin des boutons d'édition.
import type { ContextMenuItem } from '../components/ui/ContextMenu';
import { useGraphStore } from '../store/useGraphStore';
import { zoneToParams } from '../store/slices/spatialFxSlice';
import { toast } from './toast-helpers';
import type { Zone } from '../store/slices/spatialFxSlice';

function zoneCenter(z: Zone): [number, number, number] {
  if (z.shape.shape === 'sphere') return z.shape.center;
  if (z.shape.shape === 'box') {
    return [
      (z.shape.min[0] + z.shape.max[0]) / 2,
      (z.shape.min[1] + z.shape.max[1]) / 2,
      (z.shape.min[2] + z.shape.max[2]) / 2,
    ];
  }
  return [0, 0, 0];
}

export function buildZoneMenuItems(zone: Zone): ContextMenuItem[] {
  const s = useGraphStore.getState;
  const label = zone.name || 'zone';
  return [
    {
      label: `Edit in panel — « ${label} »`,
      title: 'Load this zone into the Spatial FX panel form',
      onClick: () => {
        s().setSelectedZoneId(zone.id);
        s().setEditZoneRequestId(zone.id);
      },
    },
    {
      label: zone.enabled ? `Disable — « ${label} »` : `Enable — « ${label} »`,
      title: 'Live toggle without destroying the zone — the first busking interaction',
      onClick: () => {
        const z = { ...zone, enabled: !zone.enabled };
        s()
          .updateZone(zone.id, zoneToParams(z, zoneCenter(z)))
          .then(() => toast.success(zone.enabled ? `Zone « ${label} » disabled` : `Zone « ${label} » enabled`))
          .catch((e) => toast.error(`Zone toggle failed: ${e}`));
      },
    },
    {
      label: `Remove — « ${label} »`,
      title: 'Delete this zone immediately',
      onClick: () => {
        const st = s();
        if (st.selectedZoneId === zone.id) st.setSelectedZoneId(null);
        st.removeZone(zone.id)
          .then(() => toast.info(`Zone « ${label} » removed`))
          .catch((e) => toast.error(`Zone removal failed: ${e}`));
      },
    },
  ];
}
