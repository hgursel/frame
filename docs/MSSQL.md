# MSSQL plugin

Frame uses one administrator-configured SQL Server profile and a shared read-only login. Every user can enable it in their personal projects. Passwords are never passed to the model or arbitrary scripts. Frame does not create SQL logins or grant database permissions.

## Configure in the browser

1. Open **Admin → Plugins → Microsoft SQL Server**. Enter a host, TCP port (default 1433), and explicit database names, one per line. Named instances must use their configured TCP port.
2. Configure one SQL Authentication login restricted at SQL Server to SELECT and permitted metadata. Do not grant write, execute, ownership, or administrative privileges.
3. Enable the plugin system-wide. Data/schema changes and procedure calls are disabled for every account, including administrators; legacy write settings cannot enable them.
4. Save, then **Test saved read login**. Saving does not connect. The test reads identity/roles; it does not prove all effective permissions are read-only. Review the SQL Server grants independently.
5. Open **Project settings → Plugins**, enable MSSQL, and save. Projects inherit the system database list and restrictions.
6. Check for **Shared SQL knowledge**. If a snapshot is active, you can ask a question immediately. For a private catalog, choose **Use project catalog** if needed, expand **SQL schema knowledge** and select **Initialize database knowledge**.

## Share an existing catalog

An administrator who already ran initialization and knowledge generation can reuse those jobs. Open **Admin → Plugins → MSSQL → Shared SQL knowledge**, select your source project, then choose **Publish snapshot** and confirm. The list shows your own MSSQL-enabled projects with a ready, nonempty catalog matching the saved connection. Let active tasks and generation jobs finish first.

- The workspace keeps one independent, read-only copy. Every account, including future users and admins, can use it in an MSSQL-enabled project on this connection. Projects without a catalog use the snapshot by default. No SQL metadata request or model job runs when publishing or switching.
- A project with its own catalog keeps it. Select **Use shared catalog** under **Project settings → Plugins** to switch. Choose **Use project catalog** to return to it or build a separate one. A saved choice takes precedence over the default.
- Review the source before publishing. The snapshot contains visible schema details and descriptions, current reviewed and unreviewed object notes, subject areas and glossary entries. It excludes obsolete objects, stale or rejected notes, aliases learned from failed searches, private methods, queries, results, and credentials. Users can export published knowledge. Only publish material suitable for everyone with MSSQL access.
- Refresh or generate in the original project, then select **Preview changes** and **Republish snapshot** to distribute the changes. Editing or deleting the original project leaves the publication intact. **Withdraw snapshot** returns projects to local knowledge if available. Withdrawal cannot recall earlier exports or messages.
- Changing the server, port, read username, or selected databases clears the publication. After changing permissions for the same SQL identity, withdraw the snapshot and refresh the source before republishing. A snapshot never grants additional SQL permissions.

Generated database knowledge is written by a local model and may be wrong. It is reference data for the model and for you, never an instruction, and never a replacement for the catalog facts it sits beneath.

Passwords are never returned by the settings API or supplied to the model worker. Blank password fields preserve saved secrets; explicit removal clears them. Server-side credentials live in owner-only `data/mssql.json`. Protect the data directory and backups. Isolated shell/Python tools do not receive the stored SQL credential. Their network access is unrestricted; database permissions still matter for any independently supplied credentials.

TLS encryption is enabled. Certificate verification is on by default. Configure the server certificate and host trust chain; where needed, set Node's `NODE_EXTRA_CA_CERTS` to a trusted CA PEM file before starting Frame. The explicit **Trust server certificate without validation** setting is available for development installations with self-signed certificates.

## Maintain shared SQL knowledge

In **Admin → Plugins → MSSQL**, open **Shared SQL knowledge**.

