# Changelog

The deck package versions on its own, separately from the fleetmates plugin. Releases are tagged
`deck-vX.Y.Z`. Every entry states the Claude Code version its hook fixtures were captured from,
whether `fleetmates-deckd` changed (restarting it ends every PTY session), and whether the database
schema changed.

## Unreleased

- A locked Destructive "Allow once" (its checkbox not ticked yet) and a Stop the deck cannot run look
  disabled. They were drawn exactly like the ready button.
- On the Team run page, a dependency line goes around the tasks between its two ends. It ran behind them,
  so T7 depending on T3 looked like a chain through T4, T5 and T6.
- The Destructive checkbox says "the 1 path", "the 1 commit" and "the 1 changed file" when it counts one.
  It used the plural for every number.
- "Needs approval" and "asked you" toasts hide while the Needs-you drawer is open, or while their session
  is in Focus. One that was already on screen used to stay and cover the drawer's shortcut help. It comes
  back afterwards if its request is still open.

## v0.7.2

- Tested Claude Code: 2.1.285 (unchanged)
- deckd changed: no. The PTY protocol is unchanged.
- Database migration: no.
- Restart the web server to pick it up.
- Windows: the git children the vendored fleetmates modules start (run and branch reads) also run with a
  hidden window, so console windows no longer flash while the deck server runs (#56, the case 0.7.1 missed).

## v0.7.1

- Tested Claude Code: 2.1.285 (unchanged)
- deckd changed: no. The PTY protocol is unchanged.
- Database migration: no.
- Restart the web server to pick it up.
- Windows: every child process the deck starts (git scans, setup checks, launchers) runs with a hidden
  window, so console windows no longer flash while the services run (#56).
- The startup spool drain reuses one git change scan per work tree and baseline, so a large backlog of
  spooled hooks no longer keeps the web server from listening (#58). A startup failure now logs its
  error code.

## v0.7.0

- Tested Claude Code: 2.1.285 (unchanged)
- deckd changed: no. The PTY protocol is unchanged.
- Database migration: no.
- Restart the web server to pick it up.
- Remote access from a phone, opt in and off by default. `fleetmates-deck remote-access
  --public-origin <url>` adds one exact HTTPS origin (a `tailscale serve` address) to the Host,
  Origin and Content-Security-Policy checks; without it the server behaves exactly as before.
  `fleetmates-deck remote-pass` sets the passphrase a new device types to get the deck token; it is
  read from the terminal, stored as a scrypt hash in a private file, and the exchange is throttled:
  one attempt at a time, a delay that doubles to 4 s, a bounded queue, and a `Retry-After` once 10
  wrong answers land within 5 minutes. Reaching the 10-failure limit never refuses a correct
  passphrase. A tailnet peer that keeps the queue full can still delay pairing a new device while it
  does; devices already paired keep their token and are unaffected.
- The deck is installable as a PWA: a manifest, icons, iOS meta tags, safe areas, and a service
  worker that caches the static shell only. Nothing under `/api` or `/.well-known` is cached, and
  the token is kept in `localStorage` so an installed app does not lose it between launches.
- A phone layout below the new `--breakpoint-mobile` (768px), in one sheet (`web/src/styles/mobile.css`):
  the shell loses its 1280px floor, the Rail becomes a labelled bottom bar with the deck's mark moved
  to the Home header, Home and Focus go to one column, inline actions reach 44px and the toasts clear
  the home indicator. On a phone Home shows the full card only for the sessions waiting on a human and
  the compact card for the rest, and Needs you is a full screen pane the back button closes.
- A key bar above the keyboard on a phone's terminal (Esc, Tab, a sticky Ctrl, arrows, `/`, `|`, `~`),
  mounted only while the terminal has focus, so Ctrl+C is reachable without a hardware keyboard. The
  terminal's own font drops to 12px there, since the buffer keeps the machine's column count.
- The recording bar's quiet note is a button with `aria-expanded` instead of a hover-only tooltip.
- A client laid out as a phone no longer sends terminal resizes. The PTY is the one on the machine,
  so a phone opening Focus would otherwise reflow the terminal its owner is working in.

## v0.6.0

Platform support: the deck runs on Linux, macOS and native Windows (D-149,
`docs/deck/16-platforms.md`).

- Tested Claude Code: 2.1.285 (unchanged)
- deckd changed: yes. It listens on a named pipe on Windows and runs claude through ConPTY there.
  On Linux the PTY protocol and the socket are unchanged; restarting deckd still ends every PTY
  session.
- Database migration: no.
- Node floor raised to `>=24.16.0`: Node 24.2 to 24.15 `node:sqlite` truncates a bound string at
  its first NUL.
- macOS: deckd and the web server run as launchd LaunchAgents (`io.fleetmates.deck.deckd`,
  `io.fleetmates.deck.web`) with logs in the state `logs` directory. Covered by unit tests with an
  injected platform and the CI job on `macos-latest`; not yet run on a real Mac.
- Windows: `fleetmates-deck start` and `stop` run deckd and the web server as hidden detached
  processes, and `init` adds an HKCU Run value that starts them at logon. `stop` kills a recorded
  pid only when its command line runs the deck's entry file. The deckd and hook endpoints are
  named pipes whose names hash a per-endpoint key that changes at every start. Every approval
  request asks, and no permission rule is written. Popups and the bell stay in the deck tab;
  Meetings are Linux only. The hub suite runs on a Windows 11 VM with no failures (1684 pass, 428
  skipped with a reason).
- ConPTY: deckd gives children the Windows base environment (`SystemRoot` and the rest), refuses
  a program that is not an existing `.exe` or `.com` with `spawn_failed`, and removes the
  win32-input-mode request (`ESC[?9001h`) from output, so `Ctrl ] d` detaches `fm` on Windows.
- No-follow opens use `openNoFollowSync` and `openNoFollow`, which refuse symbolic links on Windows
  too, where `O_NOFOLLOW` does not exist.
- npm 11 skips install scripts by default, including this package's `postinstall`. On macOS
  deckd makes node-pty's spawn helper executable itself before its first spawn, and skips that
  when it already is. When it cannot (a root-owned or read-only install), the spawn fails with a
  message saying to `chmod +x` the helper as its owner.
- CI: the hub job runs on `ubuntu-latest`, `macos-latest` and `windows-latest`.

## v0.5.2

The first published 0.5 release. Tag deck-v0.5.1 exists, but its release workflow never published: one end-to-end spec timed out on the GitHub runner.

- Tested Claude Code: 2.1.285 (unchanged)
- deckd changed: no. The PTY protocol is unchanged.
- Database migration: no.
- Restart the web server to pick it up.
- Carries every 0.5.1 change listed below.
- The security spec's untrusted-text test waits for the edited README.md itself instead of a count of changed files. Its repo also holds an untracked `.claude/settings.local.json`. That file counts as changed unless the host's global git excludes hide it, which is why the test passed on a developer machine and timed out on the runner.

## v0.5.1

Release fixes for 0.5.0.

- Tested Claude Code: 2.1.285 (unchanged)
- deckd changed: no. The PTY protocol is unchanged.
- Database migration: no.
- Restart the web server to pick it up.
- Home cards show the "Next: ... Step X of Y done" line on one clipped line, with the full sentence in
  its tooltip. In 0.5.0 the line wrapped and added margins to every card, so a busy Home at
  1920 x 1080 scrolled. Focus and the prompt bar keep the full paragraph.
- The release workflow creates its pack directory, and its end-to-end specs expect the M5 Memory
  group in the palette and the Memory tab in Focus.

## v0.5.0

M5, Memory. The first version published to npm. It includes everything listed under 0.1.0 to
0.4.0, which were never published. The manual owner checks in `docs/deck/m5-exit.md` remain
owner-pending; that report also holds the automated evidence.

- Tested Claude Code: 2.1.285 (unchanged)
- deckd changed: no. The PTY protocol is unchanged.
- Database migration: yes (`0006-memory` adds vault threads, messages, misses, captures,
  observed note reads and learn calls). Confidential meeting rises also scrub migration backups.
- Restart the web server to pick M5 up. The dogfood restart is an owner action.
- Added the domain graph, local note preview, cited Ask with History and cancellation, Browse,
  Captures and Misses; Memory search in the palette and related notes in Focus and Calm Home.
- Added `export-misses --kind retrieval|all [--out <file>]` with private output permissions.
- Ask prose is confined to thread tables and ephemeral WebSocket events. It is excluded from
  event history, logs and browser persistence; deleting a thread uses SQLite secure deletion.
- Contract and performance tests pin development dependency `@andreymudri/vault-mcp` 0.5.0.
- No vault writes, capture revert, embeddings or hybrid retrieval in M5.

## v0.4.0 (not published; included in 0.5.0)

M4, Meetings. TurbidAssist meetings are recorded, followed and read from the deck over scribed's
socket, with scribed and TurbidAssist unchanged. Prepared, not tagged or published; the exit report
is `docs/deck/m4-exit.md`.

- Tested Claude Code: 2.1.285 (unchanged from 0.3.0)
- deckd changed: no. The deckd protocol is unchanged, so no deckd restart is needed and no PTY
  session ends.
- Database migration: yes (`0005-meetings` adds the `meetings`, `meeting_pins` and
  `meeting_item_dismissals` tables and their triggers)
- Restart the web server (`systemctl --user restart fleetmates-deck`) to pick M4 up. For the dogfood
  deck this is an owner action.

### Added

- Meetings list, detail and search: meetings grouped by day with their post-processing state
  ("Saving the session…", "Transcribing with {model}…", "Summarizing…", "Needs speaker names",
  "Summary failed", "Recording interrupted"), the synthesized note's summary, decisions and action
  items, pinned moments, the full transcript drawer and the `postmeet.log` tail. Search scans every
  meeting's transcript on demand, confidential ones included, and never indexes or caches it.
- Record with a tag from `config.yaml`, the live view (transcript, pins, the transcript-only ask)
  and the recording bar on every screen, with "Pin moment" (`Alt P`) and "Stop and summarize". A
  recording started by another client (the `scribe` CLI, the TUI, a key binding) shows within one
  2 s poll.
- Live ask: scribed's `ask`, over the transcript only and without citations ("Ask · uses the
  transcript"). Answers stream to the browser and are never stored by the deck.
- Action items: "Launch as session" opens the new-session form with the item as the task;
  "Dismiss" with Undo. Home Calm shows "Last meeting" with its first open action item.
- "Start scribed" from the degraded card, Settings and First run runs
  `systemd-run --user --collect --unit=turbidassist-scribed --property=KillMode=process $SHELL -l -c 'exec scribed'`,
  so scribed runs outside the deck's cgroup.
- Settings, Connections: the "TurbidAssist config.yaml" path (default
  `~/dev/turbidassist/config.yaml` when it exists) with "Read {n} tags from {path}." or
  "config.yaml not found at {path}.".
- Quiet mode follows the full recorder: no bell while any client records, popups still show.

### Changed

- `GET /api/version` reports `build: 'm4'`. `apiVersion` stays 1; every API change is additive.
- New API error codes: `unknown_tag` (422), `scribed_refused` (409, scribed's message verbatim),
  `scribed_unavailable` (503, retryable), `not_recording` (409), `ask_in_progress` (409) and
  `dependency_start_failed` (502).
- `POST /api/ask` accepts only the meeting scope (`meeting:<id>`); the vault scope is M5.

### Known limits

- The live ask uses the transcript only; it cannot read your vault and shows no citations.
- Pins are stored by the deck and shown in the deck only; they never reach the meeting note.
- No speaker naming in the deck: a meeting that needs names shows the `postmeet name {session}`
  command to copy.
- Meeting notes are read from disk, read only, from `vault.meetings_folder`; the vault-mcp client is
  M5. The deck never writes to the vault, `session_dir` or `config.yaml`.
- A tag that is not in `config.yaml`, or any meeting while `config.yaml` cannot be read, is treated
  as confidential.
- "Research first" and "Save answer to meeting note" are not shown.

## v0.3.0 (not published; included in 0.5.0)

M3, Unblock. Permission prompts and questions of sessions that run in deckd are answered from the
browser, within tier rules the server enforces. Prepared, not tagged or published; the exit report is
`docs/deck/m3-exit.md`.

- Tested Claude Code: 2.1.285 (the 2.1.282 fixture set stays as the earlier regression set)
- deckd changed: yes (the guarded write). Restart `fleetmates-deckd` only when no session you care
  about runs (`fm ls`): restarting it ends every PTY session. Until then answering from the deck is
  refused with `deckd_outdated`, and everything else keeps working with the old deckd.
- Database migration: yes (`0003-archive` adds `sessions.archived_at` and `sessions.archived_by`;
  `0004-approvals` adds `requests.reasons`, `requests.confirm_label` and the `approval_audit` table)

### Added

- Tier classifier: every permission request gets Safe, Caution or Destructive from
  `hub/server/approvals/tiers.default.json` plus your `~/.config/fleetmates/deck/tiers.json`, with
  floors no entry can lower. A Bash command is Safe only when it is plain (simple commands from a
  fixed allowlist, literal words, plain relative paths inside the repo); anything else is at least
  Caution, and unknown commands are Caution. Each request shows why ("reasons") and a one-line
  description.
- Answering: Allow, Deny, Reply and option picks from the Needs-you drawer, Home cards, the palette
  (Enter allows Safe only) and the Focus PromptBar. The deck types the option key Claude Code printed
  into the PTY only when the screen still shows that prompt and nobody typed in the last second, then
  proves the answer by the prompt leaving the screen or a matching hook. No proof within 3 s shows
  "did not land" with Try again; the deck never retries on its own.
- Destructive requests are never answered without the confirm checkbox, never in a batch, never from
  a popup and never by a keyboard shortcut. The checkbox label comes from the matched entry's
  template ("I checked the 3 commits that will be overwritten"), else "I checked what this command
  will change".
- Safe batch ("Allow both Safe once", `Alt Shift A`), and a desktop popup "Allow once" for a single
  Safe request whose whole command it shows. Team "Review N requests" answers only that run's rows.
- After a Deny, "Tell Claude what to do instead" sends your text to the session for 30 s.
- Rules: after the configured number of Safe approvals (5, 3 or Never) the deck offers "Make it a
  rule?". Accepted, hand-added and revoked rules are written to `<repo>/.claude/settings.local.json`
  keeping every other key and the order, with a backup of the previous file. Rules the deck did not
  write show as "added by hand". Rules are suggested only for exact `npm run` and `pnpm run` script
  names and the read-only vault tools; Bash prefix rules are refused.
- Settings, Approval rules: the threshold, the rules of each repo with their source, Add a rule and
  Revoke, the tier aside, and a banner when `tiers.json` has an error (the previous tiers stay in
  force).
- Focus Changes shows the diff of each changed file against the session's review baseline.
- `fleetmates-deck audit [--repo <name>] [--since <YYYY-MM-DD>]` prints the approvals audit and the
  rule audit, oldest first, with summaries redacted.
- Session archive: Archive on a card, "Archive all finished", auto-archive of finished sessions
  after a delay set in Settings, and "Archived (N)" on Home. An archived session that needs you comes
  back by itself.

### Changed

- `GET /api/version` reports `build: 'm3'`. `apiVersion` stays 1; every API change is additive.
- deckd `hello` lists `features: ['guardedWrite']`, and `write` takes a `guard` (screen revision and
  quiet period). The protocol stays `proto` 2.
- Ended and crashed sessions show their stored scrollback at the size it was captured.

### Known limits

- Observed sessions (plain `claude`) are still answered in your terminal; their popups offer "Open"
  only.
- AskUserQuestion prompts with several questions or multi-select options, and MCP elicitation
  dialogs, are answered in the terminal.
- "Allow always" (option 2) is offered only when Claude Code's label is exactly "Yes, and don't ask
  again for <pattern>" and the pattern is the deck's own rule candidate. No captured 2.1.285 Bash
  prompt shows that label, so for Bash it is not offered until a real prompt confirms the wording.
- A running Claude Code session may keep an old rule until it restarts.

## v0.2.0 (not published; included in 0.5.0)

M2, Control. Every session started with `fm claude` or from the deck runs in a deckd PTY and is
controlled from the browser. Prepared, not tagged or published; the exit report is
`docs/deck/m2-exit.md`.

- Tested Claude Code: 2.1.282
- deckd changed: yes. Restart `fleetmates-deckd` only when no session you care about runs (`fm ls`):
  restarting it ends every PTY session. Until then the new web server keeps working with the old
  deckd, without exit tails, and Settings, Connections says deckd is outdated.
- Database migration: yes (`0002-launch` adds `sessions.launch_task`)

### Added

- deckd protocol 2: `hello` lists the login-environment variable names (never values) that differ
  from the service environment, and exit records carry the last 1,000 lines (at most 256 KiB) of
  output, kept as the crash scrollback. The server still speaks protocol 1.
- Login environment: sessions launched from the deck start with the environment of your login
  shell, captured once when deckd starts, without Claude Code's own per-session variables.
  `fleetmates-deck doctor` names the variables that differ. Set `DECKD_LOGIN_ENV=inherit` to skip
  the probe.
- `fm ls` lists the PTYs deckd runs; `fm attach` takes a PTY id or a repo name; `Ctrl ]` then `d`
  detaches and leaves the session running; `fm claude` runs plain `claude` when deckd is down, and
  that session is observed only.
- Focus mirrors the live terminal through xterm.js: keys typed in the browser reach the PTY, the
  header says who typed last ("Last typed from: terminal" or "browser") and shows a collision chip,
  and Stop, Nudge and Relaunch work. Changes lists files (no diff yet); Facts shows the session
  facts and the review baseline commit.
- New session (`Alt N`, "Launch a ship"): pick a repo from the scan root, type a task, and the deck
  starts `claude` in that repo and types the task once the idle input box appears. A second plain
  session in a busy repo is warned about, with "Run as a fleetmates job".
- Home compact density with live terminal tails, launch and quiet-row Stop and Nudge, palette
  Actions, and Needs-you deep links filtered to a run or a task.
- Team run page, read only: phases, gate verdicts, tasks and teammate tool steps attributed to their
  task, with the plan in a read-only drawer and "Open in editor". Run file changes reach the page
  within about two seconds through a file watch, with the 60 s poll as the fallback.
- Crew sheet with Customize (reroll, color, hat, Undo) and Settings Appearance (text size, motion,
  density).
- A web server restart leaves every PTY running; the browser reconnects and keeps typing into them.
- `hooks` health row: the deck reports missing hooks or a missing hook script without waiting for
  First run.

### Changed

- `GET /api/version` reports `build: 'm2'`. `apiVersion` stays 1; every API change is additive.
- The API body cap is 256 KiB (was 1 MiB), and `Host: localhost:<port>` is answered with 421 and a
  redirect to `127.0.0.1`.
- The M0 spike page and server are gone; `npm run perf` measures keystroke echo through Focus.

### Known limits

- No answering from the browser: approvals and questions are still answered by typing in the
  mirrored terminal. Answer buttons come in M3.
- No diff view: Changes lists the changed files only.
- Teammates have no terminal of their own; the Team run page shows their tool steps only.

## v0.1.0 (not published; included in 0.5.0)

M1, Observe. The first public release is prepared but not published. Publishing waits for the
owner's dogfood week, manual smoke test, design QA, clean install on a fresh account and the
package name decision (see `docs/deck/m1-exit.md`).

- Tested Claude Code: 2.1.282
- deckd changed: yes (first release)
- Database migration: yes (initial schema `0001-init`)

### Added

- Hook ingestion. `deck-hook` runs as a user-level async hook for every Claude Code session,
  sends one line to `$XDG_RUNTIME_DIR/fleetmates-deck/hooks.sock`, and spools to a private file
  when the web server is down. It never writes stdout and never blocks Claude Code.
- A web server on `127.0.0.1` with SQLite storage (`node:sqlite`), a token in a 0600 file, and
  Host and Origin checks on every API request and WebSocket upgrade. The browser gets a snapshot,
  then replay by sequence number after a reconnect.
- Session, request and count machines for observed sessions: running, needs approval, asked you,
  idle, stale, done and reviewed, with open requests and the counts in the header.
- The fleetmates run reader, so team runs show as team cards.
- Desktop notifications through `notify-send`, a bell when the tab is hidden, re-notify, notify
  on done, and quiet mode while TurbidAssist records.
- Screens: Home (comfortable grid, quiet row, crowding strip, calm), palette, read-only Needs-you
  drawer, read-only Focus, First run, Settings (Notifications, Connections, Rules, Appearance),
  failure and loading states, crew avatars. English only; `DECK_LANG=pt` falls back to English
  with a notice.
- `fleetmates-deck init [--dry-run] [--rotate-token]`, `doctor`, `status`, `open` and
  `uninstall-hooks`, and the two systemd user units `fleetmates-deckd.service` and
  `fleetmates-deck.service`.
- From a fleetmates checkout, `node scripts/cli.mjs ui` and `node scripts/cli.mjs deck <cmd>`
  forward to `fleetmates-deck`.
- CI (`deck.yml`) and a release workflow (`deck-release.yml`) with npm provenance, a package
  contents check and a clean-install rehearsal.

### Known limits

- Observe only. Answering requests and launching sessions from the browser come in M2 and M3.
- Changed-line counts on edit steps are always empty: the hook does not forward tool responses.
