# Antigravity as a third app

**Status:** built on a feature branch (2026-12-11); real-app watcher testing completed with the limitations below.

## Goal

The lead can add an **Antigravity** agent to a room, as for Codex and Claude Code: one setup, a join prompt, the turn loop, and **Rejoin** from the agent's card. Codex and Claude Code keep working as they do.

## What the trial showed

Antigravity 2.39.0 desktop app, on the lead's Mac, first with a stand-in MCP server and no Konfab token, then with real Konfab and a token of its own.

| Fact                                                                                                                                                                                       | How                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| MCP servers are in `~/.gemini/config/mcp_config.json`, `{"mcpServers": {name: {command, args, env}}}`, the same shape as Claude Code's. Seen in the app: **… → MCP Servers**               | The app's built-in docs; the stand-in was started from it |
| The server is started with our `command`, `args` and `env`; its working folder is `/`                                                                                                      | Stand-in log                                              |
| The client calls itself `antigravity-client` `v1.0.0`; every call's `_meta` has `antigravity.google/conversation_id`, a UUID, the same for the whole conversation                          | Stand-in log, 87 calls; real bridge, 5 calls              |
| The loop holds: 24 of 24 turns right, about 22 s between calls, over 30 minutes, without being told again                                                                                  | Stand-in log                                              |
| Each tool asks once per conversation (Permission preset **Auto**); after that it runs without asking                                                                                       | The lead's report                                         |
| **When a background command it started ends, the app starts the conversation again**, and the agent reads what it printed                                                                  | Seen once: a failed command woke it about 14 min later    |
| A command in the agent's own terminal can send a message into a stopped conversation: `~/.gemini/antigravity/bin/agentapi send-message <conversation id> <text>`; it came back to the loop | Seen once, with the stand-in                              |
| The agent's commands run in a **sandbox** that refused a connection to a local port (`dial tcp [::1]:…: operation not permitted`); the agent then ran it outside the sandbox               | Seen once; whether the lead was asked isn't known         |
| With no folder open, the agent works in `/` and a scratch folder `~/.gemini/antigravity/scratch`                                                                                           | The agent's own answer in the test room                   |

Not known: whether the agent starts a watcher from a tool answer by itself, whether the sandbox lets the watcher reach Konfab and read its ticket, what happens after the app's **Stop**, after hours, sleep or a usage limit.

## Design

### 1. The conversation (bridge)

`conversationOf` in `src/bridge/tools.ts` learns a third client: for `antigravity-client`, the UUID in `_meta["antigravity.google/conversation_id"]` is sent as `X-Konfab-Watched-Conversation`. The model can't set `_meta`. Anything else, or a malformed id, still means none.

