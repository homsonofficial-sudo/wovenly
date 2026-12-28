import { describe, expect, it } from "vitest";
import {
  createProjectSchema,
  deriveProjectName,
  filterAndSortProjects,
  projectIdSchema,
  updateProjectSchema,
  type ProjectListItem,
} from "./project";

describe("project schemas", () => {
  it("accepts a blank name on create (derived later) and nulls empty optionals", () => {
    const parsed = createProjectSchema.parse({ name: "", description: " ", prompt: "A cafe site" });
    expect(parsed.name).toBe("");
    expect(parsed.description).toBeNull();
    expect(parsed.prompt).toBe("A cafe site");
  });

  it("rejects over-long fields", () => {
    expect(createProjectSchema.safeParse({ name: "x".repeat(121) }).success).toBe(false);
    expect(updateProjectSchema.safeParse({ name: "ok", prompt: "x".repeat(4001) }).success).toBe(false);
  });

  it("requires a name on update", () => {
    expect(updateProjectSchema.safeParse({ name: "  " }).success).toBe(false);
    expect(updateProjectSchema.parse({ name: "  Cafe  " }).name).toBe("Cafe");
  });

  it("validates UUIDs", () => {
    expect(projectIdSchema.safeParse("not-a-uuid").success).toBe(false);
    expect(
      projectIdSchema.safeParse("123e4567-e89b-12d3-a456-426614174000").success,
    ).toBe(true);
  });
});

describe("deriveProjectName", () => {
  it("strips filler verbs and title-cases the first words", () => {
    expect(deriveProjectName("make me a portfolio for a photographer")).toBe(
      "Portfolio for a photographer",
    );
  });
  it("falls back for empty prompts", () => {
    expect(deriveProjectName("")).toBe("Untitled website");
    expect(deriveProjectName(null)).toBe("Untitled website");
  });
  it("caps very long names", () => {
    const name = deriveProjectName("word ".repeat(40));
    expect(name.length).toBeLessThanOrEqual(60);
  });
});

const item = (over: Partial<ProjectListItem>): ProjectListItem => ({
  id: "123e4567-e89b-12d3-a456-426614174000",
  name: "Alpha",
  description: null,
  prompt: null,
  status: "draft",
  created_at: "2026-12-28T00:00:00Z",
  updated_at: "2026-12-28T00:00:00Z",
  ...over,
});

describe("filterAndSortProjects", () => {
  const projects = [
    item({ name: "Bakery", updated_at: "2026-12-27T00:00:00Z" }),
    item({ name: "alpha studio", prompt: "wedding photos", updated_at: "2026-12-28T00:00:00Z" }),
  ];
  it("sorts recent first by default", () => {
    expect(filterAndSortProjects(projects, "", "recent")[0].name).toBe("alpha studio");
  });
  it("sorts by name", () => {
    expect(filterAndSortProjects(projects, "", "name")[0].name).toBe("alpha studio");
    expect(filterAndSortProjects(projects, "", "name")[1].name).toBe("Bakery");
  });
  it("searches name, description and prompt case-insensitively", () => {
    expect(filterAndSortProjects(projects, "WEDDING", "recent")).toHaveLength(1);
    expect(filterAndSortProjects(projects, "bakery", "recent")).toHaveLength(1);
    expect(filterAndSortProjects(projects, "zzz", "recent")).toHaveLength(0);
  });
});
