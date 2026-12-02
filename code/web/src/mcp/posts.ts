import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { collectionApp } from "../writing/pages";
import { initialDocument, titleSlug } from "../writing/collections.ts";

type Posts = ReturnType<typeof collectionApp>["service"];
const id = z.uuid();
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const branch = z.string().min(1);
const body = z.string().max(500_000);
const text = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
});
const summary = ({
  document,
  branch,
  headSha,
  state,
}: Awaited<ReturnType<Posts["openDocument"]>>) => ({
  id: document.id,
  title: document.frontmatter.title,
  slug: document.frontmatter.slug,
  branch,
  headSha,
  state,
});

export function postsHandler(
  service: Posts,
  scopes: Set<string>,
  afterPublish: (
    result: Awaited<ReturnType<Posts["publish"]>>,
  ) => Promise<void>,
) {
  return createMcpHandler(() => {
    const server = new McpServer({ name: "ncrmro-posts", version: "1.0.0" });
    if (scopes.has("posts:read")) {
      server.registerTool(
        "list_posts",
        {
          description:
            "List published posts and drafts. Use the branch and revision when editing.",
          annotations: { readOnlyHint: true },
          inputSchema: z.object({
            offset: z.number().int().min(0).default(0),
            limit: z.number().int().min(1).max(100).default(30),
          }),
        },
        async ({ offset, limit }) =>
          text((await service.listDocuments({ offset, limit })).map(summary)),
      );
      server.registerTool(
        "read_post",
        {
          description: "Read post metadata, Markdown, branch and revision.",
          annotations: { readOnlyHint: true },
          inputSchema: z.object({ id, branch: branch.optional() }),
        },
        async ({ id, branch }) => text(await service.openDocument(id, branch)),
      );
    }
    if (scopes.has("posts:edit")) {
      server.registerTool(
        "create_draft",
        {
          description: "Create a new unpublished Markdown post.",
          inputSchema: z.object({
            title: z.string().min(1).max(300),
            slug: z.string().optional(),
            description: z.string().default(""),
            tags: z.array(z.string()).default([]),
            body,
          }),
        },
        async ({ title, slug, description, tags, body }) =>
          text(
            summary(
              await service.createDocument({
                frontmatter: {
                  ...initialDocument("posts").frontmatter,
                  title,
                  slug: slug ?? titleSlug(title),
                  description,
                  tags,
                },
                body,
              }),
            ),
          ),
      );
      server.registerTool(
        "edit_draft",
        {
          description:
            "Save changes as a draft against the exact revision returned by read_post. Omitted fields are preserved.",
          inputSchema: z.object({
            id,
            branch: branch.nullable(),
            expectedHeadSha: sha,
            body: body.optional(),
            title: z.string().min(1).max(300).optional(),
            slug: z.string().optional(),
            description: z.string().optional(),
            tags: z.array(z.string()).optional(),
          }),
        },
        async ({ id, branch, expectedHeadSha, body, ...patch }) => {
          const current = branch
            ? await service.readDraft(id, branch)
            : await service.getPublished(id);
          if (!current || current.headSha !== expectedHeadSha)
            throw new Error(
              "Post has changed. Read the current revision before saving.",
            );
          return text(
            summary(
              await service.saveDocument({
                id,
                branch,
                expectedHeadSha,
                document: {
                  body: body ?? current.document.body,
                  frontmatter: { ...current.document.frontmatter, ...patch },
                },
              }),
            ),
          );
        },
      );
    }
    if (scopes.has("posts:publish")) {
      server.registerTool(
        "publish_post",
        {
          description:
            "Publish this exact draft revision to the public website.",
          annotations: { destructiveHint: true },
          inputSchema: z.object({ id, branch, expectedHeadSha: sha }),
        },
        async (selection) => {
          const result = await service.publish(selection);
          const receipt = {
            id: result.document.id,
            slug: result.document.frontmatter.slug,
            publishedSha: result.publishedSha,
          };
          try {
            await afterPublish(result);
          } catch {
            return text({
              ...receipt,
              warning: "Published. Public cache refresh did not finish.",
            });
          }
          return text(receipt);
        },
      );
    }
    return server;
  });
}
