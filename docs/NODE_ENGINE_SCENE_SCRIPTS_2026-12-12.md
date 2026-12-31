# Node engine: scene scripts and adjustable constructs (12 December 2026)

## Owner request

The owner asked for a much stronger Neural Map node engine. Current models write code well, and they recreate a picture
like for like in a script-driven 3D modelling tool. The owner wants the same in the node engine, in a 3D space the
operator can change after the model is done. It must be easy for a model to use, and it must work with every existing
Neural Map and node-engine function.

## Design

The model can now reply with a **scene script** instead of a large JSON object. A scene script is a short program in a
small subset of JavaScript. The app's own interpreter runs it. The only output of a script is the existing scene
contract (`NodeSceneSpec`), so every function that reads a scene still works with no change.

The script form helps a model in four ways:

- Loops, variables, functions and helpers replace hundreds of repeated parts (for example, 40 ribs in one loop).
- Placement can come from relations: `bounds("hull")` returns the box of a part that is already written.
- Errors name the line and the allowed settings, so a model can correct one line.
- `param()` declares the defining dimensions (span, length, count, a switch). The operator changes them later.

### Adjustable values ("beyond the models")

A script that declares params keeps its source and the current values in the stored scene (`program`). In Build, the
construct shows an **Adjust** panel with one slider, switch or choice for each value. When the operator moves one, the
app runs the same script again in the page. This uses no model call and takes milliseconds. The script keeps the
construct coherent: parts that come from a value follow it. Each change is one edit in the scene's undo history. Save
keeps the script and the adjusted values, and reopen shows them. **Model's values** goes back to the values the model
wrote, as one more undoable edit.

### Sandbox and limits

The interpreter is a tree-walking evaluator in `src/shared/sceneScript/`. It does not use `eval`, `Function` or the
host's objects.

- **Refused:** `this`, `new`, classes, modules, `try`/`throw`, regular expressions, `__proto__`, `prototype` and
  `constructor`. Objects have no prototype. Methods come only from fixed tables for arrays, strings and numbers.
- **Limits:** 12 million steps, 4 seconds, call depth 200, 250,000 array items or string characters, 50,000 object
  keys and 200,000 source characters.
- **Randomness:** `Math.random` is seeded, so a script gives the same scene each time it runs.

### Streaming

`NodeReplyIncremental` looks at the first characters of a reply to decide between a script and JSON. A JSON reply
streams as before. For a script, each complete top-level statement runs as it arrives, and each new part is sent to the
existing preview validator. If the preview stops at a statement that has an error, the build continues: the complete
reply decides the result.

### Refinement

When the previous construct has a script, the model receives that script, the operator's current values and an
outline of what the script built. It does not receive every part again. The model replies with the complete updated
script.

## Compatibility with existing functions

| Function | How it works with a scripted construct |
|---|---|
| Streamed preview, node budget, visual reviews | The same validator and budget fit as JSON replies. |
| Measured surfaces and shape-tree repair | The same checks run after the script, both on a model reply and on an adjustment. |
| Canonical evidence points | They are restored from the previous scene in the same way, and an adjustment keeps them with their ids and links. The script's own groups replace the previous groups. |
| Measured people | A script can use the host's person assembly and skin group without declaring them. The host places the measured head, the live preview shows it, and an adjustment keeps it. |
| Groups panel, transforms, undo and redo | An adjustment is a normal construct edit, so undo, redo, groups and transforms all work. |
| Save, reopen and Unified Memory | `program` is part of the stored scene schema. The construct record is otherwise unchanged. |
| Export, timelapse and analysis | These read the built scene, which is the same shape as before. |
| Fit to a reference picture, projection paint | A fit belongs to the shape it was measured on. An adjustment removes it and tells the operator to build again with the picture. |
| Multi-agent builds | Each builder can write a script. The merged scene is not one script, so it has no Adjust panel. |
| JSON replies | They work as before. A JSON reply can never set `program`. |

## Known limits

- **Older builds:** an older installed build cannot open a construct that was saved with a script, because its scene
  schema is strict. The construct is not lost: it opens again in a build that has this change.
- **Prompt quality:** no real model run has tested how well current models write scene scripts. Every check so far
  uses mocked replies.
- **Retries:** script errors are not yet sent back to the model on a retry.
- **Exports:** exports use part and group colours only.

## Research summary

This is from public papers and posts up to 12 December 2026. The notes are kept in the session scratchpad and are not
in the repository.

- **Loops beat single replies.** Write, run, render, compare and revise works better than one reply. Sending errors back
  raised the share of runnable 3D scripts from about 70% to 97% in one 2026 benchmark.
- **Common failures:** wrong numbers (coordinates, operands), parts that float or do not touch, scale drift, and API
  mismatch. Self-critique by the model often misses its own errors. Deterministic checks and rollback help more.
- **Useful engine traits:** named parts in local frames, explicit units, placement from relations, a small documented
  API, actionable validation errors, a fixed reference camera with an overlay, and scenes that rebuild the same each
  time from code.
- **Recreating a picture:** first solve the camera, then build in stages, then check from more than one view so that
  forced-perspective shortcuts do not pass.
- **Licences:** several open image-to-3D and agent tools have terms that God's Eye cannot accept, for example
  non-commercial, research-only, regional exclusions, military-use bars and copyleft servers. Check the licence before
  you adopt any of them.

## Next batches

1. **Surface patterns and decals.** Procedural patterns (for example camouflage and panel lines) and markings, drawn as
   per-node tints. The renderer already supports per-node tints.
2. **Recreation mode.** A reference camera stored in the scene, a compare overlay of the reference and the render, and
   a score from the existing silhouette fit, so that the model and the operator can see the difference. The result is
   still labelled as an illustration, and no hidden measurements come from the picture.
3. **Error feedback.** On an explicit retry, the model receives the script error and the contact and fit measurements.
4. **Exports with tints.**
