export interface PublicDocMeta {
  title: string;
  slug: string;
  url: string;
  markdownUrl: string;
  published?: string | null;
  description?: string | null;
  tags?: string[];
}

export interface OntoCollection {
  id: string;
  html_template: string;
  markdown_template: string;
  items: Array<{
    slug: string;
    title: string;
    description?: string;
    published?: string;
    tags: string[];
    url: string;
    markdown_url: string;
  }>;
}

export const MARKDOWN_HEADERS: Record<string, string> = {
  "Content-Type": "text/markdown; charset=utf-8",
  Vary: "Accept",
  "X-Content-Type-Options": "nosniff",
};

function acceptQuality(accept: string, target: string): number {
  let best = -1;
  for (const part of accept.toLowerCase().split(",")) {
    const [media, ...params] = part.trim().split(";").map((s) => s.trim());
    if (media !== target) continue;
    const qParam = params.find((p) => p.startsWith("q="));
    const q = qParam ? Number(qParam.slice(2)) : 1;
    if (Number.isFinite(q) && q > best) best = q;
  }
  return best;
}

export function prefersMarkdown(request: Request): boolean {
  const accept = request.headers.get("Accept") || "";
  const md = acceptQuality(accept, "text/markdown");
  if (md <= 0) return false;
  const html = acceptQuality(accept, "text/html");
  return html < 0 || md > html;
}

export function renderPublicMarkdown(meta: PublicDocMeta, body: string): string {
  const lines = [
    "---",
    `title: ${JSON.stringify(meta.title)}`,
    `slug: ${JSON.stringify(meta.slug)}`,
    `url: ${JSON.stringify(meta.url)}`,
    `markdown_url: ${JSON.stringify(meta.markdownUrl)}`,
  ];
  if (meta.published) lines.push(`published: ${JSON.stringify(meta.published)}`);
  if (meta.description) lines.push(`description: ${JSON.stringify(meta.description)}`);
  if (meta.tags?.length) lines.push(`tags: ${JSON.stringify(meta.tags)}`);
  lines.push('data_boundary: "public"', "---", "", body.trimEnd(), "");
  return lines.join("\n");
}

export function buildOntoManifest(
  site: { name: string; url: string; description: string },
  collections: OntoCollection[],
) {
  return {
    schema: "quiescent.onto.v1",
    site,
    data_boundary: "public",
    negotiation: { accept: "text/markdown", vary: "Accept" },
    collections,
  };
}
