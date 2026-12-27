import type { APIRoute } from "astro";
import {
  diffMarkdownSections,
  isAllowedRevisionSha,
} from "../../../../lib/research-history";
import {
  RESEARCH_HISTORY_LIMIT,
  loadResearchGitHistory,
  loadResearchRevisionBody,
  writingResearchPapers,
} from "../../../../writing/public-research";

export const GET: APIRoute = async ({ params, url, cache }) => {
  const slug = params.slug;
  if (!slug) {
    return new Response(JSON.stringify({ error: "Missing slug" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const papers = await writingResearchPapers(url.origin, cache);
  const paper = papers.find((entry) => entry.slug === slug);
  if (!paper) {
    return new Response(JSON.stringify({ error: "Research paper not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (paper.data.history_mode !== "git+frontmatter") {
    return new Response(
      JSON.stringify({ error: "Git diff is disabled for this research paper" }),
      {
        status: 404,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  const { commits } = await loadResearchGitHistory(paper, RESEARCH_HISTORY_LIMIT);
  const fromParam = url.searchParams.get("from")?.trim() ?? "";
  const explicitToParam = url.searchParams.get("to")?.trim() ?? "";
  const toParam = explicitToParam || commits[0]?.sha || "";

  if (!isAllowedRevisionSha(fromParam, commits) || !isAllowedRevisionSha(toParam, commits)) {
    return new Response(
      JSON.stringify({
        error: "Invalid revision SHA: both 'from' and 'to' must belong to this paper's Git history",
      }),
      {
        status: 400,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  const [fromDoc, toDoc] = await Promise.all([
    loadResearchRevisionBody(paper, fromParam, commits),
    loadResearchRevisionBody(paper, toParam, commits),
  ]);

  if (!fromDoc || !toDoc) {
    return new Response(
      JSON.stringify({ error: "Unable to load requested revisions from Git" }),
      {
        status: 404,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  const diff = diffMarkdownSections(
    fromDoc.raw,
    toDoc.raw,
    fromDoc.commit.sha,
    toDoc.commit.sha,
  );

  return new Response(
    JSON.stringify({
      slug: paper.slug,
      from: {
        sha: fromDoc.commit.sha,
        date: fromDoc.commit.date,
        message: fromDoc.commit.message,
      },
      to: {
        sha: toDoc.commit.sha,
        date: toDoc.commit.date,
        message: toDoc.commit.message,
      },
      diff,
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control":
          fromParam && explicitToParam
            ? "public, max-age=3600, immutable"
            : "public, max-age=300",
      },
    },
  );
};
