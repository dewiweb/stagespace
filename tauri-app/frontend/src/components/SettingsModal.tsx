import React from 'react';
import { Slider } from './ui/Slider';
import { useGraphStore } from '../store/useGraphStore';
import { safeInvoke as invoke } from '../utils/tauri';
import { toast } from '../utils/toast-helpers';
import Modal from './ui/Modal';
import EmptyState from './ui/EmptyState';
import { Settings, ListOrdered, Loader2 } from 'lucide-react';
import { formatTrackIds, validateTrackIdsInput } from '../utils/trackIds';

const MERGE_STRATEGIES = [
  { value: 'override', label: 'Override — strongest fade wins', hint: 'Latest/fading-in move takes contested tracks' },
  { value: 'crossfade', label: 'Crossfade — weighted blend', hint: 'Positions mixed by fade × weight' },
  { value: 'blend', label: 'Blend — weighted average', hint: 'All active moves contribute' },
  { value: 'priority', label: 'Priority — highest priority wins', hint: 'set_move_priority decides per track' },
];

const OSC_PROFILES = [
  { value: 'holophonix', label: 'Holophonix' },
  { value: 'iem', label: 'IEM MultiEncoder' },
  { value: 'ircam', label: 'IRCAM Spat' },
  { value: 'adm', label: 'ADM-OSC' },
  { value: 'generic', label: 'Generic Cartesian' },
  { value: 'generic_polar', label: 'Generic Polar' },
];

