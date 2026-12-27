import { z } from "zod";
import {
  type AfterPublishFn,
  type CollectionService,
  type PublishCollection,
  PublishConflictError,
  PublishNotFoundError,
  PublishValidationError,
  allowsPublicResearchBoundary,
  branchSchema,
  listCollectionDocuments,
  postCreateSchema,
  readCollectionDocument,
  requiredScope,
  researchCreateFieldsSchema,
  resolveExistingDocumentBySlug,
  shaSchema,
  upsertCollectionDocument,
  uuidSchema,
} from "./publish-core.ts";

const postUpsertSchema = postCreateSchema.extend({
  id: uuidSchema.optional(),
  branch: branchSchema.nullable().optional(),
  expectedHeadSha: shaSchema.optional(),
  mode: z.enum(["publish", "draft"]).default("publish"),
});

const researchUpsertSchema = researchCreateFieldsSchema
  .extend({
    id: uuidSchema.optional(),
    branch: branchSchema.nullable().optional(),
    expectedHeadSha: shaSchema.optional(),
    mode: z.enum(["publish", "draft"]).default("publish"),
  })
  .refine((doc) => allowsPublicResearchBoundary(doc.data_boundary), {
    message:
      "Fail-closed N2K block: public website research documents require data_boundary sanitized-external-ok or upstream-ok",
    path: ["data_boundary"],
  });

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
    },
  });
}

function mapKnownError(error: unknown): Response | null {
  if (error instanceof PublishValidationError) {
    return jsonResponse({ error: error.message }, 400);
  }
  if (error instanceof PublishConflictError) {
    return jsonResponse({ error: error.message }, 409);
  }
  if (error instanceof PublishNotFoundError) {
    return jsonResponse({ error: error.message }, 404);
  }
  if (error && typeof error === "object") {
    const candidate = error as { name?: unknown; code?: unknown; message?: unknown };
    if (candidate.name === "DocumentError" && typeof candidate.code === "string") {
      const message =
        typeof candidate.message === "string" ? candidate.message : "Document error";
      if (candidate.code === "conflict") return jsonResponse({ error: message }, 409);
      if (candidate.code === "not_found" || candidate.code === "not-found") {
        return jsonResponse({ error: message }, 404);
      }
      if (candidate.code === "invalid") return jsonResponse({ error: message }, 400);
      if (candidate.code === "forbidden") return jsonResponse({ error: message }, 403);
    }
  }
  return null;
}

export interface PublishApiContext {
  service: CollectionService;
  afterPublish: AfterPublishFn;
  scopes: Set<string>;
  origin: string;
}

export async function handlePublishApiRequest(
  request: Request,
  collection: PublishCollection,
  ctx: PublishApiContext,
): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "GET") {
    if (!ctx.scopes.has(requiredScope(collection, "read"))) {
      return jsonResponse({ error: `Missing scope ${requiredScope(collection, "read")}` }, 403);
    }
    const id = url.searchParams.get("id");
    const slug = url.searchParams.get("slug");
    const branch = url.searchParams.get("branch") ?? undefined;

    try {
      if (id) {
        const parsedId = uuidSchema.safeParse(id);
        if (!parsedId.success) {
          return jsonResponse({ error: "Invalid id parameter" }, 400);
        }
        const doc = await readCollectionDocument(ctx.service, { id: parsedId.data, branch });
        return jsonResponse(doc);
      }

      if (slug) {
        const match = await resolveExistingDocumentBySlug(ctx.service, slug);
        if (!match) {
          return jsonResponse({ error: "Document not found" }, 404);
        }
        return jsonResponse(match);
      }

      const offset = Math.max(0, Number.parseInt(url.searchParams.get("offset") ?? "0", 10) || 0);
      const limit = Math.min(
        100,
        Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? "30", 10) || 30),
      );
      const documents = await listCollectionDocuments(ctx.service, { offset, limit });
      return jsonResponse({ collection, documents });
    } catch (error) {
      const mapped = mapKnownError(error);
      if (mapped) return mapped;
      throw error;
    }
  }

  if (request.method === "POST") {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    const schema = collection === "research" ? researchUpsertSchema : postUpsertSchema;
    const parsed = schema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: "Validation failed",
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        400,
      );
    }

    // Upsert-and-publish modifies content AND publishes it, so require BOTH :edit and :publish.
    const requiredScopes =
      parsed.data.mode === "draft"
        ? [requiredScope(collection, "edit")]
        : [requiredScope(collection, "edit"), requiredScope(collection, "publish")];
    const missing = requiredScopes.find((scope) => !ctx.scopes.has(scope));
    if (missing) {
      return jsonResponse({ error: `Missing scope ${missing}` }, 403);
    }

    try {
      const result = await upsertCollectionDocument(
        ctx.service,
        collection,
        parsed.data as Record<string, unknown> & {
          body: string;
          id?: string;
          branch?: string | null;
          expectedHeadSha?: string;
          mode?: "publish" | "draft";
        },
        ctx.afterPublish,
        ctx.origin,
      );
      return jsonResponse(result, result.action === "created" ? 201 : 200);
    } catch (error) {
      const mapped = mapKnownError(error);
      if (mapped) return mapped;
      throw error;
    }
  }

  return jsonResponse({ error: "Method not allowed" }, 405);
}