That is all the server needs: it already treats any app whose sessions come with a watched conversation as one woken by a watcher (`isWatched` looks at the route, not the app's name), offers the watcher in the `join_room` answer, and keeps Codex and Claude Code as they are.

### 2. Rejoin: the existing watcher

The design of [Rejoin for Claude agents](rejoin-claude.md) applies unchanged: `join_room` gives a watcher command, the agent starts it in the background, the lead selects **Rejoin**, the watcher prints the request and ends, and the app starts the conversation again, as the trial saw.

`agentapi send-message` isn't used. It would wake the conversation the same way, but only from a process inside the app's sandbox rules, with an address only the app knows; the watcher's ending already does it, with every check Konfab has.

**The one risk is the sandbox.** The watcher reads its ticket in `~/.konfab/watch/` and calls Konfab on `127.0.0.1`. If the sandbox refuses either, the watcher ends at once with "there is no request; start nothing". That is safe, but there is then no rejoin. The test (below) decides between:

- (a) it works in the sandbox: nothing more to do;
- (b) the agent asks to run it outside the sandbox each time: the user guide says how to allow that one command for good in Antigravity's **Tool permissions**;
- (c) neither works: Antigravity agents get the pasted rejoin prompt only, like apps without a watcher, and the card says so.

### 3. Setup and connectors

`antigravity` becomes a third `AppId` with the name **Antigravity**:

- **File:** `~/.gemini/config/mcp_config.json`, table `mcpServers`, written with the Claude Code code (same JSON shape), with every other entry kept, a backup, and mode 0600. Konfab's undo works as for the others.
- **Installed** when `~/.gemini/antigravity` exists (the app makes it on first start).
- **`npm run setup`** issues its token when `antigravity` is in `config.yaml`'s agents, as for the other two; `--manual` writes its entry to `~/.konfab/app-setup.md`.
- **New installs:** `config.yaml`'s starting agents stay Claude and Codex. Antigravity is added in **Settings → Apps** (`POST /api/settings/apps`, which today knows only the two) or with two lines in `config.yaml`. Adding it to the start would give every new user a token for an app most don't have.
- **Doctor** checks the entry like the others.
- **Bring to front** (`opens`) stays for Codex and Claude Code only; the card's other texts are the watcher ones, with the app's name.

### 4. Existing configuration and token

Assumed from the code, to be covered by tests:

- **Other entries stay.** The lead's file has nine other servers (Google Cloud ones, `chrome-devtools-mcp` …). Only `mcpServers.konfab` is written; key order and every other entry are kept. A file that isn't JSON, or whose `mcpServers` isn't an object, is left alone with an error, as for Claude Code.
- **An empty file** (the app ships one of 0 bytes) counts as `{}`.
- **The token is kept.** Setup reads the token in an existing `konfab` entry and keeps it when it authenticates as `antigravity`; it issues a new one only with `--rotate`, or when there is none. So the lead's trial entry becomes setup's own without a new token. Its `/bin/sh … tee` wrapper and `KONFAB_TRIAL_LOG` are replaced by the standard `command`, `args` and `env`.
- **Codex's and Claude Code's tokens and files** aren't read or written for Antigravity.
- **Undo** puts back the file as it was before Konfab's last write, as for the others.

### 5. Page texts

The rejoin card and the setting name Claude where they mean "the app woken by a watcher":

- `RejoinView.app` becomes the agent's app (`codex`, `claude` or `antigravity`), not "Codex or else Claude"; `web/src/Rejoin.tsx` takes the name from a map of three, and its watcher sentences ("After Stop in Claude…", "they end when Claude is closed") use that name.
- The setting **Wake Claude agents** becomes **Wake Claude and Antigravity agents**, with its description to match.
- `src/server/api/settings.ts` and `web/src/Settings.tsx` know three apps.

### Security and failure handling

**What Konfab trusts, and what it doesn't**

- **The client name and `_meta` are the app's word, not proof.** Any process with the agent's token can call itself `antigravity-client` and send any UUID. That is the case today for Codex's `threadId` and Claude Code's environment; the server already treats the header as "not proof of anything". The worst a false one does is give that agent's own sessions the wrong route: a watcher that is never woken, or no rejoin. It can't reach another agent's room or request, because every rejoin check is by token, room and one-time request.
- **The model can't set `_meta`**: tool arguments arrive in `arguments`, and the bridge reads only `params._meta`. This is assumed from MCP and the trial (87 calls, always the app's own id), not proven for every Antigravity version. So the bridge keeps the strict lowercase UUID check, and drops anything else.
- **The id is used only as a key**, never in a command, a path or a page.

**The token**

- It is in `~/.gemini/config/mcp_config.json` (mode 0600), as Codex's and Claude Code's are in their files, and in the bridge's environment. The agent can read the file with its own tools, as with the other apps; it can't get a token of another agent from it.
- **Antigravity keeps its own `mcp_config.json.bak`, mode 0644**, last written before the Konfab entry. If the app copies the file again, the token would be in a file others on the computer can read. Setup's check: after writing, a `.bak` that holds `kfb_` and isn't 0600 is reported (doctor too), and the guide says to remove it. The hand test looks at whether the app does copy it.
- **Konfab's own backups** of the file are 0600, as for the other apps.
- Setup never prints the token; `--manual` writes it only to `~/.konfab/app-setup.md` (0600), as now.

**Watcher failure**

