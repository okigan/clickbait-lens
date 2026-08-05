import type { PageExtract } from "../shared/types";

/**
 * YouTube extraction.
 *
 * A video is the same shape as an article: the title is the headline, the
 * channel is the author, and the description plus whatever transcript is on the
 * page is the body. That means no new backend concepts — a channel's track
 * record is built by exactly the machinery that builds a journalist's.
 *
 * Selectors are best-effort against a DOM that changes without notice, so every
 * field has an Open Graph or meta-tag fallback. `og:url` is also how we decide
 * we are on YouTube at all, which is both what YouTube actually publishes and
 * what makes this testable against a local fixture.
 */

export type YouTubeView =
  | { kind: "watch"; canonicalUrl: string }
  | { kind: "channel"; canonicalUrl: string; handle: string }
  | { kind: "other" };

function text(node: Element | null | undefined): string {
  return (node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

function meta(...names: string[]): string | null {
  for (const name of names) {
    const node =
      document.querySelector<HTMLMetaElement>(`meta[property='${name}']`) ??
      document.querySelector<HTMLMetaElement>(`meta[name='${name}']`) ??
      document.querySelector<HTMLMetaElement>(`meta[itemprop='${name}']`);
    const value = node?.content?.trim();
    if (value) return value;
  }
  return null;
}

function first(selectors: string[]): string {
  for (const selector of selectors) {
    const value = text(document.querySelector(selector));
    if (value) return value;
  }
  return "";
}

/** The canonical youtube.com URL for this page, or null if we aren't on one. */
function canonicalYouTubeUrl(): string | null {
  const candidates = [meta("og:url"), document.querySelector("link[rel='canonical']")?.getAttribute("href"), location.href];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate, location.href);
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
        return url.toString();
      }
    } catch {
      // Ignore unparseable values and try the next candidate.
    }
  }
  return null;
}

export function youTubeView(): YouTubeView {
  const canonical = canonicalYouTubeUrl();
  if (!canonical) return { kind: "other" };

  const url = new URL(canonical);
  if (url.pathname === "/watch" || url.pathname.startsWith("/shorts/") || url.hostname.endsWith("youtu.be")) {
    return { kind: "watch", canonicalUrl: canonical };
  }

  const channelMatch = url.pathname.match(/^\/(?:@([^/]+)|c\/([^/]+)|user\/([^/]+)|channel\/([^/]+))/);
  if (channelMatch) {
    const handle = channelMatch.slice(1).find(Boolean) ?? "";
    return { kind: "channel", canonicalUrl: canonical, handle: decodeURIComponent(handle) };
  }
  return { kind: "other" };
}

function channelName(): string | null {
  const fromDom = first([
    "ytd-video-owner-renderer ytd-channel-name a",
    "ytd-channel-name#channel-name a",
    "#owner #channel-name a",
    "#upload-info #channel-name a",
    ".ytm-channel-name a",
    "[itemprop='author'] [itemprop='name']",
    "[data-testid='channel-name']",
  ]);
  if (fromDom) return fromDom;

  const linkName = document
    .querySelector("span[itemprop='author'] link[itemprop='name']")
    ?.getAttribute("content");
  return linkName?.trim() || meta("author") || null;
}

/**
 * The transcript, if the viewer has it open.
 *
 * We never auto-open it: the value of a video is mostly in what is said, but
 * silently fetching caption tracks is a bigger promise than this prototype
 * should make. With the panel closed we fall back to the description, and the
 * `thin_body` signal correctly reports that we had little to go on.
 */
function transcript(): string {
  const segments = Array.from(
    document.querySelectorAll(
      "ytd-transcript-segment-renderer .segment-text, .ytd-transcript-segment-renderer yt-formatted-string, [data-testid='transcript-segment']",
    ),
  )
    .map((node) => text(node))
    .filter(Boolean);
  return segments.join(" ");
}

function description(): string {
  const expanded = first([
    "#description-inline-expander yt-attributed-string",
    "ytd-text-inline-expander #plain-snippet-text",
    "#description yt-formatted-string",
    "#description",
    "[data-testid='video-description']",
  ]);
  return expanded || meta("og:description", "description") || "";
}

function publishedAt(): string | null {
  const raw =
    meta("datePublished", "uploadDate", "og:video:release_date") ??
    document.querySelector("meta[itemprop='datePublished']")?.getAttribute("content") ??
    null;
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function extractVideo(canonicalUrl: string): PageExtract {
  const title =
    first(["ytd-watch-metadata h1 yt-formatted-string", "ytd-watch-metadata h1", "h1.title", "h1"]) ||
    meta("og:title", "title") ||
    document.title.replace(/ - YouTube$/, "");

  const spoken = transcript();
  const body = [description(), spoken].filter(Boolean).join("\n\n");

  return {
    url: canonicalUrl,
    title: title.trim(),
    body,
    byline: channelName(),
    byline_kind: "channel",
    dek: null,
    published_at: publishedAt(),
    outlet_name: "YouTube",
    // A video with a title and a channel is worth analyzing even when the
    // description is thin — the title is the claim being made.
    isArticle: Boolean(title.trim()),
  };
}

/** The channel's display name on a channel page. */
export function extractChannelName(view: Extract<YouTubeView, { kind: "channel" }>): string {
  const fromDom = first([
    "ytd-channel-name#channel-name yt-formatted-string",
    "#channel-header #text",
    "yt-dynamic-text-view-model h1",
    "[data-testid='channel-title']",
    "h1",
  ]);
  const fromMeta = meta("og:title")?.replace(/ - YouTube$/, "");
  return (fromDom || fromMeta || view.handle).trim();
}
