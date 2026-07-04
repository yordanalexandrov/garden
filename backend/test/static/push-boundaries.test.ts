import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const repoRoot = new URL("../../..", import.meta.url);
const backendSrc = join(repoRoot.pathname, "backend/src");

async function listTsFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...(await listTsFiles(full)));
    } else if (entry.name.endsWith(".ts")) {
      files.push(full);
    }
  }

  return files;
}

describe("push provider and secret boundaries", () => {
  it("confines the web-push provider import to the raw Web Push adapter", async () => {
    const files = await listTsFiles(backendSrc);
    const offenders: string[] = [];

    for (const file of files) {
      const source = await readFile(file, "utf8");

      if (/from "web-push"|require\("web-push"\)/.test(source)) {
        const allowed = file.endsWith(join("integrations", "push", "web-push.adapter.ts"));

        if (!allowed) {
          offenders.push(relative(repoRoot.pathname, file));
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("keeps domain services and routes behind PushPort (no direct provider calls)", async () => {
    const serviceFiles = [
      "backend/src/modules/notifications/notifications.service.ts",
      "backend/src/modules/notifications/reminder-delivery.service.ts",
      "backend/src/modules/notifications/notifications.routes.ts"
    ];

    for (const file of serviceFiles) {
      const source = await readFile(join(repoRoot.pathname, file), "utf8");
      expect(source).not.toContain("web-push");
      expect(source).not.toContain("setVapidDetails");
    }
  });

  it("keeps the VAPID private key backend-only and never in the frontend-safe config", async () => {
    const config = await readFile(join(backendSrc, "config/config.ts"), "utf8");
    const frontendSafeBlock = config.slice(
      config.indexOf("frontendSafe: {"),
      config.indexOf("}", config.indexOf("frontendSafe: {"))
    );

    expect(frontendSafeBlock).not.toContain("vapidPrivateKey");
    expect(frontendSafeBlock).not.toContain("VAPID_PRIVATE_KEY");
    // The private key must be declared in the backend-only section.
    expect(config).toContain("vapidPrivateKey: env.VAPID_PRIVATE_KEY");
  });
});