export const SettingsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const oscAddress = useGraphStore((s) => s.oscAddress);
  const oscPort = useGraphStore((s) => s.oscPort);
  const oscProfile = useGraphStore((s) => s.oscProfile);
  const oscInPort = useGraphStore((s) => s.oscInPort);
  const setOscAddress = useGraphStore((s) => s.setOscAddress);
  const setOscPort = useGraphStore((s) => s.setOscPort);
  const setOscProfile = useGraphStore((s) => s.setOscProfile);
  const setOscInPort = useGraphStore((s) => s.setOscInPort);
  const applyOscTarget = useGraphStore((s) => s.applyOscTarget);
  // Verrou playback — les chips de découverte se désactivent AVANT le clic
  // plutôt que de toaster après coup (F3). Le verrou réel reste côté slice.
  const playbackActive = useGraphStore((s) => s.movements.length > 0);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const setManualOscIds = useGraphStore((s) => s.setManualOscIds);
  const selectedAudioDeviceId = useGraphStore((s) => s.selectedAudioDeviceId);
  const setSelectedAudioDeviceId = useGraphStore((s) => s.setSelectedAudioDeviceId);
  const mergeStrategy = useGraphStore((s) => s.mergeStrategy);
  const setMergeStrategy = useGraphStore((s) => s.setMergeStrategy);
  const psnEnabled = useGraphStore((s) => s.psnEnabled);
  const psnGroup = useGraphStore((s) => s.psnGroup);
  const psnPort = useGraphStore((s) => s.psnPort);
  const psnMap = useGraphStore((s) => s.psnMap);
  const psnAxes = useGraphStore((s) => s.psnAxes);
  const psnRunning = useGraphStore((s) => s.psnRunning);
  const psnLastPacketAge = useGraphStore((s) => s.psnLastPacketAge);
  const setPsnConfig = useGraphStore((s) => s.setPsnConfig);
  const venueYaw = useGraphStore((s) => s.venueYaw);
  const venueEnabled = useGraphStore((s) => s.venueEnabled);
  const venueScale = useGraphStore((s) => s.venueScale);
  const venueOffset = useGraphStore((s) => s.venueOffset);
  const setVenueConfig = useGraphStore((s) => s.setVenueConfig);
  const venueWidth = useGraphStore((s) => s.venueWidth);
  const venueDepth = useGraphStore((s) => s.venueDepth);
  const venueHeight = useGraphStore((s) => s.venueHeight);
  const refWidth = useGraphStore((s) => s.refWidth);
  const refDepth = useGraphStore((s) => s.refDepth);
  const refHeight = useGraphStore((s) => s.refHeight);
  const setVenueDims = useGraphStore((s) => s.setVenueDims);
  const setReferenceDims = useGraphStore((s) => s.setReferenceDims);
  const realityStrength = useGraphStore((s) => s.realityStrength);
  const setRealityStrength = useGraphStore((s) => s.setRealityStrength);
  const mediaSyncEnabled = useGraphStore((s) => s.mediaSyncEnabled);
  const mediaSyncTarget = useGraphStore((s) => s.mediaSyncTarget);
  const mediaSyncPrefix = useGraphStore((s) => s.mediaSyncPrefix);
  const setMediaSync = useGraphStore((s) => s.setMediaSync);
  const remoteUiEnabled = useGraphStore((s) => s.remoteUiEnabled);
  const remoteUiBind = useGraphStore((s) => s.remoteUiBind);
  const remoteUiRunning = useGraphStore((s) => s.remoteUiRunning);
  const remoteUiActiveBind = useGraphStore((s) => s.remoteUiActiveBind);
  const setRemoteUi = useGraphStore((s) => s.setRemoteUi);
  // Prefs visualiseurs — focus doux + fantômes au repos (interactionModesSlice).
  const viewerDimUnfocused = useGraphStore((s) => s.viewerDimUnfocused);
  const setViewerDimUnfocused = useGraphStore((s) => s.setViewerDimUnfocused);
  const viewerRestGhosts = useGraphStore((s) => s.viewerRestGhosts);
  const setViewerRestGhosts = useGraphStore((s) => s.setViewerRestGhosts);
  const viewerTopOrientation = useGraphStore((s) => s.viewerTopOrientation);
  const setViewerTopOrientation = useGraphStore((s) => s.setViewerTopOrientation);

  const [oscIdsStr, setOscIdsStr] = React.useState(formatTrackIds(manualOscIds));
  const [audioDevices, setAudioDevices] = React.useState<{ id: string; name: string }[]>([]);
  // Tabs par domaine — 8 sections plates étaient illisibles ; regroupées
  // par métier opérateur (réseau, tracking, salle, show, audio).
  const [tab, setTab] = React.useState<'reseau' | 'tracking' | 'salle' | 'show' | 'audio'>('reseau');
  const [oscInPortStr, setOscInPortStr] = React.useState(String(oscInPort));
  const [psnGroupStr, setPsnGroupStr] = React.useState(psnGroup);
  const [psnPortStr, setPsnPortStr] = React.useState(String(psnPort));
  const [psnMapStr, setPsnMapStr] = React.useState(psnMap);
  const [psnAxesStr, setPsnAxesStr] = React.useState(psnAxes);
  const [venueWidthStr, setVenueWidthStr] = React.useState(venueWidth);
  const [venueDepthStr, setVenueDepthStr] = React.useState(venueDepth);
  const [venueHeightStr, setVenueHeightStr] = React.useState(venueHeight);
  const [refWidthStr, setRefWidthStr] = React.useState(refWidth);
  const [refDepthStr, setRefDepthStr] = React.useState(refDepth);
  const [refHeightStr, setRefHeightStr] = React.useState(refHeight);
  const [venueOffsetStr, setVenueOffsetStr] = React.useState(venueOffset);
  const [venueYawStr, setVenueYawStr] = React.useState(venueYaw);
  const [oscInStatus, setOscInStatus] = React.useState<string | null>(null);
  const [oscIdsError, setOscIdsError] = React.useState<string | null>(null);
  const [discovering, setDiscovering] = React.useState(false);
  // F8 — le scan ne trouve parfois rien au-delà de localhost : il faut
  // distinguer « pas encore scanné » de « scanné, rien trouvé ».
  const [scanDone, setScanDone] = React.useState(false);
  const [discoveredTargets, setDiscoveredTargets] = React.useState<Array<{ name: string; host: string; port: number; profile: string; source: string }>>([]);

  const handleDiscover = async () => {
    setDiscovering(true);
    setScanDone(false);
    try {
      const targets = await invoke<Array<{ name: string; host: string; port: number; profile: string; source: string }>>('discover_osc_targets');
      setDiscoveredTargets(targets);
      setScanDone(true);
    } catch (e) {
      console.error('Discovery failed:', e);
      toast.error(`OSC discovery failed: ${e}`);
    } finally {
      setDiscovering(false);
    }
  };

  // Énumérer les devices audio — via le backend (cpal), PAS
  // enumerateDevices() du webview : ses deviceId opaques n'ont aucun sens
  // pour cpal, start_audio_capture les rejetterait ("device not found").
  React.useEffect(() => {
    invoke<{ id: string; name: string }[]>('list_audio_devices', {})
      .then(setAudioDevices)
      .catch((e) => console.error('[SettingsModal] list_audio_devices failed:', e));
  }, []);


  const handleOscIdsChange = (value: string) => {
    setOscIdsStr(value);
    const { ids, invalid } = validateTrackIdsInput(value);
    if (invalid.length > 0) {
      // Ne pas appliquer silencieusement — "abc;;9" devenait [9] sans
      // prévenir (63 IDs perdus). La saisie reste visible, le store garde
      // la dernière liste valide.
      setOscIdsError(`Ignored — invalid entries: ${invalid.join(', ')}`);
      return;
    }
    setOscIdsError(null);
    setManualOscIds(ids);
  };

  const handleOscInPortApply = async () => {
    const port = parseInt(oscInPortStr, 10);
    if (isNaN(port) || port < 1 || port > 65535) {
      setOscInStatus('Invalid port number');
      return;
    }
    setOscInStatus('Applying...');
    try {
      await setOscInPort(port);
      setOscInStatus(`Listening on port ${port}`);
    } catch (e: unknown) {
      setOscInStatus(`Error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <Modal
      title={
        <span className="flex items-center gap-2">
          <Settings size={16} /> Settings
        </span>
      }
      onClose={onClose}
      widthClass="max-w-[520px]"
    >
        {/* Tab bar — un domaine par tab, la taille du modal reste stable. */}
        <div className="flex gap-1 px-5 pt-3 border-b border-stagespace-border">
          {([
            ['reseau', 'Réseau'],
            ['tracking', 'Tracking'],
            ['salle', 'Salle'],
            ['show', 'Show'],
            ['audio', 'Audio'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-t transition-colors ${
                tab === id
                  ? 'bg-stagespace-panel text-white border-b-2 border-stagespace-accent'
                  : 'text-gray-500 hover:text-gray-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="px-5 py-4 space-y-5 min-h-[320px]">
          {/* ─── OSC OUT ─── */}
          {tab === 'reseau' && (
          <section>
            <h3 className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <span className="text-stagespace-osc">→</span> OSC Output
            </h3>
            <p className="text-gray-400 text-xs mb-3">
              Where to send positions (Holophonix, SPAT, IEM, etc.)
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-gray-500 text-xs block mb-1">Host</label>
                <input
                  type="text"
                  value={oscAddress}
                  onChange={(e) => setOscAddress(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none"
                  placeholder="127.0.0.1"
                />
              </div>
              <div>
                <label className="text-gray-500 text-xs block mb-1">Port</label>
                <input
                  type="number"
                  value={oscPort}
                  onChange={(e) => setOscPort(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="text-gray-500 text-xs block mb-1">Profile</label>
                <select
                  value={oscProfile}
                  onChange={(e) => setOscProfile(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none"
                >
                  {OSC_PROFILES.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </select>
              </div>
            </div>
            {/* Discovery — source unique (le panneau inline de la Toolbar a
                été retiré : une seule surface d'édition OSC évite le fork
                mental "quelle config est la vraie"). */}
            <div className="mt-3 flex items-center gap-2 flex-wrap">
              <button
                onClick={handleDiscover}
                disabled={discovering}
                className="px-3 py-1.5 text-xs font-medium rounded bg-stagespace-osc/80 hover:bg-stagespace-osc text-gray-950 transition-colors disabled:opacity-40"
              >
                {discovering && <Loader2 size={12} className="inline-block animate-spin mr-1 -mt-0.5" />}
                {discovering ? 'Scanning the network…' : 'Discover renderers'}
              </button>
              {discoveredTargets.map((t, i) => (
                <button
                  key={i}
                  onClick={() => applyOscTarget({ host: t.host, port: t.port, profile: t.profile })}
                  disabled={playbackActive}
                  className={`px-2 py-1 text-xs rounded border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                    t.source === 'mdns'
                      ? 'bg-stagespace-live/15 border-stagespace-live/50 text-stagespace-live hover:bg-stagespace-live/25'
                      : t.source === 'scan'
                        ? 'bg-stagespace-info/15 border-stagespace-info/50 text-stagespace-info hover:bg-stagespace-info/25'
                        : 'bg-gray-800 border-gray-700 text-gray-400 hover:bg-gray-700'
                  }`}
                  title={playbackActive
                    ? 'OSC output is locked while moves are playing — stop all moves first'
                    : `${t.source}: ${t.host}:${t.port}`}
                >
                  {t.name}
                </button>
              ))}
              {/* F8 — réponse vide explicite : le scan n'a rien trouvé sur
                  le RÉSEAU (localhost est toujours listé par le backend —
                  « vide » signifie donc « rien au-delà de cette machine »). */}
              {scanDone && !discovering && !discoveredTargets.some((t) => t.source === 'mdns' || t.source === 'scan') && (
                <p className="w-full text-xs text-gray-400 mt-1">
                  No network renderer found — only this machine. Check the spatializer is powered on and on the same network.
                </p>
              )}
            </div>
          </section>
          )}

          {/* ─── OSC IN ─── */}
          {tab === 'reseau' && (
          <section>
            <h3 className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <span className="text-stagespace-osc">←</span> OSC Input
            </h3>
            <p className="text-gray-400 text-xs mb-3">
              Port to listen for incoming OSC messages (triggers, parameter overrides)
            </p>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="text-gray-500 text-xs block mb-1">Receiver Port</label>
                <input
                  type="number"
                  value={oscInPortStr}
                  onChange={(e) => setOscInPortStr(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
                />
              </div>
              <button
                onClick={handleOscInPortApply}
                className="px-3 py-1.5 bg-stagespace-accent hover:opacity-90 text-gray-950 text-xs font-medium rounded transition-colors"
              >
                Apply
              </button>
            </div>
            {oscInStatus && (
              <p className={`text-xs mt-1.5 ${oscInStatus.startsWith('Error') ? 'text-stagespace-danger' : 'text-stagespace-live'}`}>
                {oscInStatus}
              </p>
            )}
          </section>
          )}

          {/* ─── Remote UI ─── */}
          {tab === 'reseau' && (
          <section>
            <h3 className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <span className="text-stagespace-osc">⇄</span> Remote UI
            </h3>
            <p className="text-gray-400 text-xs mb-3">
              Serve the bridge to remote browsers — same live backend, desktop UI keeps running.
              Remote clients just open <span className="font-mono">http://&lt;this machine&gt;:&lt;port&gt;</span> — the bridge serves the UI on its own port.
            </p>
            <div className="flex items-center gap-2 mb-2">
              <button
                onClick={() => void setRemoteUi({ enabled: !remoteUiEnabled })}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                  remoteUiEnabled
                    ? 'bg-stagespace-accent text-gray-950'
                    : 'bg-gray-700 hover:bg-gray-600 text-gray-300'
                }`}
              >
                {remoteUiEnabled ? 'Enabled' : 'Disabled'}
              </button>
              <div className="flex-1">
                <input
                  type="text"
                  value={remoteUiBind}
                  onChange={(e) => void setRemoteUi({ bind: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
                  placeholder="0.0.0.0:4173"
                  title="host:port — 127.0.0.1 = this machine only, 0.0.0.0 = all interfaces (LAN)"
                />
              </div>
            </div>
            <p className="text-xs text-gray-400">
              {remoteUiRunning
                ? <>Listening on <span className="font-mono text-stagespace-osc">{remoteUiActiveBind}</span> — browsers at <span className="font-mono">http://&lt;ip&gt;:{remoteUiActiveBind?.split(':').pop()}</span></>
                : remoteUiEnabled
                  ? 'Stopped — enabling will bind on launch.'
                  : 'Bridge off. STAGESPACE_BRIDGE_BIND env var can also force-start it.'}
            </p>
            <p className="text-xs text-stagespace-warning/80 mt-1.5">
              No authentication — use 127.0.0.1 or a trusted network only (SSH tunnel otherwise).
            </p>
          </section>
          )}

          {/* ─── PSN / Tracking ─── */}
          {tab === 'tracking' && (
          <section>
            <h3 className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <span className="text-stagespace-tracking">◎</span> PSN / RTTrP Tracking
            </h3>
            <p className="text-gray-400 text-xs mb-3">
              PosiStageNet tracking (BlackTrax, Zactrack, Follow-Me) — tracker positions
              feed manual positions of the mapped objects.
            </p>
            <div className="flex items-center gap-2 mb-2">
              <button
                onClick={() => setPsnConfig({ enabled: !psnEnabled, group: psnGroupStr, port: parseInt(psnPortStr) || 56565, map: psnMapStr })}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                  psnEnabled ? 'bg-stagespace-accent text-gray-950' : 'bg-gray-800 text-gray-400 hover:text-gray-200'
                }`}
              >
                {psnEnabled ? 'ON' : 'OFF'}
              </button>
              <span className={`text-xs ${psnRunning ? 'text-stagespace-live' : 'text-gray-500'}`}>
                {psnRunning
                  ? psnLastPacketAge != null
                    ? `flux ${psnLastPacketAge < 2000 ? 'vivant' : `stale (${Math.round(psnLastPacketAge / 1000)}s)`}`
                    : 'en écoute…'
                  : 'arrêté'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 mb-2">
              <div className="col-span-2">
                <label className="text-gray-500 text-xs block mb-1">Multicast group</label>
                <input
                  type="text"
                  value={psnGroupStr}
                  onChange={(e) => setPsnGroupStr(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
                />
              </div>
              <div>
                <label className="text-gray-500 text-xs block mb-1">Port</label>
                <input
                  type="number"
                  value={psnPortStr}
                  onChange={(e) => setPsnPortStr(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
                />
              </div>
            </div>
            <div>
              <label className="text-gray-500 text-xs block mb-1">Map tracker→track ("1:7, 2:8" — tracker 1 pilote la track 7)</label>
              <input
                type="text"
                value={psnMapStr}
                onChange={(e) => setPsnMapStr(e.target.value)}
                onBlur={() => setPsnConfig({ map: psnMapStr })}
                placeholder="1:7, 2:8, 3:9"
                className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
              />
            </div>
            <div className="mt-2">
              <label className="text-gray-500 text-xs block mb-1">Axes PSN→stage ("x,-y,z" — convention variable selon installateur)</label>
              <input
                type="text"
                value={psnAxesStr}
                onChange={(e) => setPsnAxesStr(e.target.value)}
                onBlur={() => setPsnConfig({ axes: psnAxesStr })}
                placeholder="x,y,z"
                className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
              />
            </div>
          </section>
          )}

          {/* ─── Venue / auto-adaptation ─── */}
          {tab === 'salle' && (
          <section>
            <h3 className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <span className="text-stagespace-target">⌖</span> Venue adaptation
            </h3>
            <p className="text-gray-400 text-xs mb-3">
              Bounding-box adaptation (A-VENUE): enter this room's dimensions and the
              geometry the show was composed for — the scale derives itself, per axis.
              Applied to the OSC payload only (trajectories/anchors stay canonical).
              A circle becomes an ellipse in a non-proportional room — that IS
              "filling the room". Offset/yaw stay manual (renderer frame facts).
            </p>
            <div className="flex items-center gap-2 mb-2">
              <button
                onClick={() => setVenueConfig({ enabled: !venueEnabled, offset: venueOffsetStr })}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                  venueEnabled ? 'bg-stagespace-accent text-gray-950' : 'bg-gray-800 text-gray-400 hover:text-gray-200'
                }`}
              >
                {venueEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 mb-2">
              {([['Width', venueWidthStr, setVenueWidthStr, 'width'] as const,
                 ['Depth', venueDepthStr, setVenueDepthStr, 'depth'] as const,
                 ['Height', venueHeightStr, setVenueHeightStr, 'height'] as const]).map(([label, val, setter, key]) => (
                <div key={key}>
                  <label className="text-gray-500 text-xs block mb-1">Room {label.toLowerCase()} (m)</label>
                  <input
                    type="text"
                    value={val}
                    onChange={(e) => setter(e.target.value)}
                    onBlur={() => setVenueDims({ [key]: val })}
                    className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
                  />
                </div>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2 mb-2">
              {([['Width', refWidthStr, setRefWidthStr, 'width'] as const,
                 ['Depth', refDepthStr, setRefDepthStr, 'depth'] as const,
                 ['Height', refHeightStr, setRefHeightStr, 'height'] as const]).map(([label, val, setter, key]) => (
                <div key={key}>
                  <label className="text-gray-500 text-xs block mb-1">Composed-for {label.toLowerCase()} (m)</label>
                  <input
                    type="text"
                    value={val}
                    onChange={(e) => setter(e.target.value)}
                    onBlur={() => setReferenceDims({ [key]: val })}
                    title="The geometry this show was composed for — travels with the show file"
                    className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
                  />
                </div>
              ))}
            </div>
            <div className="text-xs font-mono text-gray-500 mb-2" title="Derived scale — never typed by hand">
              derived scale <span className="text-stagespace-target">{venueScale}</span> — per axis, room ÷ reference
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-gray-500 text-xs block mb-1">Offset "x,y,z"</label>
                <input
                  type="text"
                  value={venueOffsetStr}
                  onChange={(e) => setVenueOffsetStr(e.target.value)}
                  onBlur={() => setVenueConfig({ offset: venueOffsetStr })}
                  placeholder="0,0,0"
                  className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
                />
              </div>
              <div>
                <label className="text-gray-500 text-xs block mb-1">Yaw (° — salle tournée)</label>
                <input
                  type="text"
                  value={venueYawStr}
                  onChange={(e) => setVenueYawStr(e.target.value)}
                  onBlur={() => setVenueConfig({ yaw: venueYawStr })}
                  placeholder="0"
                  className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
                />
              </div>
            </div>
            {/* Distance reality layer — couplage Zahorik (distance →
                exagération + gain + air-EQ + DRR automatiques). */}
            <div className="mt-3">
              <label className="text-gray-500 text-xs block mb-1">
                Distance reality — {realityStrength > 0 ? `${Math.round(realityStrength * 100)}%` : 'off'}
              </label>
              <Slider
                layout="bare"
                min={0}
                max={1}
                step={0.05}
                value={realityStrength}
                onChange={setRealityStrength}
              />
            </div>
          </section>
          )}

          {/* ─── Media sync out ─── */}
          {tab === 'reseau' && (
          <section>
            <h3 className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <span className="text-stagespace-osc">📺</span> Media sync out
            </h3>
            <p className="text-gray-400 text-xs mb-3">
              Sends <code className="text-gray-300">{'{prefix}'}/cue &lt;num&gt; &lt;name&gt;</code> on every cue
              change, and <code className="text-gray-300">{'{prefix}'}/tc &lt;secs&gt; &lt;smpte&gt;</code> continuously
              while the score plays (transport tick, ≤50 ms), to a dedicated desk (light/video).
            </p>
            <div className="flex items-center gap-2 mb-2">
              <button
                onClick={() => setMediaSync({ enabled: !mediaSyncEnabled })}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                  mediaSyncEnabled ? 'bg-stagespace-accent text-gray-950' : 'bg-gray-800 text-gray-400 hover:text-gray-200'
                }`}
              >
                {mediaSyncEnabled ? 'ON' : 'OFF'}
              </button>
              <input
                type="text"
                defaultValue={mediaSyncTarget}
                onBlur={(e) => setMediaSync({ target: e.target.value })}
                placeholder="ip:port"
                className="flex-1 px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
              />
              <input
                type="text"
                defaultValue={mediaSyncPrefix}
                onBlur={(e) => setMediaSync({ prefix: e.target.value })}
                placeholder="/media"
                className="w-24 px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
              />
            </div>
          </section>
          )}

          {/* ─── Merge + Track IDs ─── */}
          {tab === 'show' && (<>
          <section>
            <h3 className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <span className="text-stagespace-modulation">⇄</span> Merge
            </h3>
            <p className="text-gray-400 text-xs mb-3">
              How contested tracks resolve when several playing moves target the same track.
              A Merge node in the global graph can also set this — last writer wins.
            </p>
            <select
              value={mergeStrategy}
              onChange={(e) => setMergeStrategy(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none"
            >
              {MERGE_STRATEGIES.map((s) => (
                <option key={s.value} value={s.value} title={s.hint}>{s.label}</option>
              ))}
            </select>
          </section>

          {/* ─── Track IDs ─── */}
          <section>
            <h3 className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <ListOrdered size={11} className="text-stagespace-dim" /> Track IDs
            </h3>
            <p className="text-gray-400 text-xs mb-3">
              Virtual track IDs when no .hol project is loaded
            </p>
            <input
              type="text"
              value={oscIdsStr}
              onChange={(e) => handleOscIdsChange(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono"
              placeholder="1-8, 12, 14-16"
            />
            {oscIdsError && (
              <p className="text-stagespace-danger text-xs mt-1.5">{oscIdsError}</p>
            )}
          </section>

          {/* ─── Visualiseurs ─── */}
          <section>
            <h3 className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <span className="text-stagespace-target">◉</span> Visualiseurs
            </h3>
            <p className="text-gray-400 text-xs mb-3">
              Affichage des objets hors de la sélection courante (3D + radar).
            </p>
            <label className="flex items-center gap-2 text-xs text-gray-300 mb-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={viewerDimUnfocused}
                onChange={(e) => setViewerDimUnfocused(e.target.checked)}
                className="accent-stagespace-accent"
              />
              Focus — estomper les objets hors du move édité (au lieu de les cacher)
            </label>
            <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
              <input
                type="checkbox"
                checked={viewerRestGhosts}
                onChange={(e) => setViewerRestGhosts(e.target.checked)}
                className="accent-stagespace-accent"
              />
              Fantômes — objets au repos à leur origine, cibles de la pose sélectionnée
            </label>
            <label className="flex items-center gap-2 text-xs text-gray-300 mt-2.5 cursor-pointer">
              Orientation vues top/side (3D + radar — toujours identiques)
              <select
                value={viewerTopOrientation}
                onChange={(e) => setViewerTopOrientation(e.target.value as 'upstage-up' | 'downstage-up')}
                className="px-1.5 py-0.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none"
              >
                <option value="upstage-up">+Y en haut d'écran</option>
                <option value="downstage-up">−Y en haut d'écran</option>
              </select>
            </label>
          </section>
          </>)}

          {/* ─── Audio Input ─── */}
          {tab === 'audio' && (
          <section>
            <h3 className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <span className="text-stagespace-modulation">♪</span> Audio Input
            </h3>
            <p className="text-gray-400 text-xs mb-3">
              Microphone / audio interface for audio-reactive trajectories
            </p>
            {audioDevices.length > 0 ? (
              <select
                value={selectedAudioDeviceId ?? ''}
                onChange={(e) => setSelectedAudioDeviceId(e.target.value || null)}
                className="w-full px-2.5 py-1.5 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none"
              >
                <option value="">System default</option>
                {audioDevices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            ) : (
              <EmptyState size="sm" title="No device listed" hint="Start the microphone once to enumerate available devices." />
            )}
          </section>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-stagespace-border flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-gray-800 hover:bg-gray-700 text-white text-xs font-medium rounded transition-colors"
          >
            Done
          </button>
        </div>
    </Modal>
  );
};
