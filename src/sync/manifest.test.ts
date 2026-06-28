import { applyActionToManifest } from "./manifest";
import { Action, LocalEntry, RemoteEntry, Manifest } from "./types";

const local = new Map<string, LocalEntry>([["a.md", { path: "a.md", md5: "lmd5", mtime: 1, size: 7 }]]);
const remote = new Map<string, RemoteEntry>([["a.md", { path: "a.md", nodeId: "n9", size: 3, mtime: 2 }]]);

describe("applyActionToManifest", () => {
  test("upload records local md5/size and the new nodeId", () => {
    const a: Action = { type: "upload", path: "a.md" };
    const out = applyActionToManifest({}, a, local, remote, "n-new");
    expect(out["a.md"]).toEqual({ md5: "lmd5", nodeId: "n-new", size: 7 });
  });

  test("upload falls back to base nodeId when none returned", () => {
    const base: Manifest = { "a.md": { md5: "old", nodeId: "n-old", size: 1 } };
    const out = applyActionToManifest(base, { type: "upload", path: "a.md" }, local, remote);
    expect(out["a.md"].nodeId).toBe("n-old");
  });

  test("download records the downloaded md5 plus remote nodeId/size", () => {
    const a: Action = { type: "download", path: "a.md" };
    const out = applyActionToManifest({}, a, local, remote, undefined, "dmd5");
    expect(out["a.md"]).toEqual({ md5: "dmd5", nodeId: "n9", size: 3 });
  });

  test("deleteLocal removes the entry", () => {
    const base: Manifest = { "a.md": { md5: "x", nodeId: "n1", size: 1 } };
    expect(applyActionToManifest(base, { type: "deleteLocal", path: "a.md" }, local, remote)).toEqual({});
  });

  test("deleteRemote removes the entry", () => {
    const base: Manifest = { "a.md": { md5: "x", nodeId: "n1", size: 1 } };
    expect(applyActionToManifest(base, { type: "deleteRemote", path: "a.md" }, local, remote)).toEqual({});
  });

  test("does not mutate the input base object", () => {
    const base: Manifest = { "a.md": { md5: "x", nodeId: "n1", size: 1 } };
    applyActionToManifest(base, { type: "deleteLocal", path: "a.md" }, local, remote);
    expect(base["a.md"]).toBeDefined();
  });
});
