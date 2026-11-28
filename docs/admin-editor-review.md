# Post editor redesign review

Fable reviewed the previous admin editor and the official publishing documentation for Ghost, WordPress.com, and HubSpot on 2026-11-28. It used read-only source inspection and web lookups (16 Read, 2 WebSearch, 6 WebFetch calls; no file edits). The review found that the desktop editor still used a mobile-first arrangement: metadata and cover controls were hidden in a modal, formatting occupied a second sticky header row, and Preview was buried in the options menu.

## Patterns used

- [Ghost publishing](https://ghost.org/help/publishing-content/) keeps Preview and Publish at the top and confirms publication before it goes live. [Ghost post settings](https://ghost.org/help/post-settings/) collects URL, tags, excerpt, and other post metadata separately from the writing canvas.
- [WordPress.com post settings](https://wordpress.com/support/edit-a-page-or-posts-settings/) places post settings in a right sidebar. Its [Write editor](https://wordpress.com/support/editors/write-editor/) keeps Save, Preview, and Publish in the top bar.
- [HubSpot blog editor](https://knowledge.hubspot.com/blog/create-and-publish-blog-posts) puts Preview and Publish at the top and uses a confirmation step for publication.

## Implementation choices

The desktop view now has a single action bar, a centered writing canvas with formatting and cover controls, and a persistent right settings panel. The panel shows slug, description, tags, publication date, and places; less common fields are under Advanced settings, and Delete sits at the bottom. Preview and Publish remain separate actions. Publish still opens the existing review dialog. On narrow screens, the same live controls move into the existing details sheet.

Quiescent owns the form fields, editor, and action handlers. The layout moves those actual DOM nodes between desktop and mobile hosts instead of cloning them. The TipTap body stays mounted during resizing. The local production seed remains read-only. A direct desktop/mobile browser check covered moving fields, cover and formatting controls, opening Preview and Details, and resizing back to desktop.
