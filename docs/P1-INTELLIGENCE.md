# P1 Intelligence Modules

These modules implement the P1 items from the GitHub ecosystem review without adding network dependencies.

## Modules

- `app/selection-v2.js` — selection 2.0: offline face hints plus face/eye/expression aggregation, JPEG EXIF exposure facts, directional blur, exposure stops, burst / HDR / bracket sequence protection, personal style learning, blind review, XMP/IPTC sidecars and Lightroom handoff.
- `app/js/agent-bridge.js` — bidirectional selection bridge: document/photo selection → Agent payload, highlight routing, comments/edit requests, shared snapshot/undo hooks.
- `app/workflow-pack.js` — recipe schema v2 migration/validation, safe condition evaluation, preflight, permissions, approvals, assertions, rollback, receipts, brand profiles and skill-pack export.
- `app/learning-loop.js` — offline tutorial progress, practice assessment, assertion evaluation, issue → fix mapping and “learn → assess → fix” recipe generation.
- `app/quick-fix.js` — safe one-click fixes executed on a flattened copy, with before / after scores, pixel-diff evidence and PNG export; unsafe issues remain manual.
- `app/skills/photostudio-workflows/` — runnable Agent skill pack with a verified text-edit recipe, starter brand profile and checklist.

## Integration points

1. `app/js/agent-bridge.js` is loaded beside the other renderer feature modules. The review workbench uses comments, selection context, candidates and `focus_region`; snapshot/restore and undo hooks remain available to the bridge.
2. The best-photo dialog calls `SelectionV2.rankPhotos(entries, { preset, feedback })`. JPEG metadata is parsed locally, and `detectFaceHints()` supplies an explicitly non-biometric offline hint when no external face facts are present; explicit facts always win. HDR / bracket / panorama groups are protected as sets, while ordinary similar bursts still recommend one frame.
3. MCP `photo_pick_best` routes `preset`, `faces`, `feedback`, `style_weights`, `blind` / `blind_seed` and `write_sidecar` through selection v2; `photo_export_metadata_manifest` handles Lightroom JSON / Capture One CSV handoff.
4. Template execution validates with `WorkflowPack.validateRecipe()` and runs through `WorkflowPack.runWorkflow()` with tool catalog checks, approval, snapshot and rollback callbacks, and a hash-bound receipt.
5. Skill-pack export is available through `WorkflowPack.createSkillPack()` / MCP `photo_export_skill_pack`, including manifest, README, checklist, license, tutorial and examples.
6. The tutorial reader uses `LearningLoop.createLearningStore()`, `assessSubmission()` and `createPracticeRecipe()`; generated recipes require approval and never overwrite the source. Each lesson carries a local SVG example and `evaluation.assertions`; “try this” opens the example as an editable document.
7. Selection issue cards and tutorial findings share the same issue → fix mapping. Only safe, executable actions appear as “one-click fix”; `QuickFix.applyFinding()` creates a flattened copy, adapts exposure repair to the measured EV error, checks whether the target problem remains or a blocking issue was introduced, and returns before / after evidence while leaving the source document unchanged. Motion blur, closed eyes, composition, noise, privacy, severe clipping and unresolved inputs remain manual.

## Verification

```bash
node tests/test-p1.mjs
```

The suite currently covers **61 / 61** checks across selection, EXIF, offline face hints, HDR protection, blind review, bridge, workflow security, brand fit, skill packs, learning progress, assertion deduplication and one-click-fix safety.
