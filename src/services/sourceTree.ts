import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";

export type FileTree = Map<string, Buffer>;

const IGNORED_DIRS = new Set([".git", "bin", "obj", "packages", ".vs", "node_modules"]);
const WINDOWS_RESERVED = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`),
]);

const MAX_UPLOAD_BYTES = 25_000_000;
const MAX_UPLOAD_EXTRACTED_BYTES = 100_000_000;
const MAX_UPLOAD_ENTRIES = 5_000;
const MAX_COMPRESSION_RATIO = 100;

export function isIgnoredPath(relPath: string): boolean {
  const parts = relPath.split("/");
  return parts.slice(0, -1).some((part) => IGNORED_DIRS.has(part));
}

export function cloneTree(tree: FileTree): FileTree {
  const copy: FileTree = new Map();
  for (const [k, v] of tree.entries()) {
    copy.set(k, Buffer.from(v));
  }
  return copy;
}

export function loadDirectoryToTree(rootDir: string): FileTree {
  const tree: FileTree = new Map();
  const absRoot = path.resolve(rootDir);

  function walk(current: string): void {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      const rel = path.relative(absRoot, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          walk(full);
        }
      } else if (entry.isFile()) {
        if (!isIgnoredPath(rel)) {
          const stat = fs.statSync(full);
          if (stat.size <= 5_000_000) {
            tree.set(rel, fs.readFileSync(full));
          }
        }
      }
    }
  }

  if (fs.existsSync(absRoot)) {
    walk(absRoot);
  }
  return tree;
}

function validateArchivePath(rawInput: string, isDir: boolean): string | null {
  const rawName = rawInput.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!rawName && isDir) return null;
  if (!rawName || rawName.includes("\0") || rawName.startsWith("/") || rawName.includes(":")) {
    throw new Error("ZIP archive contains an unsafe path.");
  }
  const parts = rawName.split("/").filter(Boolean);
  if (parts.includes("..") || parts.includes(".")) {
    throw new Error("ZIP archive contains a path-traversal entry.");
  }
  for (const part of parts) {
    const normalized = part.replace(/[ .]+$/, "").toUpperCase();
    const stem = normalized.split(".")[0];
    if (
      !part ||
      WINDOWS_RESERVED.has(normalized) ||
      WINDOWS_RESERVED.has(stem) ||
      part.endsWith(" ") ||
      part.endsWith(".")
    ) {
      throw new Error("ZIP archive contains an invalid Windows path.");
    }
  }
  return parts.join("/");
}

export function extractZipToTree(zipBuffer: Buffer): FileTree {
  if (!zipBuffer || zipBuffer.length === 0) {
    throw new Error("ZIP upload is empty.");
  }
  if (zipBuffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`ZIP upload exceeds the ${MAX_UPLOAD_BYTES}-byte limit.`);
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(zipBuffer);
  } catch {
    throw new Error("Uploaded file is not a valid ZIP archive.");
  }

  const entries = zip.getEntries();
  if (entries.length > MAX_UPLOAD_ENTRIES) {
    throw new Error(`ZIP archive exceeds the ${MAX_UPLOAD_ENTRIES}-entry limit.`);
  }

  const tree: FileTree = new Map();
  const seen = new Set<string>();
  let totalExtracted = 0;

  for (const entry of entries) {
    const rawHeaderName = entry.rawEntryName ? entry.rawEntryName.toString("utf-8") : entry.entryName;
    validateArchivePath(rawHeaderName, entry.isDirectory);
    const relPath = validateArchivePath(entry.entryName, entry.isDirectory);
    if (!relPath) continue;

    const attrMode = (entry.header.attr >>> 16) & 0xf000;
    if (attrMode === 0xa000 || (entry.header.flags & 0x1) !== 0) {
      throw new Error("ZIP archive contains a symlink or encrypted entry.");
    }
    if (entry.isDirectory) continue;

    const key = relPath.toLowerCase();
    if (seen.has(key)) {
      throw new Error("ZIP archive contains duplicate file paths.");
    }
    seen.add(key);

    if (entry.header.size > 0 && entry.header.compressedSize > 0) {
      const ratio = entry.header.size / entry.header.compressedSize;
      if (ratio > MAX_COMPRESSION_RATIO) {
        throw new Error("ZIP archive has an unsafe compression ratio.");
      }
    }
    if (entry.header.size > MAX_UPLOAD_EXTRACTED_BYTES) {
      throw new Error("ZIP archive exceeds the extracted-size limit.");
    }

    const data = entry.getData();
    totalExtracted += data.length;
    if (totalExtracted > MAX_UPLOAD_EXTRACTED_BYTES) {
      throw new Error("ZIP archive exceeds the extracted-size limit.");
    }
    tree.set(relPath, data);
  }

  return tree;
}

export function packTreeToZip(tree: FileTree, rootPrefix = ""): Buffer {
  const zip = new AdmZip();
  const cleanPrefix = rootPrefix ? rootPrefix.replace(/^\/+|\/+$/g, "") + "/" : "";
  const sortedPaths = Array.from(tree.keys()).sort((a, b) => a.localeCompare(b));
  for (const filePath of sortedPaths) {
    if (filePath.includes("..") || filePath.startsWith("/")) continue;
    const buf = tree.get(filePath);
    if (!buf) continue;
    zip.addFile(`${cleanPrefix}${filePath}`, buf);
  }
  return zip.toBuffer();
}
