import { readdir } from "node:fs/promises";
import { join } from "node:path";

/** The site's screens as routes, from the Next.js folders under appDir (apps/web/src/app): /, /login, /app/sales/new… */
export async function appRoutes(appDir: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(appDir, { withFileTypes: true });
  const routes = entries.some((entry) => entry.isFile() && entry.name === "page.tsx") ? [prefix || "/"] : [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    // Route groups "(name)" add nothing to the address.
    const segment = /^\(.*\)$/.test(entry.name) ? "" : `/${entry.name}`;
    routes.push(...(await appRoutes(join(appDir, entry.name), `${prefix}${segment}`)));
  }
  return routes.sort();
}

/** The route a changed file belongs to, or null for a file outside the screens (appDir is apps/web/src/app). */
export function routeOfFile(file: string, appDir = "apps/web/src/app"): string | null {
  if (!file.startsWith(`${appDir}/`) || !/\.(tsx|ts)$/.test(file) || /\.test\.tsx?$/.test(file)) return null;
  const parts = file.slice(appDir.length + 1).split("/");
  parts.pop();
  const segments = parts.filter((part) => !/^\(.*\)$/.test(part));
  return segments.length ? `/${segments.join("/")}` : "/";
}
