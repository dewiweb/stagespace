# Cues in detail

- **Full** = replaces the whole state (moves, channels, graphs, macros,
  mappings).
- **Tracking** = merges by object index — only touches what's recorded in
  the cue (scope by categories). Never stops unlisted moves.
- `pre_wait`: wait before execution (shown as a countdown).
- `follow`: automatic chaining to the next cue.
- `timecode`: the cue fires when the TC arrives (fps 24/25/30,
  TC-originated skips the pre_wait).
- **Arm**: single click = arm; the recall goes to the armed cue (or the
  next one).
