# Frame Apps

Admins can publish interactive dashboards from a project conversation. A published app has a direct URL and its own shared data. The original project, chat, credentials and query definitions stay private.

## Publish a first app

1. Open the **⋯ account menu → Apps → Create app**, select a project and describe your dashboard. You can also start in an existing admin chat. Use a regular conversation with a model that can return structured JSON.
2. Try “Create a Frame app called Office mix from a CSV named Members with City, Team and Employee columns. Show a headcount, a bar chart by City that drills down to Team, and a directory table. Add a City filter.”
3. Keep the builder open while Frame generates its proposal. It tests the sources and renders every page automatically when all inputs are available. For file sources, select the CSV in the preview to bind it to Members, then click **Test sources and preview**. Review the source names, row counts and dashboard. Refine the app in the same conversation.
4. Choose individuals, departments or everyone. Leave all unchecked to keep the app private. Allow viewers to refresh only when appropriate. **Publish app** reruns source and rendering checks and creates the first version.
5. Share the address from the browser. Every viewer needs a Frame login and current access. Use **Manage** to change access, replace files, edit through chat or restore a version. **Edit app in chat** opens the published dashboard alongside the existing development conversation in its original project. If the conversation was deleted, Frame opens a new one with the current publication. Use **Resume saved draft** for the latest tested revision. Drafts save the definition only. Reattach unpublished files and rerun tests before publishing. Publishing a revision preserves current sharing permissions. Rollback creates another version using current sources, with no historical data recovery.

**Every viewer can read every row and column returned by every source**, including intermediate tables and fields omitted from the layout. Limit queries and uploads before publishing. Filters and hidden columns only change presentation. Revoking access prevents future reads. It cannot retract data already displayed, downloaded or emailed.

## Runtime and sources

Layouts use Frame components with configurable widths, pages, filters, counts, sums, averages, minimums, maximums, bar and line charts, drill-down and sortable paginated tables. Frame validates a declarative definition and never evaluates generated browser or server code. Invalid definitions can be revised in chat. The gallery miniature illustrates the first page layout.

- SQL uses the existing project MSSQL permission, database allowlist, read policy and read login. Truncated results fail the refresh.
- The app builder uses project-available, admin-approved MCP **Lookup** tools even when off by default for normal chats. The model can inspect them and propose a repeatable plan. Review the suggested server and lookup. **Source settings** offers optional manual corrections. Apps read structured results or JSON text directly, without chat truncation. Leave **Result path** blank for a single list or enter a dotted path such as `data.items` to select one of several lists. Use `$` to keep a root object as a single row. Nested fields become dotted columns such as `device.name`. MCP transport limits still apply.
- Add a fixed HTTPS GET endpoint in **Admin → Plugins → REST APIs**. Use trusted URLs, no redirects, and the separate Bearer or X-API-Key field for credentials. App definitions contain connection IDs and optional dotted JSON paths. Register a new endpoint and revise dependent apps before removing an old one.
- Bind CSV, TSV, JSON arrays or XLSX files in preview. Use a header row, unique column names and plain values. Excel uses cached values on the active sheet. Replacements must match the fields used by the app. Only parsed rows persist. Restoring an older layout that needs a removed file source requires reintroducing that file in an edit.
- Join sources with a left join on matching keys. The right key must be unique. Left fields win on name collisions. Each source supports up to 50,000 rows and 150 columns. Combined data, including joined rows, is limited to 8 MB. Use narrower inputs for large systems.

Opening an app reads the last complete cache and resets the view. **Refresh data** runs all saved reads without model inference. A failed refresh leaves the previous cache and timestamp intact. Other open views check for new cached results on focus and periodically. These checks never query the sources. Keep the publisher account, development project and connections enabled for refresh. Deleting a development chat does not delete its publication.

## MCP plans and repair

For example, ask “Use the Inventory server to build a computer dashboard. Include all pages, retrieve device details by ID, show counts by operating system and list the computer names.” Use a model with tool support. If multiple servers could answer the request, specify which inventory to use.

A plan can follow a cursor or increment a numeric page or offset. A subsequent lookup can take a batch of unique IDs from an earlier lookup on the same server. The plan can select and rename columns. Each source is limited to 50 calls. Check the preview counts against the system of record because servers can apply their own limits and pagination conventions.

A builder test allows up to two corrections across the draft. The repair model receives the proposed lookup, dashboard requirements, approved tool descriptions, error and available field or list names. A successful correction appears in the preview. Review the selected source and arguments before publishing. Uploads and manual changes require another test.

Published refreshes run the saved operations without model inference. After a failure, publishers can choose **Open builder to repair → Test and repair sources**. A draft cannot change the shared data until the publisher confirms **Publish new version**. Reconnect a removed server explicitly.

## Reconnect or delete

Removing a server in **Admin → MCP → Delete server** removes its settings and project assignments. Review the warning before confirming. Published apps keep their last successful data and existing audience. Deleting a server does not revoke access to previously published data.

To reconnect, enable a replacement lookup and make its server available in the original project. As the publisher, open **Manage → MCP connections**, choose the replacement, review arguments and result paths, then click **Test connections**. Check the row count and sample before selecting **Save as new version**. This reruns the sources and preserves sharing. If the new fields differ, edit the app in chat to update the layout.

**Manage → Delete app** requires confirmation. It permanently removes the publication, versions, cached data and all users’ private Ask Frame chats for that app. The original project conversations remain.

## Ask Frame and delivery

Ask Frame uses the viewer's assigned model and private per-app Pi sessions. It sends active filters, samples and selected results to the configured endpoint. The model can request bounded, read-only Python summaries of cached rows, including filtering, grouping, counts and numeric aggregates. No code execution tool or original connector is exposed. Answers may contain earlier data even after a refresh.

Install Frame's managed Python environment for file imports, analysis and exports. PDF includes all pages with applied filters and report colors. Excel includes filtered source tables as separate sheets. CSV exports one filtered source. The Email action uses configured internal SMTP domains. Review the exact recipients, content and optional export before confirming. Reviews expire in five minutes.

For acceptance, use a test account and non-sensitive records. Check generated layouts with the deployed model, verify source counts, exercise a failed refresh and a rollback, and confirm mail delivery with an authorized test recipient. Automated tests use controlled fixtures.
