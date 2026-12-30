import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const { values } = parseArgs({
  options: {
    "base-url": { type: "string", default: "http://127.0.0.1:4321" },
    "storage-state": { type: "string" },
    "executable-path": { type: "string" },
    output: { type: "string" },
  },
});

const edition = new URL("/lab/autonomous-spacecraft-recovery/", values["base-url"]);
const sizes = [
  { name: "desktop", viewport: { width: 1440, height: 960 } },
  { name: "mobile", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
];

const output = values.output ?? await mkdtemp(join(tmpdir(), "spacecraft-edition-"));
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  channel: "chromium",
  executablePath: values["executable-path"],
});
try {
  for (const { name, ...device } of sizes) {
    const context = await browser.newContext({
      ...device,
      storageState: values["storage-state"],
    });
    try {
      const page = await context.newPage();
      const response = await page.goto(edition.href);
      if (new URL(page.url()).pathname.startsWith("/connect/")) {
        throw new Error("The edition requires sign-in. Supply Playwright state with --storage-state.");
      }
      assert.equal(response?.status(), 200, "Research edition did not load");
      const frames = page.locator(".artifacts iframe");
      assert.equal(await frames.count(), 3, "Expected slides, paper, and post frames");
      await frames.evaluateAll((elements) => {
        for (const element of elements) element.loading = "eager";
      });

      await page.frameLocator("#slides iframe").getByRole("heading", {
        name: "Can a spacecraft diagnose a fault before its battery reaches reserve?",
      }).first().waitFor({ state: "visible" });
      await page.frameLocator("#blog iframe").getByRole("heading", { level: 1 }).waitFor();
      const pdfUrl = await page.locator("#paper iframe").getAttribute("src");
      const pdf = await context.request.get(new URL(pdfUrl, edition).href);
      assert.equal(pdf.status(), 200, "Paper PDF did not load");
      assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");

      const { overflow, slidesTop, paperTop, editionWidth } = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        slidesTop: document.querySelector("#slides").getBoundingClientRect().top,
        paperTop: document.querySelector("#paper").getBoundingClientRect().top,
        editionWidth: document.querySelector(".edition").getBoundingClientRect().width,
      }));
      assert.equal(overflow, false, `${name} layout overflowed the viewport`);
      assert.ok(editionWidth > device.viewport.width * 0.9, "Edition did not fill the available width");
      assert.equal(paperTop === slidesTop, name === "desktop", "Unexpected artifact grid layout");

      await page.locator("#paper iframe").scrollIntoViewIfNeeded();
      await page.evaluate(() => document.fonts.ready);
      const file = join(output, `${name}.png`);
      await page.screenshot({
        path: file,
        fullPage: true,
        animations: "disabled",
        style: "astro-dev-toolbar { display: none !important; }",
      });
      console.log(file);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
