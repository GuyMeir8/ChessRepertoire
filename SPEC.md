# Chess Repertoire Trainer — Specification

Personal app for building opening repertoires and training them with spaced repetition.
Owner: Guy (chess.com ~2000 rapid / ~2100 blitz). Single user. Optional cloud sync through Firebase (§7.4).

---

## 1. Platform & Tech Stack

| Concern | Choice | Why |
|---|---|---|
| App type | Web app (TypeScript + React, built with Vite) | One codebase for desktop and Android |
| Desktop | Runs in the browser; installable as a PWA, hosted on GitHub Pages (https://guymeir8.github.io/ChessRepertoire/) and cached for offline use. Every push to main republishes it. A new version found when the app opens is switched to at once (one automatic reload) | No separate desktop build |
| Android | Same web app wrapped with **Capacitor** → APK. Updates itself (added 2026-12-20): every push also publishes the app's web code on the website (`app-update/latest.json` + zip); the app checks at start and on coming back, downloads in the background, and switches at the next start or on coming back after 5+ min away (`@capawesome/capacitor-live-update`, self-hosted, no Capawesome Cloud). A version that fails to start is rolled back. Changes to the Android shell itself (plugins, permissions; `NATIVE_VERSION` in `src/platform/liveUpdate.ts`) still need a new APK. Settings shows the version | Native notifications, file access, Share sheet |
| Board UI | **chessground** (Lichess's board; npm package `@lichess-org/chessground` — the old `chessground` name is deprecated) | Best-in-class; arrows & square highlights built in |
| Chess rules | **chess.js** | Legal moves, FEN, SAN, PGN parsing |
| Engine | **Stockfish (WebAssembly build)** in a Web Worker | Works offline on desktop and in Android WebView |
| Opening explorer | **Lichess Explorer API** (masters + lichess DBs) | Free; requires a personal Lichess token |
| Scheduling | **FSRS** via `ts-fsrs` | Modern Anki default; better than SM-2 |
| Local storage | IndexedDB (via Dexie) | Plenty for repertoires; works in browser and WebView |

Licensing note: chessground and Stockfish are GPL-3.0. Fine for personal use; if the app is ever distributed, its source must be published under GPL.

Hosting & privacy (decided): the source code may be public (e.g. a public GitHub repo, which also satisfies the GPL). The user's repertoires, training data and Lichess token are private: they live only in each device's local storage and in files the user exports. They are never stored in the repository or sent to the hosting site.

Offline: the whole app works offline (Android APK bundles everything; desktop PWA caches the app). Only the Lichess explorer and sharing files between devices need internet.

Devices stay in step through optional cloud sync (§7.4, added 2026-12-19). Without it, devices exchange backup files (§7).

---

## 2. Data Model (core concepts)

- **Repertoire file**: has a permanent unique `fileId` (UUID), name, color (White / Black / Both), description, created/modified timestamps, and `lastEditedOn` (device name).
- **Move tree**: nodes = moves. Each node has: SAN/UCI move, resulting FEN, comment, arrows, highlighted squares, optional question(s), `modifiedAt`, and a stable `nodeId`.
- **Position key**: normalized FEN (piece placement + side to move + castling + en passant; move counters stripped). Transpositions share one key.
- **Card**: a training item. Two kinds:
  - *Move card*: a position (by position key) where it is the repertoire side's turn → expected move(s).
  - *Question card*: a question attached to a node.
- **Expected moves**: every saved move for the repertoire side at a position is equally right, whichever was entered first; a retired move is not (changed 2026-12-31: before, only the first one counted unless others were marked *also acceptable*, and that mark is gone from the app). The first move only decides which line Forward follows by default and which is the main line in an exported PGN.
- **Training state** (per card, stored separately from the tree): FSRS fields (due, stability, difficulty, reps, lapses, last review) + review log.
- **Deletion markers ("tombstones")**: deleting a move/line records `{nodeId, deletedAt}` so deletions survive merges.

---

## 3. Repertoire & File Management

- Create / rename / duplicate / delete repertoire files.
- **Folders** (added 2026-12-16): the list can hold folders, and folders can hold repertoires and other folders, to any depth (e.g. Caro-Kann › Advance, Exchange › Panov). Tap a folder to open it; ← and the path above the name go back up. Folders come first (by name), then repertoires (most recently edited first). A folder shows how many repertoires it holds (including subfolders) and how many positions are due.
  - "+ New" offers a repertoire or a folder, created in the folder being shown. PGN imports also go there.
  - Folder ⋯ menu: rename, move to folder, share/download backup (everything inside, subfolders included), share/download as PGN (one game per repertoire), delete. Deleting a non-empty folder asks: delete only the folder (contents move up a level) or everything inside (cannot be undone).
  - Repertoire ⋯ menu: "Move to folder…".
  - Folders only organise the list; training is still per repertoire.
  - Backups carry the folders of the repertoires in them (and their parent folders), so importing rebuilds the structure. Folders are matched by id; the more recently renamed/moved version wins. Each repertoire remembers when it was last moved; when importing, the more recent placement wins. A "back up everything" backup includes empty folders too. Sharing one repertoire or one folder shares only that, which is how part of a repertoire is sent to someone.
- **New repertoire from this line** (move menu, on saved moves): creates a new repertoire from the selected move, either *only this line* (the moves leading to it, without sidelines on the way, then everything after it) or *the whole repertoire* with this line made the main line. Name, color and folder are chosen in the dialog (defaults: "<file> – <move>", same color, same folder). Training progress for the positions it contains is copied. The original is not changed. This is how a file that has grown too big is split.
- Metadata: color, description (file and per-variation), last modified time, device last edited on.
- File list shows: name, color, number of positions, cards due today.
- Board orientation follows the file's color. Flipping is rare, so it lives in the editor's ⋯ menu (with Share/Download as PGN and backup), not in the main button row; a flip lasts until the editor is left.

---

## 4. Board, Move Tree & Exploration

- Make moves on the board; move tree panel shows variations (main line + sidelines), clickable for navigation. Layout under the board: navigation buttons, move list, analysis block (engine/explorer), then comment/drawing/questions.
- **Board size:** drag the grip on the board's bottom right corner (editor and training) to make the board smaller or larger. The size is remembered per device. The board never gets wider than the phone screen, taller than the window, or so wide that the panel beside it has no room. Double-clicking the grip, or dragging back close to it, returns to the automatic size, which fits the screen.
- **Move list** (changed 2026-12-30; it used to show the whole tree as one text, which became unreadable and pushed the engine off the screen):
  - By default **only the current line**, from the start to its end. A **+1** (+2, …) mark follows the move after which other moves branch off, so on that move the buttons below offer them; tapping the mark goes to that position. Below the line, buttons for the next move from the current position, one per branch. After the current move the line follows the branch last taken, otherwise the main line; Forward and End follow the same line. The line has a limited height and scrolls inside its own box, so the engine and explorer stay in place below it.
  - In a sideline (added 2026-12-30), a **↩ Branched at …** button above the list (in place of the hint) names the last move up to the current position where the line left the main continuation. In the list itself the +1 marks are enough (an amber outline on those moves was removed 2026-12-31). Tapping it goes to the position before that move, where the main move is offered again; from a sideline within a sideline, tapping repeatedly retraces the steps to the main line.
  - **Show all lines** opens every line as an outline (where the moves split, each alternative starts an indented row of its own, all at the same level and none shown as the main one; changed 2026-12-31, before that the first move entered stayed on the parent's row and only the others were indented), for browsing or showing someone; **Hide all lines** goes back. The editor always opens on the single line. On wide screens the board stays in view while the outline scrolls.
  - Only the current move's comment is written out; other moves with a comment get a "C" mark.
- **Track Moves toggle**:
  - ON: moves played are added to the repertoire.
  - OFF: free exploration; nothing is saved.
  - Saved repertoire moves and unsaved explored moves are visually distinct.
- Edit: delete a move (and everything after it), promote a variation to main line, add a question, **retire a line** (added 2026-12-21: the move and everything after it stay in the repertoire, shown crossed out, but are not trained, and the retired move is no longer a right answer. "Train this line again" undoes it; inside a retired line it brings back the whole line. Kept in backups, sync and PGN as `[%retired]`; the training history of retired positions is kept, so bringing a line back resumes its schedule). These are in a menu opened by holding a move in the tree (right-click on a computer), so they take no space; a hint above the move list says so. While on unsaved moves, a visible "Save line" button stays under the tree (it is also in the menu).
- Annotations per move: text comment, arrows, highlighted squares.
- **Analysis block** below the move tree: Engine and Explorer on/off buttons side by side; the switched-on panels appear beneath them in the order they were switched on (remembered).
  - Engine (built): Stockfish 19 "lite" single-threaded WebAssembly build (about 1.9 MB, no special server headers needed, so it also runs in the Android app). Shows evaluation, depth, eval bar, best lines in chess notation, and a pale blue arrow for the best move. Tapping a line plays its first move (added to the repertoire if Track Moves is on). Not shown during training. The engine files are copied from `node_modules` into `public/stockfish` by `scripts/copy-engine.mjs` before every dev/build run (not stored in git).
  - Explorer (built): Lichess opening explorer at `explorer.lichess.org`: Masters / Lichess choice (remembered), opening name (ECO + name), and for each move: games, share of games, white/draw/black bar, and a ✓ if it is already in the repertoire. The 8 most played moves are listed, with "Show all". Tapping a move plays it (added to the repertoire if Track Moves is on). Answers are cached for the session; requests wait 300 ms while stepping through moves and are one at a time. The **Masters** database works without a token; the **Lichess** games database requires the user's personal Lichess token (verified 2026-12-06: it answers 401 without one). Errors (no token, token refused, offline, rate limited) are explained in plain words.

---

## 5. Training

### 5.1 Modes
- **Review (SRS)**: whole lines, chosen by their last position (changed 2027-01-02; before, every due position was asked by itself, so an obvious move in the middle could be the thing to study). Scheduled by FSRS: right first time = *Good*, wrong = *Again* (no Hard/Easy buttons); every position asked is graded. A line comes up when its last position is due, and is asked from the first move to the end. A position on the way never brings a line up by itself, unless it was answered wrong: then a line through it comes up when that position is due, also played to its end (one line, the one due soonest, as an early position is part of many). That stops once it was right on 2 later days. Questions count wherever they are: one that is due or new brings up a line through it. New lines come in the order of the repertoire, until **New positions per day** per repertoire (setting, default 20) never-reviewed positions are reached; a line is never cut off, so the last one may go over. Moves shared by several lines are asked once per session. Each card is asked once per round; a missed card is listed in the summary (and is due again soon, as FSRS schedules it).
- **Drill**: every card in the chosen scope once, in random order. The summary offers **Drill again** (same repertoire and scope). Drill results do *not* affect SRS scheduling (configurable later if desired). (Changed 2026-12-06: Drill used to refill and loop until stopped.)
- **Redo mistakes** (added 2026-12-28): the summary of both modes lists the mistakes and offers a round with only those; it ends with its own summary, so it can be repeated until nothing is missed. After a Review, redo answers are graded too, so a position now answered right is scheduled ahead instead of being due again minutes later. (Before, missed cards came back within the same session: once in Review, until right in Drill.)
- **Mark for review** (added 2026-12-30): a button during training marks the current position (move or question), before or after answering, to look at it afterwards even if it was answered right. A dialog always opens for a note, which may stay empty; tapping the button again changes the note or removes the mark. The session does not move on while the dialog is open. **Mark previous** does the same for the position answered just before, for when the session has already moved on; its dialog shows which position it is, on a small board with an arrow for the right move (changed 2026-12-30). The two buttons have white text and differ in outline colour: amber for the current position, purple with a back arrow for the previous one, and filled in once marked. The results have **Mark last position**, because the results open right after the last answer. The summary shows mistakes and marked positions in one list, each labelled Mistake, Marked or both, with its note; a position opened from there shows the note in the editor's bar. In the editor's move list the move that was opened is bold and underlined, so it is easy to return to after looking around; where the line splits, so is the choice that leads to it (added 2026-12-30). Each has a **Looked at** box: opening the position ticks it, and it can be ticked and unticked by hand. The ticks are kept with the results and start empty in a new round (added 2026-12-30). "Redo mistakes" asks only the mistakes, "Redo all" (or "Redo marked") the whole list. In a new round (redo or Drill again) every position asked again starts unmarked, so its results show only what was marked during that round; marking it again offers the earlier note. Marks on positions the round does not ask, or did not get to before it was ended, stay (changed 2026-12-30). Leaving the results with Done, or starting another session, clears all marks. They do not affect the review schedule: a position that was right and only marked is not graded again in the redo.
- **Looking through the line:** while a position is asked (or a mistake or comment is shown), the moves leading to it can be tapped, and ⏮ ◀ ▶ ⏭ under the board (or the arrow keys) step through them. It never goes past the position being asked, so the answer is not shown. Pieces cannot be moved while looking back; a button returns to the current position.

### 5.2 Scope
- Whole file, or everything below a chosen position node.
- **Review all** (added 2026-12-20): a bar on the repertoire list ("N to review in M repertoires") reviews every repertoire with something due, one after another; inside a folder it covers that folder and the folders in it. Each repertoire ends with its own summary and a "Next repertoire" button ("Stop here" ends the run).

### 5.3 Flow
- Opponent moves are auto-played; the user answers only on their own turn.
- Before each card, the board replays the last **N** half-moves leading to the position (setting: 0 … all). When the next position continues the line already on the board (whether chosen by Follow line or by chance), there is no replay: only the moves since are played, usually just the opponent's reply.
- Order after an answer (setting, for Drill; Review always works as Mixed):
  - **Follow line**: continue down the same variation.
  - **Random**: jump to a randomly chosen card.
  - **Mixed**: whole paths in a random order. A path is played to its end (at each branch a random way on; positions not in the session are played through), then another path is picked at random. Moves shared by several paths are asked once: a later path starts at its first card still to be asked. (Changed 2026-12-22: Mixed used to continue the line 60% of the time and otherwise jump to a random card.)
  - Follow line, when it has to jump (end of a line), takes the next card in Drill's shuffled list.
- Wrong answer: show every right move as a green arrow, allow retry with any of them; card graded as failed.
- After an answer with a comment, the session pauses on a Continue button; otherwise it moves on automatically.
- **Pause & open position**: open the editor on the current position (to investigate / annotate). The session is kept, and a bar in the editor ("Back to Review" / "Back to Drill") returns to it: to the same position if it was not answered yet, to the mistake if one was being shown, otherwise to the next card. A mistake opened from the summary has a "Back to the results" bar. (Changed 2026-12-28: this used to end the session.)
- **Session persistence**: progress auto-saved; resume after app closes. The summary is kept too, until Done or until another session is started. Nothing is deleted without a warning (added 2027-01-01): Done, Stop here, Next repertoire, Drill again, Discard on the repertoire list, and starting another session first ask, naming the number of mistakes and marked positions that will be lost; they do not ask when there is nothing to lose. End session asks too, as the positions left cannot be returned to. The redo buttons do not ask: they go through the list itself. Its ← button leaves without ending it: the repertoire list then shows a "See results" bar that returns to it (also when there were no mistakes).
- **End-of-session stats**: cards seen (playing the shown move after a mistake does not count as right), accuracy, failures list (clickable to open position), time spent (idle gaps over 5 minutes not counted), next due count (Review) or rounds completed (Drill).

### 5.4 Notifications (Android)
- One daily local notification at a user-chosen time when cards are due ("23 positions to review", with a per-repertoire breakdown). Off by default; switching it on asks Android for permission.
- Notifications must be scheduled ahead with fixed text, so the app plans the next 7 days from the review schedule (due cards plus the day's new-card allowance) and skips days with nothing due. It re-plans when the app starts, when it is left (e.g. after training), and when reminder or new-per-day settings change. The day after the last planned reminder, at the same time, a nudge says "Open me briefly so I don't hibernate"; every visit pushes it back, so it only appears after a week away.
- Inexact timing (may arrive a few minutes late) to avoid Android's extra "exact alarm" permission.
- Silent: posted to a low-importance channel ("Training reminders"): no sound, no vibration, no pop-up; it appears in the status bar and notification list only.

---

## 6. Custom Questions

- Attach to any saved move node (or the start position); the question is about the position after that move. Written in the editor's annotation panel ("+ Question"); moves with questions show a "Q" badge in the move list.
- Types:
  - **Multiple choice**: prompt + options, one or more correct. In training the options are shown in a new random order each time, so their position is not what gets memorised.
  - **Square click**: prompt (e.g. "Where does the dark-squared bishop belong?"); answer = one or more correct squares tapped on the board (picked on a small board in the question editor).
- Each question is its own card with its own FSRS schedule (counts toward New positions per day like any new card).
- In training, a question is asked when the line reaches its move, before the move card at that position (Follow line order); otherwise it comes up like any other card.
  - Multiple choice: tapping an option selects or deselects it; nothing is checked until Submit. This is the same with one or several correct answers, and the number of correct answers is not shown, so nothing is given away. (Changed 2026-12-22: a question with one correct answer used to be answered by the first tap.)
  - Square click: one correct square is answered by the tap; several: pick them, then Submit.
  - All and only the correct ones must be picked.
  - Wrong: the correct answer is shown (options green/red, squares circled) and the session waits for Continue; no retry. Graded like a move card.
- PGN: stored as `[%q <URL-encoded JSON>]` in the move's comment (§7.1).

---

## 7. Import / Export & Merge

### 7.1 Formats
- **Backup file (`.chessrep.json`)**: full fidelity — tree, annotations, questions, tombstones, and training state (always included; it is small). One repertoire per file from the file menu, or all repertoires in one file from Settings. Used between the user's own devices and for safekeeping.
- **Enhanced PGN**: for sharing and for compatibility with other apps.
  - Arrows / highlights use the standard `[%cal ...]` and `[%csl ...]` comment commands (read by Lichess, ChessBase).
  - Questions use a custom command inside comments, `[%q ...]`, holding the question as URL-encoded JSON so the text never contains `}` or `]` (PGN comments cannot contain `}`). Other apps ignore it.
  - The old also-acceptable marks (`[%alt]` in a comment) are still read and written, but have no effect.
  - Headers: `Event` = repertoire name, `Orientation` (as Lichess uses) and a custom `RepertoireColor`.
- **PGN import**: seed a repertoire from a Lichess study / ChessBase export / any PGN, from a file or pasted text. Several games (study chapters) are combined into one tree. Name and color are guessed from the headers. A PGN can also be **added to an existing repertoire**: only new moves are added; where both have a move, the repertoire's own comments and main line are kept. Games starting from a set-up position (FEN header) are skipped for now; an illegal move skips the rest of that line, with a warning.

### 7.2 Merge (importing a file whose `fileId` already exists)
1. Show a preview: moves added / removed, comments/questions changed, conflicts.
2. User chooses: **Merge** / **Replace** / **Import as a copy**.
3. Merge rules:
   - Moves/nodes present in either version are kept…
   - …unless a tombstone exists for that node newer than the node's `modifiedAt` → removed.
   - Same item edited on both sides → newer `modifiedAt` wins; listed in the preview.
   - The same move added separately on both devices counts as one move.
   - A line deleted on one device but extended on the other after the deletion is kept (nothing added later is lost).
   - Training state is keyed by position. On import, for each position the more recently reviewed record wins and review histories are combined, so training on several devices carries over. Cards for removed positions are kept but ignored.
4. If nothing differs, the import merges silently (bringing in training progress).

### 7.3 Sharing
- Android Share sheet (WhatsApp, Telegram, email…) for PGN text or backup file.
- Desktop / browser: download file.
- Import: "Import" on the main screen (pick a file or paste PGN). The content decides whether it is a backup or a PGN.
- Android "Open with" and "Share to Chess Repertoire": a backup or PGN file, PGN text, or a link opens the Import dialog. (Files are offered for PGN, JSON, plain-text and untyped files, since file managers label .pgn inconsistently.)
- Import from a link: a Lichess study (any study or chapter link imports the whole study, every chapter) or game, a GitHub file page (converted to the raw file), or any address serving a PGN/backup that allows apps to download it. The Lichess token is sent to Lichess only; private studies need a token with the "Read private studies" permission. Lichess refuses a token lacking that permission even for public studies, so the app retries without the token.
- Games of other variants (Crazyhouse, Chess960…) in an imported PGN are skipped with a note.

### 7.4 Cloud sync (added 2026-12-19)
- Optional. Settings → "Sync between devices" → Sign in with Google, on each device, with the same account. Uses a Firebase project of its own (not shared with other apps; setup in `docs/firebase-setup.md`, free Spark plan). Until the project's config is in `src/sync/config.ts` the section is hidden.
- What syncs: repertoires, folders, training progress (per-position schedule and review history). Not synced: settings, the paused training session, the Lichess token.
- Storage: Firestore `users/<uid>/items/<id>`, one record per repertoire, per repertoire's training state, per repertoire per month of review history, and per folder; data stored as JSON text. Access rules (`firestore.rules`): only the owner's account (its uid is put in place of `OWNER_UID` when publishing; the uid is not in the repository) can read and write, and only its own `users/<uid>`. Anyone else who signs in is told sync is private and pointed to `ReadOnlyIfYouArentTheOC.txt`, which explains how to make their own copy with their own Firebase project (decided 2026-12-19: no "use your own Firebase" option inside the app, because Android sign-in only works with the project the APK was built for). The Firebase config in the code is not secret.
- The device's own storage stays the main copy: everything works offline, and sync catches up when online. Firebase is loaded only once sync is used.
- When: app start, coming back to the screen, going off screen, connection back, ~4 s after a change, every 5 min while on screen, "Sync now".
- Each sync: send deletions, download records changed since the last sync, merge, upload what differs from the cloud (compared by fingerprint, so unchanged things are not re-sent).
- Merging: repertoires move by move with the §7.2 rules; ties settled the same way on every device (and the same move added on two devices gets one shared id), so devices converge. Training: the more recently reviewed state of each position wins; review history is combined. Folders: the later rename/move wins. Name/color/description: the later edit wins; folder placement: the later move wins.
- Deletions sync (the record stays as a "deleted at" marker). A repertoire or folder changed on another device after it was deleted is kept.
- An open editor takes in changes arriving for its repertoire (moves being explored are kept); the repertoire list refreshes.
- A repertoire too big for one record (~0.9 MB of text) is not synced and Settings says so.
- Sign out keeps this device's repertoires (they stop syncing). Signing in with a different account merges this device's repertoires into that account.
- Android: sign-in goes through Android's Google sign-in (`@capacitor-firebase/authentication`, needs `android/app/google-services.json` and the signing key's SHA-1 registered in Firebase); the website uses Firebase's sign-in window (`guymeir8.github.io` must be an authorized domain).

---

## 8. Settings
- Prior moves replayed before a card (0 … all)
- Training order: Follow line / Random / Mixed
- New positions per day (Review), default 20 per repertoire
- Daily reminder on/off and time (Android app only)
- Lichess personal token (stored locally only; never exported; sent only to Lichess). Used by the explorer and for importing private studies.
- Explorer: which Lichess games count — speeds (default blitz, rapid, classical) and rating groups (default 1800–2500+)
- Device name (used in "last edited on")
- Engine: number of lines (1–5, default 3) and search depth (16, 18, 20, 22, 26 or no limit; default 22)

---

## 9. Build Phases

1. **Foundation**: project skeleton, board, move tree, save/load files, annotations. Plus an empty Android build to prove the pipeline.
2. **Training**: cards, Drill + Review (FSRS), settings for replay depth and order, session persistence, stats.
3. **Exchange**: backup export/import, merge, PGN import/export, Share sheet.
4. **Analysis**: Stockfish, Lichess explorer, custom questions.
5. **Polish**: notifications, UI refinement, URL import.

## 10. Out of Scope (for now)
- Multi-user features (sharing is by file, §7.3).
- Storage-usage dashboard (repertoires are tiny).
- iOS.
