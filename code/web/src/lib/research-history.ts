import { documentCodec } from "@quiescent/server";
import { sanitizeHttpsUrl } from "../mcp/publish-core.ts";
import type { ResearchAmendment } from "./research.ts";

export type ResearchHistoryMode = "git+frontmatter" | "frontmatter-only" | "off";

export interface GitFileCommit {
  sha: string;
  date: string;
  author: string;
  message: string;
  htmlUrl?: string;
}

export interface MergedRevisionEntry {
  key: string;
  date: string;
  version?: string;
  summary: string;
  sha?: string;
  shortSha?: string;
  author?: string;
  commitMessage?: string;
  htmlUrl?: string;
  sourceRef?: string;
  source: "git+frontmatter" | "git" | "frontmatter";
}

export interface SectionDiffEntry {
  key: string;
  heading: string;
  status: "added" | "removed" | "modified";
  addedLines: number;
  removedLines: number;
  preview: Array<{ op: "+" | "-" | " "; text: string }>;
}

export interface MarkdownSectionDiff {
  fromSha: string;
  toSha: string;
  changedSections: number;
  totalAddedLines: number;
  totalRemovedLines: number;
  sections: SectionDiffEntry[];
}

export interface ParsedSection {
  key: string;
  heading: string;
  headingPath: string[];
  occurrence: number;
  text: string;
}

const SHA40_RE = /^[a-f0-9]{40}$/i;
const PUBLIC_BOUNDARIES = new Set(["sanitized-external-ok", "upstream-ok"]);

/**
 * Explicitly enumerated legacy static papers committed before `data_boundary`
 * existed in frontmatter. Historical Git commits of ONLY these slugs may lack
 * an explicit `data_boundary` key (`undefined`); `null`, empty string, or any
 * restricted value is still rejected fail-closed.
 */
export const LEGACY_STATIC_RESEARCH_SLUGS = new Set([
  "budget-aware-agent-orchestration",
  "data-grounded-elicitation-studios",
  "offline-semantic-photo-indexes",
  "open-auth-standards-self-hosted-fleet",
  "openfoam-cfd-enclosure-fans",
  "spatiotemporal-activity-biometric-profiles",
]);

const historicalDocumentCodec = documentCodec({
  type: "object",
  additionalProperties: true,
});

export function isValidCommitSha(value: unknown): value is string {
  return typeof value === "string" && SHA40_RE.test(value.trim());
}

export function isAllowedRevisionSha(
  sha: unknown,
  commits: ReadonlyArray<Pick<GitFileCommit, "sha">>,
): sha is string {
  if (!isValidCommitSha(sha)) return false;
  const target = sha.trim().toLowerCase();
  return commits.some((c) => c.sha.toLowerCase() === target);
}

/**
 * Fail-closed public-visibility predicate for research frontmatter across HTML,
 * Markdown, history, and diff endpoints. Requires `published !== false` AND an
 * explicit public `data_boundary` (`sanitized-external-ok` | `upstream-ok`).
 * Absent, `null`, or empty boundaries are rejected by default; an explicit
 * pre-boundary exception applies ONLY when `legacyStaticSlug` matches the
 * enumerated legacy static paper allowlist and `data_boundary` is `undefined`.
 */
export function isPubliclyDisclosableResearch(
  frontmatter: Record<string, unknown>,
  options: { legacyStaticSlug?: string } = {},
): boolean {
  if (frontmatter.published === false) return false;
  const rawBoundary = frontmatter.data_boundary;
  if (rawBoundary === undefined) {
    return (
      typeof options.legacyStaticSlug === "string" &&
      LEGACY_STATIC_RESEARCH_SLUGS.has(options.legacyStaticSlug)
    );
  }
  return typeof rawBoundary === "string" && PUBLIC_BOUNDARIES.has(rawBoundary.trim());
}

