import type { DocumentRecord, Frontmatter, JSONSchema } from "@quiescent/server/documents";
import configuration from "../../quiescent.config.json" with { type: "json" };
export type Collection = keyof typeof configuration.collections;
export interface ExampleMetadata extends Frontmatter {
  title: string;
  slug: string;
  description: string;
  tags: string[];
  headerImage: string | null;
  publish_date?: string | null;
  places?: string[];
  mkt_id?: string | null;
}
export interface ResearchAuthorMetadata {
  name: string;
  role: string;
  affiliation?: string;
  credit?: string[];
}
export interface ResearchAiAssistanceMetadata {
  agent: string;
  model: string;
  role: string;
  notes?: string;
}
export interface ResearchMetadata extends Frontmatter {
  title: string;
  slug: string;
  description: string;
  abstract: string;
  rq_id: string;
  status: "working-paper" | "preprint" | "concluded";
  publish_date: string;
  published?: boolean;
  tags?: string[];
  pdf?: string | null;
  repo_url?: string | null;
  authors: ResearchAuthorMetadata[];
  ai_assistance?: ResearchAiAssistanceMetadata[];
  headerImage?: string | null;
}
export function collectionSchema(collection: Collection): JSONSchema {
  return configuration.collections[collection].schema as JSONSchema;
}
export function initialDocument(collection: Collection) {
  if (collection === "research") {
    return {
      frontmatter: {
        title: "",
        slug: "",
        description: "",
        abstract: "",
        rq_id: "",
        status: "working-paper" as const,
        publish_date: new Date().toISOString().slice(0, 10),
        published: true,
        tags: [] as string[],
        pdf: null as string | null,
        repo_url: null as string | null,
        authors: [] as ResearchAuthorMetadata[],
        ai_assistance: [] as ResearchAiAssistanceMetadata[],
        headerImage: null as string | null,
      },
      body: "",
    };
  }
  return {
    frontmatter: {
      title: "",
      description: "",
      slug: "",
      tags: [],
      headerImage: null,
      
    },
    body: "",
  };
}
export const documentPath = (collection: Collection, document: DocumentRecord) =>
  `/${collection}/${encodeURIComponent(String(document.frontmatter.slug))}`;
export const indexPaths = (collection: Collection) =>
  collection === "research"
    ? ["/", "/research", "/sitemap.xml", "/sitemap-0.xml", "/sitemap-index.xml", "/rss.xml", "/llms.txt", "/index.json"]
    : ["/", "/posts", "/rss.xml", "/sitemap.xml", "/sitemap-0.xml", "/sitemap-index.xml", "/llms.txt", "/index.json", "/posts/tech", "/posts/food", "/posts/travel"];

/** The example chooses title-based slugs; the editor remains schema agnostic. */
export function titleSlug(title: unknown): string {
  const slug = String(title ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "new" ? "new-document" : slug;
}
export function deriveSlug(current: Record<string, unknown>) {
  if (current.slug) return {};
  const slug = titleSlug(current.title);
  return slug ? { slug } : {};
}
