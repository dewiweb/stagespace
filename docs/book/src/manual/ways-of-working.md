# Ways of working

## A. Console conduite — the engineer drives from their console

The console emits `/stagespace/*` OSC commands; STAGESPACE follows.
The laptop is for soundcheck and monitoring — not for live driving.

```
Console snapshot → OSC → STAGESPACE executes the cue
                           ↘ feedback → ack/nack + current cue
```

- **CONSOLE ● indicator**: green = last show-control command < 5 s — the
  console link is visible at a glance.
- **NACK**: any refused command (`busy`, `not-found`) is sent back to the
  sender — the console knows when something wasn't executed.
- Integration docs: [Console integration](../console-integration.md).

## B. Busking — non-timecoded concert, on inspiration

Slots are prepared at soundcheck, fired by number or by finger.

- **Layers**: moves play in parallel — overlay a swarm on an orbit.
- **UNSOLO**: replays the slots stopped by the last solo.
- **STOP ALL**: stops all moves with a fade (less brutal than PANIC).
- **Live expression**: macros (scale/shift/rotation/speed), manual
  positions, external faders via OSC-IN mappings.

## C. The Score — the written show, on a timeline

The third way: the show is **written** as a multitrack timeline —
moves, cues, gestures and automation placed in time, executed by the
backend clock. Conduite becomes the manual override; the score is the
plan. And it round-trips with busking: a live improvisation can be
**recorded into the timeline**, edited, replayed — the written show
feeds on the improvised one. See [The Score — the show as a
timeline](score.md).
