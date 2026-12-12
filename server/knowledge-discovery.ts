import { createHash } from 'node:crypto';
import type { LibraryReference } from '../shared/library.js';
import { z } from 'zod';
import type { KnowledgePage } from '../shared/types.js';
export const discoverySchema = z.object({
  description: z.string().trim().min(1).max(600),
  tags: z.array(z.string().trim().min(1).max(50)).max(12).default([]),
  aliases: z.array(z.string().trim().min(1).max(100)).max(12).default([]),
  category: z
    .enum(['reference', 'definition', 'calculation_rule', 'query_recipe', 'procedure'])
    .default('reference'),
});
const words = (text: string) => [
  ...new Set(
    text
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replaceAll('_', ' ')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .match(/[\p{L}\p{N}]+/gu) || [],
  ),
];
const stop = new Set([
  'a',
  'an',
  'the',
  'what',
  'how',
  'is',
  'are',
  'to',
  'for',
  'of',
  'in',
  'and',
  'please',
  'can',
  'you',
  'our',
  'this',
  'that',
  'with',
]);

// Keep a heading with its subheadings if they fit. Split oversized plain text with overlap.
function bestPassage(doc: KnowledgePage, terms: string[]) {
  const text = doc.text;
  const first = { offset: 0, length: Math.min(4500, text.length), bonus: 0 };
  if (doc.method || text.length <= 4500) return first;
  let best = first;
  function score(offset: number, end: number, heading: string) {
    const length = end - offset;
    const tokens = new Set(words(text.slice(offset, end)));
    const title = new Set(words(heading));
    const bonus = terms.reduce(
      (sum, t) => sum + (tokens.has(t) ? 1 : 0) + (title.has(t) ? 3 : 0),
      0,
    );
    if (bonus > best.bonus) best = { offset, length, bonus };
  }
  function visit(start: number, end: number, depth: number, heading: string) {
    if (end - start <= 4500) {
      score(start, end, heading);
      return;
    }
    if (depth <= 6) {
      const pattern = new RegExp('^#{' + depth + '}[ \\t]+(.+)$', 'gm');
      const sections = [...text.slice(start, end).matchAll(pattern)];
      if (!sections.length) {
        visit(start, end, depth + 1, heading);
        return;
      }
      const preamble = start + sections[0]!.index!;
      if (preamble > start) visit(start, preamble, depth + 1, heading);
      for (const [i, m] of sections.entries()) {
        const next = sections[i + 1];
        visit(start + m.index!, next ? start + next.index! : end, depth + 1, m[1]!);
      }
      return;
    }
    for (let offset = start; offset < end; offset += 3600) {
      score(offset, Math.min(offset + 4500, end), heading);
      if (offset + 4500 >= end) break;
    }
  }
  visit(0, text.length, 1, '');
  return best;
}
// Expand common workplace vocabulary locally. Preserve exact identifiers and original terms.
const phrases: [RegExp, string][] = [
  [/\b(?:non[- ]?renewal|auto[- ]?renew|renewing|renewals?)\b/i, 'renewal notice'],
  [
    /\b(?:vendor|contract|supplier|agreement)\b.*\b(?:another year|cancel|extend|expire|terminate)\b/i,
    'renewal notice termination',
  ],
  [/\b(?:expenses|charges|fees)\b/i, 'costs'],
  [/\b(?:landlord|rent|tenant.{0,50}(?:building|expenses|charges))\b/i, 'lease'],
  [/\b(?:move out|vacate|surrender)\b/i, 'lease exit'],
  [/\b(?:fixing|fix|repairs?)\b/i, 'repair repairs'],
  [/\b(?:offboard|leaves the company|last day)\b/i, 'offboarding access'],
  [/\b(?:two.factor|multi.factor|2fa)\b/i, 'mfa'],
];
export function sourceKey(doc: KnowledgePage) {
  return createHash('sha256')
    .update(JSON.stringify([doc.id, doc.revision, doc.name, doc.text]))
    .digest('hex')
    .slice(0, 32);
}
export function citationUrl(doc: KnowledgePage, offset: number, length: number) {
  if (!doc.projectId || !length) return undefined;
  return (
    '/api/projects/' + doc.projectId + '/passages/' + sourceKey(doc) + '/' + offset + '/' + length
  );
}
export function rankKnowledge(documents: KnowledgePage[], query: string) {
  const expanded = phrases
    .filter(([regex]) => regex.test(query))
    .map(([, extra]) => extra)
    .join(' ');
  const terms = words(query + ' ' + expanded)
    .filter((t) => !stop.has(t))
    .slice(0, 128);
  if (!terms.length)
    return documents.map((doc) => ({ doc, score: 0, passage: { offset: 0, length: 0, bonus: 0 } }));
  return documents
    .map((doc) => {
      const title = words(doc.name),
        tags = words((doc.tags || []).join(' '));
      const aliases = words((doc.aliases || []).join(' '));
      const description = words(doc.description || ''),
        body = new Set(words(doc.text));
      const score = terms.reduce(
        (sum, t) =>
          sum +
          (title.includes(t) ? 8 : 0) +
          (aliases.includes(t) ? 7 : 0) +
          (tags.includes(t) ? 6 : 0) +
          (description.includes(t) ? 4 : 0) +
          (body.has(t) ? 1 : 0),
        0,
      );
      const passage = score ? bestPassage(doc, terms) : { offset: 0, length: 0, bonus: 0 };
      return {
        doc,
        passage,
        score: score ? score + (doc.verified ? 2 : 0) + Math.min(8, passage.bonus) : 0,
      };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.doc.name.localeCompare(b.doc.name));
}

/** Bounded excerpts, not just an index: small models should not need a tool call to use memory. */
export function knowledgeContext(documents: KnowledgePage[], query: string, contextWindow: number) {
  const pages: {
    id: string;
    title: string;
    description?: string;
    text: string;
    verified: boolean;
    truncated: boolean;
    method: boolean;
    library?: LibraryReference;
    offset?: number;
    citationUrl?: string;
    department?: KnowledgePage['department'];
  }[] = [];
  const budget = Math.min(12000, Math.floor(contextWindow / 2));
  for (const { doc, score, passage } of rankKnowledge(documents, query)) {
    if (score < 4 || pages.length >= 3) break;
    const { offset, length } = passage;
    const page = {
      id: doc.id,
      title: doc.name,
      description: doc.description,
      text: doc.text.slice(offset, offset + length),
      offset,
      citationUrl: citationUrl(doc, offset, length),
      department: doc.department,
      verified: !!doc.verified,
      truncated: doc.text.length > length,
      method: !!doc.method,
      ...(doc.library ? { library: doc.library } : {}),
    };
    // Fit smaller context windows without losing the source offset.
    while (Buffer.byteLength(JSON.stringify([...pages, page])) > budget && page.text.length > 256) {
      page.text = page.text.slice(0, Math.floor(page.text.length * 0.75));
      page.truncated = true;
      page.citationUrl = citationUrl(doc, offset, page.text.length);
    }
    if (Buffer.byteLength(JSON.stringify([...pages, page])) > budget) continue;
    pages.push(page);
  }
  return pages;
}

/** Parent-side search_knowledge: a ranked page of catalog metadata, never page text. */
export function searchKnowledge(documents: KnowledgePage[], args: unknown) {
  const { query, offset } = z
    .object({ query: z.string().max(200), offset: z.number().int().min(0).default(0) })
    .parse(args);
  const matches = rankKnowledge(documents, query);
  return {
    total: matches.length,
    pages: matches
      .slice(offset, offset + 10)
      .map(({ doc: { id, name, revision, description, library }, passage }) => ({
        offset: passage.offset,
        id,
        name,
        revision,
        description,
        library,
      })),
    nextOffset: offset + 10 < matches.length ? offset + 10 : null,
  };
}

/** Parent-side read_knowledge over the catalog captured at the start of the turn. */
export function readKnowledge(documents: KnowledgePage[], args: unknown, contextWindow: number) {
  const maximum = Math.min(6000, Math.floor(contextWindow / 2));
  const { id, offset, length } = z
    .object({
      id: z.string().max(300),
      offset: z.number().int().min(0).default(0),
      length: z.number().int().min(1).max(maximum).optional(),
    })
    .parse(args);
  const doc = documents.find((d) => d.id === id);
  if (!doc) throw new Error('Knowledge page not found in this project.');
  const end = offset + (length || maximum);
  return {
    id: doc.id,
    name: doc.name,
    revision: doc.revision,
    library: doc.library,
    text: doc.text.slice(offset, end),
    citationUrl: citationUrl(doc, offset, doc.text.slice(offset, end).length),
    department: doc.department,
    nextOffset: end < doc.text.length ? end : null,
  };
}
