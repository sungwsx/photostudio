# PhotoStudio — English Guide to the P0/P1/P2 Platform

PhotoStudio is a local-first image editor and an agent-native editing surface.
The P0/P1/P2 work keeps the existing editor usable while adding auditable
edits, explicit permissions, observable batch work, richer selection, and
interoperability with common creative tools.

This guide describes the contracts implemented in the repository. The Chinese
UI and manual remain the primary end-user documentation.

## P0 — Trust and control

### 1. Change Evidence Bundle

The evidence layer records what changed instead of only returning a result:

- input and output SHA-256 hashes;
- before/after previews and a diff heat map;
- changed-pixel count, bounding box, maximum delta and mean delta;
- tool calls, recipe version, model/provider, timing and warnings;
- assertion results and rollback information;
- JSON, self-contained HTML, PNG comparison and PDF export targets.

The renderer/platform module exposes a deterministic bundle builder. The MCP
surface should attach a receipt to AI and batch edits and expose
`photo_edit_report` / `photo_export_report` when the shared integration layer
is enabled. Keep the original file untouched; export to a new path by default.

### 2. Permission modes

Agent access is explicit rather than implicit:

- `draft` (default): create layers or snapshots; never overwrite the source;
- `approval`: saving, overwriting, exporting and batch replacement require a
  user decision;
- `controlled`: access is limited to a user-selected folder or document;
- `paused`: disconnect MCP clients immediately.

The permission manager also carries a privacy preview policy: EXIF/GPS is not
shown in previews by default, and metadata stripping is an explicit save
option. For JPEG/PNG originals, keep a read-only original copy or hash so
repeated saves do not silently accumulate lossy edits.

### 3. Discoverable commands

The tool catalog is a machine-readable index, not a flat wall of tools. Each
entry should expose:

- `description`, `inputSchema`, examples and prerequisites;
- `destructive` and `undoable` flags;
- task-oriented search and a compact “get guide” result;
- a standard loop: preview → measure → assert → rollback when needed.

The catalog is intended to let an agent discover only the tools needed for the
current task while preserving the same behavior as the UI.

### 4. Observable batch tasks

Batch jobs use a state machine rather than a blind loop:

- queued, running, succeeded, failed, skipped and rolled back;
- progress, pause, cancel, retry and resume from a checkpoint;
- per-file logs, failure reasons, before/after contact sheet and reports;
- read-only source directories, conflict policy, atomic writes and hash checks.

The task store is shared by the CLI/batch worker and the UI task center. A
cancelled job must not leave a partially written output in the destination
directory.

## P1 — Intelligent and collaborative editing

### 5. Selection 2.0

The existing six-dimensional ranking is extended with:

- per-face closed-eye/expression/face-quality signals;
- motion blur versus directional texture, exposure in stops, noise and local
  sharpness;
- near-duplicate groups plus exposure-bracket, panorama and HDR sequence
  protection;
- personal style weights learned from keep/delete/rating decisions, with
  confidence and a blind-review disagreement report;
- portrait, event, landscape, wildlife and product presets;
- XMP/IPTC metadata for Lightroom and Capture One handoff.

The module accepts feature vectors so that local models or the existing
pixel analyzer can feed it without requiring a cloud service.

### 6. Candidate layers and comparison

Generative or local-model results should arrive as new layers or candidates,
not as an overwrite:

- keep two to eight candidates with model, prompt, seed, elapsed time and
  license/source metadata;
- compare side by side, blend locally and adjust edge/color matching strength;
- preserve every candidate in Undo/Redo and snapshots.

### 7. Bidirectional selection bridge

The user and agent share one selection model:

- the canvas selection (layer, region or photo) is serialized into the agent
  context;
- agent results highlight and scroll to their source in the UI;
- comments on a layer can become an edit request and a reply;
- long agent jobs appear in the shared task center with pause/cancel controls;
- user and agent actions share the same undo stack and snapshots.

### 8. Recipe 2.0, skills and brand profiles

`.psrecipe` files remain backward compatible with the original
`steps`/`outputs`/`vars` format. The workflow pack adds:

