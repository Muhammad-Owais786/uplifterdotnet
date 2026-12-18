export interface PackageCatalogEntry {
  recommended: string | null;
  supported_targets: string[];
  replacement: string | null;
  note?: string;
}

export const PACKAGE_CATALOG_DATA: {
  catalog_version: string;
  packages: Record<string, PackageCatalogEntry>;
} = {
  catalog_version: "2026-11-26",
  packages: {
    "Newtonsoft.Json": {
      recommended: "13.0.3",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "System.Configuration.ConfigurationManager": {
      recommended: "10.0.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "Microsoft.Data.SqlClient": {
      recommended: "10.0.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "System.Data.SqlClient": {
      recommended: "4.8.6",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: "Microsoft.Data.SqlClient",
    },
    "Microsoft.EntityFrameworkCore": {
      recommended: "10.0.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    EntityFramework: {
      recommended: "6.4.4",
      supported_targets: [],
      replacement: "Microsoft.EntityFrameworkCore",
      note: "EF6-to-EF-Core requires a reviewed model/provider migration.",
    },
    "Microsoft.AspNetCore.Mvc": {
      recommended: "10.0.0",
      supported_targets: ["net10.0", "net11.0"],
      replacement: null,
    },
    "System.Web": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.AspNetCore",
      note: "ASP.NET Framework and ASP.NET Core have different hosting and request pipelines.",
    },
  },
};

export interface RuleDefinition {
  id: string;
  description: string;
  applies_to: string[];
  file_glob: string;
  pattern: string;
  replacement: string | null;
  required_packages: string[];
  blocking: boolean;
}

export const DEFAULT_RULESET_DATA: {
  ruleset_version: string;
  rules: RuleDefinition[];
} = {
  ruleset_version: "2026-11-26",
  rules: [
    {
      id: "CFG001",
      description: "Replace ConfigurationManager with the modern configuration package.",
      applies_to: ["class_library", "console"],
      file_glob: "*.cs",
      pattern: "System\\.Configuration\\.ConfigurationManager",
      replacement: "System.Configuration.ConfigurationManager",
      required_packages: ["System.Configuration.ConfigurationManager"],
      blocking: false,
    },
    {
      id: "SQL001",
      description: "Move System.Data.SqlClient usage to Microsoft.Data.SqlClient.",
      applies_to: ["class_library", "console"],
      file_glob: "*.cs",
      pattern: "using System\\.Data\\.SqlClient;",
      replacement: "using Microsoft.Data.SqlClient;",
      required_packages: ["Microsoft.Data.SqlClient"],
      blocking: false,
    },
    {
      id: "WEB001",
      description: "System.Web dependencies require an ASP.NET Core migration plan.",
      applies_to: ["class_library", "console"],
      file_glob: "*.cs",
      pattern: "System\\.Web",
      replacement: null,
      required_packages: [],
      blocking: true,
    },
    {
      id: "WCF001",
      description: "WCF requires feature-parity review before selecting CoreWCF, gRPC, or REST.",
      applies_to: ["class_library", "console"],
      file_glob: "*.cs",
      pattern: "System\\.ServiceModel",
      replacement: null,
      required_packages: [],
      blocking: true,
    },
    {
      id: "SEC001",
      description: "BinaryFormatter is unsupported and requires a serialization redesign.",
      applies_to: ["class_library", "console"],
      file_glob: "*.cs",
      pattern: "BinaryFormatter",
      replacement: null,
      required_packages: [],
      blocking: true,
    },
  ],
};
