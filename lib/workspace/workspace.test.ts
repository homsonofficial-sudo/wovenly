import { describe, expect, it } from "vitest";
import {
  monacoLanguageForPath,
  prepareIndexHtml,
  sandpackDependencies,
  SANDPACK_ENTRY,
  toSandpackFiles,
} from "./sandpack";
import { saveFilesSchema } from "./save-schema";

const files = [
  {
    path: "index.html",
    content:
      '<!doctype html><html><head><title>Site</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
  },
  { path: "src/main.tsx", content: "import './styles.css';" },
  { path: "src/App.tsx", content: "export default function App() { return null; }" },
  { path: "src/styles.css", content: "body { margin: 0; }" },
  {
    path: "package.json",
    content: JSON.stringify({
      dependencies: {
        react: "^19.0.0",
        "react-dom": "^19.0.0",
        "lucide-react": "^0.469.0",
        "evil-package": "^1.0.0",
      },
    }),
  },
  { path: "README.md", content: "# Site" },
];

describe("toSandpackFiles", () => {
  it("prefixes paths with a slash and keeps content", () => {
    const mapped = toSandpackFiles(files);
    expect(mapped["/src/App.tsx"].code).toContain("export default");
    expect(mapped["/src/styles.css"].code).toContain("margin: 0");
    expect(SANDPACK_ENTRY).toBe("/src/main.tsx");
    expect(mapped[SANDPACK_ENTRY]).toBeDefined();
  });

  it("provides /public/index.html without the entry script tag", () => {
    const mapped = toSandpackFiles(files);
    expect(mapped["/public/index.html"].code).toContain('<div id="root">');
    expect(mapped["/public/index.html"].code).not.toContain("/src/main.tsx");
    expect(mapped["/public/index.html"].code).toContain("<title>Site</title>");
  });

  it("hides README.md from the bundler", () => {
    expect(toSandpackFiles(files)["/README.md"].hidden).toBe(true);
  });

  it("adds a root div when index.html lacks one", () => {
    expect(prepareIndexHtml("<html><body>hi</body></html>")).toContain(
      '<div id="root"></div></body>',
    );
  });
});

describe("sandpackDependencies", () => {
  it("keeps only allowlisted dependencies from package.json", () => {
    const deps = sandpackDependencies(files);
    expect(deps).toEqual({
      react: "^19.0.0",
      "react-dom": "^19.0.0",
      "lucide-react": "^0.469.0",
    });
    expect(deps["evil-package"]).toBeUndefined();
  });

  it("falls back to defaults on invalid or missing package.json", () => {
    const deps = sandpackDependencies([
      { path: "package.json", content: "{not json" },
    ]);
    expect(deps.react).toBeTruthy();
    expect(deps["react-dom"]).toBeTruthy();
    expect(deps["lucide-react"]).toBeTruthy();
    expect(sandpackDependencies([]).react).toBeTruthy();
  });
});

describe("monacoLanguageForPath", () => {
  it("maps extensions to Monaco languages", () => {
    expect(monacoLanguageForPath("src/App.tsx")).toBe("typescript");
    expect(monacoLanguageForPath("src/styles.css")).toBe("css");
    expect(monacoLanguageForPath("index.html")).toBe("html");
    expect(monacoLanguageForPath("package.json")).toBe("json");
    expect(monacoLanguageForPath("README.md")).toBe("markdown");
  });
});

describe("saveFilesSchema", () => {
  it("accepts edits to allowed paths", () => {
    expect(
      saveFilesSchema.safeParse([
        { path: "src/App.tsx", content: "export default () => null;" },
      ]).success,
    ).toBe(true);
  });

  it("rejects path traversal and paths outside the allowlist", () => {
    for (const path of ["../secret.txt", "src/../../etc/passwd", "/etc/passwd", "server.js", "src/.env"]) {
      expect(
        saveFilesSchema.safeParse([{ path, content: "x" }]).success,
        path,
      ).toBe(false);
    }
  });

  it("rejects empty and duplicate edit sets", () => {
    expect(saveFilesSchema.safeParse([]).success).toBe(false);
    expect(
      saveFilesSchema.safeParse([
        { path: "src/App.tsx", content: "a" },
        { path: "src/App.tsx", content: "b" },
      ]).success,
    ).toBe(false);
  });
});
