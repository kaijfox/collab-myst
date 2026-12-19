/** Editor access from inside the plugin: this window's editors directly, other windows over loopback. */
import type { EditorHost } from "@shared/notes";
import { handleAgent, NoteBuffers } from "../agent-handler";

export function inProcessHost(vaultRoot: string, buffers: NoteBuffers, peers: EditorHost): EditorHost {
  return {
    otherVaults: () => peers.otherVaults(),
    call: async (route, body, vault = vaultRoot) => vault === vaultRoot
      ? { kind: "reply", reply: handleAgent(buffers, route, body as object) }
      : peers.call(route, body, vault),
  };
}
