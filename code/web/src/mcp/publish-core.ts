import { z } from "zod";
import type { collectionApp } from "../writing/pages";
import { initialDocument, titleSlug } from "../writing/collections.ts";

export type PublishCollection = "posts" | "research";
export type CollectionService = ReturnType<typeof collectionApp>["service"];
export type AfterPublishFn = (
  result: Awaited<ReturnType<CollectionService["publish"]>>,
) => Promise<void>;

export const uuidSchema = z.uuid();
export const shaSchema = z.string().regex(/^[a-f0-9]{40}$/);
export const branchSchema = z.string().min(1);
export const slugSchema = z
  .string()
  .regex(/^(?!new$)[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase kebab-case");
export const bodySchema = z.string().max(500_000);

export function sanitizeHttpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function sanitizePdfUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const trimmed = value.trim();
  if (trimmed.startsWith("/")) {
    if (
      trimmed.startsWith("//") ||
      trimmed.includes("..") ||
      !/^\/[a-zA-Z0-9._/-]+$/.test(trimmed)
    ) {
      return undefined;
    }
    return trimmed;
  }
  return sanitizeHttpsUrl(trimmed);
}

export const httpsUrlSchema = z
  .string()
  .refine((val) => sanitizeHttpsUrl(val) !== undefined, "Must be a valid https:// URL");

export const safePdfUrlSchema = z
  .string()
  .refine(
    (val) => sanitizePdfUrl(val) !== undefined,
    "Must be an https:// URL or safe root-relative asset path (e.g. /research/paper.pdf)",
  );

export const researchAuthorSchema = z.object({
  name: z.string().min(1),
  role: z.string().min(1),
  affiliation: z.string().optional(),
  credit: z.array(z.string()).default([]),
});

export const researchAiAssistanceSchema = z.object({
  agent: z.string().min(1),
  model: z.string().min(1),
  role: z.string().min(1),
  notes: z.string().optional(),
});

export const researchStatusSchema = z.enum([
  "working-paper",
  "preprint",
  "concluded",
]);

export const researchDataBoundarySchema = z.enum([
  "sanitized-external-ok",
  "upstream-ok",
  "self-hosted-only",
  "local-only",
]);

export const researchHistoryModeSchema = z.enum([
  "git+frontmatter",
  "frontmatter-only",
  "off",
]);

export const researchAmendmentSchema = z.object({
  date: z.string().min(1),
  version: z.string().min(1).optional(),
  summary: z.string().min(1),
  supersedes: z.string().min(1).optional(),
  commit_sha: shaSchema.optional(),
  source_ref: z.string().min(1).optional(),
});

export const postCreateSchema = z.object({
  title: z.string().min(1).max(300),
  slug: slugSchema.optional(),
  description: z.string().default(""),
  tags: z.array(z.string()).default([]),
  publish_date: z.string().nullable().optional(),
  body: bodySchema,
});

export const postPatchFieldsSchema = z.object({
  title: z.string().min(1).max(300).optional(),
  slug: slugSchema.optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  publish_date: z.string().nullable().optional(),
  body: bodySchema.optional(),
});

export const researchCreateFieldsSchema = z.object({
  title: z.string().min(1).max(300),
  slug: slugSchema.optional(),
  description: z.string().min(1),
  abstract: z.string().min(1),
  rq_id: z.string().min(1),
  status: researchStatusSchema.default("working-paper"),
  data_boundary: researchDataBoundarySchema,
  history_mode: researchHistoryModeSchema.default("git+frontmatter"),
  source_revision: z.string().nullable().optional(),
  publish_date: z.string().min(1).optional(),
  updated_date: z.string().nullable().optional(),
  published: z.boolean().default(true),
  supersedes: z.string().nullable().optional(),
  amendments: z.array(researchAmendmentSchema).default([]),
  tags: z.array(z.string()).default([]),
  pdf: safePdfUrlSchema.nullable().optional(),
  lab_url: safePdfUrlSchema.nullable().optional(),
  repo_url: httpsUrlSchema.nullable().optional(),
  authors: z.array(researchAuthorSchema).min(1),
  ai_assistance: z.array(researchAiAssistanceSchema).default([]),
  body: bodySchema,
});

export function allowsPublicResearchBoundary(dataBoundary: unknown): boolean {
  return dataBoundary === "sanitized-external-ok" || dataBoundary === "upstream-ok";
}

export class PublishValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "PublishValidationError";
  }
}

