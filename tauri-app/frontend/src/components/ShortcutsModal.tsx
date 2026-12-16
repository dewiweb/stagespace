import React from 'react';
import Modal from './ui/Modal';
import { useMoveEditorStore } from '../store/useMoveEditorStore';

/// Aide raccourcis live — overlay `?` + bouton Toolbar. La liste doit
/// rester en sync avec hooks/useLiveShortcuts.ts.
const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: 'Space', action: 'Play / stop the selected move' },
  { keys: 'Enter', action: 'GO — setlist crossfade · in Conduite: fires the armed cue (CUE GO)' },
  { keys: 'Shift+Enter', action: 'RECALL next cue — kills all moves, respawns the snapshot' },
  { keys: 'Backspace', action: 'Recall previous cue' },
  { keys: 'Esc', action: 'PANIC — stop all moves, send origin positions' },
  { keys: 'T', action: 'Toggle trajectories in the viewers' },
  { keys: 'I', action: 'Toggle idle objects visibility in the viewers' },
  { keys: 'Alt+C', action: 'Toggle the command console (Jeu/Conduite dock) — summoning it focuses the line' },
  { keys: 'Ctrl+S', action: 'Save show (.hfg) — works while typing' },
  { keys: 'Ctrl+O', action: 'Load show (.hfg) — works while typing' },
  { keys: 'Ctrl+Z', action: 'Undo graph edit' },
  { keys: 'Ctrl+Y / Ctrl+Shift+Z', action: 'Redo graph edit' },
  { keys: 'Ctrl+K', action: 'Quick-add node — searchable palette (also: double-click the canvas)' },
  { keys: '?', action: 'This shortcuts panel' },
];

/// Gestes du node editor — en sync avec NodeEditor / useNodeInsertion /
/// useGraphClipboard / GraphCanvas. Tous les gestes valent dans les 3
/// tabs (Move graph · Global FX · Modulation).
const GRAPH_GESTURES: { gesture: string; action: string }[] = [
  { gesture: 'Wire → empty canvas', action: 'Quick-add filtered to the port type — creates a node already wired' },
  { gesture: 'Pull wire off a connected input', action: 'Removes the connection (back-drag into empty space)' },
  { gesture: 'Drag an edge endpoint', action: 'Reconnect — drop on canvas removes the edge' },
  { gesture: 'Double-click a wire', action: 'Quick-add an inserter — splices A → M → B' },
  { gesture: 'Palette item drag', action: 'Drop on canvas to add · drop on a wire to splice' },
  { gesture: 'Double-click node title', action: 'Rename the instance (UI-only, backend uses type+params)' },
  { gesture: 'Alt+drag across wires', action: 'Cut every crossed connection' },
  { gesture: 'Ctrl+C / Ctrl+X', action: 'Copy / cut the selected nodes (works across tabs, mirrored to the OS clipboard as JSON)' },
  { gesture: 'Ctrl+V / Ctrl+D', action: 'Paste / duplicate (out-of-scope nodes are filtered — paste also reads the OS clipboard)' },
  { gesture: 'Delete / Backspace', action: 'Delete — a mid-chain node re-heals its neighbours when unambiguous (one wire in, one out, compatible types) · undo restores the whole gesture in one step' },
  { gesture: 'Shift+drag on empty canvas', action: 'Box-select — every node in the rectangle joins the selection' },
];

/// Mécanique des pads Jeu — transport et édition sont DÉCOUPLÉS
/// (plusieurs pads tournent en même temps : toucher le transport ne
/// doit jamais détourner le drawer du move en cours de tweak).
const PAD_GESTURES: { gesture: string; action: string }[] = [
  { gesture: 'Pad body — tap', action: 'Play / stop the move (transport only, never selects)' },
  { gesture: 'Pad body — hold ≥350ms', action: 'Momentary bump — plays while held, fades on release' },
  { gesture: 'Pad name — tap', action: 'Select the move for the Live drawer (works stopped too)' },
  { gesture: 'editing: <name> ✕', action: 'Deselect — back to overview' },
  { gesture: 'Gesture buttons', action: 'EXPLODE / CONVERGE / ORBIT / FRONT — ballistic throw on live objects' },
  { gesture: '⇄ arrange + drag', action: 'Rearrange the pad wall (spatial memory, setlist untouched) — firing suspended, Esc finishes' },
];

