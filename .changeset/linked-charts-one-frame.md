---
'@lumen-ticks/core': patch
---

Synced charts follow the pointer all the way, and a moving chart costs the page around it less:

- **Fixed: a drag moved synced charts only half as far as the pointer** when the pointer moved in every frame. The second chart was drawn a frame late and handed back a range the first had already left.
- **Linked charts draw in the same animation frame.** A chart moved from another chart's event handler (synced ranges or crosshairs) used to follow one frame later.
- **Setting a range that is in view already draws nothing**, so two charts that sync their ranges no longer redraw the first one for the echo of the second.
- **The screen reader summary of an unfocused chart is written at most twice a second** instead of in every frame of a pan or zoom, each of which cost the page a style and layout pass. With the focus on the navigator it is written in every frame as before.
