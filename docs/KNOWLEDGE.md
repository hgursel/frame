# Knowledge in Frame

Frame combines Google's [Open Knowledge Format 0.2](https://github.com/GoogleCloudPlatform/open-knowledge-format/blob/main/SPEC.md) with the practical parts of [Karpathy's LLM Wiki pattern](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f): preserved sources, reusable synthesized pages, links, a catalog, and a change history. It uses your local llama.cpp model throughout.

## Everyday workflow

1. In a project, open **Knowledge** and upload a source. Frame preserves the original and extracts bounded text. Source documents are read-only.
2. Use **+** beside the chat composer, then **Attach from knowledge** or **Upload from computer**. Computer uploads stay in the current conversation and are attached to the next prompt. Open **Files → Sources → Add to project knowledge** to explicitly copy a chat file into shared knowledge. Chat uploads are never indexed as project knowledge; automatic learning skips conversations containing them. Incognito uploads are temporary and cannot be promoted. Existing project knowledge is unchanged. Remove a selection using its chip's remove button; this does not delete the source. Attach a source to a question, or ask Frame to search project knowledge. `search_knowledge` ranks titles, aliases, tags, descriptions, and content; `read_knowledge` reads the page with its provenance in bounded sections. These tools work without enabling host tools.
3. Ask: “Synthesize this source into a reusable knowledge note. Link related pages and flag contradictions.” The model can call `propose_knowledge`, which returns a draft without saving anything.
4. Click **Review knowledge draft**, **Useful · Save to knowledge**, or **Save useful result**. Edit the useful content, remove mistakes, and add evidence or uncertainty.
5. Create a new page or choose an existing one. An ordinary response is appended to the current page for review; a model-proposed full revision is shown with the current page available for comparison. Save applies the complete reviewed text. A stale target revision returns a conflict instead of overwriting newer work.
6. Check “I checked these claims against their sources” only when you have done so. Merely saving a liked response does not record verification. Later edits clear prior verification unless explicitly reconfirmed.

The model can find saved pages in subsequent turns and other conversations in that project. Optional [Knowledge maintenance](KNOWLEDGE_MAINTENANCE.md) under Settings schedules health checks and bounded learning from completed conversations. It keeps up to 30 reusable methods per project in SQLite, supplies relevant excerpts before generation, and lets you review or automatically publish eligible methods. Authored pages remain separate. No automatic verification, model training, vector database, or cloud service is involved.

Manual saves work the same in SQL and other conversations. Use **Save to knowledge** on an assistant response or **Save useful result** on a tool result, then edit the title and full Markdown before creating or updating a page. Recipes, explanations, queries, and explicitly selected results can be saved. Automatic knowledge maintenance still excludes SQL results and learns parameterized query templates only.

## Department publications

1. In **Admin → Departments**, create a department and select members. Administrators manage publications separately from private projects. Admins who want to attach a department to their own project must also be members.
2. Select **New page**. Enter a title and plain text or Markdown up to 120,000 UTF-8 bytes. Use headings for procedures and exceptions. An optional expiry date is inclusive through that day in UTC.
3. Members choose **Project settings → Knowledge & Library → Use in project**. Review the active pages by clicking their titles. This opts the project into future publications and revisions, including use in scheduled tasks and Excel. Review scheduled recipients and tool permissions before attaching sensitive materials.
4. Use **Review & edit** to replace the current publication. Version numbers increase and stale edits are rejected. Only the current publication is retained in the active catalog. Unpublish all pages before deleting a department.

Department content stays separate from the project's editable wiki and OKF export. Removing a member detaches all of their projects. Detachment, expiry and unpublishing block new retrieval and invalidate source links. Already supplied model context, chat history, saved notes, generated files and deliveries can retain information. Revocation cannot retract those copies.

## Passage retrieval and citations

Frame scores local word matches, titles, tags, aliases, descriptions, headings and a small set of English workplace synonyms. It keeps nested sections together when possible and uses overlapping windows for long unstructured text. No embedding service is required. The initial reference pack contains up to three pages, up to 4,500 characters per excerpt, within the existing context budget. Search results include a suggested character offset for further reading.

When the model cites a supplied passage, click the link in Frame to see the exact text and range. Links check the project owner and current content fingerprint. Changed or inaccessible passages show an unavailable message. Reference links in activity show what Frame supplied to the model. A citation still needs human verification. Retrieval tests with the 36 starter packs cover exact headings and do not measure real model accuracy.

## Reading and removing content

Chat and knowledge share Markdown rendering for tables, task lists, fenced code with copying, and Mermaid diagrams. Diagrams render locally after a streamed response finishes; use **Expand diagram** for a larger view. Invalid or unsupported diagram content shows its source instead. External images, diagram configuration directives, and interactive diagram links are disabled; Mermaid source is limited to 20,000 characters.

Open a source or page in **Knowledge**, choose **Remove file** or **Remove page**, and confirm its name. Removal deletes its stored original/content, captured evidence, saved revisions, and generated wiki page, then refreshes the active catalog and export. A newer revision or active project task blocks removal. Removing a catalog entry is not an erasure of past conversations: previously attached excerpts, citations in other pages, prior exports, and backups remain. Other pages are not silently rewritten, so review links and provenance that referred to the removed document.

