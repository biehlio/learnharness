# Domain Docs

This repo uses a single domain context.

## Before exploring

- Read `GLOSSARY.md` at the repo root.
- Read ADRs in `docs/adr/` that touch the area you're about to work in.

If either location doesn't exist, proceed silently. Don't flag its absence
or suggest creating it upfront. `/domain-modeling` creates domain docs as
terms and decisions are resolved.

## Use the glossary's vocabulary

Use the glossary's terms for domain concepts in issue titles, refactor
proposals, hypotheses, and test names. Avoid synonyms the glossary explicitly
rejects. If a term is missing, check whether you're introducing new language
or have found a gap to resolve with `/domain-modeling`.

## Flag ADR conflicts

If your output contradicts an existing ADR, call out the conflict explicitly
and explain why the decision is worth reopening.
