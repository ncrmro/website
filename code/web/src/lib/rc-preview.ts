import { z } from "zod";
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const preview = z.object({
  rq: z.string(),
  revision: z.string(),
  source: z.string().max(256_000),
  sha256: digest,
});

export function previewKey(rq: string, revision: string) {
  if (!/^rq-[0-9]{4,10}$/.test(rq) || !/^rc[1-9][0-9]{0,5}$/.test(revision)) return null;
  return `private/rc-preview/${rq}/${revision}.json`;
}

async function hash(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

export async function openPreview(raw: unknown, key: string, authorize: (digest: string) => Promise<boolean>) {
  const parsed = preview.safeParse(raw);
  if (!parsed.success) return null;
  const p = parsed.data;
  if (previewKey(p.rq, p.revision) !== key || !(await authorize(p.sha256))) return null;
  if (await hash(p.source) !== p.sha256) return null;
  const source = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(p.source);
  const title = source?.[1].match(/^title: (.+)$/m)?.[1];
  if (!source || !title) return null;
  const html = sanitizeHtml(marked.parse(source[2], { async: false }), {
    allowedTags: ["p", "h2", "h3", "strong", "em", "ol", "ul", "li", "blockquote", "pre", "code", "br"],
    allowedAttributes: {},
  });
  return { title, html, sha256: p.sha256 };
}
