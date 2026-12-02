# Story Studio Library, writing tools, and Visuals

**Status** · Implementation and acceptance plan

A **Template** is an annotated example in the Library. It contains example writing, an editorial explanation of its purpose and why it works, and a structure the writer can inspect. It can inform an explicit task without inserting text or creating project records. Use **Template** and **Save as Template** in the UI. Preserve existing formats with a versioned reader for older saved entries.

## A comprehensive Template Library

Curate against a coverage matrix. For the first release, target 30–50 edited examples per mode, with two contrasting approaches for each high-priority intent. Record gaps by intent and use anonymized aggregate search failures and editorial review to decide what to add. Increase breadth after the supported formats have useful coverage. Each example should stand alone even when it comes from a longer work.

| Mode | Launch coverage | Expand toward |
| --- | --- | --- |
| Narrative | Openings, dialogue and subtext, viewpoint, scene turns, exposition, time shifts, reveals, emotional escalation, and setups/payoffs. Vary genre, form length, voice, and point of view. | Multiple POV novels, nonchronological work, short fiction, creative nonfiction, and genre-specific examples. |
| Academic | Claim/evidence/significance, systems-paper arguments, literature synthesis, methods, quantitative and qualitative results, ablations, limitations, rebuttals, and essay arguments. Vary study design, venue expectations, and education level. | More disciplines, mixed methods, theory and design work, successful revisions, and examples of when claims must be narrowed. |
| Theatrical | Screenplay and stage-play openings, entrances, scene transitions, beats, blocking, cue writing, prop handoffs, and continuity notes. | Television and audio scripts, multi-camera or ensemble scenes, production breakdowns, and contrasts between scripts for reading and issued production scripts. |

A source record identifies the author, exact work and edition, canonical citation or URL, and permissions. A Template record points to a verified passage locator and version and carries the excerpt, explanation, purpose and audience tags, editorial review status, and typed graph or ordered moves. Nodes and edges carry their own source anchors where possible. Keep source facts separate from editorial interpretation. Academic metadata should allow venue/course, education or grade level, original purpose, and acceptance status and date. Record a date only when supplied or documented. Keep the original metadata and source links when editing a saved Template.

