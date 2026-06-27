import ignore, { Ignore } from "ignore";

const ALWAYS_IGNORE = [".obsidian/", ".obsidian"];

export class IgnoreFilter {
  private ig: Ignore;
  constructor(userPatterns: string[]) {
    this.ig = ignore().add(ALWAYS_IGNORE).add(userPatterns.filter((p) => p.trim().length > 0));
  }
  shouldIgnore(path: string): boolean {
    // `ignore` requires a relative, non-empty path with forward slashes.
    const p = path.replace(/^\/+/, "");
    if (p === "") return false;
    return this.ig.ignores(p);
  }
}
