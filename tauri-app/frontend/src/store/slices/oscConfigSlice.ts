import { StateCreator } from 'zustand';
import { safeInvoke as invoke } from '../../utils/tauri';
import { toast } from '../../utils/toast-helpers';
import { deriveVenueScale, formatScale, DEFAULT_VENUE_BOX } from '../../utils/venueAdaptation';
import { safeSetItem, safeParseStoredJson } from '../../utils/safeStorage';

/// Configuration OSC partagée — adresse, port, profil
/// Utilisée par Toolbar (saisie), TrajectoryPanel (playMovement), goToNextCue (GO button)
/// Persistée dans localStorage pour survivre au redémarrage

const OSC_CONFIG_STORAGE_KEY = 'stagespace-osc-config';

interface PersistedOscConfig {
  oscAddress: string;
  oscPort: number;
  oscProfile: string;
  oscInPort: number;
  /// Frame rate de conversion HH:MM:SS:FF du timecode OSC (non-drop).
  timecodeFps: number;
  /// PSN/RTTrP — tracking industrie (BlackTrax/Zactrack/Follow-Me).
  psnEnabled: boolean;
  psnGroup: string;
  psnPort: number;
  /// Mapping tracker_id → object_index (texte "1:7,2:8").
  psnMap: string;
  /// Permutation/signes d'axes PSN→stage (texte "x,-y,z").
  psnAxes: string;
  /// Auto-venue : scale+offset espace canonique → salle réelle.
  venueEnabled: boolean;
  venueScale: string;
  venueOffset: string;
  /// Rotation yaw (degrés) dans le plan sol — salle tournée.
  venueYaw: string;
  venueWidth: string;
  venueDepth: string;
  venueHeight: string;
  refWidth: string;
  refDepth: string;
  refHeight: string;
  /// Couche réalité-distance (0..1 → exag/gain/air préréglés).
  realityStrength: number;
  /// Media sync out — cible dédiée (lumière/vidéo desk) + préfixe.
  mediaSyncEnabled: boolean;
  mediaSyncTarget: string;
  mediaSyncPrefix: string;
  /// Remote-UI bridge — navigateurs distants sur le même backend.
  remoteUiEnabled: boolean;
  remoteUiBind: string;
}

function loadConfigFromStorage(): Partial<PersistedOscConfig> {
  return safeParseStoredJson<Partial<PersistedOscConfig>>(OSC_CONFIG_STORAGE_KEY, {});
}

function saveConfigToStorage(config: PersistedOscConfig) {
  safeSetItem(OSC_CONFIG_STORAGE_KEY, JSON.stringify(config));
}

const persist = (s: OscConfigSlice, patch: Partial<PersistedOscConfig>) => {
  saveConfigToStorage({
    oscAddress: s.oscAddress,
    oscPort: s.oscPort,
    oscProfile: s.oscProfile,
    oscInPort: s.oscInPort,
    timecodeFps: s.timecodeFps,
    psnEnabled: s.psnEnabled,
    psnGroup: s.psnGroup,
    psnPort: s.psnPort,
    psnMap: s.psnMap,
    psnAxes: s.psnAxes,
    venueEnabled: s.venueEnabled,
    venueScale: s.venueScale,
    venueOffset: s.venueOffset,
    venueYaw: s.venueYaw,
    venueWidth: s.venueWidth,
    venueDepth: s.venueDepth,
    venueHeight: s.venueHeight,
    refWidth: s.refWidth,
    refDepth: s.refDepth,
    refHeight: s.refHeight,
    realityStrength: s.realityStrength,
    mediaSyncEnabled: s.mediaSyncEnabled,
    mediaSyncTarget: s.mediaSyncTarget,
    mediaSyncPrefix: s.mediaSyncPrefix,
    remoteUiEnabled: s.remoteUiEnabled,
    remoteUiBind: s.remoteUiBind,
    ...patch,
  });
};

/// Intervalle de santé PSN — vit dans le slice (donnée), pas dans un
/// composant (l'UI lit juste `psnRunning`/`psnLastPacketAge`).
let psnHealthTimer: ReturnType<typeof setInterval> | null = null;

/// Vérifie si des movements sont actifs (playback en cours)
/// Import dynamique pour éviter une dépendance circulaire
async function isPlaybackActive(): Promise<boolean> {
  const { useGraphStore } = await import('../useGraphStore');
  return useGraphStore.getState().movements.length > 0;
}

