import { scanRemote } from "./remoteScanner";
import { DriveFile } from "../drive/driveClient";

function fakeClient(byParent: Record<string, DriveFile[]>) {
  return { async listChildren(id: string) { return byParent[id] ?? []; } };
}

describe("scanRemote", () => {
  test("recurses folders and converts modifiedTime to ms", async () => {
    const client = fakeClient({
      root: [
        { id: "f1", name: "Notes", mimeType: "application/vnd.google-apps.folder", modifiedTime: "2020-01-01T00:00:00.000Z" },
        { id: "a", name: "root.md", mimeType: "text/markdown", md5Checksum: "m1", modifiedTime: "2021-01-01T00:00:00.000Z" },
      ],
      f1: [
        { id: "b", name: "a.md", mimeType: "text/markdown", md5Checksum: "m2", modifiedTime: "2022-01-01T00:00:00.000Z" },
      ],
    });
    const scan = await scanRemote(client, "root");
    expect([...scan.files.keys()].sort()).toEqual(["Notes/a.md", "root.md"]);
    expect(scan.files.get("root.md")).toEqual({ path: "root.md", fileId: "a", md5: "m1", mtime: Date.parse("2021-01-01T00:00:00.000Z") });
    expect(scan.folderIds.get("Notes")).toBe("f1");
    expect(scan.folderIds.get("")).toBe("root");
  });

  test("defaults md5 to empty string when md5Checksum is absent", async () => {
    const client = fakeClient({
      root: [
        { id: "x", name: "noHash.md", mimeType: "text/markdown", modifiedTime: "2021-01-01T00:00:00.000Z" },
      ],
    });
    const scan = await scanRemote(client, "root");
    expect(scan.files.get("noHash.md")!.md5).toBe("");
  });

  test("recurses to arbitrary depth and maps nested folder ids", async () => {
    const client = fakeClient({
      root: [{ id: "f1", name: "Notes", mimeType: "application/vnd.google-apps.folder", modifiedTime: "2020-01-01T00:00:00.000Z" }],
      f1: [{ id: "f2", name: "Sub", mimeType: "application/vnd.google-apps.folder", modifiedTime: "2020-01-01T00:00:00.000Z" }],
      f2: [{ id: "b", name: "b.md", mimeType: "text/markdown", md5Checksum: "m3", modifiedTime: "2022-01-01T00:00:00.000Z" }],
    });
    const scan = await scanRemote(client, "root");
    expect([...scan.files.keys()]).toEqual(["Notes/Sub/b.md"]);
    expect(scan.files.get("Notes/Sub/b.md")!.fileId).toBe("b");
    expect(scan.folderIds.get("Notes/Sub")).toBe("f2");
  });

  test("an empty folder still lands in folderIds with no files", async () => {
    const client = fakeClient({
      root: [{ id: "f1", name: "Empty", mimeType: "application/vnd.google-apps.folder", modifiedTime: "2020-01-01T00:00:00.000Z" }],
    });
    const scan = await scanRemote(client, "root");
    expect(scan.files.size).toBe(0);
    expect(scan.folderIds.get("Empty")).toBe("f1");
  });
});
