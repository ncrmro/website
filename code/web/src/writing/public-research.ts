import { getCollection, getEntry, type CollectionEntry } from "astro:content";
import { env } from "quiescent:runtime";
import type { RouteCache } from "@quiescent/astro";
import configuration from "../../quiescent.config.json" with { type: "json" };
import type {
  ResearchAiAssistance,
  ResearchAmendment,
  ResearchAuthor,
  ResearchStatus,
} from "../lib/research";
import { researchBundleInventory } from "../lib/research-bundles";
import { latestAmendmentDate } from "../lib/research";
import {
  fetchGitFileAtRef,
  fetchGitFileCommits,
  isAllowedRevisionSha,
  isPubliclyDisclosableResearch,
  mergeHistoryWithAmendments,
  parseHistoricalMarkdownDocument,
  type GitFileCommit,
  type MergedRevisionEntry,
  type ResearchHistoryMode,
} from "../lib/research-history";
import { sanitizeHttpsUrl, sanitizePdfUrl } from "../mcp/publish-core";
import { collectionApp } from "./pages";

export interface PublicResearchPaper {
  slug: string;
  source: "static" | "quiescent";
  entry?: CollectionEntry<"research">;
  documentId?: string;
  directory?: string;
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
    lab_url?: string;
    ro_bundle?: string;
    repo_url?: string;
    supersedes?: string;
    history_mode: ResearchHistoryMode;
    source_revision?: string;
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

function asHistoryMode(value: unknown): ResearchHistoryMode {
  if (value === "frontmatter-only" || value === "off") return value;
  return "git+frontmatter";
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
      ...(typeof raw.commit_sha === "string" && /^[a-f0-9]{40}$/i.test(raw.commit_sha)
        ? { commit_sha: raw.commit_sha.toLowerCase() }
        : {}),
      ...(typeof raw.source_ref === "string" && raw.source_ref
        ? { source_ref: raw.source_ref }
        : {}),
    });
  }
  return result;
}

function effectivePaperDate(paper: PublicResearchPaper): number {
  return (paper.data.updated_date ?? paper.data.publish_date).valueOf();
}

function staticResearchPaper(entry: CollectionEntry<"research">): PublicResearchPaper {
  const amendments = entry.data.amendments ?? [];
  const updatedDate = latestAmendmentDate(
    entry.data.publish_date,
    entry.data.updated_date,
    amendments,
  );
  return {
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
      published: entry.data.published,
      tags: entry.data.tags ?? [],
      pdf: sanitizePdfUrl(entry.data.pdf),
      lab_url: sanitizePdfUrl(entry.data.lab_url),
      ro_bundle:
        typeof entry.data.ro_bundle === "string" && /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(entry.data.ro_bundle)
          ? entry.data.ro_bundle
          : undefined,
      repo_url: sanitizeHttpsUrl(entry.data.repo_url),
      supersedes: entry.data.supersedes,
      history_mode: asHistoryMode(entry.data.history_mode),
      source_revision: entry.data.source_revision,
      amendments,
      authors: entry.data.authors,
      ai_assistance: entry.data.ai_assistance ?? [],
    },
  };
}

function isStaticResearchDraft(entry: CollectionEntry<"research">): boolean {
  return !entry.data.published &&
    isPubliclyDisclosableResearch({ ...entry.data, published: true });
}

export async function staticResearchDraft(slug: string): Promise<PublicResearchPaper | undefined> {
  const entry = await getEntry("research", slug);
  if (entry && isStaticResearchDraft(entry)) return staticResearchPaper(entry);
}

