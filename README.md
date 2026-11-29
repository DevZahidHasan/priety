# Priety

Dynamic agent skill discovery, installation, and registration CLI powered directly by the bundled `./skills/` library.

## Commands

- `priety install <preset|skill-id...>` — Install a preset tier (e.g. `frontend-level-low`, `frontend-level-high`, `design-level-low`, `design-level-high`, `backend-level-low`, `backend-level-high`) or one or more individual skills
- `priety list` — List all discovered skills
- `priety search <keyword>` — Search skill IDs, names, and descriptions
- `priety create skill-md [skill-id...]` — Install one or more skills into `.priety/skills/<skill-id>/` (opens an interactive selector if no ID is provided)
- `priety create skill-md --preset <name>` — Install all skills defined in a preset
- `priety installed` — Display installed skills and local modification status
- `priety remove skill <skill-id>` — Uninstall a skill and update `AGENTS.md` / `GEMINI.md`
- `priety update [skill-id]` — Update installed skills from the bundled library while protecting local modifications
- `priety preset list|validate|apply` — Manage dynamic skill presets
- `priety verify` — Audit discovered skills, metadata, and directory coverage
