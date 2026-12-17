/// Zone haute du score — partage réglable paramètres / éditeur de
/// courbe. Le contexte (clip slot, lane GLOBALFX, lane MODULATION)
/// est résolu par ScoreView ; ce composant ne fait que distribuer.
/// Défini au niveau module (identité stable) : les sous-composants
/// imbriqués recréeraient le sous-arbre à chaque render et
/// détruiraient la poignée SVG en plein drag (pointer capture).
import React, { useRef, useState } from 'react';
import type { ScoreClipDoc, ScoreKeyframe } from '../../store/useScoreStore';
import { GLOBALFX_LANE, MODULATION_LANE, OSC_LANE, SPATIALFX_LANE } from '../../store/useScoreStore';
import type { OscAutoLaneDoc } from '../../store/useScoreStore';
import { CurveEditor } from './CurveEditor';
import { useElementSize } from './useElementSize';
import { ScoreParamsPanel, type ParamGroup } from './ScoreParamsPanel';
import { DOPE_ROW_H, DOPE_HEADER_H } from '../../utils/scoreDopesheet';
import { MERGE_BLEND_DEFS, OBJECT_LANE_DEFS, type ParamDef } from './scoreParams';
import { UI_HEX } from '../../utils/uiColors';

/// Enveloppe fade-in → sustain → tail fade-out APRÈS la fin de
/// fenêtre du clip (le move s'éteint au-delà du bord). Les deux
/// poignées (entrée, fin de tail) sont draggables horizontalement.
const EnvelopeEditor: React.FC<{
  fades: { inMs: number; outMs: number };
  endMs: number;
  onFades?: (inMs: number, outMs: number) => void;
}> = ({ fades, endMs, onFades }) => {
  const end = endMs;
  const total = end + fades.outMs + 500;
  /// Même mécanique que CurveEditor — viewBox = pixels réels.
  const [wrapRef, measured] = useElementSize<HTMLDivElement>();
  const W = measured.width > 0 ? measured.width : 600;
  const H = measured.height > 0 ? measured.height : 100;
  const pad = 12;
  const x = (ms: number) => pad + (ms / total) * (W - pad * 2);
  /// Échelle figée pendant un drag — sinon allonger la tail
  /// élargirait `total` en direct et la poignée décrocherait.
  const drag = useRef<'in' | 'out' | null>(null);
  const dragTotal = useRef(total);
  const toMs = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    return Math.max(0, Math.round(((px - pad) / (W - pad * 2)) * dragTotal.current / 50) * 50);
  };
  const pts = [
    [x(0), H - 8],
    [x(fades.inMs), 8],
    [x(end), 8],
    [x(end + fades.outMs), H - 8],
  ]
    .map((p) => p.join(','))
    .join(' ');
  return (
    <div ref={wrapRef} className="flex-1 min-h-0 min-w-0">
    <svg
      width={W} height={H} viewBox={`0 0 ${W} ${H}`}
      onPointerMove={(e) => {
        if (!onFades || drag.current === null) return;
        const ms = toMs(e);
        if (drag.current === 'in') onFades(Math.min(ms, end), fades.outMs);
        else onFades(fades.inMs, Math.max(0, ms - end));
      }}
      onPointerUp={() => { drag.current = null; }}
    >
      <rect x={x(0)} y={0} width={x(end) - x(0)} height={H} className="fill-stagespace-modulation/10" />
      <rect x={x(end)} y={0} width={x(end + fades.outMs) - x(end)} height={H} className="fill-stagespace-modulation/5" />
      <line x1={x(end)} y1={0} x2={x(end)} y2={H} stroke={UI_HEX.modulation} strokeOpacity={0.5} strokeDasharray="3 3" />
      <polyline points={pts} fill="none" stroke={UI_HEX.modulation} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      {fades.inMs > 0 && (
        <line x1={x(0)} y1={H - 4} x2={x(fades.inMs)} y2={H - 4} stroke={UI_HEX.modulation} strokeOpacity={0.6} />
      )}
      {fades.outMs > 0 && (
        <line x1={x(end)} y1={H - 4} x2={x(end + fades.outMs)} y2={H - 4} stroke={UI_HEX.modulation} strokeOpacity={0.6} />
      )}
      <text x={x(0) + 2} y={H - 10} className="fill-gray-500" fontSize="9">0</text>
      <text x={x(end) + 2} y={12} className="fill-stagespace-modulation" fontSize="9">clip end</text>
      {fades.outMs > 0 && (
        <text x={x(end + fades.outMs) - 30} y={H - 10} className="fill-stagespace-modulation" fontSize="9">
          +{(fades.outMs / 1000).toFixed(1)}s tail
        </text>
      )}
      {onFades && (
        <>
          {/* Poignée fade-in — clampée sur la fenêtre du clip */}
          <circle
            cx={x(fades.inMs)} cy={8} r={5}
            className="fill-stagespace-modulation stroke-gray-900 cursor-ew-resize"
            strokeWidth={1.5}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              drag.current = 'in';
              dragTotal.current = total;
              (e.target as Element).setPointerCapture(e.pointerId);
            }}
          />
          <text x={x(fades.inMs) + 7} y={16} className="fill-stagespace-modulation" fontSize="9">
            {(fades.inMs / 1000).toFixed(1)}s in
          </text>
          {/* Poignée de fin de tail — fade-out post-clip */}
          <circle
            cx={x(end + fades.outMs)} cy={H - 8} r={5}
            className="fill-stagespace-modulation stroke-gray-900 cursor-ew-resize"
            strokeWidth={1.5}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              drag.current = 'out';
              dragTotal.current = total;
              (e.target as Element).setPointerCapture(e.pointerId);
            }}
          />
        </>
      )}
    </svg>
    </div>
  );
};

