---
'@lumen-ticks/core': minor
---

More to do with drawings once they are on the chart, all of it in the drawings guide:

- **Undo and redo**: `drawings().undo()`, `redo()`, `canUndo()` and `canRedo()`, and Ctrl or Cmd with Z, with Shift and Z, or Y while the chart has the focus. They cover everything done to drawings with the pointer, the keyboard or the API; a drag is one step. `batch(changes)` makes several changes one step, and with `undoable: false` none, for drawings that are loaded or follow the market. Restoring drawings starts over.
- **Copies**: `drawings().duplicate(drawing)`, and Ctrl or Cmd with C and V, put a copy beside the original.
- **Several selected drawings**: a click with Shift adds a drawing or takes it out. They are dragged, removed and copied together. `select` takes a list, and `selection()` and the event `selection` give all of them; `selected()` and its event are about the one selected last.
- **Text in place**: the event `doubleClicked` and `drawing.textBox()`, where the text is in CSS pixels, let an application put an input of its own over a drawing.

A chart whose application handles these keys itself can go on doing so: the chart leaves a key alone when its `keydown` was already prevented, or when it has nothing to undo, copy or paste.
