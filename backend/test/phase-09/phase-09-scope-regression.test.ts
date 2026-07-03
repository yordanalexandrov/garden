import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = new URL("../../../", import.meta.url).pathname;

describe("Phase 9 scope regression", () => {
  it("does not add MCP behavior outside later phases", () => {
    // Push notifications (PushPort) are implemented in Phase 25; MCP tooling
    // remains deferred to a later phase and must not appear in backend source yet.
    expect(listFiles("backend/src").filter((path) => path.includes("mcp"))).toEqual([]);
  });

  it("does not implement activity consumption movements in Phase 9", () => {
    const inventorySource = listFiles("backend/src/modules/inventory")
      .filter((path) => path.endsWith(".ts"))
      .map((path) => readFileSync(join(repoRoot, path), "utf8"))
      .join("\n");

    expect(inventorySource).not.toContain('movementType: "consumption"');
    expect(inventorySource).not.toContain("activity_product_usages");
  });
});

function listFiles(relativeDir: string): string[] {
  const absoluteDir = join(repoRoot, relativeDir);

  return readdirSync(absoluteDir).flatMap((entry) => {
    const absolutePath = join(absoluteDir, entry);
    const relativePath = join(relativeDir, entry);

    if (statSync(absolutePath).isDirectory()) {
      return listFiles(relativePath);
    }

    return [relativePath];
  });
}
