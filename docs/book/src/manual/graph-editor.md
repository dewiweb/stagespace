# Expert — the graph editor

![Node editor](../screenshots/05-node-editor.png)

The **Expert/Simple** toggle opens the node editor:

- **Tabs**: `Move graph` (the edited slot's graph) · `Global FX` (global
  post-processing) · `Modulation` (signal graph). In the Modulation tab,
  a segmented **Move: ‹slot› / Global** control makes the edited scope
  explicit — per-move modulation can target node params, global modulation
  drives the whole-scene macros.
- **Palette** (left): nodes by category — click to add, or **drag to the
  canvas** (dropped at the cursor; **dropped on a wire = spliced into the
  chain**). **Ctrl+K** quick-add, right-click a node on the canvas =
  runnable examples.
- **Canvas**: drag connections between ports — **inputs on top, outputs
  on the bottom** (Max/MSP convention). `Ports` legend top-left, minimap
  bottom-right. A selected node edits in the Inspector (NODE section).
  **Double-click a node's title = rename the instance** (the name is
  documentary — persisted in the show, ignored by the backend).
- **Wire-drop → quick-add**: dropping a wire on empty canvas opens the
  quick-add **filtered to the wire's port type** — the chosen node is
  placed at the drop point, already wired (plugdata gesture). Works both
  ways (dragged from an output or an input). Exception: pulling a wire
  off an **already-wired input** and dropping it on empty space
  **removes the connection** ("pulling the cable", Max semantics).
- **Autopatch**: three ways to insert `A → M → B` — selected edge +
  palette click, **palette drop onto a wire**, or **double-click a wire**
  (quick-add filtered to both endpoint types, inserted at the click
  point).
- **Reconnect**: dragging an edge endpoint moves it to a new target —
  dropped on empty space, it **removes** the edge.
- **Wire-cutting**: **Alt+drag across wires cuts them** (crosshair
  cursor while Alt is held).
- **Delete-heal**: deleting a mid-chain node (`Delete` or cut)
  **re-heals its neighbours** `A → B` when the port types match —
  plugdata semantics. Nodes with multiple inputs/outputs or incompatible
  types: clean cut.
- **Frames**: the `▭ + Frame` button (palette footer) places an
  **annotation frame** — movable, resizable (handles when selected),
  renamable by double-clicking its title. UI-only: never sent to the
  engine (filtered from every backend payload) but **persisted in the
  show** — the frame survives save/reload.
- **Clipboard**: `Ctrl+C/X/V` copy/cut/paste selected nodes (with their
  internal edges — paste works in another tab), `Ctrl+D` duplicate.
- **Undo/redo**: `Ctrl+Z` / `Ctrl+Y` in **all 3 tabs** — the Global FX
  and Modulation histories merge bursts (a continuous drag = one
  entry), cap 50.
- **Diagnostics**: the errors/warnings badge top-right lists the graph's
  problems — **clicking an issue focuses and selects the offending
  node** on the canvas.
- **Save** stores the graph in the slot — hot-swap: if the move is
  playing, the new graph replaces the old one with a fade.
