import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import AdmZip from "adm-zip";
import { CompatibilityCatalog } from "../src/services/compatibility.js";
import { ProjectConverter } from "../src/services/converter.js";
import { DatasetStore } from "../src/services/datasetStore.js";
import { retrieveMigrationContext } from "../src/services/ragKnowledge.js";
import { assessSourceTree } from "../src/services/scanner.js";
import { extractZipToTree, loadDirectoryToTree } from "../src/services/sourceTree.js";

test("baseline: extractZipToTree rejects path traversal in raw ZIP header", () => {
  const zip = new AdmZip();
  zip.addFile("aa/bb/evil.txt", Buffer.from("bad"));
  const buf = zip.toBuffer();
  // Patch raw 14-byte filename inside ZIP local & central directory headers to inject '../../evil.txt'
  const patched = Buffer.from(buf.toString("binary").replace(/aa\/bb\/evil\.txt/g, "../../evil.txt"), "binary");
  assert.throws(() => extractZipToTree(patched), /path-traversal|unsafe path/i);
});

test("baseline: scanner detects LegacyClassLibrary and Net8ClassLibrary", () => {
  const legacyTree = loadDirectoryToTree(path.resolve("examples/LegacyClassLibrary"));
  const legacyAssessment = assessSourceTree(legacyTree);
  assert.equal(legacyAssessment.projects.length, 1);
  assert.equal(legacyAssessment.projects[0].app_model, "class_library");
  assert.equal(legacyAssessment.projects[0].target_framework, "net48");

  const net8Tree = loadDirectoryToTree(path.resolve("examples/Net8ClassLibrary"));
  const net8Assessment = assessSourceTree(net8Tree);
  assert.equal(net8Assessment.projects[0].target_framework, "net8.0");
});

test("baseline: converter converts LegacyClassLibrary csproj to net10.0 SDK-style", () => {
  const tree = loadDirectoryToTree(path.resolve("examples/LegacyClassLibrary"));
  const assessment = assessSourceTree(tree);
  const converter = new ProjectConverter(new CompatibilityCatalog());
  converter.convertProject(tree, assessment.projects[0], "net10.0", []);
  const csproj = tree.get("LegacyClassLibrary.csproj")?.toString("utf-8") ?? "";
  assert.match(csproj, /Sdk="Microsoft\.NET\.Sdk"/);
  assert.match(csproj, /<TargetFramework>net10\.0<\/TargetFramework>/);
  assert.equal(tree.has("packages.config"), false);
});

test("baseline: ragKnowledge retrieves relevant chunks", () => {
  const hits = retrieveMigrationContext("SqlConnection System.Data.SqlClient", "net48", "net10.0", 3);
  assert.ok(hits.length > 0);
  assert.equal(hits[0].id, "rag-sqlclient");
});

test("baseline: datasetStore tracks train/val/test splits", () => {
  const ds = new DatasetStore();
  const stats = ds.stats();
  assert.ok(stats.total >= 10);
  assert.ok(stats.train > 0 && stats.val > 0 && stats.test > 0);
});
