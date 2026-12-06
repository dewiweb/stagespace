# E. External trackers (PSN)

STAGESPACE consumes the **PosiStageNet** (PSN) protocol for actor/dancer
tracking — trackers appear as position sources (tracker_map) and can
drive Follow moves or object positions. The `sillage-theatre` scenario
uses it to follow the dancers.

![PSN tracking flow — tracker to merge, positions as manual tier](../diagrams/psn-flow.svg)

## Protocol conformance (v2 spec)

The receiver parses **PSN v2** per the official specification
(posistage.net 2.03, cross-checked against VYV's Wireshark dissector):
the whole packet is a chunk tree — root DATA chunk (`0x6755`) carrying
a packet header (frame id, timestamp) and the tracker list, each tracker
nested by id with position/speed/status sub-chunks, chunk sizes packed
with the has-subchunks bit. INFO packets (`0x6756`, tracker names) are
safely ignored; the v1 binary format is not supported (BlackTrax,
zactrack, Follow-Me all emit v2).

What this means in practice:

- **Validated against a spec-conformant synthetic emitter** — no real
  tracker hardware needed: multi-tracker packets, fragmented frames
  (each datagram parsed independently — absolute per-tracker positions
  need no reassembly), trackers appearing/disappearing mid-stream,
  corrupted and truncated packets. The receiver never panics on hostile
  network traffic: malformed data is dropped, the stream continues.
- **Multicast group: `236.10.10.10`, port `56565`** — the spec default,
  matching BlackTrax out of the box (configurable in Settings).
- **A lost tracker freezes its object** at the last received position
  (manual-position tier semantics), and the `PSN ✕` chip in the StatusBar
  pulses — a dead stream is never silent.
- Only the **position** sub-chunk is consumed today; speed/orientation/
  status fields are parsed-and-skipped cleanly, ready if a future
  milestone wants orientation-aware tracking.