## Format and ownership

Each project has `knowledge/wiki/`, a generated OKF bundle. Concept IDs are stable document UUID filenames. Every concept has YAML frontmatter with `type`, `title`, `description`, `generated`, and `sources`; user-confirmed pages also have `verified`. Edit discovery metadata in the page viewer: `description` explains when to use a page, while `frame.tags`, `frame.aliases`, and `frame.category` support retrieval. This uses the descriptive, progressive-discovery idea of skills without making knowledge pages executable skills. Normal links such as `[Runbook](/<document-id>.md)` connect pages. The viewer follows those links locally. Broken links remain visible rather than making the whole bundle unreadable.

The root `index.md` declares `okf_version: "0.2"` and groups sources and knowledge notes. `log.md` uses ISO date headings, newest first. Original documents and captured answer/tool evidence are stored beside the bundle and referenced through relative `sources` paths. Captured evidence does not include model thinking. Original source citations inside answers remain part of the text; Frame does not claim to validate them automatically.

**Export OKF bundle** downloads the wiki and its referenced original/evidence files together. Other tools can consume the `wiki/` directory as OKF. Frame owns its active pages through the web UI and regenerates this projection; direct edits to generated `wiki/` files are overwritten. **Import OKF bundle** accepts a ZIP containing `index.md` or `wiki/index.md` declaring OKF 0.2. It previews additions, updates, and identical pages before applying. Conflicts match the stable page path, update the current page, and preserve the previous version in history; identical pages are skipped. A changed project invalidates the preview. Frame bundles retain source/evidence files, supported frontmatter (including discovery metadata), and revision history via the optional `frame-history.json` extension. Older exports without that extension still import their current pages. Page IDs and links are remapped within the destination project. Import does not restore sessions, connections, executable skills, or active maintenance jobs. Local maintenance references are retained as provenance only.

Imports enforce existing knowledge limits: 100 documents / 100 MiB per project, 120 KB per page, and 120 MiB per ZIP and expanded bundle. SQL Markdown snapshots are reference pages and count toward that limit; they do not initialize the SQL plugin cache. Unsafe paths, malformed metadata, oversized archives, and stale previews are rejected before writing. Import failures restore previous documents and revisions. Back up the whole data directory for exact Frame restoration, including plugin caches and Pi sessions.

## Limits

| Feature         | V1 limit                                                                                  |
| --------------- | ----------------------------------------------------------------------------------------- |
| Upload types    | UTF-8 MD/TXT/CSV, text PDF, ordinary non-macro DOCX                                       |
| Upload size     | 10 MiB per file; 100 files / 100 MiB per project knowledge collection or conversation                                          |
| Extraction      | 120,000 characters; PDF up to 100 pages                                                   |
| DOCX expansion  | 64 MiB and 2,000 ZIP members                                                              |
| Attachments     | Up to 5 per prompt; bounded total excerpt budget                                          |
| Knowledge reads | Up to 6,000 characters per call, smaller for small configured contexts; offset pagination |
| Markdown edits  | Up to 120 KB of UTF-8 text                                                                |
| History display | Latest 50 saved page revisions; older revisions remain in SQLite                          |

No OCR, image understanding, spreadsheets beyond CSV, legacy DOC, or macro execution. A PDF with no selectable text returns an actionable error. Extraction can lose layout; retain the original as evidence. Sources with truncated text are marked in the UI.

## Python document workflow

Install Ubuntu's `python3-venv` prerequisite, then use **Admin → Skills → Document tools**. Installation requires explicitly allowing package downloads. It creates `data/python/venv/` using the pinned `python/requirements.txt`; no package installer runs on application startup or model request. The CLI equivalent is `npm run python:setup`.

Organization proxies and pip index/certificate settings are passed to the installer only. Air-gapped deployments can provision the same requirements into a virtual environment and set the deployment variable `FRAME_PYTHON` to its interpreter; Frame will not modify an externally managed environment.

PDF/DOCX extraction works with host tools disabled. All PDF generation uses the [Reports plugin](REPORTS.md), enabled globally and for the project. For Word documents, ask the model to call `create_document`. That tool accepts DOCX only, with a title, filename, and a small Markdown subset: headings, paragraphs, and bullets. Other syntax is treated literally; it does not execute HTML or code. The former plain Markdown-to-PDF generator has been removed; legacy PDF calls are rejected with instructions to use Reports.

Both generators publish only complete files and refuse to overwrite an existing filename. The completed PDF or DOCX appears in the conversation's download list. Other Python scripts can use the `FRAME_PYTHON` interpreter and `PI_ARTIFACT_DIR`, but arbitrary scripts do not inherit the managed generator's publication or resource guarantees.

## Shared legal and HR references

Install versioned starter packs in **Admin → Knowledge Library**, then attach them in **Project settings → Knowledge & Library → Library references**. These read-only briefs and workflows participate in chat retrieval but stay separate from uploaded documents, authored OKF pages, and learned memory. See [Knowledge Library](KNOWLEDGE_LIBRARY.md) for contents, citations, updates, and limitations.
