/// Sync d'affichage de l'état recorder inter-fenêtres — doctrine des
/// actions show appliquée à la prise : la fenêtre principale est
/// propriétaire unique (l'exécution des actions y transite déjà, la
/// capture vit au même endroit) ; les détachées forwardent le punch
/// (routeDetached sur doRehearsal) et affichent l'état synchronisé.
/// Sans ça, un REC lancé depuis la principale était invisible dans la
/// fenêtre run FOH — exactement le trou « rouler sans le savoir » que
/// l'indicateur était censé fermer.
import { useEffect } from 'react';
import { safeListen } from '../utils/tauri';
import { useRecorderStore } from '../store/useRecorderStore';
import { isDetachedWindow } from '../utils/safeStorage';

export function useRecorderSync() {
  useEffect(() => {
    // Seules les détachées appliquent la sync — jamais la propriétaire :
    // ré-écrire son propre état en echo pourrait écraser un incrément de
    // takeEvents capté entre l'émission et la réception (course certes
    // rare, mais la doctrine est simple : la vérité ne se ré-écoute pas).
    if (!isDetachedWindow()) return;
    let un: (() => void) | undefined;
    void safeListen<{ score: boolean; since: number | null; events?: number }>('recorder:state', (e) => {
      useRecorderStore.getState().syncScoreRecording(e.payload.score, e.payload.since, e.payload.events);
    }).then((u) => (un = u));
    return () => { un?.(); };
  }, []);
}
