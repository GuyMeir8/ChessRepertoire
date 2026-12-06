# Project notes for Claude

- Product spec: see `SPEC.md`. It is the source of truth; update it when decisions change.
- Owner: Guy — an engineer, but not a software developer. Explain technical steps plainly, give exact commands to run, and push back when he proposes something technically unwise.
- Machine: Windows 64-bit. Use PowerShell commands. Project lives at `C:\ChessRepertoire` (keep paths ASCII-only and outside OneDrive).
- Phone: Samsung Android with Auto Blocker. No spare USB port — prefer testing via the browser over Wi-Fi, and install APKs by sending the file to the phone (Auto Blocker must be off temporarily to install).
- Stack: TypeScript + React + Vite, chessground, chess.js, Stockfish WASM, ts-fsrs, Dexie (IndexedDB), Capacitor for Android.
- Work in the phase order in SPEC.md §9. Keep each phase runnable before moving on.
- Never commit secrets (e.g. the Lichess token).
- Code may be public; the user's repertoires are private. Never commit personal repertoire backups or PGNs (keep them in `private/`, which is git-ignored). Test PGN fixtures must be generic, not the user's repertoire.