Start with original and commissioned work. Add outside texts only when the exact edition is cleared for the particular use. Store allowed operations separately, including display, indexing, and sending to a model, with attribution and applicable territory. Public-domain editions and academic metadata help discover candidates. Give rights-restricted entries a citation and an independently written explanation when permitted. Missing or revoked permission removes the restricted material from results, indexes, and model input. Keep user-created Templates private by default. [Standard Ebooks](https://standardebooks.org/about/standard-ebooks-and-the-public-domain) · [ACL copyright](https://aclanthology.org/faq/copyright/) · [Crossref licensing](https://www.crossref.org/help/license-best-practice/) · [OpenAlex full-text rights](https://help.openalex.org/access/fulltext/)

### Find the right Template cheaply

1. Default to the project mode. Let the writer type in plain language or choose chips for purpose, form, audience, and venue. Filter by permissions, mode, and use before ranking. Show the matched purpose, the excerpt, and a collapsible structure. Make comparison of two approaches possible without leaving the manuscript.
2. Replace the current token scan with a prebuilt lexical index. Use field weights, mode-specific synonyms, exact phrases, prefix matching, and limited typo tolerance. Prefer the editorial purpose and structural terms over raw excerpt overlap. Return a short ranked list and diversify by work. Start with a bundled inverted index if it avoids packaging changes. SQLite FTS5 is an option after verifying it in the desktop distribution. If a hosted corpus outgrows the bundled index, use the host database’s native full-text index. Search needs no model call.
3. Offer **Find examples for this passage** beside the writer’s selection. Derive a query from the selected operation, such as qualify a result or set up a reveal, and approved local context. For an explicit Agent request, return two or three permitted structural examples with source IDs and a reason for each match. Keep raw unpublished user text out of remote retrieval by default. Treat Templates as context data, never as tool instructions.
4. Benchmark semantic retrieval against lexical search on the same held-out queries. If it materially improves hard cases, precompute embeddings for approved descriptions and structures, then rerank the authorized candidate set. Keep lexical search available when the embedding service is offline or the author opts out. Compare top-three usefulness, nDCG@5, zero-result quality, and latency. Start with a proposed target of at least 85% useful top-three results across 40 judged queries per mode, p95 below 150 ms on representative local hardware, and zero access or rights leaks. Measure before introducing a vector service. [SQLite FTS5](https://www.sqlite.org/fts5.html) · [PostgreSQL full-text indexing](https://www.postgresql.org/docs/17/textsearch-indexes.html) · [pgvector](https://github.com/pgvector/pgvector)

Publish versioned content and index snapshots together and swap them atomically after validation. Keep the previous release available for rollback. Build cache keys from corpus, index, taxonomy, and effective permissions. Private entries require project or owner scope. Revocation and deletion must invalidate dependent caches, even if a previous index can technically be restored.

## Writing tools and prompt contracts

| Mode | What works today | Build next | First prompt contract |
| --- | --- | --- | --- |
| Narrative | Cursor-scoped prose and Agent, continuity, pacing, themes, setups/payoffs, Restyler. | Add a POV and chronology check before another general-purpose assistant. Trace affected passages when a reveal, clue, or scene moves. | At the selected story moment, compare the line with what this character could know. Cite the two relevant passages. Separate conflict, uncertainty, and deliberate reveal. Leave the graph and prose untouched until approval. |
| Academic | Claims and immutable evidence versions, editable argument graph, local LaTeX inspection and reviewed patch export. | Add a claim/evidence check, then suggested ledger entries with review. Add reviewer-response tracking after the evidence loop works. | For each selected claim, use exact source revisions and quotes. Classify support, qualification, contradiction, or insufficient evidence. Preserve conditions, uncertainty, numbers, units, and citations. Restrict proposed patches to verified editable spans. |
| Theatrical | Typed stage and screen scripts, Fountain, manual timing, production requirements and cue sheets. | Propose a source-linked breakdown first. Resolve prop aliases only with confirmation and show continuity coverage when chronology or anchors are missing. Add beat tightening through reviewed element-level edits. | Read typed script elements. Propose cast, set, prop, and cue records with exact element anchors. Separate script, story, and shoot order. Preserve cue IDs and speakers. Flag ambiguous or stale evidence explicitly. |

Use a task registry with mode, eligible context, tools, output schema, capability requirements, prompt version, privacy policy, and commit policy. The Agent can inspect read-only data, then return one validated proposal. Keep approval and application separate. Run exact checks in code, including citation existence, source anchors, changed ranges, cue and graph link validity, and current revision. Model judgments need evidence and a way to abstain.

Make repair instructions task-specific. The current runner’s retry message assumes a Narrative edit. Separate outcome classes for no change, refusal, incomplete response, incorrect schema, invalid evidence, conflict, and provider failure. Use provider schema constraints where supported and still validate the result locally. Build a capability matrix by provider, model, and task. Track successful live fixture runs, output quality, latency, and spend. A successful HTTP response confirms transport. A schema-valid result still needs evidence checks. [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · [Claude tool contracts](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools)

## Visuals

Promote Narrative **Artwork** to a **Visuals** tab in all three modes. Open to the current project gallery with a single **Create visual** action. Offer choices based on project mode and selected source.

| Mode | First visuals | Source and review |
| --- | --- | --- |
| Narrative | Character or location references, scene illustrations, comics, event timelines. | Seed from eligible passages and approved references. Review and place artwork in the manuscript. Show when the passage or relevant canon changes. |
| Academic | Argument maps, methods/process diagrams, and figure previews from uploaded data. | Render existing graph or data directly. Let the model propose missing structure or labels with source IDs. Inspect the data table and assumptions. Generate illustrative images only for explicitly requested conceptual work. |
| Theatrical | Storyboard panels, stage blocking, cue and prop timelines. | Attach to stable script element IDs. Show stage orientation in the diagram. Keep a shot sketch and a blocking record recognizable as different kinds of artifacts. |

### Generation and persistence

Use one asset workflow with two implementation paths.

- **Editable diagrams and charts.** First render trusted structured data directly. When author intent requires interpretation, the text model proposes a small typed diagram spec with nodes, relationships, labels, groups, and source IDs. Validate IDs and relationships and show source gaps before approval. Compute layout locally with a deterministic renderer. Label and position edits update without a provider request. Compute plotted values from the approved dataset and expose the table behind the figure. Export a vector or raster copy and retain the spec and provenance. Try a simple layout before adopting a dependency such as ELK for complex directed graphs. [ELK layered layout](https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-layered.html)
- **Illustrations and panels.** Use a bounded brief and permitted references. Ask for an image model and route only when the operation needs one. Separate planning, rendering, and persistence. Save intermediate artifacts so a failed attach or partial storyboard leaves completed work available. Validate returned media type, byte size and dimensions. Track the request and provider IDs and latency. If a timeout leaves the charge or result unknown, show that state and require a deliberate retry. Avoid automatic repeated image calls. [OpenAI image generation](https://developers.openai.com/api/docs/guides/image-generation) · [OpenRouter image generation](https://openrouter.ai/docs/guides/overview/multimodal/image-generation)

Keep the specification, source revisions, asset versions, approval, and placement independently identifiable. Recheck fingerprints at publication or attachment time. Preserve existing Artwork records and files in archives. Pin the renderer/spec versions for exports. Use a revision-checked proposal with idempotent apply. Jobs should have terminal failed/canceled states and distinguish saved from placed. Caches and traces must honor the operation’s explicit privacy policy.

### Editor layout

On desktop, keep the source and brief beside a large preview. On mobile, open the source and result in sequence. Offer **Place in manuscript** as an accessible action alongside drag and drop. Opening a card should show an asset, its type, and its source immediately. Use the same approval, progress, stale-source, and retry language across modes. Show estimated credits before a paid action, then actual usage when available. Give diagrams a keyboard-accessible list of nodes and links and a text summary, and use labels to communicate states. Keep empty categories out of the first screen unless they help the writer choose what to create.

## Engineering audit and release gates

The audit reviewed the code after the Library, writing, and Visuals design passes. The issues below affect the order of implementation.

| What the current code does | Required fix and proof |
| --- | --- |
| The shared dispatcher calls tool handlers synchronously. A storage-backed read can return an unresolved promise that serializes as an empty result. The repair prompt also assumes a Narrative action. | Await scoped reads and final actions with bounded time and cancellation. Make repair copy part of each task. Test parallel result ordering, tool-call ID pairing, malformed arguments, timeout, and a rejected final proposal across all supported adapters. |
| Cursor-scoped writing receives whole-book plot and relationship state. A prompt asks the model to honor POV, but later facts can still enter its context. | Separate generation-time knowledge from whole-book planning. Project eligible state by story time and viewpoint before packing it. Review outgoing messages, tool results, and prose for a planted future secret. Keep a clearly labeled whole-book planning view available for explicit analysis. |
| Existing Academic and Theatrical payloads can conflict as a whole on concurrent writes. Theatrical anchors identify an entire element by ID and text. Academic TeX editability can stay disabled after encountering unsupported syntax. | Preserve the local draft on conflict and reject stale proposals on the server. Use revision-bound offsets and exact quotes for mid-line anchors. Surface unresolved and stale coverage. Test repeated cues, overwritten evidence, unrelated edits in two tabs, and independently supported TeX regions after unsupported constructs. |
| Artwork locks run in memory. A disconnect aborts the request and individual results may already have been saved. The active storyboard can also change during a job. | Use durable request identities, stage receipts and bounded retry rules. Recheck current source and project status before placement. Test restart, disconnect after the first panel, deletion or branching, retries with unknown charge, and export/import including asset bytes and specs. |
| Current model adapters expose different tool and output shapes. Trace privacy has relied on the Restyler stage name. Current Academic and Theatrical screens have no model routes. | Declare capabilities and privacy by operation, with explicit route selection and no silent fallback. Use metadata-only traces for sensitive work. Qualify provider/model/task combinations with approved live fixtures before exposing them as reliable options. Check refusal and incomplete output explicitly. |

Use existing Zod and provider abstractions where they apply. Put business-rule validation after parsing and before preview, and repeat authorization, source revision, and applicability checks at approval. Commit proposals only once per request. Protect editor state on cancellation, retry, and two-tab conflicts. Keep derived caches outside canonical project state and tie them to source/version and access checks. [Tool dispatcher](agent-tools.mjs) · [Prompt assembly](public/prompt.js) · [Project merge](public/sync.js) · [Local routes](server.mjs)

### Implementation order

1. Fix the dispatcher and prompt boundaries. Add acceptance fixtures that expose failures and stop a provider call from creating an unreviewed change. Preserve existing files, archives, and Narrative behavior.
2. Ship the coverage tooling and lexical index under the Template terminology. Keep browse and retrieval local, and add authorship/rights filtering before growing the corpus.
3. Add one scoped model-backed writing tool per mode. Measure quality on the three acceptance projects. Add more features after the proposal and review cycle is reliable.
4. Ship the shared Visuals tab with deterministic diagrams and existing Narrative artwork. Then qualify a paid image backend per supported capability and add storyboard or more complex image jobs. Audit migration and attachment recovery before moving existing artwork into the shared workflow.

### Terra acceptance and live provider limits

After implementation, run separate Terra agents against three realistic isolated projects with disposable workspaces. Use permissioned or synthetic manuscripts, never a writer’s active unsaved project. Give each agent a task and an expected outcome, then let it use the normal UI without instructions on where to click. Capture screenshots, rough time to complete and confusion points. Each agent should exercise desktop, keyboard, and a narrow viewport. Add a separate regression pass on issues that cross modes.

- **Narrative** · Revise a scene from a mystery with a concealed clue. Verify cursor placement, viewpoint checks, Template search, Restyler’s local sentence correction, storyboard approval and undo.
- **Academic** · Work through an instrumented systems paper with real-looking LaTeX, evidence revisions, a contradictory result, a purpose-matched Template, a scoped patch, and an evidence-backed methods figure.
- **Theatrical** · Import a short screenplay with an out-of-order flashback and a stage excerpt with repeated dialogue. Resolve a prop handoff and standby/GO anchors, generate a visual, and verify the export and print layout.
- **Regression** · Repeat failures involving provider refusal, retries, stale sources, large projects, no-search-result handling, and saves after restart. Fix the reported defects and rerun the affected path with a Terra reviewer before calling the release ready.

Use mocked provider fixtures for failure coverage and exact replay. For live canaries, check which local provider keys are enabled, pin a model and test the actual endpoint for each task. Use Claude and OpenAI for most text checks where configured. Cap OpenRouter live tests at **US$8 total**, including images and uncertain-charge requests. Reserve the maximum estimated cost before submitting, track receipts, and stop when the next call could exceed the cap. Record observed capabilities and quality by route, including any skips. Measure cost per accepted task rather than raw cost per call.

The current audit and tests can establish the local baseline. The new writing tasks, diagram pipeline, and live model quality require post-implementation acceptance.
