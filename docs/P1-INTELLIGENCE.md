# P1 Intelligence Modules

These modules implement the P1 items from the GitHub ecosystem review without adding network dependencies.

## Modules

- `app/selection-v2.js` — selection 2.0: face/eye/expression aggregation, directional blur, exposure stops, sequence protection, personal style learning, blind review, XMP/IPTC sidecars and Lightroom handoff.
- `app/js/agent-bridge.js` — bidirectional selection bridge: document/photo selection → Agent payload, highlight routing, comments/edit requests, shared snapshot/undo hooks.
- `app/workflow-pack.js` — recipe schema v2 migration/validation, safe condition evaluation, preflight, permissions, approvals, assertions, rollback, receipts, brand profiles and skill-pack export.
- `app/learning-loop.js` — offline tutorial progress, practice assessment, issue → fix mapping and “learn → assess → fix” recipe generation.
- `app/skills/photostudio-workflows/` — runnable Agent skill pack with a verified text-edit recipe, starter brand profile and checklist.

## Integration points

1. Load `app/js/agent-bridge.js` beside the other renderer feature modules. Pass the current document, selection, snapshot/restore and undo callbacks to `createAgentBridge()`.
2. In the best-photo dialog, call `SelectionV2.rankPhotos(entries, { preset, feedback })` instead of `BestPhoto.rankAnalyses`. Supply optional face facts from a local detector; all fields are optional and degrade to pixel metrics.
3. In MCP, route `photo_pick_best` advanced flags (`preset`, `blind`, `include_sequence`) through selection v2, and expose metadata write-back through `buildLightroomHandoff()`.
4. Validate recipes with `WorkflowPack.validateRecipe()` before execution. Pass `requestApproval`, `snapshot` and `rollback` callbacks to `runWorkflow()`. A recipe can require approval, deny network/overwrite, and emit a hash-bound receipt.
5. Add brand profile validation/scoring to design templates and export packs through `WorkflowPack.createSkillPack()`.
6. Connect tutorial dialogs to `LearningLoop.createLearningStore()`, `assessSubmission()` and `createPracticeRecipe()`; generated recipes require approval and never overwrite the source.

## Verification

```bash
node tests/test-p1.mjs
```

The suite currently covers 40 checks across selection, bridge, workflow security, brand fit, skill packs and learning progress.
