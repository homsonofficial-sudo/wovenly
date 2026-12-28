import { describe, expect, it } from "vitest";
import { cn, initials } from "./utils";

describe("cn", () => {
  it("merges classes and resolves conflicts", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
    expect(cn("text-sm", false && "hidden", "font-medium")).toBe(
      "text-sm font-medium",
    );
  });
});

describe("initials", () => {
  it("derives initials from names and emails", () => {
    expect(initials("Homson Rangphar")).toBe("HR");
    expect(initials("homson@example.com")).toBe("HO");
    expect(initials("one.only@example.com")).toBe("OO");
    expect(initials("  ")).toBe("?");
  });
});
