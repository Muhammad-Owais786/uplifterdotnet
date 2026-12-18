import { PACKAGE_CATALOG_DATA, type PackageCatalogEntry } from "../data/catalogData.js";

export interface PackageRecommendation {
  name: string;
  known: boolean;
  supported?: boolean;
  recommended_version?: string | null;
  replacement?: string | null;
  action: "keep" | "replace" | "review";
  note: string;
}

export class CompatibilityCatalog {
  readonly version: string;
  readonly packages: Record<string, PackageCatalogEntry>;

  constructor() {
    this.version = PACKAGE_CATALOG_DATA.catalog_version;
    this.packages = PACKAGE_CATALOG_DATA.packages;
  }

  lookup(pkgName: string): ({ name: string } & PackageCatalogEntry) | null {
    const lower = pkgName.toLowerCase();
    for (const [name, entry] of Object.entries(this.packages)) {
      if (name.toLowerCase() === lower) {
        return { name, ...entry };
      }
    }
    return null;
  }

  recommend(pkgName: string, target: string): PackageRecommendation {
    const entry = this.lookup(pkgName);
    if (!entry) {
      return {
        name: pkgName,
        known: false,
        action: "review",
        note: "Package is not in the local catalog. Restore/build validation is required.",
      };
    }
    const supported = (entry.supported_targets ?? []).includes(target);
    const replacement = entry.replacement ?? null;
    return {
      name: entry.name,
      known: true,
      supported,
      recommended_version: entry.recommended ?? null,
      replacement,
      action: replacement ? "replace" : supported ? "keep" : "review",
      note: entry.note ?? "",
    };
  }
}
