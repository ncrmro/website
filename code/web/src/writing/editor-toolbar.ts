import type { EditorToolbar } from "@quiescent/editor/writing";
import { mobileToolbar } from "./mobile-toolbar";

/** Move the same live formatting controls between desktop canvas and mobile header. */
export function editorToolbar(toolbar: HTMLElement, context: EditorToolbar) {
  const mobilePrimary = ["add-image", "bold", "italic", "link"];
  const desktopPrimary = ["add-image", "bold", "italic", "heading", "bullets", "numbered-list", "quote", "link"];
  const labels: Record<string, string> = {
    bold: "B",
    italic: "I",
    heading: "H2",
    bullets: "• List",
    "numbered-list": "1. List",
    quote: "“ Quote",
    link: "Link",
  };
  const more = document.createElement("button");
  more.type = "button";
  more.textContent = "⋯";
  more.setAttribute("aria-label", "More formatting");
  const menu = document.createElement("div");
  menu.id = "formatting-options";
  menu.popover = "auto";
  menu.className = "formatting-options";
  menu.setAttribute("aria-label", "More formatting");
  more.popoverTargetElement = menu;
  more.addEventListener("pointerdown", (event) => event.preventDefault());
  for (const [id, command] of context.commands) {
    if (id === "dictate") continue;
    if (labels[id]) command.textContent = labels[id];
    command.title = command.getAttribute("aria-label")!;
    command.addEventListener("click", () => menu.hidePopover());
  }
  toolbar.appendChild(more);
  toolbar.appendChild(menu);
  const narrow = window.matchMedia("(max-width: 760px)");
  const header = document.querySelector<HTMLElement>(".editor-header")!;
  const disposeMobile = mobileToolbar(toolbar, menu, context.editable);
  const placeCommands = () => {
    const primary = narrow.matches ? mobilePrimary : desktopPrimary;
    const image = context.commands.get("add-image");
    if (image) image.textContent = narrow.matches ? "+" : "＋ Image";
    for (const id of primary) {
      const command = context.commands.get(id);
      if (command) toolbar.insertBefore(command, more);
    }
    for (const [id, command] of context.commands) {
      if (id !== "dictate" && !primary.includes(id)) menu.appendChild(command);
    }
    const target = narrow.matches ? "[data-formatting-slot]" : "[data-desktop-formatting-slot]";
    document.getElementById("writing")!.querySelector(target)!.appendChild(toolbar);
  };
  narrow.addEventListener("change", placeCommands);
  placeCommands();
  // The browser visual viewport follows the on-screen keyboard and browser chrome.
  const viewport = window.visualViewport;
  const shell = document.getElementById("editor-shell")!;
  const sizeHeader = () => shell.style.setProperty("--editor-header-height", `${header.getBoundingClientRect().height}px`);
  const headerSize = new ResizeObserver(sizeHeader);
  headerSize.observe(header);
  sizeHeader();
  const position = () => {
    const inset = viewport
      ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      : 0;
    toolbar.style.setProperty("--keyboard-inset", `${inset}px`);
    shell.style.setProperty("--viewport-top", `${viewport?.offsetTop ?? 0}px`);
  };
  viewport?.addEventListener("resize", position);
  viewport?.addEventListener("scroll", position);
  position();
  return () => {
    headerSize.disconnect();
    shell.style.removeProperty("--editor-header-height");
    narrow.removeEventListener("change", placeCommands);
    disposeMobile();
    shell.style.removeProperty("--viewport-top");
    viewport?.removeEventListener("resize", position);
    viewport?.removeEventListener("scroll", position);
  };
}