export function assertPublicResearchBoundary(
  collection: PublishCollection,
  frontmatter: Record<string, unknown>,
): void {
  if (collection !== "research") return;
  if (!allowsPublicResearchBoundary(frontmatter.data_boundary)) {
    throw new PublishValidationError(
      "Fail-closed N2K block: public website research documents (including draft branches) require data_boundary sanitized-external-ok or upstream-ok",
    );
  }
}

export const researchCreateSchema = researchCreateFieldsSchema.refine(
  (doc) => allowsPublicResearchBoundary(doc.data_boundary),
  {
    message:
      "Fail-closed N2K block: public website research documents require data_boundary sanitized-external-ok or upstream-ok",
    path: ["data_boundary"],
  },
);

export const researchPatchFieldsSchema = z
  .object({
    title: z.string().min(1).max(300).optional(),
    slug: slugSchema.optional(),
    description: z.string().min(1).optional(),
    abstract: z.string().min(1).optional(),
    rq_id: z.string().min(1).optional(),
    status: researchStatusSchema.optional(),
    data_boundary: researchDataBoundarySchema.optional(),
    history_mode: researchHistoryModeSchema.optional(),
    source_revision: z.string().nullable().optional(),
    publish_date: z.string().min(1).optional(),
    updated_date: z.string().nullable().optional(),
    published: z.boolean().optional(),
    supersedes: z.string().nullable().optional(),
    amendments: z.array(researchAmendmentSchema).optional(),
    tags: z.array(z.string()).optional(),
    pdf: safePdfUrlSchema.nullable().optional(),
    lab_url: safePdfUrlSchema.nullable().optional(),
    repo_url: httpsUrlSchema.nullable().optional(),
    authors: z.array(researchAuthorSchema).min(1).optional(),
    ai_assistance: z.array(researchAiAssistanceSchema).optional(),
    body: bodySchema.optional(),
  })
  .refine(
    (doc) => doc.data_boundary === undefined || allowsPublicResearchBoundary(doc.data_boundary),
    {
      message:
        "Fail-closed N2K block: public website research documents require data_boundary sanitized-external-ok or upstream-ok",
      path: ["data_boundary"],
    },
  );

export const publishSelectionSchema = z.object({
  id: uuidSchema,
  branch: branchSchema,
  expectedHeadSha: shaSchema,
});

export function isPublishCollection(value: string | undefined): value is PublishCollection {
  return value === "posts" || value === "research";
}

export function requiredScope(
  collection: PublishCollection,
  action: "read" | "edit" | "publish",
): string {
  return `${collection}:${action}`;
}

export function documentSummary(
  entry: Awaited<ReturnType<CollectionService["openDocument"]>>,
) {
  return {
    id: entry.document.id,
    title: entry.document.frontmatter.title,
    slug: entry.document.frontmatter.slug,
    branch: entry.branch,
    headSha: entry.headSha,
    state: entry.state,
  };
}

export class PublishConflictError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = "PublishConflictError";
  }
}

export class PublishNotFoundError extends Error {
  readonly status = 404;
  constructor(message: string) {
    super(message);
    this.name = "PublishNotFoundError";
  }
}

export async function listCollectionDocuments(
  service: CollectionService,
  params: { offset?: number; limit?: number },
) {
  const offset = params.offset ?? 0;
  const limit = params.limit ?? 30;
  return (await service.listDocuments({ offset, limit })).map(documentSummary);
}

export async function readCollectionDocument(
  service: CollectionService,
  params: { id: string; branch?: string },
) {
  return service.openDocument(params.id, params.branch);
}

