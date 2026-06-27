import { Action, LocalEntry, Manifest, RemoteEntry } from "./types";

export function applyActionToManifest(
  base: Manifest,
  action: Action,
  local: Map<string, LocalEntry>,
  remote: Map<string, RemoteEntry>,
  newDriveFileId?: string
): Manifest {
  const next: Manifest = { ...base };
  const { path } = action;
  switch (action.type) {
    case "upload": {
      const l = local.get(path);
      if (l) next[path] = { md5: l.md5, driveFileId: newDriveFileId ?? base[path]?.driveFileId ?? "" };
      break;
    }
    case "download": {
      const r = remote.get(path);
      if (r) next[path] = { md5: r.md5, driveFileId: r.fileId };
      break;
    }
    case "deleteLocal":
    case "deleteRemote":
      delete next[path];
      break;
  }
  return next;
}
