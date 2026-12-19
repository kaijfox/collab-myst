/**
 * wdiff MCP server (stdio). Gives an agent four note tools whose edits follow the wdiff suggest-mode rules:
 * changes are recorded as {--deleted--}{++added++} markup, never destroying the original text.
 *
 *   claude mcp add wdiff -- node /path/to/wdiff-mcp.cjs --vault /path/to/vault
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ToolError } from "@shared/note-path";
import { NoteService, Notes, Outcome, Via } from "@shared/notes";
import { PluginClient } from "@shared/plugin-client";

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };
const fail = (e: unknown): Result => {
  if (!(e instanceof ToolError)) console.error("[wdiff-mcp]", e);
  return { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true };
};
const WHERE: Record<Via, string> = {
  obsidian: "applied in the open Obsidian editor",
  file: "written to the file",
  held: "not confirmed: the notes computer is unreachable, so it is held on this computer and will be delivered when it is back",
};
/** A result's text, followed by any notices as separate blocks (so note text stays exactly anchorable). */
const reply = (o: Outcome, ...blocks: string[]): Result =>
  ({ content: [...blocks, ...(o.notices ?? [])].map((t) => ({ type: "text" as const, text: t })) });
const guarded = <A>(fn: (a: A) => Promise<Result> | Result) => async (a: A): Promise<Result> => { try { return await fn(a); } catch (e) { return fail(e); } };

const path = z.string().describe("Path of the .md note: vault-relative (e.g. \"projects/plan.md\") or absolute (may be outside the vault)");

export function createServer(notes: NoteService, extraInstructions = ""): McpServer {
  const server = new McpServer({ name: "wdiff", version: "0.1.0" }, {
    instructions: "Tools: read_note(path, view?), edit_note(path, edits: [{old, new}]) — each `old` must match exactly once in the read_note text — and " +
      "create_note(path, content). edit_note records tracked suggestions by itself; there is no need to re-read with view=\"markup\" to check; use view=\"markup\" only in the rare case that edits are not working. " +
      "Notes carry reviewer comments. read_note returns them separately as `comments` (each: the comment texts and the text they " +
      "refer to, or the surrounding text for a free-standing comment). They are read-only context: you cannot add, change or remove comments, " +
      "but you may edit the text they refer to with edit_note as usual. To answer a comment, use respond(path, id, text): it writes a short " +
      "response into that comment's thread, literally (not as a suggestion). Respond only with what the document change cannot show — an answer, " +
      "or why you did not act — in a sentence; never narrate edits the user can already see. Existing responses appear as `responses` and you may " +
      "rewrite or remove them (`replace`)." + extraInstructions,
  });

  server.registerTool("read_note", {
    description: "Read a note as it currently reads: pending suggestions applied, deleted text and markup hidden. " +
      "Includes unsaved edits when the note is open in Obsidian. Comments are not part of the text: when the note has any, they follow as a second JSON block. Always use the default view: edit_note anchors match this text, not the markup. view=\"markup\" shows the raw suggestion markup and is only for the rare case where edits keep failing and you need to see why; do not use it just to inspect changes.",
    inputSchema: { path, view: z.enum(["current", "markup"]).optional().describe("Leave unset. \"markup\" is only for debugging failing edits.") },
  }, guarded(async ({ path, view }) => {
    const r = await notes.read(path, view);
    return reply(r, r.text, ...(r.comments.length ? [JSON.stringify({ comments: r.comments }, null, 1)] : []));
  }));

  server.registerTool("edit_note", {
    description: "Edit a note by anchored search/replace, like the Edit tool. Each `old` must match exactly once in the text returned by " +
      "read_note (include surrounding words if it is ambiguous). The change is recorded as a tracked suggestion " +
      "({--old--}{++new++}) that the user accepts or rejects — the original text is never lost. Edits apply in order and " +
      "all-or-nothing; if any anchor no longer matches (the user edited meanwhile) the call fails and nothing changes: re-read and retry.",
    inputSchema: { path, edits: z.array(z.object({ old: z.string(), new: z.string() })).min(1).describe("Applied in order; later anchors may use text earlier edits produced") },
  }, guarded(async ({ path, edits }) => {
    const r = await notes.edit(path, edits);
    return reply(r, `Recorded ${r.edits} edit${r.edits === 1 ? "" : "s"} in ${path} as suggestions (${WHERE[r.via]}).`);
  }));

  server.registerTool("respond", {
    description: "Answer a reviewer comment: write a short response into that comment's thread, next to the comment, as plain text (not a tracked suggestion). " +
      "`id` is the comment's id from read_note's `comments`; it must exist, or the call fails and nothing is written. " +
      "Say only what the document change cannot show (an answer to a question, or why you did not act) — one sentence, never a list of what you changed. " +
      "To rewrite an existing response of the thread set `replace` to its 1-based position in `responses`; with empty `text` that response is removed.",
    inputSchema: {
      path,
      id: z.string().describe("The comment's id, as in read_note's `comments`"),
      text: z.string().describe("The response (one short sentence). Empty with `replace` removes that response"),
      replace: z.number().int().min(1).optional().describe("1-based index into the thread's existing `responses`: rewrite or (empty text) remove it instead of adding"),
    },
  }, guarded(async ({ path, id, text: body, replace }) => {
    const r = await notes.respond(path, { id, text: body, ...(replace !== undefined ? { replace } : {}) });
    return reply(r, `Response ${r.action} in thread "${id}" of ${path} (${WHERE[r.via]}).`);
  }));

  server.registerTool("create_note", {
    description: "Create a new note with the given content (plain text — a new file has no earlier version to track). Fails if the note exists.",
    inputSchema: { path, content: z.string() },
  }, guarded(async ({ path, content }) => {
    const r = await notes.create(path, content);
    return reply(r, r.via === "held" ? `Creation of ${path} is ${WHERE.held}.` : `Created ${path}.`);
  }));

  return server;
}

export function notesFor(vaultRoot: string): Notes {
  return new Notes({ vaultRoot, plugin: new PluginClient(vaultRoot) });
}
