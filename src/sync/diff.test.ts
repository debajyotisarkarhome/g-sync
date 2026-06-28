import { diff } from "./diff";
import { LocalEntry, RemoteEntry, Manifest } from "./types";

const L = (path: string, md5: string, mtime = 0): [string, LocalEntry] => [path, { path, md5, mtime, size: 1 }];
const R = (path: string, nodeId: string, mtime = 0): [string, RemoteEntry] => [path, { path, nodeId, size: 1, mtime }];
const base = (path: string, md5: string, nodeId: string): Manifest => ({ [path]: { md5, nodeId, size: 1 } });

function run(local: [string, LocalEntry][], remote: [string, RemoteEntry][], b: Manifest) {
  return diff(new Map(local), new Map(remote), b);
}

describe("diff", () => {
  test("no changes -> no actions", () => {
    expect(run([L("a.md", "x")], [R("a.md", "n1")], base("a.md", "x", "n1"))).toEqual([]);
  });

  test("new local file -> upload", () => {
    expect(run([L("a.md", "x")], [], {})).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("new remote file -> download", () => {
    expect(run([], [R("a.md", "n1")], {})).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("local changed only (md5 differs) -> upload", () => {
    expect(run([L("a.md", "new")], [R("a.md", "n1")], base("a.md", "old", "n1"))).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("remote changed only (nodeId differs) -> download", () => {
    expect(run([L("a.md", "old")], [R("a.md", "n2")], base("a.md", "old", "n1"))).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("deleted locally -> deleteRemote", () => {
    expect(run([], [R("a.md", "n1")], base("a.md", "x", "n1"))).toEqual([{ type: "deleteRemote", path: "a.md" }]);
  });

  test("deleted remotely -> deleteLocal", () => {
    expect(run([L("a.md", "x")], [], base("a.md", "x", "n1"))).toEqual([{ type: "deleteLocal", path: "a.md" }]);
  });

  test("local edited while remote deleted -> upload", () => {
    expect(run([L("a.md", "new")], [], base("a.md", "old", "n1"))).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("remote replaced while local deleted -> download", () => {
    expect(run([], [R("a.md", "n2")], base("a.md", "old", "n1"))).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("conflict, local newer -> upload", () => {
    expect(run([L("a.md", "lnew", 200)], [R("a.md", "n2", 100)], base("a.md", "old", "n1"))).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("conflict, remote newer -> download", () => {
    expect(run([L("a.md", "lnew", 100)], [R("a.md", "n2", 200)], base("a.md", "old", "n1"))).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("conflict, equal mtime -> upload (local wins tie)", () => {
    expect(run([L("a.md", "lnew", 100)], [R("a.md", "n2", 100)], base("a.md", "old", "n1"))).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("both deleted -> no action", () => {
    expect(run([], [], base("a.md", "x", "n1"))).toEqual([]);
  });

  test("same new file on both, no base -> conflict resolved by mtime (remote newer -> download)", () => {
    expect(run([L("a.md", "lx", 50)], [R("a.md", "n1", 90)], {})).toEqual([{ type: "download", path: "a.md" }]);
  });
});