- `schema_version`, typed variables and conditions;
- preflight checks, assertions, permissions, approval nodes and `on_fail`;
- expected outputs and a report target;
- import/export as a shareable pack (recipe + examples + template + checklist
  + license);
- brand profiles: font, palette, logo safe area, forbidden items and a
  brand-fit score.

The existing built-in recipes are valid workflow-pack v1 inputs. New community
recipes live under `app/recipes/community-*.json` and include `author`,
`license`, `tags` and `schema_version`.

### 9. Learn → assess → repair

Each tutorial can bind an example image, an exercise, a recipe skeleton and
an automatic check. The learning loop reports exposure, crop, text or
compliance issues, explains why, suggests the next action and stores progress
locally. No upload is required.

## P2 — Interoperability without rebuilding every engine

### RAW bridge

`app/raw-bridge.js` discovers user-installed RawTherapee CLI, dcraw,
LibRaw `raw-identify` and RAWmakase. It never bundles a RAW decoder and never
claims to reproduce a full color science pipeline.

- inputs are read-only; output must be a new path;
- commands are argv arrays with `shell:false`;
- output is written to a same-directory temporary file, signature-checked and
  atomically renamed;
- existing output is not overwritten unless `overwrite:true`;
- a same-stem `.xmp` sidecar is copied beside the output;
- missing tools return install guidance instead of a vague failure.

Use `rawBridgeGuidance()` for the supported install commands. RAW editing is
intentionally a bridge: users keep their preferred RawTherapee/RAWmakase
profile and receive a predictable, auditable handoff.

### PSD fidelity

The default `readPsdFile()` behavior remains the compatible flattened layer
list. Pass `{ preserveStructure: true }` to receive a nested `structure` and
`fidelityReport` with groups, text content/style, masks, adjustment layers,
effects, blend modes and layer bounds. `writePsdFile()` accepts
`preserveStructure:true` plus that structure for a round trip.

Known limits are explicit in the report:

- vector attributes and smart-object/linked-file payloads are best effort;
- merged PSD preview is approximate when adjustment layers are present;
- the PSD layer tree itself is preserved and Photoshop performs the final
  adjustment rendering.

### XMP/IPTC and handoff manifests

`app/metadata.js` reads and writes:

- XMP sidecars (`.xmp`) with title, description, creator, keywords, rating,
  label, source, headline, copyright, instructions, location, city, country
  and date created;
- embedded XMP in JPEG and PNG;
- Lightroom-friendly JSON and Capture One-friendly CSV manifests.

The writer updates only PhotoStudio-owned properties and keeps unknown XMP
elements and attributes verbatim. Use `readMetadata()` to prefer an existing
sidecar, fall back to embedded XMP, and return `source:
"sidecar" | "embedded" | "none"`.

### Generation backends

`app/generation-bridge.js` probes and calls:

- ComfyUI (`/system_stats`, `/prompt`);
- Ollama (`/api/tags`, `/api/generate`);
- LM Studio and generic OpenAI-compatible endpoints
  (`/models`, `/images/generations`).

Each request carries a safety block stating whether the endpoint is local or
networked, the data path, a privacy notice, model-license guidance and
whether the prompt may contain private data. API keys are sent only as
authorization headers and are never included in returned probe data.

This is a bridge, not a graph engine. For ComfyUI, pass a workflow object and
the bridge substitutes `{{prompt}}`, `{{seed}}`, `{{width}}`, `{{height}}`,
`{{image}}` and `{{model}}` placeholders.

## Community recipe pack

The repository ships eleven community recipes covering screenshot number
edits, white/blue ID backgrounds, e-commerce hero/square outputs, privacy
redaction, social cards, scan cleanup, watermarks, podcast covers and poster
title strips. See [COMMUNITY_TEMPLATES.md](COMMUNITY_TEMPLATES.md) for the
parameter table and safety notes.

## Verification

Run the focused suites from the repository root:

```bash
node tests/test-interop.mjs
node tests/test-psd.mjs
node tests/e2e_batch_cli.mjs
```

The interop suite uses temporary directories and a loopback mock server. It
never opens a headed browser and never writes into the user's source folder.
