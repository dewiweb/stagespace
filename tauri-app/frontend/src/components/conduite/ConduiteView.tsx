/// Station de conduite — présentation pure, pilotée par props.
/// Deux adapters l'alimentent : ConduiteSurface (stores, surface interne)
/// et ConduitePage (events, fenêtre détachée). La vue ne connaît ni
/// Zustand ni Tauri — un seul rendu pour les deux contextes.
import React from 'react';
import { StatusChip } from '../ui/StatusChip';
import { ParkedChip } from '../perform/ParkedChip';
import { ShowTransport } from '../show/ShowTransport';
import { formatLogLabel } from '../../utils/liveActionsShared';
import type { ConduiteHandlers, ConduiteViewState } from './types';
import { SOURCE_OUTLINE } from '../../utils/sourceColors';
import { CueAuditionRadar } from '../cues/CueAuditionRadar';
import ContextMenu from '../ui/ContextMenu';
import { ConfirmModal } from '../ui/ConfirmModal';
import { CommandDock } from '../command/CommandDock';

/// UX-015 — fade éditable inline dans la rangée conduite : chip compacte
/// (「2s」) qui devient input au clic — Enter/blur committent (clamp 0-30,
/// invalide = annulation), Esc annule. stopPropagation partout : l'édition
/// ne doit ni armer la cue ni partir en drag.
const FadeChip: React.FC<{ value: number; onCommit: (v: number) => void }> = ({ value, onCommit }) => {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  if (!editing) {
    return (
      <span
        className="ml-auto pl-2 text-[10px] font-mono text-stagespace-conduite/90 hover:text-white cursor-text flex-shrink-0 border-b border-dashed border-stagespace-conduite/40"
        title="fade — click to edit inline (s)"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setDraft(String(value));
          setEditing(true);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {value}s
      </span>
    );
  }
  const commit = () => {
    const v = Number(draft);
    if (Number.isFinite(v) && v >= 0) onCommit(Math.min(30, Math.round(v * 10) / 10));
    setEditing(false);
  };
  return (
    <input
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setEditing(false);
      }}
      onBlur={commit}
      className="ml-auto pl-1 w-10 text-[10px] font-mono bg-gray-800 text-white rounded border border-stagespace-conduite/60 flex-shrink-0 outline-none"
      aria-label="fade (s)"
    />
  );
};

