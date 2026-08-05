import type { PageExtract } from "../shared/types";

/**
 * Readability-lite extraction.
 *
 * Deliberately small: pick the densest block of paragraph text, and read the
 * byline from the places publishers actually put it (JSON-LD, meta tags,
 * microdata, then class-name conventions).
 */

const BODY_SELECTORS = [
  "article",
  "[itemprop='articleBody']",
  "[data-component='text-block']",
  ".article-body",
  ".article__body",
  ".story-body",
  ".post-content",
  ".entry-content",
  "main",
  "[role='main']",
];

const BYLINE_SELECTORS = [
  "[rel='author']",
  "[itemprop='author'] [itemprop='name']",
  "[itemprop='author']",
  "[data-testid='byline']",
  ".byline",
  ".byline__name",
  ".author-name",
  ".c-byline__author",
  "article address",
];

const DEK_SELECTORS = [
  ".standfirst",
  ".subheadline",
  ".article__subhead",
  "[data-testid='standfirst']",
  "h2.subtitle",
];

const NOISE_SELECTORS =
  "script,style,noscript,figure,figcaption,aside,nav,footer,header,form,iframe," +
  ".advertisement,.ad,.newsletter,.related,.share,.comments";

function text(node: Element | null | undefined): string {
  return (node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

function meta(...names: string[]): string | null {
  for (const name of names) {
    const node =
      document.querySelector<HTMLMetaElement>(`meta[property='${name}']`) ??
      document.querySelector<HTMLMetaElement>(`meta[name='${name}']`);
    const value = node?.content?.trim();
    if (value) return value;
  }
  return null;
}

/** Structured data is the most reliable byline source when publishers ship it. */
function fromJsonLd(): { byline?: string; published?: string; headline?: string } {
  const out: { byline?: string; published?: string; headline?: string } = {};
  const nodes = document.querySelectorAll<HTMLScriptElement>(
    "script[type='application/ld+json']",
  );
  for (const node of nodes) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(node.textContent ?? "");
    } catch {
      continue;
    }
    const candidates: Record<string, unknown>[] = [];
    const push = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(push);
      else if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        candidates.push(record);
        if (record["@graph"]) push(record["@graph"]);
      }
    };
    push(parsed);

    for (const candidate of candidates) {
      const author = candidate.author;
      if (!out.byline && author) {
        const names = (Array.isArray(author) ? author : [author])
          .map((a) => (typeof a === "string" ? a : ((a as Record<string, unknown>)?.name as string)))
          .filter((n): n is string => typeof n === "string" && n.length > 0);
        if (names.length) out.byline = names.join(" and ");
      }
      if (!out.published && typeof candidate.datePublished === "string") {
        out.published = candidate.datePublished;
      }
      if (!out.headline && typeof candidate.headline === "string") {
        out.headline = candidate.headline;
      }
    }
  }
  return out;
}

function extractTitle(jsonLdHeadline?: string): string {
  return (
    meta("og:title", "twitter:title") ??
    text(document.querySelector("h1")) ??
    jsonLdHeadline ??
    document.title
  ).trim();
}

/**
 * Does this line read as a list of people's names?
 *
 * The shape-based test, used only when no publisher metadata exists. It has to
 * be strict: a false positive invents an author and then attaches a track record
 * to them, which is the worst thing this extension can do. So every fragment
 * must look like a name — two to four capitalized words, no digits, no verbs
 * hiding in a sentence.
 */
const NOT_A_NAME_WORD = new Set(
  ("the a an and or of for with without on in to from how why what when where which " +
    "your our their my its new best top guide part vol volume issue examining " +
    "understanding building inside about into after before").split(" "),
);

