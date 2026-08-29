---
name: tsconfig exclude vs barrel re-exports
description: Why excluding a file from tsconfig can fail to silence its errors, and the fix.
---

# tsconfig `exclude` does not win against barrel re-exports

Listing a specific file in tsconfig `exclude` will NOT remove it from the type-check
if any still-included file imports/re-exports it. A barrel `index.ts` (`export { X } from "./routes"`)
that is itself matched by the `include` glob pulls the "excluded" file right back into
the program, so its errors persist.

**Why:** TypeScript `exclude` only filters the root file set from `include`. Files reachable
via import/re-export from an included file are always added back to the program graph.

**How to apply:** To truly drop dead code from the type-check, exclude the *barrel/index* (or the
whole directory) too — not just the leaf file. In this repo the dead integration scaffolding lives
under `server/replit_integrations/{chat,image,batch}` plus `audio/routes.ts` + `audio/index.ts`;
`audio/client.ts` is the only used file and stays included. Also clear the incremental cache
(`node_modules/typescript/tsbuildinfo`) when a tsconfig change seems ignored.