function decodeBase64Utf8(b64: string): string {
  const cleaned = b64.replace(/\s+/g, "");
  const bin = atob(cleaned);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

export async function fetchGitFileCommits(options: {
  owner: string;
  repo: string;
  path: string;
  branch?: string;
  token?: string;
  limit?: number;
  fetchImpl?: typeof fetch;
}): Promise<GitFileCommit[]> {
  const fetchFn = options.fetchImpl ?? fetch;
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 30) || 30, 1), 50);
  const params = new URLSearchParams({
    path: options.path,
    per_page: String(limit),
  });
  if (options.branch) params.set("sha", options.branch);

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ncrmro-website-research-history",
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  const url = `https://api.github.com/repos/${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}/commits?${params.toString()}`;
  const res = await fetchFn(url, { headers });
  if (!res.ok) return [];
  const data = (await res.json()) as Array<{
    sha?: string;
    html_url?: string;
    commit?: {
      message?: string;
      author?: { name?: string; date?: string };
      committer?: { name?: string; date?: string };
    };
    author?: { login?: string } | null;
  }>;
  if (!Array.isArray(data)) return [];
  const out: GitFileCommit[] = [];
  for (const item of data) {
    if (!isValidCommitSha(item.sha)) continue;
    const rawMsg = typeof item.commit?.message === "string" ? item.commit.message : "";
    const firstLine = rawMsg.split(/\r?\n/, 1)[0]?.trim() ?? "";
    const htmlUrl = sanitizeHttpsUrl(item.html_url);
    out.push({
      sha: item.sha.toLowerCase(),
      date: item.commit?.author?.date ?? item.commit?.committer?.date ?? "",
      author:
        item.commit?.author?.name ??
        item.author?.login ??
        item.commit?.committer?.name ??
        "Unknown",
      message: firstLine,
      ...(htmlUrl ? { htmlUrl } : {}),
    });
  }
  return out;
}

export async function fetchGitFileAtRef(options: {
  owner: string;
  repo: string;
  path: string;
  ref: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<string | null> {
  if (!isValidCommitSha(options.ref)) return null;
  const fetchFn = options.fetchImpl ?? fetch;
  const encodedPath = options.path.split("/").map(encodeURIComponent).join("/");
  const url = `https://api.github.com/repos/${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(options.ref)}`;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ncrmro-website-research-history",
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetchFn(url, { headers });
  if (!res.ok) return null;
  const entry = (await res.json()) as { type?: string; content?: string; encoding?: string };
  if (entry.type !== "file" || typeof entry.content !== "string") return null;
  return entry.encoding === "base64" || !entry.encoding
    ? decodeBase64Utf8(entry.content)
    : entry.content;
}

export function splitFrontmatterAndBody(rawMarkdown: string): {
  frontmatterRaw: string;
  body: string;
} {
  const normalized = rawMarkdown.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { frontmatterRaw: "", body: normalized };
  }
  const endIdx = normalized.indexOf("\n---\n", 4);
  if (endIdx === -1) {
    return { frontmatterRaw: "", body: normalized };
  }
  return {
    frontmatterRaw: normalized.slice(4, endIdx),
    body: normalized.slice(endIdx + 5).trimStart(),
  };
}

/**
 * Strict YAML frontmatter + Markdown body parser for historical Git snapshots,
 * backed by `@quiescent/server`'s `documentCodec` (`uniqueKeys: true`, `merge: false`).
 * Fails closed (returns `null`) on missing frontmatter, malformed YAML, duplicate keys,
 * or non-mapping frontmatter.
 */
export function parseHistoricalMarkdownDocument(rawMarkdown: string): {
  frontmatter: Record<string, unknown>;
  body: string;
} | null {
  try {
    const parsed = historicalDocumentCodec.parse(rawMarkdown);
    return {
      frontmatter: parsed.frontmatter as Record<string, unknown>,
      body: parsed.body.trimStart(),
    };
  } catch {
    return null;
  }
}

export function parseMarkdownSections(markdown: string): ParsedSection[] {
  const { body } = splitFrontmatterAndBody(markdown);
  const lines = body.split("\n");
  const rawSections: Array<{ heading: string; headingPath: string[]; isPreamble: boolean; lines: string[] }> = [];
  let current = { heading: "Preamble", headingPath: ["__preamble__"], isPreamble: true, lines: [] as string[] };
  const stack: Array<{ level: number; text: string }> = [];
  let inFence = false;
  let fenceChar = "";

  for (const line of lines) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      current.lines.push(line);
      continue;
    }

    if (!inFence) {
      const headingMatch = /^(#{1,3})\s+(.+?)\s*$/.exec(line);
      if (headingMatch) {
        if (current.lines.some((l) => l.trim().length > 0)) {
          rawSections.push(current);
        }
        const level = headingMatch[1].length;
        const text = headingMatch[2].trim();
        while (stack.length && stack[stack.length - 1].level >= level) {
          stack.pop();
        }
        stack.push({ level, text });
        current = {
          heading: text,
          headingPath: stack.map((s) => s.text),
          isPreamble: false,
          lines: [],
        };
        continue;
      }
    }
    current.lines.push(line);
  }
  if (current.lines.some((l) => l.trim().length > 0) || rawSections.length === 0) {
    rawSections.push(current);
  }

  const seenCounts = new Map<string, number>();
  return rawSections.map((s) => {
    const pathKey = s.headingPath.join(" > ");
    const occ = (seenCounts.get(pathKey) ?? 0) + 1;
    seenCounts.set(pathKey, occ);
    const label = s.isPreamble
      ? "Preamble"
      : s.headingPath.length > 1
        ? s.headingPath.join(" / ")
        : s.heading;
    return {
      key: `${pathKey}#${occ}`,
      heading: occ > 1 ? `${label} (#${occ})` : label,
      headingPath: s.headingPath,
      occurrence: occ,
      text: s.lines.join("\n").trim(),
    };
  });
}

