import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { safeInvoke as invoke } from '../../utils/tauri';
import { useGraphStore } from '../../store/useGraphStore';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';
import { toThree } from '../../utils/coords';
import { trackHue } from '../../utils/trackColor';
import { prepareGraphForSave } from '../nodeParamSchema';
import { computeTrackIndices } from '../../store/slices/moveSlotsTypes';
import type { OfflineFormationCentroid } from '../../utils/formationVisual';


interface TrajectoryVisualizationProps {
  sceneRef: React.RefObject<THREE.Scene | null>;
  objectsRef: React.RefObject<THREE.Mesh[]>;
  isPlaying: boolean;
  hasMovements: boolean;
  nObjects: number;
  /// Passe à true quand useRenderLoop a créé la scène — dep de l'effet :
  /// sans lui, le composant (enfant) s'exécute avant la création de la
  /// scène au mount et ses early-returns ne sont jamais relancés.
  sceneReady: boolean;
  /// Centroïde échantillonné offline du slot stoppé en édition — partagé
  /// impérativement avec le render loop (pas de re-render React).
  offlineCentroidRef: React.MutableRefObject<OfflineFormationCentroid>;
  /// Lignes de trajectoire — partagées avec l'épine d'entrée : pendant un
  /// drag de translation de formation, elles suivent le même delta que le
  /// handle (la forme ne change pas — pas de resampling à 60fps).
  pathLinesRef: React.MutableRefObject<THREE.Line[]>;
}

/**
 * Visualisation des trajectoires — échantillonne le runtime et dessine des lignes 3D.
 * Se déclenche à la compilation, au changement de macros (debounce 200ms), ou au changement d'objets.
 * Extrait de Scene3D.
 */
