import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  type AfterPublishFn,
  type CollectionService,
  type PublishCollection,
  branchSchema,
  createCollectionDraft,
  editCollectionDraft,
  listCollectionDocuments,
  postCreateSchema,
  postPatchFieldsSchema,
  publishCollectionDraft,
  publishSelectionSchema,
  readCollectionDocument,
  requiredScope,
  researchCreateSchema,
  researchPatchFieldsSchema,
  shaSchema,
  uuidSchema,
} from "./publish-core.ts";

const text = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
});

export interface ResearchMcpBinding {
  service: CollectionService;
  afterPublish: AfterPublishFn;
}

interface CollectionToolSpec<
  TCreate extends z.ZodObject<z.ZodRawShape>,
  TPatch extends z.ZodObject<z.ZodRawShape>,
> {
  collection: PublishCollection;
  label: string;
  service: CollectionService;
  afterPublish: AfterPublishFn;
  names: { list: string; read: string; create: string; edit: string; publish: string };
  createSchema: TCreate;
  patchSchema: TPatch;
}

function registerCollectionTools<
  TCreate extends z.ZodObject<z.ZodRawShape>,
  TPatch extends z.ZodObject<z.ZodRawShape>,
>(
  server: McpServer,
  scopes: Set<string>,
  spec: CollectionToolSpec<TCreate, TPatch>,
) {
  const { collection, label, service, afterPublish, names, createSchema, patchSchema } = spec;

  if (scopes.has(requiredScope(collection, "read"))) {
    server.registerTool(
      names.list,
      {
        description: `List published ${label}s and drafts. Use the branch and revision when editing.`,
        annotations: { readOnlyHint: true },
        inputSchema: z.object({
          offset: z.number().int().min(0).default(0),
          limit: z.number().int().min(1).max(100).default(30),
        }),
      },
      async (params) => text(await listCollectionDocuments(service, params)),
    );
    server.registerTool(
      names.read,
      {
        description: `Read ${label} metadata, Markdown, branch and revision.`,
        annotations: { readOnlyHint: true },
        inputSchema: z.object({ id: uuidSchema, branch: branchSchema.optional() }),
      },
      async (params) => text(await readCollectionDocument(service, params)),
    );
  }

  if (scopes.has(requiredScope(collection, "edit"))) {
    server.registerTool(
      names.create,
      {
        description: `Create a new unpublished Markdown ${label}.`,
        inputSchema: createSchema.extend({}),
      },
      async (input: Record<string, unknown>) =>
        text(
          await createCollectionDraft(
            service,
            collection,
            input as Record<string, unknown> & { body: string },
          ),
        ),
    );
    const editSchema = patchSchema.extend({
      id: uuidSchema,
      branch: branchSchema.nullable(),
      expectedHeadSha: shaSchema,
    });
    server.registerTool(
      names.edit,
      {
        description: `Save changes as a draft against the exact revision returned by ${names.read}. Omitted fields are preserved.`,
        inputSchema: editSchema,
      },
      async (args: Record<string, unknown>) => {
        const { id, branch, expectedHeadSha, body, ...patch } = args as {
          id: string;
          branch: string | null;
          expectedHeadSha: string;
          body?: string;
          [key: string]: unknown;
        };
        return text(
          await editCollectionDraft(service, {
            id,
            branch,
            expectedHeadSha,
            body,
            patch,
          }),
        );
      },
    );
  }

  if (scopes.has(requiredScope(collection, "publish"))) {
    server.registerTool(
      names.publish,
      {
        description: `Publish this exact ${label} draft revision to the public website.`,
        annotations: { destructiveHint: true },
        inputSchema: publishSelectionSchema,
      },
      async (selection) =>
        text(await publishCollectionDraft(service, selection, afterPublish)),
    );
  }
}

export function postsHandler(
  service: CollectionService,
  scopes: Set<string>,
  afterPublish: AfterPublishFn,
  research?: ResearchMcpBinding,
) {
  return createMcpHandler(() => {
    const server = new McpServer({ name: "ncrmro-posts", version: "1.0.0" });

    registerCollectionTools(server, scopes, {
      collection: "posts",
      label: "post",
      service,
      afterPublish,
      names: {
        list: "list_posts",
        read: "read_post",
        create: "create_draft",
        edit: "edit_draft",
        publish: "publish_post",
      },
      createSchema: postCreateSchema,
      patchSchema: postPatchFieldsSchema,
    });

    if (research) {
      registerCollectionTools(server, scopes, {
        collection: "research",
        label: "research paper",
        service: research.service,
        afterPublish: research.afterPublish,
        names: {
          list: "list_research",
          read: "read_research",
          create: "create_research_draft",
          edit: "edit_research_draft",
          publish: "publish_research",
        },
        createSchema: researchCreateSchema,
        patchSchema: researchPatchFieldsSchema,
      });
    }

    return server;
  });
}
