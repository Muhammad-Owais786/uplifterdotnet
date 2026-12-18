import path from "node:path";
import { DEFAULT_RULESET_DATA, type RuleDefinition } from "../data/catalogData.js";
import type { Finding } from "../domain/types.js";
import { type FileTree, isIgnoredPath } from "./sourceTree.js";

export interface RuleResult {
  changed_files: string[];
  required_packages: string[];
  blockers: Finding[];
  applied_rules: string[];
}

export class RuleEngine {
  readonly rules: RuleDefinition[];

  constructor() {
    this.rules = DEFAULT_RULESET_DATA.rules;
  }

  apply(tree: FileTree, appModels: string[]): RuleResult {
    const changedFiles: string[] = [];
    const requiredPackages = new Set<string>();
    const blockers: Finding[] = [];
    const appliedRules: string[] = [];
    const modelSet = new Set(appModels);

    for (const rule of this.rules) {
      if (!rule.applies_to.some((m) => modelSet.has(m))) {
        continue;
      }
      const regex = new RegExp(rule.pattern, "gm");
      const extSuffix = rule.file_glob.startsWith("*.")
        ? rule.file_glob.slice(1).toLowerCase()
        : "";
      let matched = false;

      const sortedPaths = Array.from(tree.keys()).sort();
      for (const filePath of sortedPaths) {
        if (isIgnoredPath(filePath)) continue;
        if (extSuffix && path.posix.extname(filePath).toLowerCase() !== extSuffix) continue;

        let original = tree.get(filePath)!.toString("utf-8");
        if (original.charCodeAt(0) === 0xfeff) original = original.slice(1);

        regex.lastIndex = 0;
        if (!regex.test(original)) continue;
        matched = true;

        if (rule.blocking) {
          blockers.push({
            code: rule.id,
            message: rule.description,
            path: filePath,
          });
          continue;
        }
        if (rule.replacement === null) continue;

        regex.lastIndex = 0;
        const updated = original.replace(regex, rule.replacement);
        if (updated !== original) {
          tree.set(filePath, Buffer.from(updated, "utf-8"));
          if (!changedFiles.includes(filePath)) {
            changedFiles.push(filePath);
          }
          appliedRules.push(rule.id);
        }
      }

      if (matched) {
        for (const pkg of rule.required_packages) {
          requiredPackages.add(pkg);
        }
      }
    }

    return {
      changed_files: changedFiles,
      required_packages: Array.from(requiredPackages).sort(),
      blockers,
      applied_rules: Array.from(new Set(appliedRules)).sort(),
    };
  }
}
