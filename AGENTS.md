This is the `buptime` Blood 0.0.27 package.

- The official 0.0.27 release archive requires AVX2 (Haswell/Zen or newer). This host has AVX2 and uses the installed official Blood 0.0.27 toolchain, so run `blood` normally without `BLOOD_CPU=generic`. On non-AVX2 hosts, use a generic Blood 0.0.27 build and export `BLOOD_CPU=generic` for every Blood command.
- Isolated environments that build generic binaries (Docker/CI) set `BLOOD_CPU=generic` explicitly; keep that setting there.
- Build: `blood build --release -o buptime`
- Test: `blood test`
- Check/lint: `blood check && blood lint`
- UI: React + TypeScript + Vite source lives in `web/` and builds to static assets in `ui/` (`npm ci && npm run typecheck && npm run build`). Commit updated `ui/` build output with `web/` changes.
- Server source lives in root `*.blood`.
- The contract and deployment notes are in `README.md`.