export interface OscConfigSlice {
  /// OSC OUT — adresse du récepteur (Holophonix, SPAT, etc.)
  oscAddress: string;
  /// OSC OUT — port du récepteur
  oscPort: number;
  /// OSC OUT — profil de formatage (holophonix, iem, ircam, etc.)
  oscProfile: string;
  /// OSC IN — port d'écoute du receiver (messages entrants)
  oscInPort: number;
  /// Frame rate du timecode OSC entrant (24/25/30 non-drop, défaut 25).
  timecodeFps: number;
  /// PSN/RTTrP — tracking industrie.
  psnEnabled: boolean;
  psnGroup: string;
  psnPort: number;
  /// Mapping tracker_id→object_index, texte "1:7,2:8".
  psnMap: string;
  /// Permutation/signes d'axes PSN→stage, texte "x,-y,z" (convention
  /// variable selon l'installateur du système de tracking).
  psnAxes: string;
  /// Santé du flux PSN — âge du dernier paquet (ms), null = jamais reçu.
  psnLastPacketAge: number | null;
  psnRunning: boolean;
  setPsnConfig: (cfg: { enabled?: boolean; group?: string; port?: number; map?: string; axes?: string }) => Promise<void>;
  refreshPsnHealth: () => Promise<void>;
  /// Auto-venue — scale/offset texte "x,y,z" appliqués au payload OSC.
  venueEnabled: boolean;
  venueScale: string;
  venueOffset: string;
  venueYaw: string;
  /// Boîte englobante de la salle courante (A-VENUE) — dimensions en
  /// mètres, texte brut comme le reste de la config. Propriété de la
  /// MACHINE (localStorage) : la salle ne voyage pas avec le show.
  venueWidth: string;
  venueDepth: string;
  venueHeight: string;
  /// Boîte de référence — la salle pour laquelle le show a été composé.
  /// Voyage avec le show (.hfg) ; persistée ici comme dernier état
  /// connu pour les shows legacy sans géométrie. Le scale appliqué est
  /// DÉRIVÉ de ces deux boîtes (deriveVenueScale) — plus jamais saisi
  /// à la main ; offset/yaw restent manuels par nature (origine repère
  /// renderer, orientation façade).
  refWidth: string;
  refDepth: string;
  refHeight: string;
  /// Met à jour une dimension de boîte et re-dérive le scale — même
  /// chemin de validation/push que setVenueConfig.
  setVenueDims: (dims: { width?: string; depth?: string; height?: string }) => Promise<void>;
  setReferenceDims: (dims: { width?: string; depth?: string; height?: string }) => Promise<void>;
  setVenueConfig: (cfg: { enabled?: boolean; scale?: string; offset?: string; yaw?: string }) => Promise<void>;
  /// Distance reality layer — 0..1 (0 = off). Preset : exag 0.4·s,
  /// gain_atten 0.15·s, air_loss 0.02·s (Zahorik-inspired).
  realityStrength: number;
  setRealityStrength: (v: number) => Promise<void>;
  /// Media sync out — trigger cue vers desk lumière/vidéo.
  mediaSyncEnabled: boolean;
  mediaSyncTarget: string;
  mediaSyncPrefix: string;
  setMediaSync: (cfg: { enabled?: boolean; target?: string; prefix?: string }) => Promise<void>;
  /// Remote-UI — serveur HTTP/SSE vers navigateurs distants.
  /// `enabled`/`bind` = réglage persisté (appliqué au boot) ;
  /// `running`/`activeBind` = vérité backend lue en direct.
  remoteUiEnabled: boolean;
  remoteUiBind: string;
  remoteUiRunning: boolean;
  remoteUiActiveBind: string | null;
  setRemoteUi: (cfg: { enabled?: boolean; bind?: string }) => Promise<void>;
  refreshRemoteUiStatus: () => Promise<void>;
  setOscAddress: (addr: string) => void;
  setOscPort: (port: number) => void;
  setOscProfile: (profile: string) => void;
  /// Application atomique d'un renderer découvert — UNE vérif de verrou,
  /// UN toast si refusé, les champs inchangés sont ignorés silencieusement
  /// (F3 — les trois setters séparés produisaient trois toasts, même à
  /// config identique).
  applyOscTarget: (target: { host: string; port: number; profile: string }) => void;
  setOscInPort: (port: number) => Promise<void>;
  setTimecodeFps: (fps: number) => Promise<void>;
}

