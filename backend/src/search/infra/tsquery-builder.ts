import { ParsedQuery, QueryGroup } from '../domain/search.types';

// Language -> PostgreSQL text search configuration. Names are fixed literals,
// never derived from user input.
export const SEARCH_CONFIG = { fr: 'ochocast_fr' } as const;
// Unstemmed configuration used to rank exact-form matches.
export const EXACT_CONFIG = 'ochocast_exact';

const DEFAULT_LANGUAGE = 'fr';

export interface TsQueries {
  /** Required groups (&&) and every exclusion negated (!!). */
  all: string;
  /** Required groups combined with ||, no exclusions. */
  any: string;
  /** Required groups combined with &&, no exclusions. */
  positive: string;
  /** Same as `all`, on the unstemmed configuration. */
  exact: string;
}

/**
 * Builds SQL fragments evaluating to `tsquery` from a parsed query. User text
 * is only ever bound through `$n` placeholders appended to `params`; each
 * distinct string is pushed once and reused by every fragment. Returns null
 * when there is no required group. With `prefix`, each term of a required group
 * also matches the words it begins with ("comm" finds "commission"); phrases
 * and exclusions stay whole-word.
 */
export function buildTsQueries(
  q: ParsedQuery,
  params: unknown[],
  options: { prefix?: boolean } = {},
): TsQueries | null {
  if (q.groups.length === 0) return null;

  const placeholders = new Map<string, string>();
  const bind = (value: string): string => {
    let placeholder = placeholders.get(value);
    if (!placeholder) {
      params.push(value);
      placeholder = `$${params.length}`;
      placeholders.set(value, placeholder);
    }
    return placeholder;
  };

  const word = (config: string, text: string) =>
    `plainto_tsquery('${config}', ${bind(text)})`;
  // `'comm'` becomes `'comm':*`. A term that is only stop words gives an empty
  // tsquery, which cannot take the `:*` suffix: it is left as it is.
  const prefixWord = (config: string, text: string) => {
    const base = word(config, text);
    return `(CASE WHEN numnode(${base}) = 0 THEN ${base} ELSE (${base}::text || ':*')::tsquery END)`;
  };
  const phrase = (config: string, text: string) =>
    `phraseto_tsquery('${config}', ${bind(text)})`;
  const group = (config: string, g: QueryGroup) =>
    g.kind === 'phrase'
      ? `(${phrase(config, g.text)})`
      : `(${g.alternatives
          .map((a) =>
            options.prefix ? prefixWord(config, a) : word(config, a),
          )
          .join(' || ')})`;
  const excluded = (config: string, text: string) =>
    `!!(${/\s/.test(text) ? phrase(config, text) : word(config, text)})`;

  const positive = (config: string) =>
    q.groups.map((g) => group(config, g)).join(' && ');
  const withExclusions = (config: string) =>
    [positive(config), ...q.excluded.map((e) => excluded(config, e))].join(
      ' && ',
    );

  // Whole fragments are parenthesised: `&&` and `||` have the same precedence
  // as `@@`, so `x @@ (A) && (B)` would not parse as `x @@ ((A) && (B))`.
  const wrap = (sql: string) => `(${sql})`;
  const fr = SEARCH_CONFIG[DEFAULT_LANGUAGE];
  return {
    all: wrap(withExclusions(fr)),
    any: wrap(q.groups.map((g) => group(fr, g)).join(' || ')),
    positive: wrap(positive(fr)),
    exact: wrap(withExclusions(EXACT_CONFIG)),
  };
}