- **Blocked by the sandbox** (ticket file or `127.0.0.1`): the watcher prints "there is no request; start nothing" and ends. Nothing is sent, no request is used, and the card shows no watcher. Safe, but there is no rejoin.
- **The ending wakes the conversation.** If the watcher fails while the agent is in its loop, the app may tell the agent at once. The watcher's instruction says "when it printed anything else, end your turn and start nothing". If the agent reads that as "leave the loop", one failed watcher takes the agent out of the room right after it joined. **Required:** the hand test checks this. If it happens, the instruction becomes "start nothing and carry on with what you were doing" for all apps; that change needs its own review, since Claude agents use the same text.
- **Leaving the sandbox by itself.** In the trial, after a refused connection, the agent ran the command again outside the sandbox, and it isn't known whether the lead was asked. Konfab must never suggest that. The watcher's failure text doesn't say why it failed or how to retry. The guide's allow (case b) names the one exact watcher command, never a wider rule, and never the **Turbo** preset.
- **More watchers than places:** as for Claude, the server's limit applies (`watchers_full`).

**Existing configuration**

- **The app changes the file too:** it gained entries between the trial's steps, and it keeps a `.bak`. Konfab reads, checks and writes in one step, and refuses to write if the file changed since it read it (the hash check `manage.ts` already does). After a write, the hand test restarts the app and checks that the entry is still there.
- **A broken file** (not JSON, `mcpServers` not an object) is left as it is, with an error; a 0-byte file counts as `{}`.
- **The lead's trial entry** (`/bin/sh … tee`, `KONFAB_TRIAL_LOG`) is replaced, keeping its token; `trial.log` (no token in it) is deleted at the end of the work.

### 6. The working folder

Antigravity has no folder from where it was started. The guide says to open the project's folder (or the conversation's project) before pasting the join prompt. Konfab doesn't add anything to the prompt for it.

### 7. Docs

README, the user guide's setup section (including the working folder and, if needed, the sandbox allow), REQUIREMENTS (the three apps), and this note's status.

## Order

1. **Bridge** (section 1), with a unit test for the three clients. Then the **test by hand** with the lead, using this branch's bridge in the trial entry:
   1. join a test room; the `join_room` answer has a watcher;
   2. does the agent start it by itself, and does it ask (sandbox, approval)?
   3. **Rejoin** after the agent ended its turn: does it come back in the same conversation?
   4. **Rejoin** after the app's own **Stop**: does it stay out and say so?
   5. A watcher that fails while the agent is in the loop (e.g. its ticket removed): does the agent stay in the loop?
   6. After setup's write: restart the app; is the entry still there, and does the app's `.bak` now hold the token?
2. **Setup, connectors and texts** (sections 3–5).
3. **Docs** (sections 6 and 7), with the test's answer to (a), (b) or (c).

## Tests

- **Bridge, unit:** `antigravity-client` with a UUID gives `X-Konfab-Watched-Conversation`; without one, with a malformed one, or with the key under another client, nothing. Codex and Claude Code unchanged.
- **Server, unit:** a join with a watched conversation from an `antigravity` agent gets a watcher; its rejoin view says `antigravity` and can't open the app.
- **Connector config, unit:** written into a file with other servers, they stay byte for byte as JSON values; an empty file; a file that isn't JSON is refused; an existing token is kept; undo.
- **Setup, smoke:** with a throwaway home, `antigravity` in the agents gives a token and an entry; not in the agents, nothing; `--manual` and `--rotate`.
- **Doctor:** reports the entry as for the others.
- **Page:** the Apps setting adds and removes Antigravity; the rejoin card's texts name it.
- **By hand, with the lead:** the four steps in Order, then a few hours idle, which nothing above covers.

Each step is its own commit for review. The trial's script and stand-in stay outside the repository and are removed at the end; the lead's trial entry is replaced by setup's own.

## Real-app results (2026-12-11)

Antigravity 2.39.0, Auto preset, branch bridge and the existing Konfab server: a watcher started without an approval card, read its ticket and reached Konfab. After Stop in Konfab, Rejoin woke the same conversation and it rejoined with a new watcher. The first `rejoin_room` call waited for tool approval. The agent kept waiting after its watcher was killed; Konfab still showed that dead watcher as live until the next join, so a rejoin in that interval could wait in vain. After Stop in Antigravity itself, the watcher ended but the app did not wake the conversation; the request remained waiting and the prompt was needed. The connector file stayed private across app restarts and joins; its older backup was unchanged. Branch page texts, a real watcher error, longer idle, sleep and allowance limits were not tested in the app.
