# Writing a paper for a human reader

The author decides what a reader should understand, the order they learn it, and how strong each conclusion can be. Studio should carry those decisions from the outline through each Agent edit and show where a draft departs from them. The author should be able to steer a paper by changing an explanation decision and approving a focused revision.

## A workflow around explanation

1. In **Argument**, name the audience and what they can already be expected to know. Write the question the paper answers and the one sentence the reader should be able to repeat. A specialist audience might already understand classifier recall but need an explanation of the specific wake-up policy. A general systems audience might need both.
2. Give each section a reader question and an exit condition. Results might answer “What changes when the gate is enabled?” By the end, the reader should know the two denominators, which outcome trades off against power, and why the replay does not establish equivalence.
3. Structure paragraphs around what they do. A finding paragraph might give the result, cite the table, interpret the difference, and state the boundary. An explanation can instead name a mechanism, walk through a case, and return to the claim. Supply a small menu of moves from the Library when the writer needs it. Let the author choose an order, skip moves, and pin language or argument decisions.
4. Keep the reader's state visible beside the selected passage. Show the question in one line and up to three matters that affect this passage, such as a term to define, a comparison to name, or a claim with a missing source. Clicking a matter should jump to the relevant sentence, definition, or evidence. Deep checks and full coverage belong behind a disclosure.
5. Review the paper as a first-time reader. Ask the reviewer to state the takeaway from the text up to a boundary and cite what let it infer it. Compare that paraphrase with the author’s intent. A mismatch can prompt a limited proposal that the author reviews with its evidence and before/after text.

### An example from the demo paper

The author wants a systems reader to understand both the benefit and the cost of a wake-up gate. The useful order is to explain the two policies, state what stays fixed, define active duty fraction, show the modelled power difference, then explain the one additional alarm miss separately. The paragraph should distinguish 32% lower modelled power from a decline of two percentage points in recall. A joint-outcome figure helps the reader see why it is one alarm. The limit follows directly from the indoor, illustrative replay.

If the draft begins “We obtain 32% lower power with only a 2% degradation,” Studio can underline the missing baselines and imprecise recall unit. The Agent can propose two clearer sentences using the linked table. The author should be able to keep their own wording, swap the sentence order, or ask for the denominator to come first.

## What the Agent receives when writing

Use the argument graph for dependencies and the manuscript for the order in which a reader actually encounters them. A node for the wake-up gate can link to its definition, the policy comparison it enables, and the two separate interpretations that follow. Each node or relationship can point to the exact passage where it is established. This lets Studio distinguish something introduced earlier, something the audience can be expected to know, something the current passage must establish, and something planned for later. Record evidence relationships separately from teaching dependencies. A table can support a claim while still appearing after the prose first previews it.

When the author asks for a revision, assemble a short, position-specific brief from the saved outline, graph, and manuscript revision.

| Include | Example for the wake-up gate Results passage |
| --- | --- |
| Where the reader is | Design introduced the two policies and defined duty cycle. Methods established the shared replay, classifier, and denominator. Fetch the exact definition or comparison protocol if the edit depends on its wording. |
| What this passage does | Answer what changes when the gate is enabled. Carry forward the question from Methods and leave the reader able to explain the trade-off. |
| How the reasoning should unfold | State the comparator and what stays fixed. Explain the modelled power difference. Then use the paired alarm outcomes to explain the separate recall difference. Close with the scope of the example. |
| What the claims depend on | Link to the exact equation, table, figure, and evidence revisions. Keep the model assumptions and the alarm counts distinct. Carry the qualification that the replay is illustrative and indoor. |
| What the next passage needs | Discussion will consider the missed chime and what a field evaluation would need. Signal that question briefly if it helps the transition. |

