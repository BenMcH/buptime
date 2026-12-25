This is the `buptime` Blood 0.0.22 package.

- `BLOOD_CPU=generic` is exported globally on this host (systemd, shells, and agent harnesses); run `blood` normally without prefixing it. Set it explicitly only in isolated environments such as Docker/CI that do not inherit the host environment.
- The official 0.0.22 release archive requires AVX2; this host uses the installed generic Blood 0.0.22 build.
- Build: `blood build --release -o buptime`
- Test: `blood test`
- Check/lint: `blood check && blood lint`
- Server source lives in root `*.blood`; static PWA assets live in `ui/`.
- The contract and deployment notes are in `README.md`.