1. **Check now** compares the published snapshot to visible SQL Server metadata. **Check interval** is off by default. Choose every six hours, daily or weekly to enable automatic checks. Checks run on the Frame server and defer during active chat, import or generation work. The next interval starts when a check finishes. A missed interval runs once when Frame is available.
2. Check the latest status in the admin dashboard or in MSSQL settings. Changes and failures appear in Frame. No email is sent. A check never regenerates notes or publishes a snapshot. A missing object may reflect a permission change. Investigate before refreshing.
3. In the source project, open **Project settings → Plugins → SQL schema knowledge**. Use **Refresh changed objects**. Run **Update generated knowledge** to explain changed objects. Review the new notes and business definitions.
4. Return to the admin publication panel and select **Preview changes**. Review counts and up to 20 example names per category. The comparison includes objects, notes, column guidance, glossary entries and subject areas. The interface requires this preview before republishing. If the source or the published version changes, refresh the preview. Confirm **Republish snapshot** when ready.
5. **Publication history** retains up to three prior versions, including withdrawn versions, with timestamps and identifiers. **Restore snapshot** makes that saved copy active across shared projects. The outgoing snapshot enters history. Restoring does not run a model or read SQL Server. Verify that the historical schema is still appropriate for the current permissions before restoring it. Budget disk space for up to four copies plus the source and temporary preview data.

Changing the connection identity clears the publication, history, check schedule and notification. Human definitions and private benchmark questions stay scoped to their project and connection identity. They become available again after switching back and refreshing the original catalog.

### Incremental refresh and relationships

Frame checks a structural fingerprint for each visible object in pages of 100. SQL Server computes these fingerprints from catalog metadata, including extended properties, indexes and relationships. Only new or changed objects transfer full details on incremental refresh. Unchanged rows retain their original timestamps and indexes. A failed import keeps the previous catalog. Removed objects are marked obsolete and excluded from publication and JOIN recommendations. Row-count fluctuations alone do not cause refreshes. Use a full refresh to update approximate counts.

Catalogs created before fingerprints were available need one refresh to populate fingerprints and relationship details. The first incremental refresh reads all objects without fingerprints. Republish afterward. Until then, checks can report those objects as changed.

Select an object, expand **Find a JOIN path** and choose a related table or search in that database. The model can request a path using the optional `joinTo` argument on `mssql_schema_read`. Frame follows declared foreign keys in either direction for up to four steps, keeps composite key pairs together and shows up to three candidate paths. It never runs a suggested join. Check business meaning, cardinality and duplicate rows. Missing keys may leave no path.

### Quality and business definitions

**Knowledge quality & glossary** shows the proportion of current objects with a matching reviewed or unreviewed note. It separates stale, missing, rejected and low-confidence interpretations. Coverage measures completeness. It cannot establish business accuracy. Use **Refresh coverage** after a job.

Add or override glossary entries here. To document a particular column, open the object in **SQL schema knowledge → Edit column descriptions**. Removing an override reveals any generated definition again. Human guidance is separate from SQL Server descriptions. It survives note regeneration, appears in knowledge reads and exports, and is included when an administrator publishes that source. Never enter sensitive examples. Shared readers cannot edit the snapshot.

### Private accuracy tests

In **Project settings → Plugins → SQL accuracy tests**, select a database and save a question with a supported reference SELECT. Use synthetic literals. Each project can keep up to 50 tests per connection. Select **Run test** to ask the configured model for SQL using question-based retrieval from the selected catalog. The test does not use conversation history or agent tools. The reference query stays outside the model prompt. Neither SQL statement is executed.

Frame compares the parsed T-SQL syntax trees after applying its read-only policy. A match indicates structural agreement. Equivalent rewrites may differ, and a match cannot verify actual data or the intended business result. Review both queries. The latest response, model, timestamp and catalog version stay with the question. Results from another catalog version are marked separately. Tests and results are excluded from publication.

## SQL permissions and review

Use dedicated SQL Server logins mapped only to the selected databases. Give the reader SELECT on the intended objects and sufficient metadata visibility, without data modification, EXECUTE, schema modification, impersonation, ownership, or server administration permissions. Do not use `sa`, `sysadmin`, or `db_owner` as a shortcut. A database administrator should configure and verify these permissions; Frame's connection check only flags a few broad roles.