export const TrajectoryVisualization: React.FC<TrajectoryVisualizationProps> = ({
  sceneRef, objectsRef, isPlaying, hasMovements, nObjects, sceneReady, offlineCentroidRef, pathLinesRef,
}) => {
  const cancelRef = useRef<(() => void) | null>(null);
  /// Dedup d'appels : un sample en vol ne s'empile pas (les engines à état
  /// paient une resim par sampling — empiler saturait le pool backend).
  const inFlightRef = useRef(false);
  const dirtyRef = useRef(false);
  const showTrajectories = useGraphStore((s) => s.viewerTrajectories);
  const macros = useGraphStore((s) => s.macros);
  const graphCompileVersion = useGraphStore((s) => s.graphCompileVersion);
  const movements = useGraphStore((s) => s.movements);
  const editingSlotId = useGraphStore((s) => s.editingSlotId);
  const moveSlots = useGraphStore((s) => s.moveSlots);
  const currentAnim = useMoveEditorStore((s) => s.current);

  // Trouver le movementId du slot sélectionné
  const selectedMovementId = editingSlotId
    ? moveSlots.find((s) => s.id === editingSlotId)?.movementId ?? null
    : null;
  // Décision design (docs/design/trajectory-visibility.md) : union des
  // sources — TOUS les movements actifs + le slot édité — le focus
  // historique masquait les autres slots en jeu pendant l'édition.
  // movements a déjà une identité stable (zustand) — pas de memo.
  const movementsToShow = movements;

  // Slot en édition SANS movement actif — la trajectoire doit rester
  // visible quand le move est stoppé (handover 2c) : la forme est une
  // fonction pure du graphe, le sampling offline compile transitoirement.
  const stoppedEditingSlot = useMemo(() => {
    if (!editingSlotId || selectedMovementId) return null;
    return moveSlots.find((s) => s.id === editingSlotId) ?? null;
  }, [editingSlotId, selectedMovementId, moveSlots]);

  const macrosKey = `${macros.speed},${macros.scale},${macros.shiftX},${macros.shiftY},${macros.shiftZ},${macros.yaw},${macros.pitch},${macros.roll},${macros.radius_scale},${macros.height_offset}`;
  const movementIdsKey = movementsToShow.map((m) => m.id).join(',');
  // animKey capture tous les params qui affectent la forme du path (live ou non)
  const animKey = [
    JSON.stringify(currentAnim.graph_json),
    currentAnim.duration,
    currentAnim.scale,
    currentAnim.offset_x, currentAnim.offset_y, currentAnim.offset_z,
    currentAnim.yaw, currentAnim.pitch, currentAnim.roll,
    currentAnim.phase_spread,
    currentAnim.direction, currentAnim.loop_mode,
    JSON.stringify(currentAnim.assignments.map((a) => `${a.track_id}:${a.depth}`)),
  ].join(',');

  useEffect(() => {
    // Purge AVANT tout early-return — sinon les derniers chemins dessinés
    // restent dans la scène indéfiniment après un stop-all (ghost lines).
    const clearLines = () => {
      pathLinesRef.current.forEach((l) => {
        l.removeFromParent();
        l.geometry.dispose();
        (l.material as THREE.Material).dispose();
      });
      pathLinesRef.current = [];
    };
    // Pref View menu : trajectoires masquées → purge + aucun sampling
    // des moves live (le sampling coûte des resim aux engines à état).
    // EXCEPTION : le slot stoppé désigné doit être samplé même lignes
    // cachées — le handle reste manipulable et son centroïde offline est
    // une donnée de la formation, pas un ornement de la trajectoire.
    const needsOfflineCentroid = !!stoppedEditingSlot?.graphJson;
    const drawsAnything = showTrajectories && !!(isPlaying || hasMovements || stoppedEditingSlot?.graphJson);
    if (!drawsAnything && !needsOfflineCentroid) {
      clearLines();
      offlineCentroidRef.current = { slotId: null, position: null };
      return;
    }
    if (!stoppedEditingSlot) {
      offlineCentroidRef.current = { slotId: null, position: null };
    }

    let cancelled = false;
    let timer = 0;
    let tries = 0;
    // La scène et les objets n'existent pas forcément à l'exécution de cet
    // effet (les effets enfants courent avant les hooks du parent) : on
    // réessaie borné au lieu d'abandonner — sinon les paths restaient
    // silencieusement absents jusqu'au prochain changement de dep.
    const attempt = () => {
      if (cancelled) return;
      const scene = sceneRef.current;
      if (!scene || !objectsRef.current || objectsRef.current.length === 0) {
        if (tries++ < 20) timer = window.setTimeout(attempt, 150);
        return;
      }
      // Pas de purge ici — le swap-on-ready de la passe la remplace :
      // purger maintenant recréerait le clignotement pendant les drags.
      // Les cas « plus rien à dessiner » purgent dans leurs early-returns.

      const fetchTrajectory = async () => {
        try {
          const nObjs = objectsRef.current?.length ?? 0;
          const nSamples = 128;

          // Une SEULE passe unifiée (docs/design/trajectory-visibility.md) :
          // union des sources — TOUS les movements actifs + le slot édité
          // stoppé. Avant : branches mutuellement exclusives + focus qui
          // masquait les trajectoires des autres slots en jeu pendant
          // l'édition.
          if (inFlightRef.current) {
            dirtyRef.current = true;
            return;
          }
          inFlightRef.current = true;
          // Swap-on-ready : les lignes de la génération précédente restent
          // visibles pendant tout le sampling — la purge n'arrive qu'au
          // moment où la nouvelle génération est complète. Pendant un drag
          // continu (macros écrites en flux), la trajectoire ne disparaît
          // plus : elle suit en retard d'un sampling au lieu de clignoter.
          const nextLines: THREE.Line[] = [];
          let swapReady = false;
          try {
            // 1. Playing movements — UN invoke batché par move
            //    (sample_movement_trajectories retourne tous les paths avec
            //    leur track_index global).
            if (hasMovements && movementsToShow.length > 0) {
              const durationNode = useGraphStore.getState().nodes.find((n) => n.data.type === 'Duration');
              const duration = Number(durationNode?.data.params?.duration ?? 4.0);
              for (const movement of movementsToShow) {
                if (cancelled) return;
                try {
                  const paths = await invoke<Array<{ track_index: number; points: Array<[number, number, number, number]> }>>(
                    'sample_movement_trajectories',
                    { movementId: movement.id, nSamples, duration },
                  );
                  for (const path of paths) {
                    if (cancelled) return;
                    if (path.points.length < 2) continue;

                    const points = path.points.map((s) => {
                      const [tx, ty, tz] = toThree(s[1], s[2], s[3]);
                      return new THREE.Vector3(tx, ty, tz);
                    });
                    const geo = new THREE.BufferGeometry().setFromPoints(points);
                    // Teinte par track_index global — stable entre moves.
                    // Dimming (décision design 3) : sélection d'édition
                    // active → son move pleine opacité, les autres en
                    // retrait mais visibles (awareness collision).
                    const opacity = editingSlotId
                      ? movement.id === selectedMovementId ? 0.55 : 0.15
                      : movement.is_preview ? 0.2 : 0.35;
                    const hue = trackHue(path.track_index, nObjs);
                    const mat = new THREE.LineBasicMaterial({
                      color: new THREE.Color().setHSL(hue, 0.7, 0.5),
                      transparent: true, opacity,
                    });
                    const line = new THREE.Line(geo, mat);
                    line.userData.owner = `movement:${movement.id}`;
                    nextLines.push(line);
                  }
                } catch {
                  // Un movement peut ne pas avoir de runtime — silencieux
                }
              }
            }
            // 2. Move stoppé en édition → sampling offline du graphe compilé
            //    transitoirement (backend compile + sample + jette, aucun
            //    movement runtime). Le graphe envoyé est celui de l'éditeur.
            //    Pleine opacité : c'est par construction la sélection
            //    d'édition.
            if (stoppedEditingSlot?.graphJson && !cancelled) {
              // Swap-on-ready pour le centroïde aussi : ne JAMAIS vider la
              // position en attendant la nouvelle passe — sinon pendant un
              // drag (re-runs constants) le centroïde clignote null et le
              // handle gèle. La dernière position connue sert de relais
              // jusqu'à l'arrivée du sample frais ; les deltas du drag la
              // translatent entre-temps.
              const prev = offlineCentroidRef.current;
              offlineCentroidRef.current = {
                slotId: stoppedEditingSlot.id,
                position: prev.slotId === stoppedEditingSlot.id ? prev.position : null,
              };
              try {
                const { holProject, manualOscIds } = useGraphStore.getState();
                const assigned = computeTrackIndices(stoppedEditingSlot.trackIds, holProject, manualOscIds);
                // Trajectoire nominale (décision owner — reboot backend) :
                // un move SANS track assignée a quand même une forme — un
                // objet de référence virtuel la porte, sinon l'opérateur
                // édite sa trajectoire à l'aveugle avant même d'assigner.
                const nominal = assigned.length === 0;
                const trackIndices = nominal ? [0] : assigned;
                const graphData = prepareGraphForSave(stoppedEditingSlot.graphJson.nodes, stoppedEditingSlot.graphJson.edges);
                const durationNode = stoppedEditingSlot.graphJson.nodes.find((n) => (n as { data?: { type?: string } }).data?.type === 'Duration');
                const duration = Number((durationNode as { data?: { params?: { duration?: number } } } | undefined)?.data?.params?.duration ?? 4.0);
                const paths = await invoke<Array<{ track_index: number; points: Array<[number, number, number, number]> }>>(
                  'sample_compiled_trajectories',
                  {
                    graphJson: graphData,
                    trackIndices,
                    nSamples,
                    duration,
                    // Le slot est la source de vérité (current de
                    // l'inspector n'en est que la projection mutable) —
                    // sinon une macro écrite directement sur le slot
                    // dessinerait une formation décalée de son handle.
                    moveTransform: {
                      scale: stoppedEditingSlot.macros.scale,
                      shiftX: stoppedEditingSlot.macros.shiftX,
                      shiftY: stoppedEditingSlot.macros.shiftY,
                      shiftZ: stoppedEditingSlot.macros.shiftZ,
                      yaw: stoppedEditingSlot.macros.yaw,
                      pitch: stoppedEditingSlot.macros.pitch,
                      roll: stoppedEditingSlot.macros.roll,
                    },
                  },
                );
                let sumX = 0, sumY = 0, sumZ = 0, nCentroidPts = 0;
                for (const path of paths) {
                  if (cancelled) return;
                  if (path.points.length < 2) continue;
                  const points = path.points.map((s) => {
                    const [tx, ty, tz] = toThree(s[1], s[2], s[3]);
                    return new THREE.Vector3(tx, ty, tz);
                  });
                  for (const p of points) {
                    sumX += p.x;
                    sumY += p.y;
                    sumZ += p.z;
                    nCentroidPts += 1;
                  }
                  if (showTrajectories) {
                    const geo = new THREE.BufferGeometry().setFromPoints(points);
                    // La nominale n'appartient à aucune track — blanc
                    // désaturé en pointillés : visiblement une référence,
                    // pas le corps d'un objet réel.
                    const mat = nominal
                      ? new THREE.LineDashedMaterial({
                          color: new THREE.Color('#aaaaaa'),
                          transparent: true, opacity: 0.55,
                          dashSize: 0.15, gapSize: 0.1,
                        })
                      : new THREE.LineBasicMaterial({
                          color: new THREE.Color().setHSL(trackHue(path.track_index, nObjs), 0.7, 0.5),
                          transparent: true, opacity: 0.55,
                        });
                    const line = new THREE.Line(geo, mat);
                    line.userData.owner = `slot:${stoppedEditingSlot.id}`;
                    if (nominal) line.computeLineDistances();
                    nextLines.push(line);
                  }
                }
                if (!cancelled && nCentroidPts > 0) {
                  offlineCentroidRef.current = {
                    slotId: stoppedEditingSlot.id,
                    position: [sumX / nCentroidPts, sumY / nCentroidPts, sumZ / nCentroidPts],
                  };
                }
              } catch {
                // compilation impossible (graphe invalide en cours d'édition) — silencieux
              }
            }
            // Pas de movement actif ni de slot stoppé édité → rien à tracer.
            swapReady = !cancelled;
          } finally {
            if (swapReady) {
              // Le swap : purge de la génération précédente PUIS montée de
              // la nouvelle — jamais de frame sans trajectoire.
              clearLines();
              for (const line of nextLines) {
                scene.add(line);
                pathLinesRef.current.push(line);
              }
            } else {
              // Passe annulée (deps changées, unmount) — la nouvelle
              // génération n'a jamais été montée : dispose sans purge,
              // l'ancienne reste à l'écran jusqu'à la passe suivante.
              for (const line of nextLines) {
                line.geometry.dispose();
                (line.material as THREE.Material).dispose();
              }
            }
            inFlightRef.current = false;
            // Un edit est arrivé pendant le sample — un seul re-run
            // suffit (le dernier état du graphe gagne, les intermédiaires
            // n'ont aucune valeur visuelle).
            if (dirtyRef.current && !cancelled) {
              dirtyRef.current = false;
              fetchTrajectory();
            }
          }
        } catch {
          // invoke peut échouer si pas de runtime — silencieux
        }
      };

      fetchTrajectory();
    };

    timer = window.setTimeout(attempt, 200);
    cancelRef.current = () => { cancelled = true; };

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (cancelRef.current) {
        cancelRef.current();
        cancelRef.current = null;
      }
    };
  }, [showTrajectories, isPlaying, hasMovements, movementIdsKey, animKey, graphCompileVersion, nObjects, macrosKey, movementsToShow, stoppedEditingSlot, sceneReady, sceneRef, objectsRef]);

  // Cleanup à l'unmount — removeFromParent détache du parent réel (le ref
  // scene peut avoir été réassigné entre-temps).
  useEffect(() => {
    return () => {
      pathLinesRef.current.forEach((l) => {
        l.removeFromParent();
        l.geometry.dispose();
        (l.material as THREE.Material).dispose();
      });
      pathLinesRef.current = [];
    };
  }, []);

  return null;
};
