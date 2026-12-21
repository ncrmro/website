import test from "node:test";
import assert from "node:assert/strict";
import { buildOntoManifest, prefersMarkdown, renderPublicMarkdown } from "../src/lib/quiescent-md.ts";

test("prefersMarkdown respects Accept quality values", () => {
  assert.equal(prefersMarkdown(new Request("https://ncrmro.com/posts/a", { headers: { Accept: "text/markdown" } })), true);
  assert.equal(prefersMarkdown(new Request("https://ncrmro.com/posts/a", { headers: { Accept: "text/markdown;q=0.9, text/html;q=0.8" } })), true);
  assert.equal(prefersMarkdown(new Request("https://ncrmro.com/posts/a", { headers: { Accept: "text/html, text/markdown;q=0.5" } })), false);
  assert.equal(prefersMarkdown(new Request("https://ncrmro.com/posts/a", { headers: { Accept: "*/*" } })), false);
});

test("renderPublicMarkdown stamps data_boundary public and preserves markdown body", () => {
  const md = renderPublicMarkdown(
    {
      title: "Project Quiescent",
      slug: "quecent",
      url: "https://ncrmro.com/posts/quecent/",
      markdownUrl: "https://ncrmro.com/posts/quecent.md",
      published: "2022-07-27T00:00:00.000Z",
      tags: ["technical"],
    },
    "# Hello\n\nGit-native blog.",
  );
  assert.match(md, /data_boundary: "public"/);
  assert.match(md, /markdown_url: "https:\/\/ncrmro\.com\/posts\/quecent\.md"/);
  assert.match(md, /# Hello\n\nGit-native blog\.\n$/);
});

test("buildOntoManifest emits quiescent.onto.v1 schema", () => {
  const m = buildOntoManifest({ name: "ncrmro.com", url: "https://ncrmro.com", description: "Site" }, []);
  assert.equal(m.schema, "quiescent.onto.v1");
  assert.equal(m.data_boundary, "public");
  assert.equal(m.negotiation.accept, "text/markdown");
});
