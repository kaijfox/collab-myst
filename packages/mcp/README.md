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
* There is **no queue** and no third path: the file on disk is always the full document state, so nothing waits for Obsidian to come back.

### Known limits

* If you turn the plugin's Agent API off (or disable the plugin) *while Obsidian is running*, the MCP cannot see your open notes and writes to files directly. Obsidian's own merge then applies if the note is open with unsaved typing. Leave the API on.
* The window between the plugin answering `not-open` and the rename (milliseconds) can be hit if you open the note exactly then; Obsidian simply loads the new text.
* A timed-out edit (plugin hung or very slow) may still be applied late; the error says so. Anchors make a blind retry fail rather than duplicate.
* No author tags: the markup has no author field, so "accept all agent changes" is not possible yet.
* Existing suggestions in a note are respected: the agent sees (and anchors in) the text with them applied, never the deleted text.

## Layout

```
src/vault.ts          vault + path safety
src/direct.ts         file edit: lock, hash re-check, atomic write, CRLF
src/plugin-client.ts  talk to the plugin; absent | unresponsive | reply
src/notes.ts          the routing above
src/server.ts main.ts MCP wiring (tools, stdio)
```
Shared with the plugin: `packages/wdiff/src/core/agent-edit.ts` (the edit function) and `packages/shared/src/agent-protocol.ts` (wire contract).