/// Gestes de la liste de cues (Conduite) — armement, tir, édition
/// inline de la fade et réordonnement par drag.
const CONDUITE_GESTURES: { gesture: string; action: string }[] = [
  { gesture: 'Click a cue row', action: 'Arm it — Enter (CUE GO) fires the armed cue without touching the setlist' },
  { gesture: 'Double-click a cue row', action: 'RECALL it immediately (replaces the whole scene)' },
  { gesture: 'Click the fade chip', action: 'Edit the recall fade inline — Enter/blur commits (0-30 s), Esc cancels' },
  { gesture: 'Drag a cue row vertically', action: 'Reorder the cue list — insertion bar, current cue follows its id' },
];

/// Surface Score — transport, règle et verbes séquenceur. En sync avec
/// le handler capture de ScoreView (ne pas laisser dériver : la doctrine
/// roadtrip exige que ce qui n'est pas intuitif soit guidé).
const SCORE_KEYS: { keys: string; action: string }[] = [
  { keys: 'M', action: 'Drop a marker at the playhead' },
  { keys: ', / .', action: 'Jump to previous / next marker' },
  { keys: 'L', action: 'Toggle loop over the whole score' },
  { keys: 'I / O', action: 'Set loop in / out at the playhead' },
  { keys: 'S', action: 'Split the selected clip at the playhead' },
  { keys: 'Home / End', action: 'Jump to score start / end' },
  { keys: '\u2191 / \u2193', action: 'Jump to previous / next event (clip boundaries) — \u2190/\u2192 nudge, ,/. jump markers' },
  { keys: 'Space', action: 'Play / pause — pause holds the position, play resumes straddled clips at their exact offset' },
  { keys: '\u2190 / \u2192', action: 'Nudge the playhead by snap step (Shift \u00d710)' },
  { keys: 'Ctrl+C / Ctrl+V', action: 'Copy / paste clip(s) at the playhead — multi-select aware' },
  { keys: 'Ctrl+D', action: 'Duplicate the selected clip(s) — each copy lands after its source' },
  { keys: 'Ctrl+J', action: 'Glue the selected clips into one continuous window — same move only, the inverse of split' },
  { keys: 'Ctrl+Z / Ctrl+Y', action: 'Undo / redo score edits — clips, markers, curves (drag bursts collapse to one step)' },
  { keys: 'Delete', action: 'Delete the selected clip(s)' },
];

/// Gestes score non-clavier — drag bibliothèque, multi-sélection,
/// poignées. Tout aussi invisibles sans guide.
const SCORE_GESTURES: { gesture: string; action: string }[] = [
  { gesture: 'Library row drag', action: 'Drop onto a lane to place a clip — moves onto object lanes, cues & poses onto CONDUCTOR' },
  { gesture: 'Right-click / double-click a lane', action: 'Insert clip exactly at that time' },
  { gesture: 'Drag empty lane space', action: 'Marquee select — clips whose time span AND lane cross the rectangle' },
  { gesture: 'Shift+click clips', action: 'Multi-select — the group drags together' },
  { gesture: 'Ctrl+wheel / pinch', action: 'Zoom centered on the mouse — buttons zoom on the playhead' },
  { gesture: 'Drag clip top corners', action: 'Fade in / out handles' },
  { gesture: 'Drag clip body / edges', action: 'Move in time / trim' },
];

/// Gestes souris — la moitié "live" de l'interface n'est pas au clavier.
const MOUSE_GESTURES: { gesture: string; action: string }[] = [
  { gesture: 'Drag object (3D / radar)', action: 'Grab → manual position (engine loses control)' },
  { gesture: 'OVERRIDE chip / radar × badge', action: 'Release object(s) — engine resumes trajectory' },
  { gesture: 'Ctrl+click object', action: 'Release a held object (same as the bar)' },
  { gesture: 'Ctrl+C / Ctrl+V (object selected)', action: 'Copy the emitted position / paste it as a manual position on the selected object' },
  { gesture: 'Ctrl+C / Ctrl+V (spline edit)', action: 'Copy selected control points (all if none selected) / paste at +0.3m' },
  { gesture: 'Click radar (near object)', action: 'Select nearest object → inspect bar (state, release/park)' },
  { gesture: 'Assign mode (3D)', action: 'Click objects to toggle their track in the move' },
  { gesture: 'Draw mode (3D)', action: 'Draw a freehand spline trajectory' },
  { gesture: 'Manipulate mode (3D)', action: 'Grab objects directly — proximity grab (~40px)' },
  { gesture: 'F key (viewer visible)', action: 'Frame the selection — manip multi-select first, inspected object next, all visible objects otherwise (orbit direction preserved)' },
];

