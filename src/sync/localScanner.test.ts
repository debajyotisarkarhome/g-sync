import { scanLocal, md5Of, VaultAdapterLike } from "./localScanner";
import { IgnoreFilter } from "../ignore";

function makeAdapter(tree: Record<string, { folders?: string[]; files?: string[] }>, contents: Record<string, string>): VaultAdapterLike {
  return {
    async list(path: string) {
      const node = tree[path] ?? { folders: [], files: [] };
      return { files: node.files ?? [], folders: node.folders ?? [] };
    },
    async readBinary(path: string) { return new TextEncoder().encode(contents[path] ?? "").buffer; },
    async stat(path: string) { return contents[path] !== undefined ? { mtime: 123, size: contents[path].length } : null; },
  };
}

describe("scanLocal", () => {
  test("walks folders, hashes files, applies ignore", async () => {
    const adapter = makeAdapter(
      {
        "": { folders: ["Notes", ".obsidian"], files: ["root.md"] },
        "Notes": { folders: [], files: ["Notes/a.md"] },
        ".obsidian": { folders: [], files: [".obsidian/app.json"] },
      },
      { "root.md": "hello", "Notes/a.md": "world", ".obsidian/app.json": "{}" }
    );
    const map = await scanLocal(adapter, new IgnoreFilter([]));
    expect([...map.keys()].sort()).toEqual(["Notes/a.md", "root.md"]);
    expect(map.get("root.md")!.md5).toBe(md5Of(new TextEncoder().encode("hello").buffer));
    expect(map.get("root.md")!.mtime).toBe(123);
    expect(map.get("root.md")!.size).toBe("hello".length);
  });

  test("md5Of matches known vector", () => {
    expect(md5Of(new TextEncoder().encode("hello").buffer)).toBe("5d41402abc4b2a76b9719d911017c592");
  });
});
