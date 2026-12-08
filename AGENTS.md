# Repository Agent Rules

<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Vendor / Synced Files — Do Not Edit

- `src/components/ui/` contains shadcn-generated component code only (no business logic files).
- **MUST NOT** edit shadcn-generated files manually (`src/components/ui/**`, `src/hooks/use-mobile.ts`). Update `src/components/ui/` only via `npx shadcn@latest add ...` (including `--diff` / `--overwrite`).
- `src/lib/themes/tweakcn-presets.ts` is synced from
  [tweakcn](https://github.com/jnsahaj/tweakcn/blob/main/utils/theme-presets.ts).
  Local edits will be overwritten on next sync.

## Design Constraints

- **MUST NOT** add test frameworks unless explicitly requested.
- **Server-side persistence is the approved architecture.** Chats and messages are stored in SQLite behind the authenticated API; the browser store is a cache, not the source of truth. Preserve the server-side authorization and agent allowlist on every new route.
- **`chatRepo` MUST NOT be imported outside `src/store/`.** Components and pages go through store actions or hooks.
- Keep runtime secrets, real webhook URLs, and user data out of this public repository. The deployment must inject only the specific environment variables needed by the container, not a shared server-wide `.env` wholesale.