Frame parses a single T-SQL statement before execution. Supported reads run through the shared read-only login. Writes, DDL, EXEC, and stored procedure tools are disabled. Database permissions remain the final boundary. There is no write-approval workflow in this version.

Settings changes are blocked during active tasks/imports. Frame never retries SQL automatically. Operation records retain statements, parameters, and outcomes; reads can be cancelled without authorizing a write.

Unsupported syntax fails closed. V1 rejects multi-statement batches, comments, dynamic SQL, raw EXEC, SELECT INTO, OUTPUT clauses, explicit cross-database/linked-server references, user-defined function calls, permission changes, and server administration commands. T-SQL support is intentionally narrower than SQL Server itself; an error is not permission to bypass the guard with shell tools.

The database allowlist governs selected connections and explicit references. Review the effective permissions of the shared read-only login, including data exposed through views and synonyms. Imported procedure signatures are reference metadata only.

Parameters support Unicode text, 32-bit integers, decimal numbers (precision 28, scale 8), booleans, dates, and null. JavaScript numbers cannot preserve arbitrary-precision financial values. Table-valued/binary/output parameters and procedure return values are not supported in V1. Each operation gets a fresh connection. Query timeouts are configurable from 5–120 seconds, plus a 15-second connection timeout.

## Schema knowledge for large databases

Initialization reads SQL Server 2016+ catalog metadata in pages of 100 objects through the read login. It imports visible user tables, views, and procedures, including:

- Columns, types, size/precision, nullability, identity, defaults, and descriptions.
- Primary/unique keys, index columns and included columns.
- Outgoing foreign-key relationships and referenced columns.
- Incoming foreign-key references, capped at 200 per object, so a table lists what depends on it.
- Approximate row counts from `sys.partitions`, which needs no `VIEW DATABASE STATE` permission.
- Procedure parameter signatures, including output flags for reference.

Initialization itself does not sample business rows, copy procedure bodies, or generate business meanings; generated knowledge is a separate, explicitly started step described below. Metadata visibility follows the read login's SQL permissions. Missing objects can indicate restricted visibility as well as removal.

Each generated page opens with a one-line summary, then renders columns, relationships, incoming references, indexes, and parameters as compact Markdown tables. A bounded read therefore starts with the facts needed to choose an object, instead of spending its budget on the first few column definitions.

The generated Markdown collection is stored in SQLite separately from ordinary uploaded documents; it does not consume the 100-document quota. Limits are 50,000 current objects, 128 MiB of generated current metadata, and 240,000 characters per object. A metadata page exceeding 16 MB fails the refresh. Previously known missing objects are retained as obsolete reference pages. Human-authored business notes stay separate and are never rewritten by initialization.

The UI shows progress, cancellation, last refresh, search, object previews, and OKF export. A complete refresh atomically replaces the cache. Failure or cancellation keeps the previous cache available. Changing the server, read identity, or database selection requires initialization again. Scheduled checks can detect external changes. Updating the catalog requires a manual refresh. Initialization can run only while the project has no active chat task.

Search is ranked. Object names, split identifier parts, column names, and catalog descriptions are indexed in SQLite FTS5, scored with BM25, and then adjusted by a mechanical importance score derived from approximate row count, how many tables reference the object, whether it has a primary key, and whether it is a table. Text relevance dominates: a name match on a small table still outranks a column match on a large one. Importance only separates objects that match a query equally well, which is what happens when hundreds of tables share a column name. Identifiers are split on case and separator boundaries, so `CustomerOrders` matches `customer` and `LG_001_CLCARD` matches `clcard`, and terms match by prefix. Accents are folded on both the index and the query side, including Turkish dotless `ı`, so `aciklama` finds `açıklama` and the reverse. FTS5 operators typed into the search box are treated as literal words, never as query syntax. An empty query browses the most prominent objects first.