export function buildCreateFrontmatter(
  collection: PublishCollection,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const base = initialDocument(collection).frontmatter as Record<string, unknown>;
  const { body: _body, ...fields } = input;
  const slug =
    typeof fields.slug === "string" && fields.slug.length > 0
      ? fields.slug
      : titleSlug(fields.title);
  return {
    ...base,
    ...fields,
    slug,
    ...(collection === "research" && !fields.publish_date
      ? { publish_date: new Date().toISOString().slice(0, 10) }
      : {}),
  };
}

export async function createCollectionDraft(
  service: CollectionService,
  collection: PublishCollection,
  input: Record<string, unknown> & { body: string },
) {
  const frontmatter = buildCreateFrontmatter(collection, input);
  assertPublicResearchBoundary(collection, frontmatter);
  const created = await service.createDocument({
    frontmatter: frontmatter as never,
    body: input.body,
  });
  return documentSummary(created);
}

export async function editCollectionDraft(
  service: CollectionService,
  input: {
    id: string;
    branch: string | null;
    expectedHeadSha: string;
    body?: string;
    patch: Record<string, unknown>;
    collection?: PublishCollection;
  },
) {
  const current = input.branch
    ? await service.readDraft(input.id, input.branch)
    : await service.getPublished(input.id);
  if (!current || current.headSha !== input.expectedHeadSha) {
    throw new PublishConflictError(
      "Document has changed. Read the current revision before saving.",
    );
  }
  const mergedFrontmatter = {
    ...current.document.frontmatter,
    ...input.patch,
  } as Record<string, unknown>;
  if (input.collection === "research" || "rq_id" in mergedFrontmatter) {
    assertPublicResearchBoundary("research", mergedFrontmatter);
  }
  const saved = await service.saveDocument({
    id: input.id,
    branch: input.branch,
    expectedHeadSha: input.expectedHeadSha,
    document: {
      body: input.body ?? current.document.body,
      frontmatter: mergedFrontmatter as never,
    },
  });
  return documentSummary(saved);
}

export async function publishCollectionDraft(
  service: CollectionService,
  selection: { id: string; branch: string; expectedHeadSha: string },
  afterPublish: AfterPublishFn,
) {
  const result = await service.publish(selection);
  const receipt = {
    id: result.document.id,
    slug: result.document.frontmatter.slug,
    publishedSha: result.publishedSha,
  };
  try {
    await afterPublish(result);
  } catch {
    return {
      ...receipt,
      warning: "Published. Public cache refresh did not finish.",
    };
  }
  return receipt;
}

function isNotFoundDocumentError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return (
    candidate.name === "DocumentError" &&
    (candidate.code === "not_found" || candidate.code === "not-found")
  );
}

export async function resolveExistingDocumentBySlug(
  service: CollectionService,
  slug: string,
): Promise<Awaited<ReturnType<CollectionService["openDocument"]>> | null> {
  return resolveExistingDocument(service, undefined, undefined, slug);
}

async function resolveExistingDocument(
  service: CollectionService,
  requestedId: string | undefined,
  requestedBranch: string | null | undefined,
  resolvedSlug: string,
): Promise<Awaited<ReturnType<CollectionService["openDocument"]>> | null> {
  if (requestedId) {
    if (requestedBranch) {
      return (await service.readDraft(requestedId, requestedBranch)) ?? null;
    }
    try {
      const opened = await service.openDocument(requestedId);
      if (opened) return opened;
    } catch (error) {
      if (!isNotFoundDocumentError(error)) throw error;
    }
    return (await service.getPublished(requestedId)) ?? null;
  }

  if (!resolvedSlug) return null;

  // Paginate across active drafts and published documents until exhaustion so draft retries never create duplicate UUIDs.
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const page = await service.listDocuments({ offset, limit: pageSize });
    const match = page.find(
      (entry) => String(entry.document.frontmatter.slug) === resolvedSlug,
    );
    if (match) return match;
    if (page.length < pageSize) break;
  }

  const published = await service.listPublishedFromGit();
  return (
    published.find(
      (entry) => String(entry.document.frontmatter.slug) === resolvedSlug,
    ) ?? null
  );
}

