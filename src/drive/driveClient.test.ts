import { DriveClient } from "./driveClient";

jest.mock("obsidian");
import { requestUrl } from "obsidian";
const mockedRequest = requestUrl as jest.MockedFunction<typeof requestUrl>;

const token = async () => "tok";

beforeEach(() => mockedRequest.mockReset());

describe("DriveClient", () => {
  test("listChildren queries non-trashed children and returns files", async () => {
    mockedRequest.mockResolvedValueOnce({ json: { files: [{ id: "1", name: "a.md", mimeType: "text/markdown", modifiedTime: "t" }] } } as any);
    const c = new DriveClient(token);
    const files = await c.listChildren("parent");
    expect(files).toHaveLength(1);
    const call = mockedRequest.mock.calls[0][0] as any;
    expect(call.url).toContain("'parent'+in+parents");
    expect(call.url).toContain("trashed%3Dfalse");
    expect(call.headers.Authorization).toBe("Bearer tok");
  });

  test("getOrCreateFolder returns existing folder id when found", async () => {
    mockedRequest.mockResolvedValueOnce({ json: { files: [{ id: "fid", name: "sub", mimeType: "application/vnd.google-apps.folder", modifiedTime: "t" }] } } as any);
    const c = new DriveClient(token);
    expect(await c.getOrCreateFolder("sub", "parent")).toBe("fid");
    expect(mockedRequest).toHaveBeenCalledTimes(1); // no create call
  });

  test("getOrCreateFolder creates folder when missing", async () => {
    mockedRequest.mockResolvedValueOnce({ json: { files: [] } } as any);          // search
    mockedRequest.mockResolvedValueOnce({ json: { id: "newfid" } } as any);       // create
    const c = new DriveClient(token);
    expect(await c.getOrCreateFolder("sub", "parent")).toBe("newfid");
    const createCall = mockedRequest.mock.calls[1][0] as any;
    expect(createCall.method).toBe("POST");
    expect(JSON.parse(createCall.body).mimeType).toBe("application/vnd.google-apps.folder");
  });

  test("uploadFile without existing id POSTs multipart", async () => {
    mockedRequest.mockResolvedValueOnce({ json: { id: "uid", name: "a.md", mimeType: "text/markdown", modifiedTime: "t" } } as any);
    const c = new DriveClient(token);
    const out = await c.uploadFile("parent", "a.md", new TextEncoder().encode("hi").buffer);
    expect(out.id).toBe("uid");
    const call = mockedRequest.mock.calls[0][0] as any;
    expect(call.method).toBe("POST");
    expect(call.url).toContain("uploadType=multipart");
  });

  test("uploadFile with existing id PATCHes media", async () => {
    mockedRequest.mockResolvedValueOnce({ json: { id: "uid", name: "a.md", mimeType: "text/markdown", modifiedTime: "t" } } as any);
    const c = new DriveClient(token);
    await c.uploadFile("parent", "a.md", new TextEncoder().encode("hi").buffer, "uid");
    const call = mockedRequest.mock.calls[0][0] as any;
    expect(call.method).toBe("PATCH");
    expect(call.url).toContain("/files/uid");
  });

  test("deleteFile issues DELETE", async () => {
    mockedRequest.mockResolvedValueOnce({ json: {} } as any);
    const c = new DriveClient(token);
    await c.deleteFile("uid");
    const call = mockedRequest.mock.calls[0][0] as any;
    expect(call.method).toBe("DELETE");
    expect(call.url).toContain("/files/uid");
  });

  test("downloadFile GETs alt=media and returns the arrayBuffer", async () => {
    const buf = new TextEncoder().encode("file bytes").buffer;
    mockedRequest.mockResolvedValueOnce({ arrayBuffer: buf } as any);
    const c = new DriveClient(token);
    const out = await c.downloadFile("uid");
    expect(out).toBe(buf);
    const call = mockedRequest.mock.calls[0][0] as any;
    expect(call.method).toBe("GET");
    expect(call.url).toContain("/files/uid?alt=media");
    expect(call.headers.Authorization).toBe("Bearer tok");
  });

  test("listChildren follows nextPageToken across pages", async () => {
    mockedRequest.mockResolvedValueOnce({ json: { files: [{ id: "1", name: "a.md", mimeType: "text/markdown", modifiedTime: "t" }], nextPageToken: "p2" } } as any);
    mockedRequest.mockResolvedValueOnce({ json: { files: [{ id: "2", name: "b.md", mimeType: "text/markdown", modifiedTime: "t" }] } } as any);
    const c = new DriveClient(token);
    const files = await c.listChildren("parent");
    expect(files.map((f) => f.id)).toEqual(["1", "2"]);
    expect(mockedRequest).toHaveBeenCalledTimes(2);
    expect((mockedRequest.mock.calls[1][0] as any).url).toContain("pageToken=p2");
  });
});