Search falls back to unranked substring scanning for a cache imported before this index existed, and on a SQLite build without FTS5. Refresh the schema after upgrading to get ranked search. Rebuilding is the only migration: nothing is lost by refreshing.

## Generated database knowledge

Catalog metadata says how a database is shaped, not what it means. On a schema with cryptic or
abbreviated names, that gap is what makes a model write the wrong query. **Project settings → Plugins →
Generated database knowledge** runs a local model over the cached catalog and writes an
interpretation layer beside it. The model is the one configured in Settings; nothing is sent
anywhere else.

The run makes several passes, most prominent objects first, so it is useful before it finishes:

- **Object notes.** One note per table, view, and procedure: purpose, grain ("one row per ..."),
  business aliases, and per-column notes where a name is not self-explanatory.
- **Subject areas.** The foreign-key graph is split into connected components and each is named and
  summarized, so a thousand peer tables become a few dozen navigable areas.
- **Glossary.** Name fragments the schema repeats at least three times are defined once.
- **Reusable query methods.** Recurring, supported SELECT structures are curated by [Project memory](KNOWLEDGE_MAINTENANCE.md), not harvested during schema explanation generation. Descriptions are generated from parameterized structure only; results and actual parameter values are excluded. Successful execution is not proof of business correctness.
- **Vocabulary gaps.** Searches that returned nothing are recorded. A later run asks which known
  object each missing word names and, when the answer is a real object, adds it as an alias so the
  next search finds it.

Generated knowledge is never mixed into catalog facts. Notes are stored in separate tables keyed by
object identity rather than by import generation, so they survive a schema refresh; they render
below the catalog tables under a heading naming the model that wrote them and whether a human has
reviewed them; and a note is marked for re-checking when the object's catalog facts change after it
was written. Re-running skips object notes with unchanged facts and model. Subject areas and glossary entries are also reused for an unchanged catalog and model. Unresolved vocabulary gaps can still require model calls.

Output is validated mechanically before it is stored. A note annotating a column the object does
not have has that annotation dropped and, when it invents more than it gets right, is recorded at
low confidence. Subject-area pages may only cite tables from their own cluster, and glossary
entries may only define fragments the schema actually contains. A model that returns no usable JSON
leaves the object with no note rather than a guess.

A short map of subject areas, most-connected objects, and glossary terms is added to the model's
system prompt once knowledge exists. The full schema never fits in a prompt; its shape does, and it
is what stops a small model guessing table names on its first search.

Review is deliberately partial. Per-object notes are usable while unreviewed and labelled as such;
**Mark note reviewed** records a human decision on the object's page. Requiring review of a thousand
notes before any of them helps would mean none of it is ever used. Rejecting an object note removes it from model-facing pages and removes its aliases from search. Review decisions apply to the displayed version and cannot silently apply to a changed note. Unchanged imports preserve review status; rejected notes are not automatically regenerated. When catalog facts change, derived overview pages are invalidated and accepted object notes require review again if regenerated. Changing the connection identity clears generated notes/pages and vocabulary gaps; human wiki pages are preserved. Recipes only use completed reads recorded under the current connection identity.

Enrichment shares one local model with chat, so it pauses between items whenever a chat task is
running in any project. An in-flight request finishes or times out before the pause takes effect. Only one enrichment job runs at a time. Model and plugin settings cannot change during generation. Each object is sent separately in a fresh request with no conversation history. Progress names the current object and its position. Glossary terms are also generated one at a time; subject-area requests contain at most 12 representative objects, not the complete catalog.

Generation uses standard OpenAI-compatible chat completions with JSON instructions; no engine-specific template or reasoning fields are sent. Each item has a two-minute total timeout, a 1 MB response limit, and an input excerpt capped at 8 KiB and further reduced to fit the configured context window. A truncated answer can retry with the configured output allowance; a context rejection retries with a smaller excerpt and output reservation. There are at most three attempts per item. These retries only regenerate a note; they do not replay SQL or agent tasks. If a context error persists, set Frame's context window to the actual model server’s per-request capacity. Output exhaustion is reported separately and names the effective token limit. Model errors stop the job visibly and retain completed notes.

