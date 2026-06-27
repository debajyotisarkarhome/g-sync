import { diff } from "./diff";
import { LocalEntry, RemoteEntry, Manifest } from "./types";

const L = (path: string, md5: string, mtime = 0): [string, LocalEntry] => [path, { path, md5, mtime }];
const R = (path: string, md5: string, mtime = 0): [string, RemoteEntry] => [path, { path, fileId: "id:" + path, md5, mtime }];

function run(local: [string, LocalEntry][], remote: [string, RemoteEntry][], base: Manifest) {
  return diff(new Map(local), new Map(remote), base);
}

describe("diff", () => {
  test("no changes -> no actions", () => {
    const base: Manifest = { "a.md": { md5: "x", driveFileId: "id:a.md" } };
    expect(run([L("a.md", "x")], [R("a.md", "x")], base)).toEqual([]);
  });

  test("new local file -> upload", () => {
    expect(run([L("a.md", "x")], [], {})).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("new remote file -> download", () => {
    expect(run([], [R("a.md", "x")], {})).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("local changed only -> upload", () => {
    const base: Manifest = { "a.md": { md5: "old", driveFileId: "id:a.md" } };
    expect(run([L("a.md", "new")], [R("a.md", "old")], base)).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("remote changed only -> download", () => {
    const base: Manifest = { "a.md": { md5: "old", driveFileId: "id:a.md" } };
    expect(run([L("a.md", "old")], [R("a.md", "new")], base)).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("deleted locally (in base, gone local) -> deleteRemote", () => {
    const base: Manifest = { "a.md": { md5: "x", driveFileId: "id:a.md" } };
    expect(run([], [R("a.md", "x")], base)).toEqual([{ type: "deleteRemote", path: "a.md" }]);
  });

  test("deleted remotely (in base, gone remote) -> deleteLocal", () => {
    const base: Manifest = { "a.md": { md5: "x", driveFileId: "id:a.md" } };
    expect(run([L("a.md", "x")], [], base)).toEqual([{ type: "deleteLocal", path: "a.md" }]);
  });

  test("local edited while remote deleted -> upload (keep edit)", () => {
    const base: Manifest = { "a.md": { md5: "old", driveFileId: "id:a.md" } };
    expect(run([L("a.md", "new")], [], base)).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("remote edited while local deleted -> download (keep edit)", () => {
    const base: Manifest = { "a.md": { md5: "old", driveFileId: "id:a.md" } };
    expect(run([], [R("a.md", "new")], base)).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("conflict, local newer -> upload", () => {
    const base: Manifest = { "a.md": { md5: "old", driveFileId: "id:a.md" } };
    expect(run([L("a.md", "lnew", 200)], [R("a.md", "rnew", 100)], base)).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("conflict, remote newer -> download", () => {
    const base: Manifest = { "a.md": { md5: "old", driveFileId: "id:a.md" } };
    expect(run([L("a.md", "lnew", 100)], [R("a.md", "rnew", 200)], base)).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("conflict, equal mtime -> upload (local wins tie)", () => {
    const base: Manifest = { "a.md": { md5: "old", driveFileId: "id:a.md" } };
    expect(run([L("a.md", "lnew", 100)], [R("a.md", "rnew", 100)], base)).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("both deleted -> no action", () => {
    const base: Manifest = { "a.md": { md5: "x", driveFileId: "id:a.md" } };
    expect(run([], [], base)).toEqual([]);
  });

  test("same new file on both with identical content -> no action", () => {
    expect(run([L("a.md", "x")], [R("a.md", "x")], {})).toEqual([]);
  });

  test("same new file on both, different content -> conflict resolved by mtime", () => {
    expect(run([L("a.md", "lx", 50)], [R("a.md", "rx", 90)], {})).toEqual([{ type: "download", path: "a.md" }]);
  });
});
