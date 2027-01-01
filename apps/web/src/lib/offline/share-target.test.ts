import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SHARE_CACHE, SHARED_RECEIPT } from "./share";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

describe("ADR-116: receipts shared from another app (Android Share › Bukzora)", () => {
  it("is offered by the installed app for photos, PDFs, voice notes and documents, posted to /me/share", () => {
    const manifest = JSON.parse(read("public/manifest.webmanifest"));
    expect(manifest.share_target).toEqual({
      action: "/me/share",
      method: "POST",
      enctype: "multipart/form-data",
      // ADR-140: voice notes (WhatsApp's too), Word, Excel and CSV files as well as photos and PDFs.
      params: {
        files: [
          {
            name: "receipt",
            accept: [
              "image/*",
              "application/pdf",
              "audio/*",
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              "text/csv",
              ".opus",
              ".ogg",
              ".m4a",
              ".docx",
              ".xlsx",
              ".csv",
            ],
          },
        ],
      },
    });
  });

  it("is caught by the service worker, kept where the page looks for it, and cleared on sign-out", () => {
    const worker = read("public/sw.js");
    expect(worker).toContain('request.method === "POST" && url.origin === self.location.origin && url.pathname === "/me/share"');
    expect(worker).toContain('form.getAll("receipt")');
    expect(worker).toContain(`const SHARE_CACHE = "${SHARE_CACHE}";`);
    expect(worker).toContain(`const SHARED_RECEIPT = "${SHARED_RECEIPT}";`);
    expect(worker).toContain("await caches.delete(SHARE_CACHE);");
  });
});