Build the brief deterministically from the selected section’s prerequisites, adjacent sections, and linked evidence. Keep the author’s instruction, exact target LaTeX, and the few dependencies that govern the edit present through every tool round. Use the existing paged source reads for original passages and additional graph neighbors. Search can suggest records, while anchored text establishes what appeared and where. If Studio finds an intended prerequisite with no supporting passage, show it as a gap and let the author ask the Agent to introduce it, move it, or treat it as assumed knowledge.

The author can set an order or accept a suggested one. Honor deliberate exceptions, such as an abstract that previews a result before its derivation. The editing Agent can see a brief statement of what the next section needs. The first-time-reader check has a stricter view: the manuscript through the selected boundary and the audience’s assumed knowledge. Apply that same boundary to its tools, graph lookups, and recalled discussion. Compare the reader’s account with the intended takeaway afterward, so the review can expose a missing link.

Version the brief against the selected passage, order, and the definitions, evidence, and author decisions it actually uses. Reordering a prerequisite or replacing evidence should refresh the affected result and invalidate a dependent edit approval. Keep unrelated source edits independent when the same dependencies still hold. Test two identical target paragraphs after different lead-ins and verify that Studio gives the Agent different context and surfaces only the relevant gap.

## Engineering

| Layer | Design |
| --- | --- |
| Author decisions | Add a versioned audience brief, per-section reader questions and exit conditions, and optional paragraph-level roles and protected wording. Store them as author-owned data distinct from suggestions. Reuse existing section and claim IDs. Keep ordinary LaTeX source as the manuscript, with stable offsets or anchored quotes in Studio metadata. |
| Reader state | Build a read-order projection from document order and explicit dependencies. Track introduced concepts, abbreviations and symbols, open questions, prior claims, and the first figure/table references. Keep states for specified prerequisite, confirmed introduction, and unknown. Resolve exact material by section ID and revision. A fact present elsewhere in the graph only counts as available to the reader after it appears or the author marks it as assumed background. |
| Cheap checks | Parse a supported set of LaTeX constructs to find labels, references, definitions, acronyms, and numbered figures/tables. Report broken references, a figure without an in-text callout, and possible use-before-definition with an exact location. Use evidence links to check claim coverage and revisions. Treat long paragraphs, repeated openings and clusters of new terms as leads for human review. |
| Model context | Supply the author’s audience brief, purpose of the section, exact selected LaTeX, relevant prior definitions and what the reader should learn by the next boundary. Retrieve the exact linked evidence and nearby prose only as needed. Keep future passages available to a separate structure review. Omit them from a first-time-reader check so the model cannot solve gaps with later information. |
| Proposals | Return the reason, the exact original span, a focused LaTeX replacement, and which reader question or issue it addresses. Keep label and citation integrity checks, revision checks, and approval. Offer a separate outline move when the problem is ordering. Separate formatting edits from changes to a factual claim. |
| Caching and invalidation | Cache local indexes per section revision. Cache reader checks by preceding section IDs and revisions, audience brief, and check version. When the author edits a definition or reorders sections, refresh dependent findings from the first affected point. Review sections in small batches when the author requests a whole-paper pass. Show coverage and reuse current findings. |
| Evaluation | Seed papers with a late definition, a missing comparator, a misleading order, a claim that outruns the evidence, and an intentional exception. Compare with a plain single-prompt Claude workflow on the same passages. Have domain readers recall the takeaway and limits, identify what confused them, and judge how much author voice survived. Track unsupported statements, accepted edits, time to a usable revision, and cost. |

## Build sequence

1. Add the audience brief and reader question on each section. Reuse the existing claim graph and source receipts. Ship the first checks for definitions, cross-references, and evidence coverage.
2. Add one constrained Agent action, **Explain this passage**, which explains the reader problem and proposes a narrowly scoped change. Require that the writer can move directly between the issue, the prose, and the source.
3. Add the prefix-based reader check. Test with human readers before adding automatic whole-paper reviews or broad prose scores. Add library examples progressively from failures the reader check surfaces, including introductions, figure walkthroughs, alternative explanations, and rebuttals.
