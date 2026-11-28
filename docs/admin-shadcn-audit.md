# Admin UI component audit

Fable reviewed the existing admin list, editor, Quiescent client contracts, auth
routes and related styles before the redesign. Its read-only review identified
the following choices.

| Need | Choice | Reason |
| --- | --- | --- |
| Primary, secondary and quiet actions | shadcn Button recipe | One control hierarchy for navigation, save and details. Existing Quiescent buttons keep their DOM nodes and handlers. |
| Search and document state | shadcn Input and Badge recipes | Search stays a native input; state remains visible while scanning the list. |
| Details, review and preview | Native `dialog`, restyled | Quiescent moves live metadata, cover, preview and publish nodes into these slots. A portal or unmounting component could break them. |
| Formatting overflow | Native popover | It preserves text selection and the mobile keyboard while commands run. |
| Theme | Admin-only CSS tokens and a small Astro script | Light, dark and system choices apply only to admin pages. Public pages keep their existing system theme. |

Fable recommended omitting shadcn Sidebar, Card, Table, Tabs, DropdownMenu,
Sheet, Drawer, AlertDialog, Toast and calendar components. The admin has one
collection and one main task: finding or writing a post. Additional navigation,
panels and duplicate feedback would add steps without helping that task. The
redesign also removes the extra new-post and public-site links from the editor
menu; the admin header provides those routes.

This branch follows the official shadcn Astro setup with React integration,
while rendering shadcn components on the server. It adds no hydrated React
islands to the editor. The list's browser-created state badges use a plain
variant recipe so client scripts do not import a React component. This keeps
Quiescent's toolbar, save, preview, publish, deletion and validation handlers
attached to their original nodes.

Review gates: preserve local draft recovery and Ctrl+S; show list search,
freshness and errors; retain the preview and publish review paths; keep native
delete confirmation and validation focus; block local seed writes; and verify
both themes at desktop and mobile widths. The earlier request to remove the
local seed notice remains in effect.