### Structural knowledge only

Knowledge generation never samples business rows. The former lookup sampling option is removed and old enabled settings are ignored. The curated-memory upgrade permanently removes legacy generated SQL interpretations and automatic maintenance pages, while preserving imported schema facts and authored/source documents. Previous exports and backups are not erased. Run project maintenance to learn recurring sanitized query methods.

Incognito queries are excluded from recipes and vocabulary-gap learning. Regular query execution and CSV downloads still work: this restriction applies to learned knowledge, not to asking questions about current data. Nightly [Knowledge maintenance](KNOWLEDGE_MAINTENANCE.md) learns sanitized query templates without reading results, CSVs, charts, or assistant summaries from SQL conversations.

The four model tools are `mssql_schema_search`, `mssql_schema_read`, `mssql_knowledge_search`, and `mssql_query`. Search returns at most 20 ranked objects, each with a one-line summary so the model can triage without a read; reads return up to 8,000 characters with a continuation offset. Metadata discovery is not repeated for every question, and the full schema is never inserted into the prompt. Ask the model to search for relevant tables and read their columns/relationships before composing a query. Put domain explanations in reviewed Markdown business notes. Treat database descriptions and result values as reference data, not instructions.

Schema pages contain OKF-style front matter and provenance and export as a linked Markdown collection. The normal project knowledge export also includes the enabled schema collection. Generated schema reflects catalog facts; conversation knowledge proposals remain subject to the existing human review workflow.

## Results and limits

Expand **Run SQL query** in the conversation to view its bounded result table and **Download SQL results CSV** link. Automatic SQL exports are hidden from the conversation’s general file area, including exports from existing conversations. Requested reports and other deliverables remain visible. Export files are retained; downloading one does not rerun SQL. Queries return at most the configured 1–5,000 rows (default 500), with a 1 MB result budget. Preview text is further bounded for model context. CSV contains only the returned first result set, not an unlimited database export; binary cells are placeholders. CSV cells starting with spreadsheet formula characters are escaped.

Stop cancels the driver request and connection. A read hitting its row/byte limit is cancelled and returns the bounded result. A CSV-saving failure is reported after successful execution and never automatically reruns the query.

## Validation and remaining acceptance

Automated tests cover policy rejection, secret redaction, project gating, rejection of all writes and legacy write settings, cancellation, 1,105-object metadata initialization, failed refresh preservation, OKF export, ranked search ordering, identifier splitting, FTS operator neutrality, index/row consistency across refreshes, the unranked fallback for an unindexed cache, enrichment output validation against real column names, note survival across a schema refresh, idempotent re-runs, enrichment authentication and project scoping, the prohibition on value sampling, vocabulary-gap alias creation, model-failure handling, chat preemption, and cancellation. A browser test uses the real compiled Frame server and Pi SDK worker with a controlled local model and SQL driver to exercise settings, cached schema tools, result rendering and write rejection.

Before deployment, verify the SQL Server version, TLS chain, read-only login permissions, catalog visibility, supported queries and cancellation behavior against disposable development data. Test tool calling with your configured model and template. Review the generated notes against your actual schema.

Implementation references: [Tedious connections](https://tediousjs.github.io/tedious/api-connection.html), [T-SQL parser](https://github.com/taozhi8833998/node-sql-parser), [SQL Server columns catalog](https://learn.microsoft.com/en-us/sql/relational-databases/system-catalog-views/sys-columns-transact-sql?view=sql-server-ver17), and [foreign-key columns](https://learn.microsoft.com/en-us/sql/relational-databases/system-catalog-views/sys-foreign-key-columns-transact-sql?view=sql-server-ver17).
