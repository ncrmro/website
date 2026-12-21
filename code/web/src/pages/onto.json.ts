import type { APIRoute } from "astro";
import { buildOntoManifest } from "../lib/quiescent-md";
import { collectionApp } from "../writing/pages";

export const GET: APIRoute = async (context) => {
  const origin = context.url.origin;
  const load = async (col: "posts" | "research") => {
    const { service } = collectionApp(origin, col, context.cache);
    const res = await service.listPublishedWithStatus();
    return {
      id: col,
      html_template: `${origin}/${col}/{slug}/`,
      markdown_template: `${origin}/${col}/{slug}.md`,
      items: res.documents.map(({ document: d }) => ({
        slug: d.frontmatter.slug,
        title: d.frontmatter.title,
        description: d.frontmatter.description || undefined,
        published: new Date(d.frontmatter.publish_date ?? d.publishedAt ?? d.createdAt).toISOString(),
        tags: d.frontmatter.tags ?? [],
        url: `${origin}/${col}/${d.frontmatter.slug}/`,
        markdown_url: `${origin}/${col}/${d.frontmatter.slug}.md`,
      })),
    };
  };
  const collections = await Promise.all([load("posts"), load("research")]);
  context.cache.set({ maxAge: 300, tags: ["posts", "research"] });
  return Response.json(
    buildOntoManifest({ name: "ncrmro.com", url: origin, description: "Personal site, posts, and research by Nicholas Romero" }, collections),
    { headers: { "Content-Type": "application/json; charset=utf-8", Vary: "Accept" } },
  );
};