export const ConduiteView: React.FC<{
 st: ConduiteViewState | null } & ConduiteHandlers> = ({
  st,
  onGo,
  onPanic,
  onArmToggle,
  onRecallCue,
  onGoSetlist,
  onUnpark,
  onUnsolo,
  onDetach,
  onArmCue,
  onTcChaseToggle,
  onSetCueFade,
  onMoveCue,
  onDuplicateCue,
  onDeleteCue,
}) => {
  // Auto-scroll du log — seulement si l'opérateur est déjà près du bas :
  // remonter lire l'historique ne doit pas être arraché par le TC roulant.
  const logRef = React.useRef<HTMLDivElement>(null);
  const logInitiallyBottomed = React.useRef(false);
  React.useEffect(() => {
    const el = logRef.current;
    if (!el) return;
    if (!logInitiallyBottomed.current && (st?.showLog.length ?? 0) > 0) {
      el.scrollTop = el.scrollHeight;
      logInitiallyBottomed.current = true;
      return;
    }
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) {
      el.scrollTop = el.scrollHeight;
    }
  }, [st?.showLog]);

  // Arm unifié — lu depuis st (source unique : useCuelistStore, partagé
  // avec le fil OSC et le menu CUE GO), écrit via onArmCue. Click = arm
  // (outline), double-click = RECALL : jamais de scene-kill au simple clic.
  const armedCueId = st?.armedCueId ?? null;
  const setArmedCueId = onArmCue;

  // Modèle console : Prev/Next déplacent le marqueur d'armement SANS
  // tirer — on se positionne dans la cue list sans casser la scène.
  const moveArmed = (dir: 1 | -1) => {
    const cues = st?.cues ?? [];
    if (!cues.length) return;
    const cur = cues.findIndex((c) => c.id === armedCueId);
    if (cur === -1) {
      const currentIdx = cues.findIndex((c) => c.current);
      const start = dir === 1 ? currentIdx + 1 : currentIdx - 1;
      const idx = Math.min(Math.max(start < 0 ? 0 : start, 0), cues.length - 1);
      setArmedCueId(cues[idx]?.id ?? null);
      return;
    }
    const next = cur + dir;
    setArmedCueId(next >= 0 && next < cues.length ? cues[next].id : null);
  };
  // UX-016 — drag de réordonnement des cues : seuil de 6px pour ne pas
  // avaler le clic arm/dbl-clic recall, barre d'insertion horizontale
  // non-déplaçante (même leçon que le mur de pads — mesurer des cellules
  // qu'on déplace est une feedback loop), rangée source estompée.
  const listRef = React.useRef<HTMLDivElement>(null);
  // MEN-07 — menu contextuel cue (C18) : la surface live par excellence
  // doit rendre ses verbes découvrables au clic-droit. Les verbes sont
  // dynamiques (Arm/Disarm) et la destruction passe par confirmation —
  // doctrine CuelistPanel. La vue reste pure : tout part par les handlers.
  const [ctxMenu, setCtxMenu] = React.useState<{ x: number; y: number; id: string; label: string; armed: boolean } | null>(null);
  const [pendingDelete, setPendingDelete] = React.useState<{ id: string; label: string } | null>(null);
  const [cueDrag, setCueDrag] = React.useState<{
    id: string;
    targetIndex: number;
    bar: { x: number; y: number; w: number } | null;
  } | null>(null);
  const dragPending = React.useRef<{ id: string; x: number; y: number } | null>(null);
  const suppressNextClick = React.useRef(false);
  React.useEffect(() => {
    const onMove = (e: PointerEvent) => {
      // Seuil — en dessous le geste est un clic, pas un drag.
      if (!cueDrag && dragPending.current) {
        const dx = e.clientX - dragPending.current.x;
        const dy = e.clientY - dragPending.current.y;
        if (Math.hypot(dx, dy) > 6) {
          const rows = listRef.current ? Array.from(listRef.current.querySelectorAll('[data-cue-row]')) : [];
          const idx0 = rows.findIndex((el) => el.getAttribute('data-cue-row') === dragPending.current!.id);
          if (idx0 >= 0) setCueDrag({ id: dragPending.current.id, targetIndex: idx0, bar: null });
          dragPending.current = null;
        }
        return;
      }
      if (!cueDrag || !listRef.current) return;
      const listRect = listRef.current.getBoundingClientRect();
      const raw = Array.from(listRef.current.querySelectorAll('[data-cue-row]')).map((el) => el.getBoundingClientRect());
      // Liste verticale = grid 1 colonne — insertion avant la première
      // rangée dont le centre est sous le curseur.
      let idx = raw.length;
      for (let i = 0; i < raw.length; i++) {
        if (e.clientY < raw[i].top + raw[i].height / 2) { idx = i; break; }
      }
      let bar: { x: number; y: number; w: number } | null = null;
      if (raw.length > 0) {
        const anchor = idx < raw.length ? raw[idx] : raw[raw.length - 1];
        const y = (idx < raw.length ? anchor.top : anchor.bottom) - listRect.top + listRef.current.scrollTop;
        bar = { x: 0, y, w: listRect.width };
      }
      setCueDrag((d) => (d && (d.targetIndex !== idx || d.bar?.y !== bar?.y) ? { ...d, targetIndex: idx, bar } : d));
    };
    const onUp = () => {
      if (cueDrag) {
        const cues = st?.cues ?? [];
        const from = cues.findIndex((c) => c.id === cueDrag.id);
        const adjusted = cueDrag.targetIndex > from ? cueDrag.targetIndex - 1 : cueDrag.targetIndex;
        if (from >= 0 && adjusted !== from) onMoveCue(cueDrag.id, adjusted);
        // Le clic qui suit le pointerup ne doit pas armer/désarmer.
        suppressNextClick.current = true;
        setCueDrag(null);
      }
      dragPending.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [cueDrag, st?.cues, onMoveCue]);

  const cur = st?.cues.find((c) => c.current);
  // GO tire la cue ARMÉE (ou la suivante si rien d'armé) — l'affichage
  // "Next" doit annoncer exactement ça, pas le marqueur backend : une
  // cible affichée ≠ cible tirée est le piège du modèle précédent (M4).
  const nxt = st?.cues.find((c) => c.id === armedCueId) ?? st?.cues.find((c) => c.next);

  return (
    <div className="h-full w-full bg-stagespace-bg flex flex-col select-none overflow-hidden">
      {/* Header — santé show, lisible à distance FOH. */}
      <div className="flex items-center justify-between px-6 py-3 border-b border-gray-800 flex-shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-gray-400 text-xs uppercase tracking-widest">Conduite</span>
          {onDetach && (
            <button
              onClick={onDetach}
              className="text-xs px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white font-bold transition-colors"
              title="Detach this view into a dedicated window (FOH screen)"
            >
              ⧉
            </button>
          )}
        </div>
        <div className="flex items-center gap-3">
          {/* Arm symétrique — le bouton existe dans les DEUX états :
              la fenêtre détachée FOH doit pouvoir repasser en dry-run
              sans la fenêtre principale (trou de sécurité U10). */}
          {st && (
            <button
              onClick={onArmToggle}
              className={`text-xl px-3 py-1 rounded font-bold border transition-colors ${
                st.armed
                  ? 'border-stagespace-danger/60 bg-stagespace-danger/30 text-white hover:bg-stagespace-danger/50'
                  : 'border-gray-700 text-gray-400 bg-gray-800 hover:text-gray-200 animate-pulse'
              }`}
              title={st.armed ? 'LIVE — positions emitted to the renderer. Click for DRY-RUN' : 'DRY-RUN — click to arm OSC'}
            >
              {st.armed ? 'LIVE' : 'DRY-RUN'}
            </button>
          )}
          {st && st.parked.length > 0 && (
            <ParkedChip
              parked={st.parked}
              onUnpark={onUnpark}
              className={`text-xl px-3 py-1.5 rounded font-bold border ${SOURCE_OUTLINE.park}`}
            />
          )}
          {st && st.consoleAge !== null && (
            <StatusChip variant={st.consoleAge < 5 ? 'live' : 'dim'} className="text-xl px-3 py-1.5">
              CONSOLE {st.consoleAge < 5 ? '●' : '○'}
            </StatusChip>
          )}
          {/* TC — chip persistant et cliquable : toggle chase. Sans ça
              la fenêtre détachée n'a AUCUN contrôle TC (le routing
              tcchase: existait mais rien ne l'émettait — U10). */}
          {st && (
            <button
              onClick={onTcChaseToggle}
              className={`font-mono font-bold rounded px-2 py-1 border transition-colors ${
                st.tcChaseEnabled
                  ? `text-3xl border-transparent ${st.tcActive ? 'text-stagespace-live' : 'text-stagespace-warning'}`
                  : 'text-lg border-gray-700 text-gray-600 hover:text-gray-400'
              }`}
              title={st.tcChaseEnabled ? 'TC chase ON — click to disable' : 'TC chase OFF — click to chase timecode'}
            >
              {st.tcChaseEnabled ? (st.tcActive ? st.tcStr : 'TC lost') : 'TC'}
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 flex min-h-0">
        {/* Cue list — opérable : click = arm, double-click = recall. */}
        <div className="w-64 border-r border-gray-800 flex flex-col flex-shrink-0">
          <div className="px-3 py-2 text-[10px] text-gray-500 uppercase tracking-widest border-b border-gray-800">
            Cues — click arm · dbl-click recall
          </div>
          <div ref={listRef} className="relative flex-1 overflow-y-auto">
            {st?.cues.map((c) => (
              <div
                key={c.id}
                data-cue-row={c.id}
                onPointerDown={(e) => {
                  if (e.button === 0) dragPending.current = { id: c.id, x: e.clientX, y: e.clientY };
                }}
                onClick={() => {
                  if (suppressNextClick.current) { suppressNextClick.current = false; return; }
                  setArmedCueId(c.id === armedCueId ? null : c.id);
                }}
                onDoubleClick={() => {
                  if (suppressNextClick.current) { suppressNextClick.current = false; return; }
                  setArmedCueId(null);
                  onRecallCue(c.id);
                }}
                onContextMenu={(e) => {
                  // Clic-droit = menu, jamais d'armement — le verbe Arm
                  // est une entrée explicite du menu (découverte C18).
                  e.preventDefault();
                  setCtxMenu({ x: e.clientX, y: e.clientY, id: c.id, label: c.label, armed: c.id === armedCueId });
                }}
                className={`px-3 py-2.5 cursor-pointer text-sm flex items-center ${
                  cueDrag?.id === c.id ? 'opacity-40 ' : ''
                }${
                  c.current
                    ? 'bg-stagespace-conduite/15 border-l-2 border-stagespace-conduite font-bold'
                    : c.id === armedCueId
                      ? 'bg-stagespace-conduite/10 ring-1 ring-inset ring-stagespace-conduite/60 text-gray-200'
                      : c.next
                        ? 'text-gray-300 hover:bg-gray-800/50'
                        : 'text-gray-500 hover:bg-gray-800/50'
                }`}
                title={c.current ? 'Current cue' : 'Click = arm · double-click = RECALL · drag = reorder'}
              >
                {c.next && <span className="text-gray-600 mr-1">→</span>}
                <span className="truncate">{c.label}</span>
                {c.meta && <span className="ml-2 text-[10px] text-gray-500 font-normal flex-shrink-0">{c.meta}</span>}
                {c.fade != null && (
                  <FadeChip
                    value={c.fade}
                    onCommit={(v) => onSetCueFade(c.id, v)}
                  />
                )}
              </div>
            ))}
            {cueDrag?.bar && (
              <div
                className="absolute h-0.5 rounded bg-stagespace-conduite pointer-events-none z-20"
                style={{ left: cueDrag.bar.x, top: cueDrag.bar.y - 1, width: cueDrag.bar.w }}
              />
            )}
            {st && st.cues.length === 0 && (
              <div className="px-3 py-4 text-gray-600 text-xs">No cues — capture the live scene with ★ Store (Jeu, Cues tab) or build some in the Atelier.</div>
            )}
          </div>
        </div>

        {/* Centre — Now/Next + transport. */}
        <div className="flex-1 flex flex-col items-center justify-center gap-6 px-6 min-w-0">
          {!st && (
            <div className="text-gray-500 text-sm uppercase tracking-widest animate-pulse">
              Waiting for main window…
            </div>
          )}
          <div className="text-center min-w-0">
            <div className="text-gray-500 text-base uppercase tracking-widest mb-1">Now</div>
            {/* Sans cue courante mais des moves live (busking) : NOW montre
                la vérité — ce qui sonne — plutôt qu'un tiret trompeur. */}
            <div className="text-5xl font-black text-stagespace-conduite truncate max-w-[60vw]">
              {cur?.label ||
                (st && st.playingNames.length > 0
                  ? st.playingNames.length > 2
                    ? `${st.playingNames[0]} +${st.playingNames.length - 1}`
                    : st.playingNames.join(' + ')
                  : '—')}
            </div>
            {st && st.playingNames.length > 0 && (
              <div className="text-gray-500 text-sm mt-1" title={st.playingNames.join(', ')}>
                {cur
                  ? `+ ${st.playingNames.join(' + ')} busked`
                  : 'busked — no current cue'}
              </div>
            )}
            {st?.pending && (
              <div className="text-stagespace-conduite text-2xl font-bold mt-2 animate-pulse">
                {st.pending.kind === 'pre_wait' ? 'pre-wait' : 'follow'} {st.pending.remainingSec.toFixed(1)}s
              </div>
            )}
            {st?.isRecalling && <div className="text-stagespace-conduite text-2xl font-bold mt-2 animate-pulse">RECALLING…</div>}
          </div>
          <div className="text-center min-w-0">
            <div className="text-gray-500 text-xs uppercase tracking-widest mb-1">Next</div>
            <div className="text-3xl font-bold text-gray-300 truncate max-w-[55vw]">{nxt?.label || '—'}</div>
          </div>
          <div className={`${st && st.playingCount > 0 ? 'text-stagespace-live' : 'text-gray-400'} text-xl font-semibold flex items-center gap-2`}>
            {st && st.playingCount > 0 ? `${st.playingCount} move${st.playingCount === 1 ? '' : 's'} live` : 'IDLE'}
            {st && st.orphanCount > 0 && (
              <span
                className="px-1.5 py-0.5 rounded bg-stagespace-warning/30 text-stagespace-warning text-xs font-bold"
                title={`${st.orphanCount} orphan movement(s) running — no slot controls them. PANIC clears.`}
              >
                +{st.orphanCount} ⚠
              </span>
            )}
          </div>
          {/* Audition de la cue armée — habite le centre mort de la
              console (U3) : où la cue va poser les objets, AVANT de
              tirer. Rien n'est émis. */}
          {st?.audition && (
            <div className="w-72">
              <CueAuditionRadar
                ghosts={st.audition.ghosts}
                emitted={st.audition.emitted}
                heightClass="h-44"
              />
            </div>
          )}

          <ShowTransport
            onPrev={() => moveArmed(-1)}
            onGo={() => onGo(armedCueId)}
            onNext={() => moveArmed(1)}
            prevDisabled={false}
            nextDisabled={false}
            panic={
              <button
                onClick={onPanic}
                className="px-8 py-6 rounded-2xl bg-stagespace-danger/70 hover:bg-stagespace-danger text-white text-2xl font-black active:scale-95"
              >
                PANIC
              </button>
            }
          />

          {/* SETLIST GO — crossfade vers le prochain move (≠ CUE GO au-dessus
              qui tire la cue armée). Sur un écran FOH dédié, avancer la
              setlist sans retour à la fenêtre principale est indispensable. */}
          <div className="flex items-center gap-3">
            <button
              onClick={onGoSetlist}
              disabled={!st?.nextSetlistName}
              className="px-8 py-3 rounded-xl bg-stagespace-target hover:opacity-90 text-gray-950 font-bold text-lg disabled:opacity-30 disabled:cursor-not-allowed active:scale-95"
              title="SETLIST GO — crossfade to the next setlist move, layers keep playing. ≠ CUE GO (recall kills the scene)"
            >
              SETLIST ▶
            </button>
            <span className="text-stagespace-target/80 text-base truncate max-w-[30vw]">
              {st?.nextSetlistName ?? 'end of setlist'}
            </span>
            {st && st.soloRestoreCount > 0 && (
              <button
                onClick={onUnsolo}
                className="px-4 py-2 rounded-lg bg-stagespace-warning/70 hover:bg-stagespace-warning text-gray-950 text-sm font-bold active:scale-95"
                title={`UNSOLO — replays the ${st.soloRestoreCount} slots stopped by the solo`}
              >
                UNSOLO
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Log opérationnel — les 8 dernières lignes, réticulaire : l'œil
          retombe dessus en fin de cue sans lire. */}
      <div className="h-28 border-t border-gray-800 flex flex-col flex-shrink-0">
        <div className="px-3 py-1 text-[10px] text-gray-500 uppercase tracking-widest">Log</div>
        <div ref={logRef} className="flex-1 overflow-y-auto px-3 pb-2 font-mono text-[11px] leading-4">
          {st?.showLog.slice(-30).map((l, i) => (
            <div key={l.ts + '-' + i} className="text-gray-400 truncate">
              <span className="text-gray-600">
                {new Date(l.ts).toLocaleTimeString('en-GB', { hour12: false })}
              </span>{' '}
              {formatLogLabel(l.label)}
              {l.n > 1 && <span className="text-gray-600"> ×{l.n}</span>}
            </div>
          ))}
        </div>
      </div>

      {/* MEN-07 — menu contextuel cue. Verbes console : Arm/Disarm
          (dynamique), Recall (même effet que le double-clic), puis les
          verbes structurels de la doctrine CuelistPanel. */}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          header={ctxMenu.label}
          onClose={() => setCtxMenu(null)}
          items={[
            {
              label: ctxMenu.armed ? 'Disarm' : 'Arm',
              title: ctxMenu.armed ? 'Release the armed cue — GO falls back to the next one' : 'Arm this cue — GO will fire it',
              onClick: () => setArmedCueId(ctxMenu.armed ? null : ctxMenu.id),
            },
            {
              label: 'Recall now',
              title: 'RECALL — replaces the whole scene (same as double-click)',
              onClick: () => {
                setArmedCueId(null);
                onRecallCue(ctxMenu.id);
              },
            },
            { separator: true },
            {
              label: 'Duplicate',
              title: 'Copy this cue — inserted right after it',
              onClick: () => onDuplicateCue(ctxMenu.id),
            },
            {
              label: 'Delete…',
              danger: true,
              title: 'Delete this cue — asks for confirmation',
              onClick: () => setPendingDelete({ id: ctxMenu.id, label: ctxMenu.label }),
            },
          ]}
        />
      )}

      {pendingDelete && (
        <ConfirmModal
          title="Delete the cue"
          message={
            <>
              Delete <span className="text-white font-semibold">{pendingDelete.label}</span> ?
              <br />
              <span className="text-gray-500">Permanent — the cue cannot be recovered.</span>
            </>
          }
          onConfirm={() => {
            onDeleteCue(pendingDelete.id);
            setPendingDelete(null);
          }}
          onCancel={() => setPendingDelete(null)}
        />
      )}
      {/* Dock console — ligne de commande + pavé/programmer rétractable (COMMAND D1) */}
      <CommandDock />
    </div>
  );
};

export default ConduiteView;
