import { scanRemote } from "./remoteScanner";
import { RemoteNode } from "../mega/storageProvider";

function provider(tree: Record<string, RemoteNode[]>) {
  return { listChildren: async (id: string) => tree[id] ?? [] };
}

const file = (id: string, name: string): RemoteNode => ({ id, name, size: 1, mtime: 1000, isFolder: false });
const dir = (id: string, name: string): RemoteNode => ({ id, name, size: 0, mtime: 0, isFolder: true });

describe("scanRemote", () => {
  test("flattens nested folders into paths and records folder ids", async () => {
    const p = provider({
      root: [file("f1", "a.md"), dir("d1", "sub")],
      d1: [file("f2", "b.md")],
    });
    const scan = await scanRemote(p, "root");
    expect([...scan.files.keys()].sort()).toEqual(["a.md", "sub/b.md"]);
    expect(scan.files.get("sub/b.md")).toEqual({ path: "sub/b.md", nodeId: "f2", size: 1, mtime: 1000 });
    expect(scan.folderIds.get("")).toBe("root");
    expect(scan.folderIds.get("sub")).toBe("d1");
  });

  test("recurses to arbitrary depth", async () => {
    const p = provider({
      root: [dir("d1", "Notes")],
      d1: [dir("d2", "Sub")],
      d2: [file("f1", "deep.md")],
    });
    const scan = await scanRemote(p, "root");
    expect([...scan.files.keys()]).toEqual(["Notes/Sub/deep.md"]);
    expect(scan.folderIds.get("Notes/Sub")).toBe("d2");
  });

  test("empty folder still appears in folderIds", async () => {
    const p = provider({ root: [dir("d1", "Empty")] });
    const scan = await scanRemote(p, "root");
    expect(scan.files.size).toBe(0);
    expect(scan.folderIds.get("Empty")).toBe("d1");
  });
});