export const createOscConfigSlice: StateCreator<OscConfigSlice, [], [], OscConfigSlice> = (set, get) => {
  const saved = loadConfigFromStorage();

  return {
    oscAddress: saved.oscAddress ?? '127.0.0.1',
    oscPort: saved.oscPort ?? 9000,
    oscProfile: saved.oscProfile ?? 'holophonix',
    oscInPort: saved.oscInPort ?? 8001,
    timecodeFps: saved.timecodeFps ?? 25,
    psnEnabled: saved.psnEnabled ?? false,
    psnGroup: saved.psnGroup ?? '236.10.10.10',
    psnPort: saved.psnPort ?? 56565,
    psnMap: saved.psnMap ?? '',
    psnAxes: saved.psnAxes ?? 'x,y,z',
    venueEnabled: saved.venueEnabled ?? false,
    venueScale: saved.venueScale ?? '1,1,1',
    venueOffset: saved.venueOffset ?? '0,0,0',
    venueYaw: saved.venueYaw ?? '0',
    venueWidth: saved.venueWidth ?? String(DEFAULT_VENUE_BOX.width),
    venueDepth: saved.venueDepth ?? String(DEFAULT_VENUE_BOX.depth),
    venueHeight: saved.venueHeight ?? String(DEFAULT_VENUE_BOX.height),
    refWidth: saved.refWidth ?? String(DEFAULT_VENUE_BOX.width),
    refDepth: saved.refDepth ?? String(DEFAULT_VENUE_BOX.depth),
    refHeight: saved.refHeight ?? String(DEFAULT_VENUE_BOX.height),
    realityStrength: saved.realityStrength ?? 0,
    mediaSyncEnabled: saved.mediaSyncEnabled ?? false,
    mediaSyncTarget: saved.mediaSyncTarget ?? '127.0.0.1:8000',
    mediaSyncPrefix: saved.mediaSyncPrefix ?? '/media',
    remoteUiEnabled: saved.remoteUiEnabled ?? false,
    remoteUiBind: saved.remoteUiBind ?? '0.0.0.0:4173',
    remoteUiRunning: false,
    remoteUiActiveBind: null,
    psnLastPacketAge: null,
    psnRunning: false,
    setPsnConfig: async (cfg) => {
      const prev = {
        psnEnabled: get().psnEnabled,
        psnGroup: get().psnGroup,
        psnPort: get().psnPort,
        psnMap: get().psnMap,
        psnAxes: get().psnAxes,
      };
      const next = {
        psnEnabled: cfg.enabled ?? prev.psnEnabled,
        psnGroup: cfg.group ?? prev.psnGroup,
        psnPort: cfg.port ?? prev.psnPort,
        psnMap: cfg.map ?? prev.psnMap,
        psnAxes: cfg.axes ?? prev.psnAxes,
      };
      set(next);
      persist(get(), next);
      // Parse "1:7,2:8" → {1:7, 2:8} — l'opérateur saisit des track_ids,
      // le backend attend des obj_index (position dans osc_ids) :
      // conversion à la frontière UI→wire, comme partout ailleurs.
      const { useGraphStore } = await import('../useGraphStore');
      const oscIds = useGraphStore.getState().manualOscIds;
      const trackerMap: Record<number, number> = {};
      for (const pair of next.psnMap.split(',')) {
        const [t, o] = pair.split(':').map((s) => parseInt(s.trim()));
        const objIdx = oscIds.indexOf(o);
        if (Number.isFinite(t) && Number.isFinite(o) && objIdx >= 0) trackerMap[t] = objIdx;
      }
      try {
        await invoke('set_psn_config', {
          enabled: next.psnEnabled,
          group: next.psnGroup,
          port: next.psnPort,
          tracker_map: trackerMap,
          axes: next.psnAxes,
        });
        // Poll santé piloté par le slice (pas React) — tourne tant que le
        // flux est actif, indépendamment de l'UI ouverte.
        if (next.psnEnabled && !psnHealthTimer) {
          psnHealthTimer = setInterval(() => get().refreshPsnHealth(), 1000);
          get().refreshPsnHealth();
        } else if (!next.psnEnabled && psnHealthTimer) {
          clearInterval(psnHealthTimer);
          psnHealthTimer = null;
          set({ psnRunning: false, psnLastPacketAge: null });
        }
      } catch (e) {
        set(prev);
        persist(get(), prev);
        console.error('[setPsnConfig] Failed:', e);
        toast.error('PSN config failed: ' + e);
      }
    },
    setVenueConfig: async (cfg) => {
      const prev = {
        venueEnabled: get().venueEnabled,
        venueScale: get().venueScale,
        venueOffset: get().venueOffset,
        venueYaw: get().venueYaw,
      };
      const next = {
        venueEnabled: cfg.enabled ?? prev.venueEnabled,
        venueScale: cfg.scale ?? prev.venueScale,
        venueOffset: cfg.offset ?? prev.venueOffset,
        venueYaw: cfg.yaw ?? prev.venueYaw,
      };
      const parse3 = (str: string): [number, number, number] | null => {
        const p = str.split(',').map((x) => parseFloat(x.trim()));
        return p.length === 3 && p.every(Number.isFinite) ? [p[0], p[1], p[2]] : null;
      };
      const scale = parse3(next.venueScale);
      const offset = parse3(next.venueOffset);
      if (!scale || !offset) {
        toast.error('Venue config: scale/offset must be "x,y,z" numbers');
        return;
      }
      // Valider AVANT de persister — un yaw invalide laissait une
      // config en store+localStorage jamais poussée au backend.
      const yawDeg = parseFloat(next.venueYaw);
      if (!Number.isFinite(yawDeg)) {
        toast.error('Venue config: yaw must be a number (degrees)');
        return;
      }
      set(next);
      persist(get(), next);
      try {
        await invoke('set_venue_config', {
          enabled: next.venueEnabled,
          scale,
          offset,
          yaw: (yawDeg * Math.PI) / 180,
        });
      } catch (e) {
        set(prev);
        persist(get(), prev);
        toast.error('Venue config failed: ' + e);
      }
    },
    setVenueDims: async (dims) => {
      // Boîte cible → re-dérivation du scale depuis les deux géométries,
      // puis même chemin de push que setVenueConfig (validation incluse).
      if (dims.width !== undefined) set({ venueWidth: dims.width });
      if (dims.depth !== undefined) set({ venueDepth: dims.depth });
      if (dims.height !== undefined) set({ venueHeight: dims.height });
      persist(get(), {});
      const box = (w: string, d: string, h: string) => ({
        width: parseFloat(w), depth: parseFloat(d), height: parseFloat(h),
      });
      const scale = deriveVenueScale(
        box(get().refWidth, get().refDepth, get().refHeight),
        box(get().venueWidth, get().venueDepth, get().venueHeight),
      );
      await get().setVenueConfig({ scale: formatScale(scale) });
    },
    setReferenceDims: async (dims) => {
      // La référence voyage avec le show — mais sa mise à jour re-dérive
      // le scale immédiatement : re-tagger un show change l'adaptation.
      if (dims.width !== undefined) set({ refWidth: dims.width });
      if (dims.depth !== undefined) set({ refDepth: dims.depth });
      if (dims.height !== undefined) set({ refHeight: dims.height });
      persist(get(), {});
      const box = (w: string, d: string, h: string) => ({
        width: parseFloat(w), depth: parseFloat(d), height: parseFloat(h),
      });
      const scale = deriveVenueScale(
        box(get().refWidth, get().refDepth, get().refHeight),
        box(get().venueWidth, get().venueDepth, get().venueHeight),
      );
      await get().setVenueConfig({ scale: formatScale(scale) });
    },
    setRealityStrength: async (v) => {
      const strength = Math.max(0, Math.min(1, v));
      const prev = get().realityStrength;
      set({ realityStrength: strength });
      persist(get(), { realityStrength: strength });
      try {
        await invoke('set_distance_reality', {
          cfg: strength > 0 ? [0.4 * strength, 0.15 * strength, 0.02 * strength] : null,
        });
      } catch (e) {
        set({ realityStrength: prev });
        persist(get(), { realityStrength: prev });
        toast.error('Reality layer failed: ' + e);
      }
    },
    setMediaSync: async (cfg) => {
      const prev = {
        mediaSyncEnabled: get().mediaSyncEnabled,
        mediaSyncTarget: get().mediaSyncTarget,
        mediaSyncPrefix: get().mediaSyncPrefix,
      };
      const next = {
        mediaSyncEnabled: cfg.enabled ?? prev.mediaSyncEnabled,
        mediaSyncTarget: cfg.target ?? prev.mediaSyncTarget,
        mediaSyncPrefix: cfg.prefix ?? prev.mediaSyncPrefix,
      };
      set(next);
      persist(get(), next);
      try {
        await invoke('set_media_sync', {
          enabled: next.mediaSyncEnabled,
          target: next.mediaSyncTarget,
          prefix: next.mediaSyncPrefix,
        });
      } catch (e) {
        set(prev);
        persist(get(), prev);
        toast.error('Media sync failed: ' + e);
      }
    },
    setRemoteUi: async (cfg) => {
      const prev = {
        remoteUiEnabled: get().remoteUiEnabled,
        remoteUiBind: get().remoteUiBind,
      };
      const next = {
        remoteUiEnabled: cfg.enabled ?? prev.remoteUiEnabled,
        remoteUiBind: cfg.bind?.trim() || prev.remoteUiBind,
      };
      try {
        const status = await invoke<{ running: boolean; bind: string | null }>('set_remote_ui', {
          enabled: next.remoteUiEnabled,
          bind: next.remoteUiBind,
        });
        // Succès → persister le réglage et refléter la vérité backend.
        set({
          ...next,
          remoteUiRunning: status.running,
          remoteUiActiveBind: status.bind,
        });
        persist(get(), next);
      } catch (e) {
        // Échec : garder le réglage local mais resynchroniser l'état réel —
        // un bind refusé ne doit pas laisser croire que rien ne tourne.
        console.error('[setRemoteUi] Failed:', e);
        toast.error('Remote UI failed: ' + e);
        await get().refreshRemoteUiStatus();
      }
    },
    refreshRemoteUiStatus: async () => {
      try {
        const status = await invoke<{ running: boolean; bind: string | null }>('remote_ui_status');
        set({ remoteUiRunning: status.running, remoteUiActiveBind: status.bind });
      } catch { /* non-Tauri (preview/bridge absent) — rien à lire */ }
    },
    refreshPsnHealth: async () => {
      try {
        const [running, age] = await invoke<[boolean, number | null]>('get_psn_health');
        set({ psnRunning: running, psnLastPacketAge: age });
      } catch { /* silencieux — indicateur non critique */ }
    },
    setOscAddress: (addr) => {
      // No-op silencieux — une valeur identique ne « change » rien, le
      // verrou playback n'a pas lieu de s'appliquer (F3).
      if (addr === get().oscAddress) return;
      isPlaybackActive().then((active) => {
        if (active) {
          toast.warning('Cannot change OSC address during playback. Stop all moves first.');
          return;
        }
        set({ oscAddress: addr });
        persist(get(), { oscAddress: addr });
      });
    },
    setOscPort: (port) => {
      if (port === get().oscPort) return;
      isPlaybackActive().then((active) => {
        if (active) {
          toast.warning('Cannot change OSC port during playback. Stop all moves first.');
          return;
        }
        set({ oscPort: port });
        persist(get(), { oscPort: port });
      });
    },
    setOscProfile: (profile) => {
      if (profile === get().oscProfile) return;
      isPlaybackActive().then((active) => {
        if (active) {
          toast.warning('Cannot change OSC profile during playback. Stop all moves first.');
          return;
        }
        set({ oscProfile: profile });
        persist(get(), { oscProfile: profile });
      });
    },
    applyOscTarget: (target) => {
      // Filtrer d'abord les champs réellement différents — une config déjà
      // active est un no-op total, même pendant le jeu (F3).
      const cur = get();
      const changed: Partial<{ oscAddress: string; oscPort: number; oscProfile: string }> = {};
      if (target.host !== cur.oscAddress) changed.oscAddress = target.host;
      if (target.port !== cur.oscPort) changed.oscPort = target.port;
      if (target.profile !== cur.oscProfile) changed.oscProfile = target.profile;
      if (Object.keys(changed).length === 0) return;
      isPlaybackActive().then((active) => {
        if (active) {
          toast.warning('Cannot change OSC target during playback. Stop all moves first.');
          return;
        }
        set(changed as never);
        persist(get(), changed);
      });
    },
    setOscInPort: async (port) => {
      if (await isPlaybackActive()) {
        toast.warning('Cannot change OSC input port during playback. Stop all moves first.');
        return;
      }
      const oldPort = get().oscInPort;
      set({ oscInPort: port });
      persist(get(), { oscInPort: port });
      // Appliquer côté backend (stop l'ancien receiver, démarre le nouveau)
      try {
        await invoke('set_osc_receiver_port', { port });
      } catch (e) {
        // Revert state + storage si le backend échoue
        set({ oscInPort: oldPort });
        persist(get(), { oscInPort: oldPort });
        console.error('[setOscInPort] Failed to set OSC receiver port:', e);
        toast.error('OSC port change failed: ' + e);
      }
    },
    setTimecodeFps: async (fps) => {
      const prev = get().timecodeFps;
      set({ timecodeFps: fps });
      persist(get(), { timecodeFps: fps });
      try {
        await invoke('set_timecode_fps', { fps });
      } catch (e) {
        set({ timecodeFps: prev });
        persist(get(), { timecodeFps: prev });
        console.error('[setTimecodeFps] Failed:', e);
        toast.error('Timecode fps change failed: ' + e);
      }
    },
  };
};
