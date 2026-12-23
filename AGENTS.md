This is the `buptime` Blood 0.0.19 package.

- Always run Blood with `BLOOD_CPU=generic` on this host.
- Build: `BLOOD_CPU=generic blood build --release -o buptime`
- Test: `BLOOD_CPU=generic blood test`
- Check/lint: `BLOOD_CPU=generic blood check && BLOOD_CPU=generic blood lint`
- Server source lives in root `*.blood`; static PWA assets live in `ui/`.
- The contract and deployment notes are in `README.md`.