export const ScoreCurvePane: React.FC<{
  /// Part de la hauteur totale allouée à la zone haute (0–1).
  topFrac: number;
  selGlobal: string | null;
  selClip: ScoreClipDoc | null;
  selLaneIsGlobalFx: boolean;
  selLaneIsMod: boolean;
  /// Lane SPATIALFX sélectionnée — courbes ksmooth/zone:*/mod:*.
  selLaneIsSpatialFx: boolean;
  spatialFxDefs: ParamDef[];
  spatialFxCurves?: Record<string, ScoreKeyframe[]>;
  /// Lane OSC sélectionnée — sous-pistes d'automation par adresse.
  selLaneIsOsc?: boolean;
  oscCurves?: Record<string, OscAutoLaneDoc>;
  /// Mutations des métadonnées de sous-piste (typage, cible, plage,
  /// suppression) — relais direct des actions du store.
  oscAutomationActions?: {
    setType: (addr: string, t: 'float' | 'int' | 'bool') => void;
    setTarget: (addr: string, target: string | undefined) => void;
    setRange: (addr: string, min: number | undefined, max: number | undefined) => void;
    remove: (addr: string) => void;
  };
  /// Lane objet sélectionnée (`obj-<trackId>`) — courbes depth/canaux.
  selObjLane: string | null;
  objectCurves?: Record<string, Record<string, ScoreKeyframe[]>>;
  effParam: string;
  durationMs: number;
  globalFxDefs: ParamDef[];
  globalFxCurves?: Record<string, ScoreKeyframe[]>;
  modDefs: ParamDef[];
  modulationCurves?: Record<string, ScoreKeyframe[]>;
  nodeDefs: ParamDef[];
  clipDefs: ParamDef[];
  /// Fades effectifs du clip sélectionné (enveloppe).
  selFades?: { inMs: number; outMs: number };
  /// Édition des fades par les poignées de l'enveloppe.
  onFades?: (inMs: number, outMs: number) => void;
  /// Libellé du clip sélectionné (pour le contexte + message).
  selClipLabel?: string;
  /// Groupes de lignes de la colonne paramètres (construits par
  /// ScoreView — il connaît le contexte courant).
  paramGroups: ParamGroup[];
  /// Contenu de la colonne paramètres quand `paramGroups` est vide.
  paramEmptyContent?: React.ReactNode;
  modName: string;
  setModName: (v: string) => void;
  /// Accessoires du champ de nommage (création automation OSC) —
  /// pass-through vers ScoreParamsPanel.
  modNamePlaceholder?: string;
  modNameExtra?: React.ReactNode;
  onModNameCommitOverride?: (name: string) => void;
  setCurveParam: (id: string) => void;
  /// Override du click rangée (dopesheet : l'id est une `DopeRow.key`,
  /// pas un paramId) — défaut `setCurveParam`.
  onSelectParam?: (id: string) => void;
  /// Mode dopesheet — colonne compacte hauteur fixe + scroll V
  /// synchronisé avec le plot (alignement pixel des rangées).
  dopeSync?: { scrollTop: number; onVScroll: (top: number) => void };
  mergeStrategy: string;
  setMergeStrategy: (s: string) => void;
  setLaneCurve: (laneId: string, param: string, kfs: ScoreKeyframe[] | undefined) => void;
  setClipCurve: (clipId: string, param: string, kfs: ScoreKeyframe[] | undefined) => void;
  /// Vue résolue de la zone haute — 'context' suit la sélection
  /// timeline ; 'dopesheet'/'biblio' sont des overrides manuels via
  /// les onglets de la colonne paramètres.
  view: 'context' | 'dopesheet' | 'biblio';
  /// Onglets de navigation entre vues (relais vers ScoreParamsPanel).
  paramTabs?: { id: string; label: string }[];
  activeParamTab?: string;
  onParamTab?: (id: string) => void;
  /// Fiche « mediainfo » de l'item bibliothèque sélectionné —
  /// prioritaire sur le dopesheet quand rien n'est sélectionné.
  explorerInfo?: React.ReactNode;
  /// Dopesheet éditable — affiché quand rien n'est sélectionné.
  dopesheet?: React.ReactNode;
  /// Paramètres du clip (ex-inspector) — affiché quand la rangée
  /// 'clip' est active ou pour les clips non-slot (sans courbes).
  clipParams?: React.ReactNode;
  /// Pied de zone persistant (compteur de clips, vider le score).
  footer?: React.ReactNode;
}> = ({
  topFrac, selGlobal, selClip, selLaneIsGlobalFx, selLaneIsMod,
  selLaneIsSpatialFx, spatialFxDefs, spatialFxCurves,
  selLaneIsOsc, oscCurves, oscAutomationActions,
  selObjLane, objectCurves,
  effParam, durationMs, globalFxDefs, globalFxCurves, modDefs,
  modulationCurves, nodeDefs, clipDefs, selFades, onFades, selClipLabel,
  paramGroups, paramEmptyContent, modName, setModName, setCurveParam,
  modNamePlaceholder, modNameExtra, onModNameCommitOverride,
  mergeStrategy, setMergeStrategy, setLaneCurve, setClipCurve,
  onSelectParam, dopeSync, explorerInfo, dopesheet, clipParams, footer,
  view, paramTabs, activeParamTab, onParamTab,
}) => {
  /// Partage réglable colonnes paramètres / éditeur — même mécanique
  /// que topFrac, bornes 20–70 %.
  const [paramFrac, setParamFrac] = useState(0.22);
  const curveZoneRef = useRef<HTMLDivElement>(null);
  const paramDrag = useRef(false);
  const isSlot = selClip?.ref.type === 'slot';

  const inner = (() => {
    /// Overrides manuels (onglets) — la vue forcée prime sur le
    /// contexte de sélection.
    if (view === 'dopesheet')
      return dopesheet ?? (
        <span className="text-[11px] text-gray-600 italic">Dopesheet — score overview.</span>
      );
    if (view === 'biblio')
      return explorerInfo ?? (
        <span className="text-[11px] text-gray-600 italic">
          Select a move or cue in the library — details, drag &amp; drop to the timeline, insert at playhead.
        </span>
      );
    if (selLaneIsGlobalFx) {
      const p = globalFxDefs.find((d) => d.id === effParam) ?? globalFxDefs[0];
      return (
        <CurveEditor
          kfs={globalFxCurves?.[p.id]}
          undoTarget={{ kind: 'lane', laneId: GLOBALFX_LANE, paramId: p.id }}
          endMs={durationMs}
          param={p}
          onCurve={(kfs) => setLaneCurve(GLOBALFX_LANE, p.id, kfs)}
        />
      );
    }
    if (selLaneIsMod) {
      if (!effParam)
        return (
          <span className="text-[11px] text-gray-600 italic">
            Name a value in the left column (e.g. /score/energy) — a SignalOsc node with the same name reads it in the Mods graph.
          </span>
        );
      const p = modDefs.find((d) => d.id === effParam) ?? { id: effParam, min: -1, max: 1, def: 0 };
      return (
        <CurveEditor
          kfs={modulationCurves?.[p.id]}
          undoTarget={{ kind: 'lane', laneId: MODULATION_LANE, paramId: p.id }}
          endMs={durationMs}
          param={p}
          onCurve={(kfs) => setLaneCurve(MODULATION_LANE, p.id, kfs)}
        />
      );
    }
    if (selLaneIsSpatialFx) {
      const p = spatialFxDefs.find((d) => d.id === effParam) ?? spatialFxDefs[0];
      return (
        <CurveEditor
          kfs={spatialFxCurves?.[p.id]}
          undoTarget={{ kind: 'lane', laneId: SPATIALFX_LANE, paramId: p.id }}
          endMs={durationMs}
          param={p}
          onCurve={(kfs) => setLaneCurve(SPATIALFX_LANE, p.id, kfs)}
        />
      );
    }
    if (selLaneIsOsc) {
      const lane = effParam ? oscCurves?.[effParam] : undefined;
      if (!lane)
        return (
          <span className="text-[11px] text-gray-600 italic">
            Name an address above (e.g. /light/dimmer) — Enter creates the automation sub-lane. Punctual events stay clips on the lane; automations are the continuous counterpart.
          </span>
        );
      const def = {
        id: effParam,
        min: lane.min ?? 0,
        max: lane.max ?? (lane.valueType === 'int' ? 255 : 1),
        def: 0,
      };
      return (
        <>
          {/* Strip de métadonnées — le typage formate l'émission wire,
              la plage borne l'éditeur (jamais l'émission), la cible
              remplace la destination du show pour cette sous-piste. */}
          <div className="flex items-center gap-2 shrink-0 text-[10px] text-gray-500">
            <select
              value={lane.valueType}
              onChange={(e) => oscAutomationActions?.setType(effParam, e.target.value as 'float' | 'int' | 'bool')}
              title="OSC wire type — float32 continuous (canonical), int32 rounded at emission (strict consoles — grandMA/Resolume), bool threshold 0.5 (step interpolation)"
              className="bg-gray-800 border border-gray-700 rounded px-1 py-0.5 text-stagespace-osc"
            >
              <option value="float">float</option>
              <option value="int">int</option>
              <option value="bool">bool</option>
            </select>
            <label className="flex items-center gap-1" title="Editor range — clamps keyframe editing only, never the emission (default by type: 0–1, int 0–255)">
              range
              <input
                key={`min-${effParam}-${lane.min ?? 'd'}`}
                defaultValue={lane.min ?? 0}
                onBlur={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) oscAutomationActions?.setRange(effParam, v, lane.max);
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                className="w-12 bg-gray-800 border border-gray-700 rounded px-1 py-0.5 text-gray-300"
              />
              –
              <input
                key={`max-${effParam}-${lane.max ?? 'd'}`}
                defaultValue={lane.max ?? (lane.valueType === 'int' ? 255 : 1)}
                onBlur={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) oscAutomationActions?.setRange(effParam, lane.min, v);
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                className="w-12 bg-gray-800 border border-gray-700 rounded px-1 py-0.5 text-gray-300"
              />
            </label>
            <input
              key={`tgt-${effParam}`}
              defaultValue={lane.target ?? ''}
              onBlur={(e) => oscAutomationActions?.setTarget(effParam, e.target.value || undefined)}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
              placeholder="host:port — default: show OSC out"
              title="Explicit target for this sub-lane — empty = the show's OSC out destination"
              className="flex-1 min-w-0 bg-gray-800/60 border border-gray-700 rounded px-1.5 py-0.5 text-gray-300 placeholder:text-gray-600"
            />
            <button
              onClick={() => oscAutomationActions?.remove(effParam)}
              title="Delete this automation sub-lane (undoable)"
              className="text-gray-600 hover:text-stagespace-warning px-1"
            >×</button>
          </div>
          <CurveEditor
            kfs={lane.keyframes}
            undoTarget={{ kind: 'lane', laneId: OSC_LANE, paramId: effParam }}
            endMs={durationMs}
            param={def}
            onCurve={(kfs) => setLaneCurve(OSC_LANE, effParam, kfs)}
          />
        </>
      );
    }
    if (selObjLane) {
      const p = OBJECT_LANE_DEFS.find((d) => d.id === effParam) ?? OBJECT_LANE_DEFS[0];
      return (
        <CurveEditor
          kfs={objectCurves?.[selObjLane]?.[p.id]}
          undoTarget={{ kind: 'lane', laneId: selObjLane, paramId: p.id }}
          endMs={durationMs}
          param={p}
          onCurve={(kfs) => setLaneCurve(selObjLane, p.id, kfs)}
        />
      );
    }
    if (!selClip)
      return (selGlobal ? dopesheet : explorerInfo ?? dopesheet) ?? (
        <span className="text-[11px] text-gray-600 italic">
          Select a clip or global lane — curves appear here.
        </span>
      );
    if (effParam === 'clip' || !isSlot)
      return clipParams ?? (
        <span className="text-[11px] text-gray-500">
          {selClipLabel ?? 'clip'} — point event, no editable curve.
        </span>
      );
    if (effParam !== 'envelope' && isSlot) {
      const p = [...nodeDefs, ...clipDefs, ...MERGE_BLEND_DEFS].find((d) => d.id === effParam) ?? clipDefs[0];
      return (
        <CurveEditor
          kfs={selClip.curves?.[p.id]}
          undoTarget={{ kind: 'clip', clipId: selClip.id, paramId: p.id }}
          endMs={selClip.durationMs ?? 10_000}
          param={p}
          onCurve={(kfs) => setClipCurve(selClip.id, p.id, kfs)}
        />
      );
    }
    const fades = selFades ?? { inMs: 0, outMs: 0 };
    return <EnvelopeEditor fades={fades} endMs={selClip.durationMs ?? fades.inMs + 4_000} onFades={onFades} />;
  })();

  return (
    // Zone haute — partage réglable avec la timeline (topFrac,
    // drag sur la poignée) : colonne gauche = sélection du
    // paramètre, colonne droite = édition de sa courbe.
    <div
      ref={curveZoneRef}
      className="min-h-0 flex bg-gray-900/40"
      style={{ flexGrow: topFrac, flexBasis: 0 }}
    >
      <ScoreParamsPanel
        frac={paramFrac}
        contextLabel={
          <>
            {view === 'context' && selLaneIsGlobalFx && (
              <>
                <span className="text-[10px] text-stagespace-modulation">GLOBALFX — global transform (merge)</span>
              </>
            )}
            {view === 'context' && selLaneIsMod && <span className="text-[10px] text-stagespace-modulation">MODULATION — SignalOsc values</span>}
            {view === 'context' && selLaneIsSpatialFx && (
              <span className="text-[10px] text-gray-400">SPATIALFX — constraint scalars (zones/rules installed by clips)</span>
            )}
            {view === 'context' && selLaneIsOsc && (
              <span className="text-[10px] text-stagespace-osc">OSC — continuous automations (punctual events live on the lane)</span>
            )}
            {view === 'context' && selObjLane && (
              <span className="text-[10px] text-gray-400">{selObjLane} — spatial channels + depth</span>
            )}
            {view === 'context' && selClip && !selGlobal && <span className="text-[10px] text-gray-500 truncate">{selClipLabel} — per-move</span>}
            {view === 'dopesheet' && <span className="text-[10px] text-gray-600">all curves + events</span>}
            {view === 'biblio' && <span className="text-[10px] text-gray-600">library — moves &amp; cues</span>}
          </>
        }
        showStrategy={selLaneIsGlobalFx}
        mergeStrategy={mergeStrategy}
        onMergeStrategy={setMergeStrategy}
        modName={selLaneIsMod || selLaneIsOsc ? modName : undefined}
        onModNameChange={setModName}
        onModNameCommit={setCurveParam}
        modNamePlaceholder={modNamePlaceholder}
        modNameExtra={modNameExtra}
        onModNameCommitOverride={onModNameCommitOverride}
        onSelectParam={onSelectParam ?? setCurveParam}
        rowHeight={dopeSync ? DOPE_ROW_H : undefined}
        headerHeight={dopeSync ? DOPE_HEADER_H : undefined}
        scrollTop={dopeSync?.scrollTop}
        onVScroll={dopeSync?.onVScroll}
        groups={paramGroups}
        emptyContent={paramEmptyContent}
        tabs={paramTabs}
        activeTab={activeParamTab}
        onTab={onParamTab}
      />
      {/* Poignée de partage paramètres/éditeur */}
      <div
        className="w-1 shrink-0 cursor-col-resize bg-gray-800 hover:bg-stagespace-accent/60"
        title="Drag to adjust parameters / editor split"
        onPointerDown={(e) => {
          e.preventDefault();
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          paramDrag.current = true;
        }}
        onPointerMove={(e) => {
          if (!paramDrag.current || !curveZoneRef.current) return;
          const r = curveZoneRef.current.getBoundingClientRect();
          setParamFrac(Math.min(0.5, Math.max(0.12, (e.clientX - r.left) / r.width)));
        }}
        onPointerUp={() => { paramDrag.current = false; }}
      />
      {/* Colonne éditeur */}
      <div
        className="min-w-0 flex flex-col px-3 py-1.5 gap-1"
        style={{ flexGrow: 1 - paramFrac, flexBasis: 0 }}
      >
        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wide">
          Editor — {view === 'dopesheet' ? 'dopesheet' : view === 'biblio' ? 'library'
            : !selClip && !selLaneIsGlobalFx && !selLaneIsMod && !selLaneIsSpatialFx && !selLaneIsOsc && !selObjLane
            ? (!selGlobal && explorerInfo ? 'library' : 'dopesheet')
            : selLaneIsOsc ? effParam || 'osc automation'
            : selGlobal || (effParam === 'clip' || !isSlot ? selClipLabel ?? 'clip' : effParam)}
        </span>
        {inner}
        {footer}
      </div>
    </div>
  );
};
