import { applyActionToManifest } from "./manifest";
import { LocalEntry, RemoteEntry, Manifest } from "./types";

const localMap = (e: LocalEntry[]) => new Map(e.map((x) => [x.path, x]));
const remoteMap = (e: RemoteEntry[]) => new Map(e.map((x) => [x.path, x]));

describe("applyActionToManifest", () => {
  test("upload records local md5 + new drive id", () => {
    const out = applyActionToManifest({}, { type: "upload", path: "a.md" },
      localMap([{ path: "a.md", md5: "x", mtime: 1 }]), remoteMap([]), "newid");
    expect(out["a.md"]).toEqual({ md5: "x", driveFileId: "newid" });
  });

  test("download records remote md5 + remote id", () => {
    const out = applyActionToManifest({}, { type: "download", path: "a.md" },
      localMap([]), remoteMap([{ path: "a.md", fileId: "rid", md5: "y", mtime: 1 }]));
    expect(out["a.md"]).toEqual({ md5: "y", driveFileId: "rid" });
  });

  test("deleteLocal removes the entry", () => {
    const base: Manifest = { "a.md": { md5: "x", driveFileId: "id" } };
    const out = applyActionToManifest(base, { type: "deleteLocal", path: "a.md" }, localMap([]), remoteMap([]));
    expect(out["a.md"]).toBeUndefined();
  });

  test("deleteRemote removes the entry", () => {
    const base: Manifest = { "a.md": { md5: "x", driveFileId: "id" } };
    const out = applyActionToManifest(base, { type: "deleteRemote", path: "a.md" }, localMap([]), remoteMap([]));
    expect(out["a.md"]).toBeUndefined();
  });

  test("does not mutate the input manifest", () => {
    const base: Manifest = { "a.md": { md5: "x", driveFileId: "id" } };
    applyActionToManifest(base, { type: "deleteLocal", path: "a.md" }, localMap([]), remoteMap([]));
    expect(base["a.md"]).toEqual({ md5: "x", driveFileId: "id" });
  });
});