function diffLinesCompact(
  beforeText: string,
  afterText: string,
  maxPreviewLines = 18,
): { added: number; removed: number; preview: Array<{ op: "+" | "-" | " "; text: string }> } {
  const a = beforeText ? beforeText.split("\n") : [];
  const b = afterText ? afterText.split("\n") : [];

  // Trim identical prefix and suffix first to shrink LCS window and preserve order.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length === 0 && midB.length === 0) {
    return { added: 0, removed: 0, preview: [] };
  }

  // Order-preserving fallback for huge sections (>90k DP cells) so multiplicity and ordering are never dropped.
  if (midA.length * midB.length > 90_000) {
    const preview: Array<{ op: "+" | "-" | " "; text: string }> = [];
    for (const line of midA) {
      if (preview.length < Math.floor(maxPreviewLines / 2)) preview.push({ op: "-", text: line });
    }
    for (const line of midB) {
      if (preview.length < maxPreviewLines) preview.push({ op: "+", text: line });
    }
    return { added: midB.length, removed: midA.length, preview };
  }

  const m = midA.length;
  const n = midB.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = midA[i] === midB[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const changed: Array<{ op: "+" | "-"; text: string }> = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  while (i < m && j < n) {
    if (midA[i] === midB[j]) {
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      changed.push({ op: "-", text: midA[i++] });
      removed++;
    } else {
      changed.push({ op: "+", text: midB[j++] });
      added++;
    }
  }
  while (i < m) {
    changed.push({ op: "-", text: midA[i++] });
    removed++;
  }
  while (j < n) {
    changed.push({ op: "+", text: midB[j++] });
    added++;
  }

  return {
    added,
    removed,
    preview: changed.slice(0, maxPreviewLines),
  };
}