export const ShortcutsModal: React.FC = () => {
  const setOpen = useMoveEditorStore((s) => s.setShortcutsOpen);
  return (
    <Modal title="Shortcuts & gestures" onClose={() => setOpen(false)}>
      <div className="px-5 py-4">
        <table className="w-full text-xs">
          <tbody>
            {SHORTCUTS.map((s) => (
              <tr key={s.keys} className="border-b border-gray-800/50 last:border-0">
                <td className="py-1.5 pr-4 whitespace-nowrap">
                  <kbd className="px-1.5 py-0.5 rounded bg-gray-800 border border-gray-700 text-gray-200 font-mono text-xs">
                    {s.keys}
                  </kbd>
                </td>
                <td className="py-1.5 text-gray-400">{s.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-4 pt-3 border-t border-gray-800">
          <div className="text-gray-300 text-xs font-semibold mb-1">Node editor</div>
          <table className="w-full text-xs">
            <tbody>
              {GRAPH_GESTURES.map((g) => (
                <tr key={g.gesture} className="border-b border-gray-800/50 last:border-0">
                  <td className="py-1.5 pr-4 whitespace-nowrap text-gray-200">{g.gesture}</td>
                  <td className="py-1.5 text-gray-400">{g.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 pt-3 border-t border-gray-800">
          <div className="text-gray-300 text-xs font-semibold mb-1">Live pads (Jeu)</div>
          <table className="w-full text-xs">
            <tbody>
              {PAD_GESTURES.map((g) => (
                <tr key={g.gesture} className="border-b border-gray-800/50 last:border-0">
                  <td className="py-1.5 pr-4 whitespace-nowrap text-gray-200">{g.gesture}</td>
                  <td className="py-1.5 text-gray-400">{g.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 pt-3 border-t border-gray-800">
          <div className="text-gray-300 text-xs font-semibold mb-1">Cue list (Conduite)</div>
          <table className="w-full text-xs">
            <tbody>
              {CONDUITE_GESTURES.map((g) => (
                <tr key={g.gesture} className="border-b border-gray-800/50 last:border-0">
                  <td className="py-1.5 pr-4 whitespace-nowrap text-gray-200">{g.gesture}</td>
                  <td className="py-1.5 text-gray-400">{g.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 pt-3 border-t border-gray-800">
          <div className="text-gray-300 text-xs font-semibold mb-1">Score timeline</div>
          <table className="w-full text-xs">
            <tbody>
              {SCORE_KEYS.map((s) => (
                <tr key={s.keys} className="border-b border-gray-800/50 last:border-0">
                  <td className="py-1.5 pr-4 whitespace-nowrap">
                    <kbd className="px-1.5 py-0.5 rounded bg-gray-800 border border-gray-700 text-gray-200 font-mono text-xs">
                      {s.keys}
                    </kbd>
                  </td>
                  <td className="py-1.5 text-gray-400">{s.action}</td>
                </tr>
              ))}
              {SCORE_GESTURES.map((g) => (
                <tr key={g.gesture} className="border-b border-gray-800/50 last:border-0">
                  <td className="py-1.5 pr-4 whitespace-nowrap text-gray-200">{g.gesture}</td>
                  <td className="py-1.5 text-gray-400">{g.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 pt-3 border-t border-gray-800">
          <div className="text-gray-300 text-xs font-semibold mb-1">Mouse</div>
          <table className="w-full text-xs">
            <tbody>
              {MOUSE_GESTURES.map((g) => (
                <tr key={g.gesture} className="border-b border-gray-800/50 last:border-0">
                  <td className="py-1.5 pr-4 whitespace-nowrap text-gray-200">{g.gesture}</td>
                  <td className="py-1.5 text-gray-400">{g.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-gray-400 text-xs mt-3">
          Shortcuts are inactive while typing in a field. Esc closes any open panel before panicking.
        </p>
      </div>
    </Modal>
  );
};

export default ShortcutsModal;
