import type { APIRoute } from "astro";
import { MARKDOWN_HEADERS, renderPublicMarkdown } from "../../lib/quiescent-md";
import { isPubliclyDisclosableResearch } from "../../lib/research-history";
import {
  RESEARCH_HISTORY_LIMIT,
  loadResearchGitHistory,
  loadResearchRevisionBody,
  writingResearchPapers,
} from "../../writing/public-research";
import { reader } from "../../writing/reader";

export const GET: APIRoute = async (context) => {
  const headers = new Headers();
  const slugParam = context.params.slug;
  const requestedRev = context.url.searchParams.get("rev")?.trim() ?? "";

  if (requestedRev && slugParam) {
    const papers = await writingResearchPapers(context.url.origin, context.cache);
    const paper = papers.find((entry) => entry.slug === slugParam);
    if (!paper || paper.data.history_mode !== "git+frontmatter") {
      return new Response("Not found", { status: 404 });
    }
    const { commits } = await loadResearchGitHistory(paper, RESEARCH_HISTORY_LIMIT);
    const snapshot = await loadResearchRevisionBody(paper, requestedRev, commits);
    if (!snapshot) return new Response("Revision not found", { status: 404 });
    const title =
      typeof snapshot.frontmatter.title === "string" && snapshot.frontmatter.title.trim()
        ? snapshot.frontmatter.title
        : paper.data.title;
    const description =
      typeof snapshot.frontmatter.description === "string" && snapshot.frontmatter.description.trim()
        ? snapshot.frontmatter.description
        : paper.data.description;
    const md = renderPublicMarkdown(
      {
        title,
        slug: paper.slug,
        url: `${context.url.origin}/research/${paper.slug}/?rev=${snapshot.commit.sha}`,
        markdownUrl: `${context.url.origin}/research/${paper.slug}.md?rev=${snapshot.commit.sha}`,
        published: snapshot.commit.date || paper.data.publish_date.toISOString(),
        description,
        tags: paper.data.tags,
      },
      snapshot.body,
    );
    for (const [k, v] of Object.entries(MARKDOWN_HEADERS)) headers.set(k, v);
    headers.set("X-Research-Revision", snapshot.commit.sha);
    return new Response(md, { status: 200, headers });
  }

  const data = await reader({ url: context.url, cache: context.cache, response: { headers } }, "research", slugParam);
  if (data instanceof Response) return data;
  const doc = data.post?.document;
  if (!doc || !isPubliclyDisclosableResearch(doc.frontmatter as Record<string, unknown>)) {
    return new Response("Not found", { status: 404 });
  }
  const slug = doc.frontmatter.slug;
  const published = new Date(doc.frontmatter.publish_date ?? doc.publishedAt ?? doc.createdAt).toISOString();
  const md = renderPublicMarkdown(
    {
      title: doc.frontmatter.title,
      slug,
      url: `${context.url.origin}/research/${slug}/`,
      markdownUrl: `${context.url.origin}/research/${slug}.md`,
      published,
      description: doc.frontmatter.description,
      tags: doc.frontmatter.tags ?? [],
    },
    doc.body ?? "",
  );
  for (const [k, v] of Object.entries(MARKDOWN_HEADERS)) headers.set(k, v);
  return new Response(md, { status: 200, headers });
};
