# PhotoStudio Verified Workflows

Use this skill when a task needs a repeatable, auditable edit in PhotoStudio. The skill works through PhotoStudio MCP and keeps the source file read-only.

## Safe loop

1. Open the source with `photo_open_image`.
2. Inspect the document and selection with `photo_get_document_state` and `photo_get_selection_context`.
3. Save a baseline with `photo_snapshot`.
4. Run the requested edit, preferring a bundled recipe with `photo_validate_recipe` and `photo_apply_recipe`.
5. Check the result with `photo_assert`; roll back on failure with `photo_restore_snapshot`.
6. Export a new file, create `photo_edit_report`, and save the receipt with `photo_export_report`.

## Rules

- Never overwrite the source unless the user explicitly approves it.
- Do not claim a visual change without a tool result and a diff or assertion.
- Treat network access as off unless the recipe explicitly allows it.
- Ask for approval before export, overwrite, batch replacement, or any destructive action.
- When a task cannot be completed safely, return the failed assertion and rollback state instead of guessing.

## Bundled assets

- `recipe.psrecipe.json` — verified Chinese text replacement.
- `brand-profile.json` — starter brand rules for layout, color, typography and logo safety.
- `checklist.md` — delivery checks for agents and reviewers.

## Example request

“把这张商品图里的旧价格改成新价格，只改目标文字，导出新 PNG，并给我可回滚的修改报告。”

Run `photo_detect_text`, `photo_replace_text`, `photo_assert(text_contains)`, `photo_edit_report`, and `photo_export_report` in that order.