/**
 * Idempotent upsert + publish (or draft) used by Forgejo Actions and HTTP API callers.
 * Reuses the exact same quiescent service, revision checks, and cache invalidation as /mcp.
 */
export async function upsertCollectionDocument(
  service: CollectionService,
  collection: PublishCollection,
  input: Record<string, unknown> & {
    body: string;
    id?: string;
    branch?: string | null;
    expectedHeadSha?: string;
    mode?: "publish" | "draft";
  },
  afterPublish: AfterPublishFn,
  origin?: string,
) {
  const {
    id: requestedId,
    branch: requestedBranch,
    expectedHeadSha,
    mode = "publish",
    body,
    ...fields
  } = input;
  const explicitSlug =
    typeof fields.slug === "string" && fields.slug.length > 0
      ? fields.slug
      : undefined;
  const lookupSlug = explicitSlug ?? (requestedId ? "" : titleSlug(fields.title));

  const existing = await resolveExistingDocument(
    service,
    requestedId,
    requestedBranch,
    lookupSlug,
  );

  // Never silently create a new UUID when caller targeted an explicit id or revision precondition.
  if (!existing && requestedId) {
    throw new PublishNotFoundError(`Document ${requestedId} was not found.`);
  }
  if (!existing && expectedHeadSha) {
    throw new PublishConflictError(
      "Expected revision does not exist. Read the current document before saving.",
    );
  }

  let draft: ReturnType<typeof documentSummary>;
  let action: "created" | "updated";

  if (existing) {
    action = "updated";
    const existingFm = existing.document.frontmatter as Record<string, unknown>;
    if (
      collection === "research" &&
      typeof existingFm.rq_id === "string" &&
      existingFm.rq_id.trim() &&
      typeof fields.rq_id === "string" &&
      fields.rq_id.trim() &&
      existingFm.rq_id.trim() !== fields.rq_id.trim()
    ) {
      throw new PublishConflictError(
        `Slug conflict: existing research document belongs to ${existingFm.rq_id}, not ${fields.rq_id}.`,
      );
    }
    const targetSha = expectedHeadSha ?? existing.headSha;
    if (expectedHeadSha && existing.headSha !== expectedHeadSha) {
      throw new PublishConflictError(
        "Document has changed. Read the current revision before saving.",
      );
    }
    const preservedSlug =
      explicitSlug ?? String(existing.document.frontmatter.slug ?? titleSlug(fields.title));
    const mergedFrontmatter = {
      ...existing.document.frontmatter,
      ...fields,
      slug: preservedSlug,
    } as Record<string, unknown>;
    assertPublicResearchBoundary(collection, mergedFrontmatter);
    const saved = await service.saveDocument({
      id: existing.document.id,
      branch: requestedBranch !== undefined ? requestedBranch : existing.branch,
      expectedHeadSha: targetSha,
      document: {
        body,
        frontmatter: mergedFrontmatter as never,
      },
    });
    draft = documentSummary(saved);
  } else {
    action = "created";
    draft = await createCollectionDraft(service, collection, {
      ...fields,
      slug: lookupSlug,
      body,
    });
  }

  if (mode === "draft") {
    return {
      action,
      mode: "draft" as const,
      collection,
      ...draft,
    };
  }

  if (!draft.branch) {
    throw new Error("Draft branch missing before publish.");
  }

  const receipt = await publishCollectionDraft(
    service,
    {
      id: draft.id,
      branch: draft.branch,
      expectedHeadSha: draft.headSha,
    },
    afterPublish,
  );

  const path = `/${collection}/${encodeURIComponent(String(receipt.slug))}`;
  return {
    action,
    mode: "publish" as const,
    collection,
    ...receipt,
    url: origin ? `${origin}${path}` : path,
  };
}