export async function hasStaticResearchDraftBundle(slug: string): Promise<boolean> {
  const drafts = await getCollection("research", isStaticResearchDraft);
  return drafts.some((entry) => entry.data.ro_bundle?.toLowerCase() === slug);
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
    if (entry.data.published === true && isPubliclyDisclosableResearch(entry.data)) {
      bySlug.set(entry.id, staticResearchPaper(entry));
    }
  }

  if (env.SERVICE_TOKEN) {
    try {
      const { service, pages } = collectionApp(origin, "research", cache);
      const result = await service.listPublishedWithStatus();
      if (cache) pages.set(cache, undefined, result.cache);
      for (const item of result.documents) {
        const { document, headSha } = item;
        const fm = document.frontmatter as Record<string, unknown>;
        if (!isPubliclyDisclosableResearch(fm)) {
          const hiddenSlug = String(fm.slug ?? "");
          if (hiddenSlug) bySlug.delete(hiddenSlug);
          continue;
        }
        const slug = String(fm.slug ?? document.id);
        const itemDirectory =
          (item as { directory?: unknown }).directory ??
          (document as { directory?: unknown }).directory;
        const resolvedDirectory =
          typeof itemDirectory === "string" && itemDirectory.trim()
            ? itemDirectory.replace(/\/+$/, "")
            : `${configuration.collections.research.directory.replace(/\/+$/, "")}/${encodeURIComponent(slug)}`;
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
          directory: resolvedDirectory,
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
            lab_url: sanitizePdfUrl(fm.lab_url),
            ro_bundle:
              typeof fm.ro_bundle === "string" && researchBundleInventory(fm.ro_bundle)
                ? fm.ro_bundle
                : undefined,
            repo_url: sanitizeHttpsUrl(fm.repo_url),
            supersedes:
              typeof fm.supersedes === "string" && fm.supersedes
                ? fm.supersedes
                : undefined,
            history_mode: asHistoryMode(fm.history_mode),
            source_revision:
              typeof fm.source_revision === "string" && fm.source_revision
                ? fm.source_revision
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

export const RESEARCH_HISTORY_LIMIT = 30;

interface CachedHistoryEntry {
  commits: GitFileCommit[];
  expiresAt: number;
}

const gitHistoryCache = new Map<string, CachedHistoryEntry>();

function readHistoryToken(): string | undefined {
  const runtimeEnv = env as unknown as { GITHUB_READ_TOKEN?: string; SERVICE_TOKEN?: string };
  return runtimeEnv.GITHUB_READ_TOKEN || runtimeEnv.SERVICE_TOKEN;
}

export function resolveResearchGitPath(
  paper: Pick<PublicResearchPaper, "slug" | "source" | "directory">,
): string {
  const safeSlug = encodeURIComponent(paper.slug);
  if (paper.source === "quiescent") {
    const baseDir =
      paper.directory?.replace(/\/+$/, "") ||
      `${configuration.collections.research.directory.replace(/\/+$/, "")}/${safeSlug}`;
    return `${baseDir}/index.md`;
  }
  return `code/web/src/content/research/${safeSlug}.md`;
}

export async function loadResearchGitHistory(
  paper: PublicResearchPaper,
  limit = RESEARCH_HISTORY_LIMIT,
): Promise<{
  commits: GitFileCommit[];
  revisions: MergedRevisionEntry[];
  repoPath: string;
}> {
  const repoPath = resolveResearchGitPath(paper);
  const mode = paper.data.history_mode ?? "git+frontmatter";
  let commits: GitFileCommit[] = [];

  if (mode === "git+frontmatter") {
    const cacheKey = `${repoPath}@${paper.headSha ?? "static"}:${limit}`;
    const cached = gitHistoryCache.get(cacheKey);
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      commits = cached.commits;
    } else {
      try {
        commits = await fetchGitFileCommits({
          owner: configuration.repository.owner,
          repo: configuration.repository.name,
          path: repoPath,
          branch: configuration.repository.publishedBranch ?? "main",
          token: readHistoryToken(),
          limit,
        });
        gitHistoryCache.set(cacheKey, {
          commits,
          expiresAt: now + (commits.length > 0 ? 5 * 60 * 1000 : 30 * 1000),
        });
      } catch (error) {
        console.error("Failed to fetch research git history:", error);
        gitHistoryCache.set(cacheKey, { commits: [], expiresAt: now + 30 * 1000 });
      }
    }
  }

  return {
    commits,
    revisions: mergeHistoryWithAmendments(commits, paper.data.amendments, mode),
    repoPath,
  };
}

export async function loadResearchRevisionBody(
  paper: PublicResearchPaper,
  sha: string,
  allowedCommits: ReadonlyArray<GitFileCommit>,
): Promise<{
  commit: GitFileCommit;
  raw: string;
  body: string;
  frontmatter: Record<string, unknown>;
} | null> {
  if (!isAllowedRevisionSha(sha, allowedCommits)) return null;
  const target = sha.trim().toLowerCase();
  const commit = allowedCommits.find((c) => c.sha.toLowerCase() === target);
  if (!commit) return null;
  const repoPath = resolveResearchGitPath(paper);
  const raw = await fetchGitFileAtRef({
    owner: configuration.repository.owner,
    repo: configuration.repository.name,
    path: repoPath,
    ref: commit.sha,
    token: readHistoryToken(),
  });
  if (!raw) return null;
  const parsed = parseHistoricalMarkdownDocument(raw);
  if (!parsed) return null;
  const { frontmatter, body } = parsed;
  // Enforce strict public-visibility and document-identity predicate on every historical snapshot.
  // Only the explicitly enumerated legacy static papers committed before `data_boundary` existed
  // may omit `data_boundary` (`undefined`) in historical commits; all others fail closed.
  if (
    !isPubliclyDisclosableResearch(
      frontmatter,
      paper.source === "static" ? { legacyStaticSlug: paper.slug } : {},
    )
  ) {
    return null;
  }
  if (
    paper.documentId &&
    typeof frontmatter.id === "string" &&
    frontmatter.id !== paper.documentId
  ) {
    return null;
  }
  return { commit, raw, body, frontmatter };
}
