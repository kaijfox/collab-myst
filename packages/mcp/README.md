# wdiff-mcp — agent edits that follow the suggest-mode rules

An MCP server (stdio) that lets Claude Code (or any MCP client) read and edit Obsidian notes so that **every edit is recorded as a tracked suggestion** — `{--old--}{++new++}` — exactly as if you had typed it in suggest mode. The agent never overwrites text; you accept or reject its changes in Obsidian.

## Install

```sh
npm run build                      # from the repo root: also bundles packages/mcp -> dist/wdiff-mcp.cjs
claude mcp add wdiff -- node /abs/path/to/packages/mcp/dist/wdiff-mcp.cjs --vault /abs/path/to/vault
```

Vault resolution: `--vault <dir>` › `$WDIFF_VAULT` › nearest ancestor of the working directory containing `.obsidian`.
Enable the **wdiff markup** plugin in Obsidian (its *Agent API* setting is on by default) so open notes are edited through the editor.

To keep Claude Code on this path, deny its native file edits on the vault (check the current permission syntax in the Claude Code docs; `//` marks an absolute path):

```json
{ "permissions": { "deny": ["Edit(//abs/path/to/vault/**/*.md)", "Write(//abs/path/to/vault/**/*.md)"] } }
```

(A shell command such as `sed -i` bypasses permission rules on tools; deny those separately if it matters.)

## Agents on another computer

The plugin can serve the vault over your network, and the MCP can work against it instead of local files.

1. On the notes computer: wdiff settings → **Network access for agents on other computers**. Set the listen address and port if the defaults (all networks, 27457) don't suit, then **Copy setup command**. The operating system may ask you to allow incoming connections.

   **Listen address.** The default, `0.0.0.0`, accepts connections on every network the computer is on. To accept them on one private network only, find the computer's address on that network (`ifconfig` on macOS, `ip -4 addr` on Linux, `ipconfig` on Windows), enter it in the **Listen address** field and leave the field to apply it. Use the same address as `HOST` on the agent computer. If that network isn't up when Obsidian starts, the plugin retries every 30 s. If the address later changes, update both places.
2. On the agent computer: build or copy `dist/wdiff-mcp.cjs`, then run the copied command with `HOST` and the path filled in:

```sh
claude mcp add wdiff --env WDIFF_KEY=<key> -- node /path/to/wdiff-mcp.cjs --remote http://HOST:27457
```

`--remote <url>` (or `$WDIFF_REMOTE`; an explicit `--vault` wins over the variable) selects this mode; `--cache <dir>` moves the local copy (default `~/.local/state/wdiff-mcp/<hash of the address>`).

**What it can reach:** the vault of the window that serves it, plus Markdown files open in any Obsidian window on that computer. Other files are refused.

**When the notes computer is unreachable** (asleep, offline, Obsidian closed):

* The agent computer keeps a copy of each note it has **edited** (including creating it or answering a comment), refreshed every 30 s while a session runs. Only those notes can be read or edited offline; results say how old the copy is.
* Changes are checked against that copy, saved in `<cache>/held/`, and reported as held. They survive the session ending.
* Delivery happens in order, before the next call or refresh of any session on that computer. **Nothing is delivered while no session is running.**
* A change that no longer fits (you rewrote that text) is reported to the agent on its next call and kept in `<cache>/failed/`.

**Security**

* Every request needs the key. Anyone who has it can read and change the vault. **New key** in settings revokes it.
* Traffic is plain HTTP, so the key and notes are readable on an unencrypted network: use an encrypted one, and prefer a listen address on it over `0.0.0.0`.
* The key and settings live in `~/.config/wdiff-markup/<vault>/config.json` on the notes computer, not in the vault, so syncing the vault doesn't copy them.
* Changes made by remote agents are logged in `~/.local/state/wdiff-markup/<vault>/remote.log` (rotated at 1 MB, one old file kept). `XDG_CONFIG_HOME` and `XDG_STATE_HOME` are honoured.
* The agent computer holds plain-text copies of the edited notes (readable only by your user). Delete the cache folder to remove them.

