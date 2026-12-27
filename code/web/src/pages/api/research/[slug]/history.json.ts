import type { APIRoute } from "astro";
import {
  loadResearchGitHistory,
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

  const { commits, revisions, repoPath } = await loadResearchGitHistory(paper, 30);
  return new Response(
    JSON.stringify({
      slug: paper.slug,
      rq_id: paper.data.rq_id,
      history_mode: paper.data.history_mode,
      source: paper.source,
      repo_path: repoPath,
      latest_sha: commits[0]?.sha ?? null,
      revisions,
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
      },
    },
  );
};