export function diffMarkdownSections(
  fromMarkdown: string,
  toMarkdown: string,
  fromSha: string,
  toSha: string,
): MarkdownSectionDiff {
  const fromSections = parseMarkdownSections(fromMarkdown);
  const toSections = parseMarkdownSections(toMarkdown);

  const fromMap = new Map(fromSections.map((s) => [s.key, s]));
  const toMap = new Map(toSections.map((s) => [s.key, s]));
  const orderedKeys: string[] = [];
  for (const s of toSections) {
    if (!orderedKeys.includes(s.key)) orderedKeys.push(s.key);
  }
  for (const s of fromSections) {
    if (!orderedKeys.includes(s.key)) orderedKeys.push(s.key);
  }

  const diffs: SectionDiffEntry[] = [];
  let totalAddedLines = 0;
  let totalRemovedLines = 0;

  for (const key of orderedKeys) {
    const before = fromMap.get(key);
    const after = toMap.get(key);
    if (!before && after) {
      const res = diffLinesCompact("", after.text);
      totalAddedLines += res.added;
      diffs.push({
        key,
        heading: after.heading,
        status: "added",
        addedLines: res.added,
        removedLines: 0,
        preview: res.preview,
      });
    } else if (before && !after) {
      const res = diffLinesCompact(before.text, "");
      totalRemovedLines += res.removed;
      diffs.push({
        key,
        heading: before.heading,
        status: "removed",
        addedLines: 0,
        removedLines: res.removed,
        preview: res.preview,
      });
    } else if (before && after && before.text !== after.text) {
      const res = diffLinesCompact(before.text, after.text);
      if (res.added === 0 && res.removed === 0) continue;
      totalAddedLines += res.added;
      totalRemovedLines += res.removed;
      diffs.push({
        key,
        heading: after.heading,
        status: "modified",
        addedLines: res.added,
        removedLines: res.removed,
        preview: res.preview,
      });
    }
  }

  return {
    fromSha,
    toSha,
    changedSections: diffs.length,
    totalAddedLines,
    totalRemovedLines,
    sections: diffs,
  };
}

function isoDateDay(value: string | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.valueOf()) ? String(value).slice(0, 10) : d.toISOString().slice(0, 10);
}

export function mergeHistoryWithAmendments(
  gitCommits: ReadonlyArray<GitFileCommit>,
  amendments: ReadonlyArray<ResearchAmendment>,
  mode: ResearchHistoryMode = "git+frontmatter",
): MergedRevisionEntry[] {
  if (mode === "off") return [];

  const remainingAmendments = amendments.map((a, idx) => ({
    idx,
    amendment: a,
    day: isoDateDay(a.date),
    sha: a.commit_sha?.toLowerCase(),
    sourceRef: a.source_ref?.trim(),
    used: false,
  }));

  const entries: MergedRevisionEntry[] = [];

  if (mode === "git+frontmatter") {
    for (const commit of gitCommits) {
      const commitSha = commit.sha.toLowerCase();
      const commitDay = isoDateDay(commit.date);
      const matched =
        remainingAmendments.find((a) => !a.used && a.sha === commitSha) ??
        remainingAmendments.find((a) => !a.used && a.sourceRef && commit.message.includes(a.sourceRef)) ??
        remainingAmendments.find((a) => !a.used && !a.sha && a.day === commitDay);

      if (matched) matched.used = true;

      entries.push({
        key: `git:${commitSha}`,
        date: commit.date || matched?.amendment.date.toISOString() || "",
        version: matched?.amendment.version,
        summary: matched?.amendment.summary ?? (commit.message || "Updated research note"),
        sha: commitSha,
        shortSha: commitSha.slice(0, 7),
        author: commit.author,
        commitMessage: commit.message,
        htmlUrl: commit.htmlUrl,
        sourceRef: matched?.amendment.source_ref,
        source: matched ? "git+frontmatter" : "git",
      });
    }
  }

  for (const item of remainingAmendments) {
    if (item.used) continue;
    const a = item.amendment;
    // Never emit unverified commit_sha links for frontmatter-only entries that don't exist in gitCommits.
    entries.push({
      key: `fm:${item.idx}:${item.day}`,
      date: a.date.toISOString(),
      version: a.version,
      summary: a.summary,
      sourceRef: a.source_ref,
      source: "frontmatter",
    });
  }

  return entries.sort((a, b) => new Date(b.date).valueOf() - new Date(a.date).valueOf());
}