## Tools

| Tool | What it does |
|---|---|
| `read_note(path, view?)` | The note as it currently reads (suggestions applied, deletions and markup hidden). Includes unsaved edits if the note is open. Reviewer comments (`{> … <}`) are hidden from the text and returned as a second JSON block `{comments:[{id?, comments?, references?, near?}]}` — read-only: agents cannot add or change them, and edits never cut through them. `view: "markup"` shows the raw markup; agents should use it only in the rare case that edits are not working. |
| `edit_note(path, edits[{old,new}])` | Anchored search/replace like Claude Code's Edit. `old` must match **exactly once** in what `read_note` returns. Edits apply in order, all-or-nothing. Fails (changing nothing) if an anchor no longer matches — re-read and retry. Only the differing words are marked, not the whole anchor. |
| `create_note(path, content)` | New note (plain text; there is no earlier version to track). Never overwrites. |

Paths are `.md` files, vault-relative or absolute (absolute paths may be outside the vault); symlinks are followed. A relative path may not use `..` to leave the vault, and `.obsidian/` is refused. A note outside the vault is routed to whichever running Obsidian window has it open (so unsaved edits are seen and edits go through the editor), and edited as a file otherwise.

## How a call is routed

```
        agent ── MCP tool call
                    │
        ask the plugin (loopback HTTP, token from the endpoint file)
        ┌───────────┼──────────────────────────┬───────────────────────────┐
   no plugin     `not-open`                 answered                    no answer / garbled
 (no file, refused,                       (applied / error)           (timeout, reset, …)
  stale, foreign)
        └────┬──────┘                          │                            │
     edit the FILE                  edit was ONE editor             refuse; never touch the file
     (same pure core)               transaction (one undo)          (may be a dirty buffer)
```

* **Open note** → the plugin dispatches the change as one CodeMirror transaction. CodeMirror serialises it with the user's keystrokes, so the two cannot interleave; the user's cursor is mapped through it; one Undo reverts it.
* **Everything else** → the MCP applies the *same* pure function (`packages/wdiff/src/core/agent-edit.ts`) to the file: per-file lock (concurrent agents queue), read → compute → re-check the content hash → temp file + `fsync` + atomic rename. If something wrote in between (Obsidian, a sync client) the edit is recomputed against the new text, up to 4 times, then refused with nothing written. CRLF files stay CRLF.
* On the notes computer there is **no queue** and no third path: the file on disk is always the full document state. Only an agent on another computer holds changes (above).

### Known limits

* If you turn the plugin's Agent API off (or disable the plugin) *while Obsidian is running*, the MCP cannot see your open notes and writes to files directly. Obsidian's own merge then applies if the note is open with unsaved typing. Leave the API on.
* The window between the plugin answering `not-open` and the rename (milliseconds) can be hit if you open the note exactly then; Obsidian simply loads the new text.
* A timed-out edit (plugin hung or very slow) may still be applied late; the error says so. Anchors make a blind retry fail rather than duplicate.
* No author tags: the markup has no author field, so "accept all agent changes" is not possible yet.
* Existing suggestions in a note are respected: the agent sees (and anchors in) the text with them applied, never the deleted text.

## Layout

```
src/server.ts main.ts options.ts   MCP wiring (tools, stdio, local or remote)
src/vault.ts                       finding the local vault
src/remote/                        client, on-disk copy and held changes, ordering and delivery
../shared/src/notes.ts             the routing above (also run by the plugin's network server)
../shared/src/note-files.ts        file edit: lock, hash re-check, atomic write, CRLF
../shared/src/note-path.ts         path safety
../shared/src/plugin-client.ts     talk to the loopback API: absent | unresponsive | reply
../wdiff/src/obsidian/remote/      network server
```
Also shared: `packages/wdiff/src/core/agent-edit.ts` (the edit function) and the wire contracts in `packages/shared/src/{agent,remote}-protocol.ts`.