export function looksLikeNameList(value: string): boolean {
  const line = value.trim();
  if (line.length < 5 || line.length > 200) return false;
  // Prose gives itself away with terminal punctuation and internal stops.
  // Initials ("Jane Q. Smith") are removed first so they do not read as stops.
  if (/[.!?;:](\s|$)/.test(line.replace(/\b[A-Z]\.\s?/g, ""))) return false;
  if (/\d|@|https?:|\||©/.test(line)) return false;

  const fragments = line
    .replace(/^\s*(?:by|words by|written by)\s+/i, "")
    .split(/,|\band\b|&/i)
    .map((part) => part.trim())
    .filter(Boolean);
  if (fragments.length === 0 || fragments.length > 12) return false;

  return fragments.every((fragment) => {
    const parts = fragment.split(/\s+/);
    if (parts.length < 2 || parts.length > 4) return false;
    return parts.every(
      (part) =>
        // Capitalized throughout: "Margaret-Anne Storey", "Emerson Murphy-Hill".
        /^[A-Z][A-Za-z'’-]*\.?$/.test(part) &&
        // A Title Case subtitle passes the shape test otherwise. No surname is
        // "The" or "Guide", so one such word disqualifies the whole line.
        !NOT_A_NAME_WORD.has(part.toLowerCase().replace(/\.$/, "")),
    );
  });
}

/**
 * Last resort: read the byline off the page's own layout.
 *
 * Plenty of real publishers ship no JSON-LD, no `article:author` meta tag and no
 * `.byline` class — ACM Queue prints the authors as a bare heading under the
 * title. Without this the extension reports "no byline found" on a page whose
 * authors are the largest text on the screen after the headline.
 */
function bylineNearHeadline(): string | null {
  const heading = document.querySelector("h1");
  if (!heading) return null;

  const all = Array.from(document.querySelectorAll("h2,h3,h4,h5,p,div,span,address"));
  const after = all.filter(
    (node) =>
      heading.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING &&
      !node.contains(heading),
  );

  const dek = extractDek();

  // Only the first handful: further down the page a photo credit or a quote
  // can pass the same shape test.
  for (const node of after.slice(0, 25)) {
    // Skip wrappers — we want the element that holds the names directly.
    if (node.querySelector("h2,h3,h4,h5,p,div,span,address")) continue;
    const value = text(node);
    if (value === dek) continue;
    if (looksLikeNameList(value)) return value;
  }
  return null;
}

function extractByline(jsonLdByline?: string): string | null {
  if (jsonLdByline) return jsonLdByline;
  const fromMeta = meta("article:author", "author", "byl", "parsely-author");
  if (fromMeta && !fromMeta.startsWith("http")) return fromMeta;
  for (const selector of BYLINE_SELECTORS) {
    const value = text(document.querySelector(selector));
    if (value && value.length < 160) return value;
  }
  return bylineNearHeadline();
}

function extractDek(): string | null {
  for (const selector of DEK_SELECTORS) {
    const value = text(document.querySelector(selector));
    if (value) return value;
  }
  return meta("og:description", "description");
}

function extractPublished(jsonLdPublished?: string): string | null {
  const raw =
    jsonLdPublished ??
    meta("article:published_time", "datePublished", "publish-date") ??
    document.querySelector("time[datetime]")?.getAttribute("datetime") ??
    null;
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function paragraphScore(container: Element): number {
  let total = 0;
  for (const p of container.querySelectorAll("p")) {
    const length = text(p).length;
    // Short <p> nodes are usually captions, credits, or promo copy.
    if (length > 60) total += length;
  }
  return total;
}

/** Pick the container holding the article prose. */
export function findBodyContainer(): Element | null {
  let best: Element | null = null;
  let bestScore = 0;

  const candidates = new Set<Element>();
  for (const selector of BODY_SELECTORS) {
    document.querySelectorAll(selector).forEach((node) => candidates.add(node));
  }
  if (candidates.size === 0) {
    document.querySelectorAll("div,section").forEach((node) => candidates.add(node));
  }

  for (const candidate of candidates) {
    const score = paragraphScore(candidate);
    // Prefer the deepest container that still holds the text, so we don't grab
    // the whole page when <main> wraps a tight .article-body.
    const deeper = best !== null && score === bestScore && best.contains(candidate);
    if (score > bestScore || deeper) {
      best = candidate;
      bestScore = score;
    }
  }
  return bestScore > 200 ? best : null;
}

function containerText(container: Element): string {
  const clone = container.cloneNode(true) as Element;
  clone.querySelectorAll(NOISE_SELECTORS).forEach((node) => node.remove());
  const paragraphs = Array.from(clone.querySelectorAll("p,li,h2,h3"))
    .map((node) => text(node))
    .filter((value) => value.length > 40);
  return paragraphs.length ? paragraphs.join("\n\n") : text(clone);
}

export function extractPage(): PageExtract {
  const jsonLd = fromJsonLd();
  const container = findBodyContainer();
  const body = container ? containerText(container) : "";
  const title = extractTitle(jsonLd.headline);
  const wordCount = body.split(/\s+/).filter(Boolean).length;

  return {
    url: location.href,
    title,
    body,
    byline: extractByline(jsonLd.byline),
    byline_kind: "person",
    dek: extractDek(),
    published_at: extractPublished(jsonLd.published),
    outlet_name: meta("og:site_name") ?? null,
    isArticle: Boolean(title) && wordCount >= 120,
  };
}
