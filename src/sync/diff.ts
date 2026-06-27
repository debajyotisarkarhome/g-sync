import { Action, LocalEntry, Manifest, RemoteEntry } from "./types";

export function diff(
  local: Map<string, LocalEntry>,
  remote: Map<string, RemoteEntry>,
  base: Manifest
): Action[] {
  const actions: Action[] = [];
  const paths = new Set<string>([...local.keys(), ...remote.keys(), ...Object.keys(base)]);

  for (const path of paths) {
    const l = local.get(path);
    const r = remote.get(path);
    const b = base[path];

    const localChanged = l ? (!b || b.md5 !== l.md5) : !!b;   // changed/added, or deleted
    const remoteChanged = r ? (!b || b.md5 !== r.md5) : !!b;

    // Both present and identical content: nothing to do.
    if (l && r && l.md5 === r.md5) continue;

    if (l && r) {
      // Both still exist but differ.
      if (localChanged && remoteChanged) {
        // Conflict: last-write-wins (local wins ties).
        actions.push({ type: l.mtime >= r.mtime ? "upload" : "download", path });
      } else if (localChanged) {
        actions.push({ type: "upload", path });
      } else if (remoteChanged) {
        actions.push({ type: "download", path });
      }
      continue;
    }

    if (l && !r) {
      // Remote missing.
      if (b && !localChanged) actions.push({ type: "deleteLocal", path }); // deleted remotely
      else actions.push({ type: "upload", path }); // new local, or local edited while remote deleted -> keep local
      continue;
    }

    if (!l && r) {
      // Local missing.
      if (b && !remoteChanged) actions.push({ type: "deleteRemote", path }); // deleted locally
      else actions.push({ type: "download", path }); // new remote, or remote edited while local deleted -> keep remote
      continue;
    }
    // !l && !r: both deleted -> nothing.
  }

  return actions;
}
