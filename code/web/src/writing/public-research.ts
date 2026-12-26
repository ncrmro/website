import { getCollection, type CollectionEntry } from "astro:content";
import { env } from "quiescent:runtime";
import type { RouteCache } from "@quiescent/astro";
import type {
  ResearchAiAssistance,
  ResearchAmendment,
  ResearchAuthor,
  ResearchStatus,
} from "../lib/research";
import { latestAmendmentDate } from "../lib/research";
import { sanitizeHttpsUrl, sanitizePdfUrl } from "../mcp/publish-core";
import { collectionApp } from "./pages";

export interface PublicResearchPaper {
  slug: string;
  source: "static" | "quiescent";
  entry?: CollectionEntry<"research">;
  documentId?: string;
  headSha?: string;
  markdownBody?: string;
  data: {
    title: string;
    description: string;
    abstract: string;
    rq_id: string;
    status: ResearchStatus;
    publish_date: Date;
    updated_date?: Date;
    published: boolean;
    tags: string[];
    pdf?: string;
    repo_url?: string;
    supersedes?: string;
    amendments: ResearchAmendment[];
    authors: ResearchAuthor[];
    ai_assistance: ResearchAiAssistance[];
  };
}

let lastKnownMergedPapers: PublicResearchPaper[] | null = null;

function asResearchStatus(value: unknown): ResearchStatus {
  if (value === "preprint" || value === "concluded") return value;
  return "working-paper";
}

function asAuthors(value: unknown): ResearchAuthor[] {
  if (!Array.isArray(value)) return [];
  const result: ResearchAuthor[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    if (typeof raw.name !== "string" || typeof raw.role !== "string") continue;
    result.push({
      name: raw.name,
      role: raw.role,
      ...(typeof raw.affiliation === "string" && raw.affiliation
        ? { affiliation: raw.affiliation }
        : {}),
      credit: Array.isArray(raw.credit)
        ? raw.credit.filter((c): c is string => typeof c === "string")
        : [],
    });
  }
  return result;
}

function asAiAssistance(value: unknown): ResearchAiAssistance[] {
  if (!Array.isArray(value)) return [];
  const result: ResearchAiAssistance[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    if (
      typeof raw.agent !== "string" ||
      typeof raw.model !== "string" ||
      typeof raw.role !== "string"
    ) {
      continue;
    }
    result.push({
      agent: raw.agent,
      model: raw.model,
      role: raw.role,
      ...(typeof raw.notes === "string" && raw.notes ? { notes: raw.notes } : {}),
    });
  }
  return result;
}

function asOptionalDate(value: unknown): Date | undefined {
  if (typeof value !== "string" && !(value instanceof Date)) return undefined;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.valueOf()) ? undefined : parsed;
}

function asAmendments(value: unknown): ResearchAmendment[] {
  if (!Array.isArray(value)) return [];
  const result: ResearchAmendment[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    const date = asOptionalDate(raw.date);
    if (!date || typeof raw.summary !== "string" || !raw.summary.trim()) continue;
    result.push({
      date,
      summary: raw.summary,
      ...(typeof raw.version === "string" && raw.version ? { version: raw.version } : {}),
      ...(typeof raw.supersedes === "string" && raw.supersedes
        ? { supersedes: raw.supersedes }
        : {}),
    });
  }
  return result;
}

function effectivePaperDate(paper: PublicResearchPaper): number {
  return (paper.data.updated_date ?? paper.data.publish_date).valueOf();
}

/**
 * Merge static Astro content papers with published quiescent `research` documents.
 * Dynamically published papers override static entries with the same slug so
 * Actions/MCP updates take effect immediately without a full site rebuild.
 */
export async function writingResearchPapers(
  origin: string,
  cache?: RouteCache,
): Promise<PublicResearchPaper[]> {
  const bySlug = new Map<string, PublicResearchPaper>();

  for (const entry of await getCollection("research")) {
    if (entry.data.published === false) continue;
    const amendments = entry.data.amendments ?? [];
    const updatedDate = latestAmendmentDate(
      entry.data.publish_date,
      entry.data.updated_date,
      amendments,
    );
    bySlug.set(entry.id, {
      slug: entry.id,
      source: "static",
      entry,
      data: {
        title: entry.data.title,
        description: entry.data.description,
        abstract: entry.data.abstract,
        rq_id: entry.data.rq_id,
        status: entry.data.status,
        publish_date: entry.data.publish_date,
        updated_date: updatedDate,
        published: true,
        tags: entry.data.tags ?? [],
        pdf: sanitizePdfUrl(entry.data.pdf),
        repo_url: sanitizeHttpsUrl(entry.data.repo_url),
        supersedes: entry.data.supersedes,
        amendments,
        authors: entry.data.authors,
        ai_assistance: entry.data.ai_assistance ?? [],
      },
    });
  }

  if (env.SERVICE_TOKEN) {
    try {
      const { service, pages } = collectionApp(origin, "research", cache);
      const result = await service.listPublishedWithStatus();
      if (cache) pages.set(cache, undefined, result.cache);
      for (const item of result.documents) {
        const { document, headSha } = item;
        const fm = document.frontmatter as Record<string, unknown>;
        if (fm.published === false) {
          const hiddenSlug = String(fm.slug ?? "");
          if (hiddenSlug) bySlug.delete(hiddenSlug);
          continue;
        }
        const slug = String(fm.slug ?? document.id);
        const rawPublishDate = new Date(
          String(fm.publish_date ?? document.publishedAt ?? document.createdAt),
        );
        const publishDate = Number.isNaN(rawPublishDate.valueOf())
          ? new Date(document.createdAt)
          : rawPublishDate;
        const amendments = asAmendments(fm.amendments);
        const updatedDate = latestAmendmentDate(
          publishDate,
          asOptionalDate(fm.updated_date),
          amendments,
        );
        bySlug.set(slug, {
          slug,
          source: "quiescent",
          documentId: document.id,
          headSha,
          markdownBody: document.body,
          data: {
            title: String(fm.title ?? ""),
            description: String(fm.description ?? ""),
            abstract: String(fm.abstract ?? ""),
            rq_id: String(fm.rq_id ?? ""),
            status: asResearchStatus(fm.status),
            publish_date: publishDate,
            updated_date: updatedDate,
            published: true,
            tags: Array.isArray(fm.tags) ? fm.tags.map(String) : [],
            pdf: sanitizePdfUrl(fm.pdf),
            repo_url: sanitizeHttpsUrl(fm.repo_url),
            supersedes:
              typeof fm.supersedes === "string" && fm.supersedes
                ? fm.supersedes
                : undefined,
            amendments,
            authors: asAuthors(fm.authors),
            ai_assistance: asAiAssistance(fm.ai_assistance),
          },
        });
      }
      const merged = [...bySlug.values()].sort((a, b) => {
        const dateDiff = effectivePaperDate(b) - effectivePaperDate(a);
        return dateDiff !== 0 ? dateDiff : a.slug.localeCompare(b.slug);
      });
      lastKnownMergedPapers = merged;
      return merged;
    } catch (error) {
      console.error("Failed to load quiescent research papers:", error);
      // Preserve last known merged view so a storage outage never resurrects
      // static papers that were deliberately hidden (`published: false`) remotely.
      if (lastKnownMergedPapers) {
        return lastKnownMergedPapers;
      }
    }
  }

  return [...bySlug.values()].sort((a, b) => {
    const dateDiff = effectivePaperDate(b) - effectivePaperDate(a);
    return dateDiff !== 0 ? dateDiff : a.slug.localeCompare(b.slug);
  });
}
