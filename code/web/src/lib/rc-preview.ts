import { z } from "zod";
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const preview = z.object({
  rq: z.string(),
  revision: z.string(),
  expires: z.iso.datetime(),
  reviewers: z.array(z.object({
    id: z.uuid(),
    emailHashes: z.array(digest).min(1),
  })),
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

// The caller must obtain the address from a verified session, never a request parameter.
export async function openPreview(raw: unknown, key: string, verifiedEmail: string, owner: string) {
  const parsed = preview.safeParse(raw);
  if (!parsed.success || !verifiedEmail.trim()) return null;
  const p = parsed.data;
  if (previewKey(p.rq, p.revision) !== key || Date.parse(p.expires) <= Date.now()) return null;
  const email = verifiedEmail.trim().toLowerCase();
  if (email !== owner) {
    let matches = 0;
    for (const reviewer of p.reviewers) {
      if (reviewer.emailHashes.includes(await hash(reviewer.id + "\n" + email))) matches++;
    }
    if (matches !== 1) return null;
  }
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
