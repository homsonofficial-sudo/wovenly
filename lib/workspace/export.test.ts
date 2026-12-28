import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import {
  buildExportEntries,
  buildProjectZip,
  slugifyProjectName,
} from "./export";
import {
  formatVersionLabel,
  parseVersionSnapshot,
  restoredVersionLabel,
} from "./versions";

const files = [
  {
    path: "index.html",
    content:
      '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
  },
  {
    path: "src/main.tsx",
    content:
      'import { createRoot } from "react-dom/client";\nimport "./styles.css";\ncreateRoot(document.getElementById("root")!).render(<App />);',
  },
  {
    path: "src/App.tsx",
    content: "export default function App() { return null; }",
  },
  { path: "src/styles.css", content: "body { margin: 0; }" },
  {
    path: "package.json",
    content: JSON.stringify({
      name: "discover-assam",
      scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
      dependencies: {
        react: "^19.0.0",
        "react-dom": "^19.0.0",
        "lucide-react": "^0.469.0",
      },
    }),
  },
];

describe("slugifyProjectName", () => {
  it("slugifies names and falls back when empty", () => {
    expect(slugifyProjectName("Discover Assam!")).toBe("discover-assam");
    expect(slugifyProjectName("Café  Déjà Vu")).toBe("cafe-deja-vu");
    expect(slugifyProjectName("***")).toBe("wovenly-site");
    expect(slugifyProjectName("")).toBe("wovenly-site");
  });
});

describe("buildExportEntries", () => {
  it("adds vite config, README and build tooling so the ZIP runs", () => {
    const entries = buildExportEntries(files, "Discover Assam");
    const paths = entries.map((e) => e.path);
    expect(paths).toContain("vite.config.ts");
    expect(paths).toContain("README.md");
    expect(paths).toContain("src/App.tsx");

    const pkg = JSON.parse(
      entries.find((e) => e.path === "package.json")!.content,
    );
    expect(pkg.scripts.dev).toBe("vite");
    expect(pkg.dependencies.react).toBe("^19.0.0");
    // Stored package.json has no vite (allowlist strips it); the
    // exported copy must, or `npm run dev` fails after unzip.
    expect(pkg.devDependencies.vite).toBeTruthy();
    expect(pkg.devDependencies["@vitejs/plugin-react"]).toBeTruthy();

    const readme = entries.find((e) => e.path === "README.md")!.content;
    expect(readme).toContain("npm install");
    expect(readme).toContain("npm run dev");
  });

  it("keeps an existing README and creates package.json when missing", () => {
    const withReadme = [
      ...files.filter((f) => f.path !== "package.json"),
      { path: "README.md", content: "# Mine" },
    ];
    const entries = buildExportEntries(withReadme, "Site");
    expect(entries.find((e) => e.path === "README.md")!.content).toBe(
      "# Mine",
    );
    const pkg = JSON.parse(
      entries.find((e) => e.path === "package.json")!.content,
    );
    expect(pkg.dependencies.react).toBeTruthy();
    expect(pkg.devDependencies.vite).toBeTruthy();
  });

  it("rejects traversal, absolute and duplicate paths", () => {
    expect(() =>
      buildExportEntries(
        [...files, { path: "../evil.ts", content: "x" }],
        "Site",
      ),
    ).toThrow(/unsafe/i);
    expect(() =>
      buildExportEntries(
        [...files, { path: "/etc/passwd", content: "x" }],
        "Site",
      ),
    ).toThrow(/unsafe/i);
    expect(() =>
      buildExportEntries(
        [...files, { path: "src/../../evil.ts", content: "x" }],
        "Site",
      ),
    ).toThrow(/unsafe/i);
    expect(() =>
      buildExportEntries([...files, files[2]], "Site"),
    ).toThrow(/duplicate/i);
    expect(() => buildExportEntries([], "Site")).toThrow(/no files/i);
  });

  it("does not mutate the stored files", () => {
    const before = files.map((f) => ({ ...f }));
    buildExportEntries(files, "Discover Assam");
    expect(files).toEqual(before);
  });
});

describe("buildProjectZip", () => {
  it("produces a real ZIP with slugified filename and safe entries", () => {
    const { filename, bytes } = buildProjectZip(files, "Discover Assam!");
    expect(filename).toBe("discover-assam.zip");
    expect(bytes[0]).toBe(0x50); // 'P'
    expect(bytes[1]).toBe(0x4b); // 'K'
    const unzipped = unzipSync(bytes);
    const names = Object.keys(unzipped);
    expect(names).toContain("src/App.tsx");
    expect(names).toContain("vite.config.ts");
    expect(names.every((n) => !n.includes(".."))).toBe(true);
    expect(strFromU8(unzipped["src/App.tsx"])).toContain("export default");
  });
});

describe("parseVersionSnapshot", () => {
  it("accepts a valid full snapshot", () => {
    const parsed = parseVersionSnapshot(files);
    expect(parsed).toHaveLength(files.length);
    expect(parsed?.map((f) => f.path)).toContain("src/App.tsx");
  });

  it("rejects corrupt or unsafe snapshots", () => {
    expect(parseVersionSnapshot(null)).toBeNull();
    expect(parseVersionSnapshot("nope")).toBeNull();
    expect(parseVersionSnapshot([])).toBeNull();
    // Missing required files.
    expect(
      parseVersionSnapshot([{ path: "src/App.tsx", content: "x" }]),
    ).toBeNull();
    // Traversal path.
    expect(
      parseVersionSnapshot([
        ...files,
        { path: "../evil.ts", content: "x" },
      ]),
    ).toBeNull();
    // Duplicate paths.
    expect(parseVersionSnapshot([...files, files[2]])).toBeNull();
    // Non-string content.
    expect(
      parseVersionSnapshot([
        ...files.slice(0, 4),
        { path: "package.json", content: 42 },
      ]),
    ).toBeNull();
  });
});

describe("version labels", () => {
  it("formats labels and truncates long summaries", () => {
    expect(
      formatVersionLabel({ versionNumber: 2, summary: "AI edit: dark hero" }),
    ).toBe("Version 2 — AI edit: dark hero");
    expect(formatVersionLabel({ versionNumber: 1, summary: "  " })).toBe(
      "Version 1",
    );
    const long = formatVersionLabel({
      versionNumber: 3,
      summary: "x".repeat(200),
    });
    expect(long.length).toBeLessThan(100);
    expect(long.endsWith("…")).toBe(true);
    expect(restoredVersionLabel(2)).toBe("Restored version 2");
  });
});
