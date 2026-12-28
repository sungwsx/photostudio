# PhotoStudio Community Templates

These recipes are safe, local-first starting points. They use the existing
`steps`/`vars`/`outputs` recipe format and add `schema_version`, `author`,
`license` and `tags` metadata for community packs.

PhotoStudio currently ships **17 scene templates** in total: 6 built-in recipes
plus the 11 community recipes below. In-app template execution validates the
recipe, checks tool permissions, snapshots before edits, requests approval when
required, rolls back on failure and emits a receipt.

## Included recipes

| File | Use case | Variables |
| --- | --- | --- |
| `community-screenshot-number-edit.json` | OCR → replace one screenshot number | `match`, `text` |
| `community-ecommerce-white-bg.json` | Product cutout on white, 1080 and 2000 square | `bg`, `tolerance` |
| `community-ecommerce-16x9-hero.json` | 1600×900 e-commerce hero | `title`, `subtitle` |
| `community-id-photo-blue.json` | Blue-background ID photo, 1-inch/2-inch | `bg`, `tolerance` |
| `community-privacy-redact-all.json` | Pixelate every OCR line before publishing | none |
| `community-social-card.json` | 1200×630 social card | `bg`, `title`, `subtitle` |
| `community-scan-cleanup.json` | Brighten, add contrast, reduce saturation, sharpen | none |
| `community-watermark-badge.json` | Semi-transparent top-right watermark | `text`, `opacity` |
| `community-podcast-square.json` | 3000×3000 podcast cover | `title`, `episode`, `accent` |
| `community-id-photo-white-square.json` | White-background 600×600 ID square | `bg`, `tolerance` |
| `community-poster-title-strip.json` | Top title strip for posters and covers | `title`, `eyebrow` |

## Running a recipe

From MCP or the batch runner, pass a recipe object or file path:

```json
{
  "template_id": "community-ecommerce-white-bg",
  "vars": { "bg": "#ffffff", "tolerance": 28 }
}
```

For a batch, provide `inputs` or `input_dir`, an `output_dir`, and optionally
`format`, `name_template`, and `outputs`. The runner opens each source
read-only, writes to a new output path and stops on the first failing step by
default.

## Safety and review checklist

- Preview before exporting; recipes can add layers but must not overwrite the
  source file.
- OCR recipes depend on local Tesseract and the source resolution. If the
  match text is absent, stop rather than guessing a replacement.
- Background recipes use the local subject-selection algorithm; inspect the
  mask on complex hair, transparent glass and shadows.
- Privacy recipes are a first pass, not a legal guarantee. Review faces,
  handwriting, reflections and embedded metadata before publishing.
- Keep the `author` and `license` fields when sharing a pack. Do not copy
  AGPL/GPL/non-commercial code or assets without a license audit.

## Pack layout

A shareable pack can contain:

```text
my-pack/
  recipe.psrecipe
  example-before.jpg
  example-after.jpg
  README.md
  LICENSE
  checklist.md
```

The `workflow-pack` module validates the schema and can export or import this
layout without granting network or overwrite permissions implicitly.
