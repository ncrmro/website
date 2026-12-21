import type { APIRoute } from "astro";
import { MARKDOWN_HEADERS, renderPublicMarkdown } from "../../lib/quiescent-md";
import { reader } from "../../writing/reader";

export const GET: APIRoute = async (context) => {
  const headers = new Headers();
  const data = await reader({ url: context.url, cache: context.cache, response: { headers } }, "research", context.params.slug);
  if (data instanceof Response) return data;
  const doc = data.post?.document;
  if (!doc) return new Response("Not found", { status: 404 });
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
