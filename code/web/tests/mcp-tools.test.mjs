import { test } from "node:test";
import assert from "node:assert/strict";
import { postsHandler } from "../src/mcp/posts.ts";

async function rpc(server, method, params) {
  const res = await server.fetch(
    new Request("https://website.example/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  assert.equal(res.status, 200);
  const body = await res.text();
  return JSON.parse(
    body.startsWith("{")
      ? body
      : body
          .split("\n")
          .find((line) => line.startsWith("data:"))
          .slice(5),
  );
}

test("a read-only MCP grant cannot invoke publishing by name", async () => {
  const server = postsHandler({}, new Set(["posts:read"]), assert.fail);
  const reply = await rpc(server, "tools/list", {});
  assert.deepEqual(reply.result.tools.map((t) => t.name).sort(), [
    "list_posts",
    "read_post",
  ]);
  const refused = await rpc(server, "tools/call", {
    name: "publish_post",
    arguments: {},
  });
  assert.ok(refused.error || refused.result?.isError);
});

test("saving preserves metadata and publishing uses the exact draft revision", async () => {
  const id = crypto.randomUUID(),
    branch = "quiescent/posts/" + id + "/draft",
    headSha = "a".repeat(40);
  const draft = {
    document: {
      id,
      frontmatter: {
        title: "Original",
        slug: "original",
        kind: "essay",
        tags: ["testing"],
      },
      body: "Old",
    },
    headSha,
    branch,
    state: "draft",
  };
  let saves = 0,
    publications = 0,
    warmed = 0;
  const service = {
    readDraft: async () => draft,
    saveDocument: async (input) => {
      saves++;
      assert.equal(input.expectedHeadSha, headSha);
      assert.deepEqual(input.document.frontmatter, draft.document.frontmatter);
      assert.equal(input.document.body, "New");
      return draft;
    },
    publish: async (input) => {
      publications++;
      assert.deepEqual(input, { id, branch, expectedHeadSha: headSha });
      return {
        document: draft.document,
        previous: null,
        publishedSha: "b".repeat(40),
      };
    },
  };
  const server = postsHandler(
    service,
    new Set(["posts:edit", "posts:publish"]),
    async () => {
      warmed++;
    },
  );
  const call = (name, args) =>
    rpc(server, "tools/call", { name, arguments: args });
  assert.ok(
    (
      await call("edit_draft", {
        id,
        branch,
        expectedHeadSha: "c".repeat(40),
        body: "New",
      })
    ).result.isError,
  );
  assert.equal(saves, 0);
  assert.ok(
    !(
      await call("edit_draft", {
        id,
        branch,
        expectedHeadSha: headSha,
        body: "New",
      })
    ).result.isError,
  );
  assert.equal(saves, 1);
  assert.equal(publications, 0);
  assert.ok(
    !(await call("publish_post", { id, branch, expectedHeadSha: headSha }))
      .result.isError,
  );
  assert.equal(publications, 1);
  assert.equal(warmed, 1);
});
