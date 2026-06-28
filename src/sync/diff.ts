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

    // Local content tracked by md5; remote change tracked by nodeId (MEGA has no content hash).
    const localChanged = l ? (!b || b.md5 !== l.md5) : !!b;
    const remoteChanged = r ? (!b || b.nodeId !== r.nodeId) : !!b;

    if (l && r) {
      if (!localChanged && !remoteChanged) continue;
      if (localChanged && remoteChanged) {
        actions.push({ type: l.mtime >= r.mtime ? "upload" : "download", path }); // last-write-wins, local wins ties
      } else if (localChanged) {
        actions.push({ type: "upload", path });
      } else {
        actions.push({ type: "download", path });
      }
      continue;
    }

    if (l && !r) {
      if (b && !localChanged) actions.push({ type: "deleteLocal", path });   // deleted remotely
      else actions.push({ type: "upload", path });                           // new local, or local edit beats remote delete
      continue;
    }

    if (!l && r) {
      if (b && !remoteChanged) actions.push({ type: "deleteRemote", path }); // deleted locally
      else actions.push({ type: "download", path });                        // new remote, or remote change beats local delete
      continue;
    }
    // !l && !r -> nothing
  }

  return actions;
}
