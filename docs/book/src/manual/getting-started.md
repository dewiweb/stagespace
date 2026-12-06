# Getting started

## Welcome

On first launch, STAGESPACE offers to load an **example show** or to
start from scratch. Several reproducible example shows ship with the
app (`examples/` — full-feature, theatre, club, acousmatic…) — they are
the fastest discovery path: each exercises a different part of the
engine and can be loaded again anytime from the welcome modal or
*File → Load Show…*. The show lexicon is displayed right away — remember
these 4 words:

| Term | Meaning |
|-----|---------------|
| **Template** | a trajectory shape (Circle, Spiral, Physics…) |
| **Move** | a template + assigned tracks + parameters |
| **Setlist** | your ordered moves — GO advances through it |
| **Cue** | a snapshot you recall live (Shift+Enter) |

![Welcome](../screenshots/01-welcome.png)

## Minimal setup

1. Import your **`.hol`** project (*File → Import Holophonix project…*) to
   populate the tracks — or define **manual OSC ids** in Settings.
2. Configure **OSC out**: address, port, renderer profile
   (Holophonix / IRCAM Spat / IEM / ADM-OSC / Generic Cartesian / Generic Polar) —
   *Edit → Preferences…*, or click the OSC destination in the StatusBar.
3. Positions stream at **60 fps** as soon as a move is playing.
