import { createTwoFilesPatch } from "diff";
import { type FileTree, isIgnoredPath } from "./sourceTree.js";

export function createDiff(before: FileTree, after: FileTree): string {
  const keys = Array.from(new Set([...before.keys(), ...after.keys()])).sort();
  const chunks: string[] = [];

  for (const rel of keys) {
    if (isIgnoredPath(rel)) continue;
    const oldBuf = before.get(rel);
    const newBuf = after.get(rel);
    if (oldBuf && newBuf && oldBuf.equals(newBuf)) continue;

    const oldText = oldBuf ? oldBuf.toString("utf-8") : "";
    const newText = newBuf ? newBuf.toString("utf-8") : "";
    const patch = createTwoFilesPatch(
      oldBuf ? `a/${rel}` : "/dev/null",
      newBuf ? `b/${rel}` : "/dev/null",
      oldText,
      newText,
      undefined,
      undefined,
      { context: 3 },
    );
    chunks.push(patch);
  }

  return chunks.join("");
}
