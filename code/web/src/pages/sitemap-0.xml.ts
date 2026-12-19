import { publicSlug } from "../writing/policy";
import type { APIRoute } from "astro";
import { writingPosts } from "../writing/public-posts";
import { writingResearchPapers } from "../writing/public-research";
export const GET: APIRoute = async (context) => {
 const posts = await writingPosts(context.url.origin, context.cache);
 const papers = await writingResearchPapers(context.url.origin, context.cache);
 const paths = ["/", "/about/", "/resume/", "/posts/", "/posts/food/", "/posts/tech/", "/posts/travel/", "/research/", ...papers.map(paper => `/research/${encodeURIComponent(paper.slug)}/`), "/trips/", "/projects/", "/projects/catalyst/", "/projects/keystone/", "/projects/latinum/", "/projects/meze/", ...posts.map(post => `/posts/${encodeURIComponent(publicSlug(post))}/`)];
 return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + [...new Set(paths)].map(path => `<url><loc>https://ncrmro.com${path}</loc></url>`).join("") + '</urlset>', {headers: {"Content-Type": "application/xml; charset=utf-8"}});
};
