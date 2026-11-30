import { fetchListing, matchesSearch } from "./listing-view";
import { documentEditPath } from "./navigation";
import { localDrafts } from "@quiescent/editor/local-drafts";
import type { DocumentDraft } from "@quiescent/server/contracts";
import { newestFirst, postDate, thumbnailUrl } from "./admin-posts";
import { badgeVariants } from "../components/ui/badge-variants";

const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
function postRow(collection: string, draft: DocumentDraft, seedMode: boolean): HTMLLIElement {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.className = "post-row-link";
  link.href = documentEditPath(collection, draft.document.id);
  const imageUrl = seedMode ? null : thumbnailUrl(collection, draft);
  if (imageUrl) {
    const image = document.createElement("img");
    image.src = imageUrl;
    image.className = "post-row-image";
    image.alt = "";
    image.width = 160;
    image.height = 112;
    image.loading = "lazy";
    image.decoding = "async";
    image.addEventListener("error", () => image.remove(), { once: true });
    link.appendChild(image);
  } else {
    const placeholder = document.createElement("span");
    placeholder.className = "post-row-image-missing";
    placeholder.setAttribute("aria-hidden", "true");
    placeholder.textContent = "n.";
    link.appendChild(placeholder);
  }
  const content = document.createElement("div");
  content.className = "post-row-copy";
  const title = document.createElement("h2");
  title.className = "post-row-title";
  title.textContent = String(draft.document.frontmatter.title || "Untitled");
  const metadata = document.createElement("div");
  metadata.className = "post-row-meta";
  const date = document.createElement("time");
  date.dateTime = postDate(draft);
  date.textContent = dates.format(new Date(date.dateTime));
  const state = draft.branch === "" ? "Local draft" : {
    published: "Published", draft: "Draft", "unpublished-changes": "Unpublished changes",
  }[draft.state];
  const stateBadge = document.createElement("span");
  stateBadge.className = badgeVariants({ variant: state === "Published" ? "outline" : "secondary" });
  stateBadge.textContent = state;
  metadata.appendChild(stateBadge);
  metadata.appendChild(date);
  content.appendChild(title);
  const description = draft.document.frontmatter.description;
  if (typeof description === "string" && description.trim()) {
    const text = document.createElement("p");
    text.className = "post-row-description";
    text.textContent = description;
    content.appendChild(text);
  }
  link.appendChild(content);
  link.appendChild(metadata);
  item.appendChild(link);
  return item;
}
export async function mountDocumentList(section: HTMLElement) {
  const collection = section.dataset.collection!;
  const seedMode = section.dataset.seedMode === "true";
  const api = `/api/documents/${collection}`;
  const list = section.querySelector("ul")!;
  const status = section.querySelector<HTMLElement>("[role=status]")!;
  const errorMessage = section.querySelector<HTMLElement>("[data-list-error]")!;
  const frame = section.closest<HTMLElement>(".admin-frame")!;
  const search = frame.querySelector<HTMLInputElement>("[data-search]")!;
  const refresh = frame.querySelector<HTMLButtonElement>("[data-refresh]")!;
  let documents = new Map(localDrafts(api).list().map(draft => [draft.document.id, draft]));
  let polls = 0;
  const render = () => {
    const visible = [...documents.values()].filter(draft => matchesSearch(draft, search.value)).sort(newestFirst);
    if (visible.length) list.replaceChildren(...visible.map(draft => postRow(collection, draft, seedMode)));
    else {
      const empty = document.createElement("li");
      empty.className = "post-empty";
      empty.textContent = search.value ? "No posts match your search." : "No posts yet.";
      list.replaceChildren(empty);
    }
    status.textContent = search.value ? `${visible.length} matching posts` : "";
  };
  let hasListing = documents.size > 0;
  search.addEventListener("input", () => { if (hasListing) render(); });
  if (hasListing) render();
  async function load(force = false) {
    section.setAttribute("aria-busy", "true");
    refresh.disabled = true;
    try {
      const saved = await fetchListing(api, force);
      documents = new Map(localDrafts(api).list().map(draft => [draft.document.id, draft]));
      for (const draft of saved.documents) documents.set(draft.document.id, draft);
      hasListing = true;
      errorMessage.hidden = true;
      errorMessage.textContent = "";
      render();
      if (saved.cache.refreshing && polls++ < 3)
        setTimeout(() => { if (section.isConnected) void load(); }, 2000);
    } catch (error) {
      status.textContent = "";
      errorMessage.hidden = false;
      errorMessage.textContent = error instanceof Error ? error.message : "Could not load documents.";
      if (documents.size === 0) {
        const failure = document.createElement("li");
        failure.className = "post-empty";
        failure.textContent = "Posts could not be loaded. Try refreshing.";
        list.replaceChildren(failure);
      }
    } finally {
      section.setAttribute("aria-busy", "false");
      refresh.disabled = false;
    }
  }
  refresh.addEventListener("click", () => { polls = 0; void load(true); });
  await load();
}
