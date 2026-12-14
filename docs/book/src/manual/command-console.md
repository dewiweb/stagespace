# The command console

A grandMA-style command line for operating the show by the verb rather
than the gesture — type or tap a command, Enter executes. The console
lives in a retractable dock at the bottom of the **Jeu** and **Conduite**
surfaces: closed it is a single line (input + feedback), open it adds
the command pad and the programmer table.

**The console is optional chrome** — toggle it in the View menu
(*Command console — dock in Jeu/Conduite*) or with `Alt+C`. The
choice persists. Pressing `Alt+C` to bring it back also focuses the line:
you can type the command in the same motion, no click needed.

## The model

- **One buffer, two keyboards** — the on-screen pad and the physical
  keyboard type into the same command line. Pad keys never execute
  anything: they *type*. `Enter` executes, `Esc` clears.
- **The selection is shared** — `trk 1+3` followed by Enter only
  *selects* (the same selection as the marquee in the 3D viewer — the
  rings appear in the radar). A verb without explicit targets then
  applies to that selection, and mouse gestures apply to it too.
  Neither the command line nor the mouse owns the selection.
- **Feedback inline** — every command answers in the line, green on
  success, red with a plain-language reason on error. A command that
  names unknown targets executes nothing, not even partially.

## Grammar

```
trk 1+3-5            select tracks (1, 3, 4, 5 — '-' or 'thru' expand)
trk 2 pos 1 0 3      manual position for track 2
trk 1+3 park         park the group — unpark / release / origin / throw vx vy vz
park                 verb without target → applies to the current selection
trk 1 origin         make the current positions the track origins
cue 2                arm cue 2 (selecting a cue is arming it)
cue 2 recall 1.5     fire cue 2 with a 1.5 s fade override
cue go / next / prev the console transport — 'go' alone works too
disarm               un-arm the armed cue
pose capture         capture the selection (or everything) — auto-named capture-N
pose mesh snap       instant recall · goto 4 ramps in 4 s
pose mesh update     re-capture live positions into the pose — merge-keep:
                     members with no known live position keep their stored
                     value (echo reports refreshed/kept truthfully)
pose mesh duplicate  copy as 'mesh copy' · delete removes the pose
slot 3 play          busking — stop / solo / unsolo
store myscene        capture the programmer alone into a new cue, then release it
update               refresh the armed (or current) cue — programmer NOT released
clear                release what the SELECTION holds — positions, channels,
                     targeted modulations (an empty selection is an error
                     that teaches the doubled verb)
clear clear          the doubled verb — release the WHOLE programmer:
                     all positions, zones, modulations, channels, attention
                     stasis. Parked tracks always survive both forms —
                     surviving Clear is why Park exists
zone 1 release       release a held zone — by 1-based index or exact name
zone sphere delete   zones and modulations are first-class citizens:
                     zone/mod <name|index> release|delete
attention            bare = release the stasis. The focus form needs its
                     target: trk 2 attention
explode 0.8          gestures — converge / orbit / front, optional strength
spatial 1.2          spatial compression factor
macro speed 2        global macro
soundcheck           bare toggles start/stop — next/prev navigate
stop / panic         the transports you expect
```

Track numbers with spaces around connectors are fine (`trk 1 + 3`).
Names with spaces need quotes: `cue "Duo + halo" recall`.

## Completion

Type the beginning of anything and the console proposes what can come
next — entities, verbs that apply at this position, live targets (the
patched track numbers, the actual cue and pose names, slot numbers).
`↑`/`↓` navigate the list, `Tab` inserts the highlighted candidate,
`Enter` executes the line. With no completion open, `↑`/`↓` recall the
command history instead.

## The programmer table

The dock's left pane lists **everything currently held** — manual
positions, parked tracks, held zones, modulations and spatial channels —
each row with its own release (×), plus *release all* — the exact
equivalent of `clear clear`: everything held is released, parked tracks
survive. Releasing does not destroy anything: the entity simply becomes
vulnerable to the next cue recall again. The count in the header is the
truth of what dominates the next recall, and the toast tells you what
was actually released.

## OSC passthrough

Everything the console can do is also reachable from an external
controller: `/stagespace/cmd <line>` dispatches the line through this
same grammar — including `store`/`update`/`zone`/`mod` which have no
dedicated OSC route. Machine commands echo in the line (you see what
the controller did) but never touch your typed buffer nor your ↑
history. Prefer explicit-target forms — selection-implicit commands
depend on whatever happens to be selected in the UI.
