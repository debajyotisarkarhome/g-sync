import { Action, LocalEntry, Manifest, RemoteEntry } from "./types";

export function applyActionToManifest(
  base: Manifest,
  action: Action,
  local: Map<string, LocalEntry>,
  remote: Map<string, RemoteEntry>,
  newNodeId?: string,
  downloadedMd5?: string
): Manifest {
  const next: Manifest = { ...base };
  const { path } = action;
  switch (action.type) {
    case "upload": {
      const l = local.get(path);
      if (l) next[path] = { md5: l.md5, nodeId: newNodeId ?? base[path]?.nodeId ?? "", size: l.size };
      break;
    }
    case "download": {
      const r = remote.get(path);
      if (r) next[path] = { md5: downloadedMd5 ?? "", nodeId: r.nodeId, size: r.size };
      break;
    }
    case "deleteLocal":
    case "deleteRemote":
      delete next[path];
      break;
  }
  return next;
}
