import { IgnoreFilter } from "./ignore";

describe("IgnoreFilter", () => {
  test("always ignores .obsidian folder contents", () => {
    const f = new IgnoreFilter([]);
    expect(f.shouldIgnore(".obsidian/workspace.json")).toBe(true);
    expect(f.shouldIgnore(".obsidian")).toBe(true);
  });
  test("keeps normal notes and attachments", () => {
    const f = new IgnoreFilter([]);
    expect(f.shouldIgnore("Notes/Daily.md")).toBe(false);
    expect(f.shouldIgnore("assets/pic.png")).toBe(false);
  });
  test("applies user glob patterns", () => {
    const f = new IgnoreFilter(["Templates/", "*.tmp"]);
    expect(f.shouldIgnore("Templates/Note.md")).toBe(true);
    expect(f.shouldIgnore("scratch.tmp")).toBe(true);
    expect(f.shouldIgnore("Notes/keep.md")).toBe(false);
  });
  test("ignores blank lines and comments in patterns", () => {
    const f = new IgnoreFilter(["", "# a comment", "secret/"]);
    expect(f.shouldIgnore("secret/x.md")).toBe(true);
  });
});
