/**
 * Curates links and feed items for the alvagante.com Jekyll site.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { parse as parseYaml, stringify as stringifyYaml } from "npm:yaml@2.7.0";
import { XMLParser } from "npm:fast-xml-parser@4.5.1";

const LinkSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  description: z.string().default(""),
  topic: z.string().default("General"),
  category: z.string().default("General"),
  section: z.string().default("General"),
  tags: z.array(z.string()).default([]),
  audience: z.string().default("readers"),
  pricing: z.string().default("unknown"),
  logo: z.string().nullish(),
  favicon: z.string().nullish(),
  sublinks: z.array(z.object({ title: z.string(), url: z.string().url() }))
    .default([]),
  notes: z.string().nullish(),
  last_checked: z.string().nullish(),
});

type Link = z.infer<typeof LinkSchema>;

const SourceSchema = z.object({
  name: z.string(),
  url: z.string().url(),
  topic: z.string().default("General"),
  category: z.string().default("General"),
  section: z.string().default("General"),
  tags: z.array(z.string()).default([]),
  enabled: z.boolean().default(true),
  importance_bias: z.number().default(1),
  favicon: z.string().nullish(),
  /** False when the publisher's terms cover its text but not its pictures. */
  images: z.boolean().default(true),
});

const NewsItemSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  source: z.string(),
  source_favicon: z.string().nullish(),
  image: z.string().nullish(),
  summary: z.string(),
  category: z.string(),
  tags: z.array(z.string()).default([]),
  relevance: z.number().min(0).max(1),
  published_at: z.string(),
});

const DigestSchema = z.object({
  date: z.string(),
  generated_at: z.string(),
  items: z.array(NewsItemSchema),
});

const GlobalArgsSchema = z.object({
  repoDir: z.string().default("."),
  linksPath: z.string().default("_data/links"),
  newsSourcesPath: z.string().default("_data/sources"),
  generatedNewsDir: z.string().default("_data/generated/news"),
  newsDayPagesDir: z.string().default("_news_days"),
  chroniclePagesDir: z.string().default("_chronicles"),
  rssPath: z.string().default("rss.xml"),
  siteUrl: z.string().url().default("https://alvagante.com"),
  openaiModel: z.string().default("gpt-5.4-mini"),
  openaiApiKey: z.string().optional(),
  ollamaBaseUrl: z.string().default("http://localhost:11434"),
  ollamaModel: z.string().optional(),
  feedFetchTimeoutMs: z.number().int().positive().default(20000),
  feedFetchConcurrency: z.number().int().positive().default(24),
  aiRequestTimeoutMs: z.number().int().positive().default(600000),
  maxItemsPerSource: z.number().int().positive().default(8),
  feedSelectionMode: z.enum(["lookback_days", "latest_per_source"]).default(
    "latest_per_source",
  ),
  newsLookbackDays: z.number().int().positive().default(2),
  latestItemsPerSource: z.number().int().positive().default(5),
  maxDigestItems: z.number().int().positive().default(500),
});

const FetchFeedsArgsSchema = z.object({
  maxItemsPerSource: z.number().int().positive().optional(),
  feedFetchTimeoutMs: z.number().int().positive().optional(),
});

const BuildDigestArgsSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  writeFile: z.boolean().default(true),
  writeRss: z.boolean().default(true),
  maxItems: z.number().int().positive().optional(),
  feedSelectionMode: z.enum(["lookback_days", "latest_per_source"]).optional(),
  newsLookbackDays: z.number().int().positive().optional(),
  latestItemsPerSource: z.number().int().positive().optional(),
  maxItemsPerSource: z.number().int().positive().optional(),
  feedFetchTimeoutMs: z.number().int().positive().optional(),
  aiRequestTimeoutMs: z.number().int().positive().optional(),
  openaiApiKey: z.string().optional(),
  openaiModel: z.string().optional(),
  ollamaBaseUrl: z.string().optional(),
  ollamaModel: z.string().optional(),
});

const EnrichLinkMetadataArgsSchema = z.object({
  /** Skip writing files — useful for previewing what would change. */
  dryRun: z.boolean().default(false),
  /** Limit enrichment to specific topic subdirectories (e.g. ["ai", "security"]). */
  topics: z.array(z.string()).optional(),
  /** Phase 1: AI-inferred descriptions, pricing, and audience. */
  phase1: z.boolean().default(true),
  /** Phase 2: Upstream HTML fetch for og:image (logo) and meta description hint. */
  phase2: z.boolean().default(true),
  /** Phase 3: AI-suggested canonical sublinks (docs, GitHub, pricing). */
  phase3: z.boolean().default(true),
  /** Description shorter than this (chars) is considered terse and will be rewritten. */
  descriptionMinLength: z.number().int().positive().default(80),
  /** Links per AI batch call. */
  batchSize: z.number().int().positive().default(25),
  /** Max parallel HTTP fetches for Phase 2. */
  concurrency: z.number().int().positive().default(8),
  openaiApiKey: z.string().optional(),
  openaiModel: z.string().optional(),
  ollamaBaseUrl: z.string().optional(),
  ollamaModel: z.string().optional(),
  /** Re-enrich even entries that already appear complete. */
  forceReenrich: z.boolean().default(false),
});

type Source = z.infer<typeof SourceSchema>;
type NewsItem = z.infer<typeof NewsItemSchema>;

interface SiteMetadata {
  ogImage?: string;
  description?: string;
}

interface LinkEnrichInput {
  url: string;
  title: string;
  description: string;
  category: string;
  section: string;
  pricing: string;
  audience: string;
  hasSublinks: boolean;
  ogHint?: string;
  needsDescription: boolean;
  needsPricing: boolean;
  needsSublinks: boolean;
}

interface LinkEnrichOutput {
  url: string;
  description?: string;
  pricing?: string;
  audience?: string;
  sublinks?: Array<{ title: string; url: string }>;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  textNodeName: "text",
});

// ─── Core YAML helpers ────────────────────────────────────────────────────────

function pathJoin(...parts: string[]): string {
  return parts.filter(Boolean).join("/").replaceAll(/\/+/g, "/");
}

async function readYamlFile<T>(path: string, fallback: T): Promise<T> {
  try {
    const raw = await Deno.readTextFile(path);
    return (parseYaml(raw) ?? fallback) as T;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return fallback;
    throw error;
  }
}

async function readYamlListPath(path: string): Promise<unknown[]> {
  try {
    const stat = await Deno.stat(path);
    if (stat.isFile) return await readYamlFile<unknown[]>(path, []);
    if (!stat.isDirectory) return [];
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return [];
    throw error;
  }

  const links: unknown[] = [];
  for await (const entry of Deno.readDir(path)) {
    const child = pathJoin(path, entry.name);
    if (entry.isDirectory) {
      links.push(...await readYamlListPath(child));
    } else if (entry.isFile && /\.ya?ml$/.test(entry.name)) {
      links.push(...await readYamlFile<unknown[]>(child, []));
    }
  }
  return links;
}

// ─── General utilities ────────────────────────────────────────────────────────

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (value && typeof value === "object" && "text" in value) {
    return text((value as { text: unknown }).text);
  }
  return "";
}

function decodeEntities(value: string): string {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&#8217;", "'")
    .replaceAll("&#8216;", "'")
    .replaceAll("&#8220;", '"')
    .replaceAll("&#8221;", '"');
}

function stripHtml(value: string): string {
  return decodeEntities(value)
    .replaceAll(/<script[\s\S]*?<\/script>/gi, "")
    .replaceAll(/<style[\s\S]*?<\/style>/gi, "")
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
}

function firstLink(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return firstLink(value[0]);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return text(record.href ?? record["@_href"] ?? record.text);
  }
  return "";
}

/**
 * Published summaries stay short extracts: some feeds carry whole articles, and
 * republishing those is a copyright problem. Do not raise this casually.
 */
const MAX_SUMMARY_WORDS = 50;

function capSummary(summary: string): string {
  const words = summary.split(/\s+/).filter(Boolean);
  if (words.length <= MAX_SUMMARY_WORDS) return summary;
  return words.slice(0, MAX_SUMMARY_WORDS).join(" ") + "…";
}

const NON_IMAGE_URL =
  /\.(mp3|m4a|mp4|m4v|ogg|oga|wav|webm|mov|pdf)(\?|#|$)|podtrac|favicon|feedburner|feeds\.feedblitz|pixel\.wp\.com|stats\.wordpress\.com|s\.w\.org\/images\/core\/emoji|gravatar\.com|\/emoji\/|doubleclick|share[-_]?button/i;
const IMAGE_URL = /\.(jpe?g|png|webp|gif|avif)(\?|#|$)/i;

/**
 * Original picture for a feed item, never the site icon and never a podcast or
 * video enclosure. Checks media:content / media:thumbnail / media:group /
 * enclosure (by declared type or medium, else by image file extension), then the
 * first <img> in the item's HTML body.
 */
function imageFromItem(item: Record<string, unknown>): string | undefined {
  const group = item["media:group"] as Record<string, unknown> | undefined;
  const candidates = [
    ...asArray(item["media:content"] as Record<string, unknown>),
    ...asArray(item["media:thumbnail"] as Record<string, unknown>),
    ...asArray(group?.["media:content"] as Record<string, unknown>),
    ...asArray(group?.["media:thumbnail"] as Record<string, unknown>),
    ...asArray(item.enclosure as Record<string, unknown>),
  ];
  // Feeds often list several sizes of one picture, smallest first: keep the
  // widest declared one (first wins when no width is given).
  let best: { url: string; width: number } | undefined;
  for (const candidate of candidates as unknown[]) {
    if (!candidate || typeof candidate !== "object") continue;
    const media = candidate as Record<string, unknown>;
    const url = text(media.url ?? media.href).trim();
    if (!/^https?:\/\//i.test(url) || NON_IMAGE_URL.test(url)) continue;
    const type = text(media.type).toLowerCase();
    const medium = text(media.medium).toLowerCase();
    const isImage = type.startsWith("image/") || medium === "image" ||
      (!type && !medium && IMAGE_URL.test(url));
    if (!isImage) continue;
    const width = Number(text(media.width)) || 0;
    if (!best || width > best.width) best = { url, width };
  }
  if (best) return best.url;
  const html = text(
    item["content:encoded"] ?? item.content ?? item.description ??
      item.summary,
  );
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    // Skip 1x1 tracking pixels and tiny inline icons.
    const size = tag.match(/\b(?:width|height)\s*=\s*["']?(\d+)/gi) ?? [];
    if (size.some((attr) => Number(attr.replace(/\D/g, "")) < 50)) continue;
    const src = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    const inline = src ? decodeEntities(src[1]).trim() : "";
    if (/^https?:\/\//i.test(inline) && !NON_IMAGE_URL.test(inline)) {
      return inline;
    }
  }
  return undefined;
}

function relevanceForItem(source: Source, publishedAt: string): number {
  const published = Date.parse(publishedAt);
  const ageDays = Number.isNaN(published)
    ? 30
    : Math.max(0, (Date.now() - published) / 86400000);
  const recencyPenalty = Math.min(0.6, ageDays * 0.04);
  return Math.max(
    0,
    Math.min(1, source.importance_bias * 0.75 - recencyPenalty),
  );
}

// ─── Feed parsing ─────────────────────────────────────────────────────────────

function parseFeed(xml: string, source: Source, limit: number): NewsItem[] {
  const parsed = xmlParser.parse(xml);
  const channel = parsed?.rss?.channel;
  const atom = parsed?.feed;
  const rawItems = channel ? asArray(channel.item) : asArray(atom?.entry);

  return rawItems.slice(0, limit).map((raw) => {
    const item = raw as Record<string, unknown>;
    const title = stripHtml(text(item.title)) || "Untitled";
    const description = stripHtml(
      text(item.description ?? item.summary ?? item.content),
    );
    const published = text(item.pubDate ?? item.published ?? item.updated) ||
      new Date().toISOString();
    const parsedPublished = Date.parse(published);
    const publishedAt = Number.isNaN(parsedPublished)
      ? new Date().toISOString()
      : new Date(parsedPublished).toISOString();
    const url = firstLink(item.link) || source.url;
    const summary = description ||
      `Latest item from ${source.name}.`;

    return {
      title,
      url,
      source: source.name,
      source_favicon: source.favicon ?? null,
      image: (source.images ? imageFromItem(item) : undefined) ??
        source.favicon ?? null,
      summary,
      category: source.category,
      tags: source.tags,
      relevance: relevanceForItem(source, publishedAt),
      published_at: publishedAt,
    };
  });
}

// ─── News AI enrichment (OpenAI / Ollama) ─────────────────────────────────────

async function callOpenAI(
  apiKey: string,
  model: string,
  items: NewsItem[],
  timeoutMs: number,
): Promise<NewsItem[]> {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "authorization": `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      input: [
        {
          role: "system",
          content:
            "Rank and summarize news items for a concise technical daily digest. " +
            `Write each summary in your own words, in complete sentences, at most ${MAX_SUMMARY_WORDS} words. ` +
            "Return JSON only.",
        },
        {
          role: "user",
          content: JSON.stringify({ items }),
        },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "daily_digest_items",
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              items: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    title: { type: "string" },
                    url: { type: "string" },
                    source: { type: "string" },
                    image: { type: ["string", "null"] },
                    summary: { type: "string" },
                    category: { type: "string" },
                    tags: { type: "array", items: { type: "string" } },
                    relevance: { type: "number" },
                    published_at: { type: "string" },
                  },
                  required: [
                    "title",
                    "url",
                    "source",
                    "image",
                    "summary",
                    "category",
                    "tags",
                    "relevance",
                    "published_at",
                  ],
                },
              },
            },
            required: ["items"],
          },
        },
      },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(
      `OpenAI enrichment failed: ${response.status} ${await response.text()}`,
    );
  }

  const payload = await response.json();
  const textOutput = payload.output_text ??
    payload.output?.flatMap((entry: { content?: Array<{ text?: string }> }) =>
      entry.content ?? []
    )
      .map((content: { text?: string }) => content.text ?? "")
      .join("");
  const parsed = JSON.parse(textOutput);
  return z.object({ items: z.array(NewsItemSchema) }).parse(parsed).items;
}

async function callOllama(
  baseUrl: string,
  model: string,
  items: NewsItem[],
  timeoutMs: number,
): Promise<NewsItem[]> {
  const response = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content:
            "Rank and summarize news items for a concise technical daily digest. " +
            `Write each summary in your own words, in complete sentences, at most ${MAX_SUMMARY_WORDS} words. ` +
            "Return a JSON object with a single key 'items' containing an array of news items. " +
            "Each item must have: title, url, source, image (string or null), summary, category, tags (array), relevance (0-1), published_at.",
        },
        {
          role: "user",
          content: JSON.stringify({ items }),
        },
      ],
      response_format: { type: "json_object" },
      stream: false,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(
      `Ollama enrichment failed: ${response.status} ${await response.text()}`,
    );
  }

  const payload = await response.json();
  const textOutput: string = payload.choices?.[0]?.message?.content ?? "";
  const parsed = JSON.parse(textOutput);
  return z.object({ items: z.array(NewsItemSchema) }).parse(parsed).items;
}

// ─── Feed selection / filtering ───────────────────────────────────────────────

async function fetchItems(
  repoDir: string,
  globals: z.infer<typeof GlobalArgsSchema>,
  maxItemsPerSource?: number,
  feedFetchTimeoutMs?: number,
): Promise<NewsItem[]> {
  const sourcePath = pathJoin(repoDir, globals.newsSourcesPath);
  const sourcesRaw = await readYamlListPath(sourcePath);
  const sources = z.array(SourceSchema).parse(sourcesRaw).filter((source) =>
    source.enabled
  );
  const limit = maxItemsPerSource ?? globals.maxItemsPerSource;
  const batches = await pMap(sources, async (source) => {
    try {
      const response = await fetch(source.url, {
        headers: {
          "user-agent": "alvagante-site-curation/1.0",
          "accept":
            "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
        },
        signal: AbortSignal.timeout(
          feedFetchTimeoutMs ?? globals.feedFetchTimeoutMs,
        ),
      });
      if (!response.ok) throw new Error(`${response.status}`);
      return parseFeed(await response.text(), source, limit);
    } catch (error) {
      throw new Error(`${source.name}: ${String(error)}`);
    }
  }, globals.feedFetchConcurrency);

  for (const result of batches) {
    if (result.error) {
      console.warn(`feed fetch failed: ${String(result.error)}`);
    }
  }

  return batches.flatMap((result) => result.value ? result.value : []);
}

function rankedItems(items: NewsItem[]): NewsItem[] {
  return items.sort((a, b) =>
    b.relevance - a.relevance ||
    Date.parse(b.published_at) - Date.parse(a.published_at)
  );
}

function itemKey(item: NewsItem): string {
  return item.url || `${item.source}:${item.title}`.toLowerCase();
}

function isPromotionalItem(item: NewsItem): boolean {
  const haystack = `${item.title}\n${item.summary}`.toLowerCase();
  return [
    /\b(?:promo|coupon|discount)\s+codes?\b/,
    /\b(?:promo|coupon|discount)\s+code\b/,
    /\b\d+%\s+off\b.*\b(?:promo|coupon|discount)\b/,
    /\b(?:promo|coupon|discount)\b.*\b\d+%\s+off\b/,
  ].some((pattern) => pattern.test(haystack));
}

function filterPromotionalItems(items: NewsItem[]): NewsItem[] {
  return items.filter((item) => !isPromotionalItem(item));
}

function preserveSourceMetadata(
  items: NewsItem[],
  originals: NewsItem[],
): NewsItem[] {
  const byKey = new Map(originals.map((item) => [itemKey(item), item]));
  return items.map((item) => {
    const original = byKey.get(itemKey(item));
    if (!original) return item;
    return {
      ...item,
      source: original.source,
      source_favicon: item.source_favicon ?? original.source_favicon ?? null,
      category: original.category,
      tags: original.tags,
    };
  });
}

function selectItemsForDigest(
  items: NewsItem[],
  date: string,
  globals: z.infer<typeof GlobalArgsSchema>,
  args: z.infer<typeof BuildDigestArgsSchema>,
): NewsItem[] {
  const mode = args.feedSelectionMode ?? globals.feedSelectionMode;

  if (mode === "latest_per_source") {
    const limit = args.latestItemsPerSource ?? globals.latestItemsPerSource;
    const bySource = new Map<string, NewsItem[]>();
    for (const item of rankedItems([...items])) {
      const group = bySource.get(item.source) ?? [];
      if (group.length < limit) {
        group.push(item);
        bySource.set(item.source, group);
      }
    }
    return [...bySource.values()].flat();
  }

  const lookbackDays = args.newsLookbackDays ?? globals.newsLookbackDays;
  const cutoff = new Date(`${date}T00:00:00Z`).getTime() -
    (lookbackDays - 1) * 86400000;
  return items.filter((item) => {
    const published = Date.parse(item.published_at);
    return !Number.isNaN(published) && published >= cutoff;
  });
}

function sortItems(items: NewsItem[], maxItems: number): NewsItem[] {
  const byUrl = new Map<string, NewsItem>();
  for (const item of items) {
    const key = itemKey(item);
    const current = byUrl.get(key);
    if (!current || item.relevance > current.relevance) {
      byUrl.set(key, item);
    }
  }

  const categoryOrder = [
    "AI",
    "Security",
    "IT",
    "Technology",
    "Gaming",
    "Science",
    "Geopolitics",
    "Economy",
  ];
  // Within each category, order by source round: every source's best item
  // first, then every source's second best, and so on. Bias/recency only
  // orders items inside a round, so no single source can crowd out the rest.
  const byCategorySource = new Map<string, Map<string, NewsItem[]>>();
  for (const item of rankedItems([...byUrl.values()])) {
    const sources = byCategorySource.get(item.category) ??
      new Map<string, NewsItem[]>();
    const list = sources.get(item.source) ?? [];
    list.push(item);
    sources.set(item.source, list);
    byCategorySource.set(item.category, sources);
  }
  const groups = new Map<string, NewsItem[]>();
  for (const [category, sources] of byCategorySource) {
    const ordered: NewsItem[] = [];
    for (let round = 0;; round++) {
      const roundItems = [...sources.values()]
        .map((list) => list[round])
        .filter((item): item is NewsItem => item !== undefined);
      if (roundItems.length === 0) break;
      ordered.push(...rankedItems(roundItems));
    }
    groups.set(category, ordered);
  }

  const categories = [...groups.keys()].sort((a, b) => {
    const aIndex = categoryOrder.indexOf(a);
    const bIndex = categoryOrder.indexOf(b);
    return (aIndex === -1 ? categoryOrder.length : aIndex) -
        (bIndex === -1 ? categoryOrder.length : bIndex) || a.localeCompare(b);
  });
  const selected: NewsItem[] = [];

  while (selected.length < maxItems && categories.length > 0) {
    let added = false;
    for (const category of categories) {
      const next = groups.get(category)?.shift();
      if (!next) continue;
      selected.push(next);
      added = true;
      if (selected.length >= maxItems) break;
    }
    if (!added) break;
  }

  return selected;
}

// ─── RSS rendering ────────────────────────────────────────────────────────────

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function absoluteUrl(url: string, siteUrl: string): string {
  return new URL(url, siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`).href;
}

function rfc822Date(value: string): string {
  const parsed = Date.parse(value);
  return new Date(Number.isNaN(parsed) ? value : parsed).toUTCString();
}

function directoryName(path: string): string {
  const normalized = path.replaceAll(/\/+$/g, "");
  const slash = normalized.lastIndexOf("/");
  return slash === -1 ? "" : normalized.slice(0, slash);
}

function renderRssXml(
  digest: z.infer<typeof DigestSchema>,
  siteUrl: string,
): string {
  const channelUrl = absoluteUrl("/news/", siteUrl);
  const feedUrl = absoluteUrl("/rss.xml", siteUrl);
  const items = rankedItems([...digest.items]).map((item) => {
    const itemUrl = absoluteUrl(item.url, siteUrl);
    const title = escapeXml(item.title);
    const description = escapeXml(item.summary);
    const category = escapeXml(item.category);
    const source = escapeXml(item.source);
    const pubDate = rfc822Date(item.published_at);

    return `    <item>
      <title>${title}</title>
      <link>${escapeXml(itemUrl)}</link>
      <guid isPermaLink="true">${escapeXml(itemUrl)}</guid>
      <description>${description}</description>
      <category>${category}</category>
      <source url="${escapeXml(itemUrl)}">${source}</source>
      <pubDate>${pubDate}</pubDate>
    </item>`;
  }).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Alvagante News of the Day</title>
    <link>${escapeXml(channelUrl)}</link>
    <atom:link href="${
    escapeXml(feedUrl)
  }" rel="self" type="application/rss+xml" />
    <description>Daily AI-assisted news digest from Alvagante.</description>
    <language>en</language>
    <lastBuildDate>${rfc822Date(digest.generated_at)}</lastBuildDate>
    <pubDate>${rfc822Date(digest.generated_at)}</pubDate>
${items}
  </channel>
</rss>
`;
}

// ─── Link metadata enrichment helpers ────────────────────────────────────────

/** Extract a <meta> tag content value from raw HTML. */
function extractMeta(
  html: string,
  key: string,
  attr: "property" | "name",
): string | undefined {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(
      `<meta[^>]+${attr}=["']${esc}["'][^>]+content=["']([^"']+)["']`,
      "i",
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+${attr}=["']${esc}["']`,
      "i",
    ),
  ];
  for (const pattern of patterns) {
    const m = html.match(pattern);
    if (m?.[1]) return decodeEntities(m[1]).trim();
  }
  return undefined;
}

/** Fetch og:image and description-class meta from a URL's HTML. */
async function fetchSiteMetadata(url: string): Promise<SiteMetadata> {
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": "alvagante-site-curation/1.0",
        "accept": "text/html,*/*",
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) return {};
    const html = await response.text();
    const ogImage = extractMeta(html, "og:image", "property") ??
      extractMeta(html, "twitter:image", "name");
    const ogDesc = extractMeta(html, "og:description", "property") ??
      extractMeta(html, "description", "name");
    return {
      ogImage: ogImage || undefined,
      description: ogDesc || undefined,
    };
  } catch {
    return {};
  }
}

/** Concurrent map — errors per-item are captured, not thrown. */
async function pMap<T, R>(
  items: T[],
  fn: (item: T, index: number) => Promise<R>,
  concurrency: number,
): Promise<Array<{ value?: R; error?: unknown }>> {
  const results: Array<{ value?: R; error?: unknown }> = new Array(
    items.length,
  );
  const executing = new Set<Promise<void>>();

  for (let i = 0; i < items.length; i++) {
    const idx = i;
    const p: Promise<void> = fn(items[idx], idx)
      .then((value) => {
        results[idx] = { value };
      })
      .catch((error) => {
        results[idx] = { error };
      })
      .finally(() => executing.delete(p));
    executing.add(p);
    if (executing.size >= concurrency) await Promise.race(executing);
  }
  await Promise.all(executing);
  return results;
}

const LINK_ENRICH_SYSTEM_PROMPT =
  `You are enriching a curated link directory for a technical personal site covering AI, IT, Security, Science, Geopolitics, and Technology.

For each link item provided, return enrichments based on your training knowledge:

- description: 1-2 factual sentences (80-200 chars total). State what the resource IS and why it is useful. Never start with "This is" or "A ". Use og_hint as extra context when present.
- pricing: "free" (no cost ever), "freemium" (free tier + paid plans), "paid" (subscription or pay-per-use, no free tier), or "unknown" if genuinely unsure.
- audience: exactly one of "developers", "builders" (ML/AI/startup practitioners), "researchers", "general", "security-professionals".
- sublinks: 1-3 high-value canonical child pages (official docs, GitHub repo, pricing page, playground, blog). ONLY include URLs you are certain exist for this specific resource. Return [] if you are not certain — hallucinated URLs are worse than none.

Return one output object per input item, always matched by url. Never omit an item.`;

async function callAIForLinksOpenAI(
  apiKey: string,
  model: string,
  items: LinkEnrichInput[],
): Promise<LinkEnrichOutput[]> {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      input: [
        { role: "system", content: LINK_ENRICH_SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify({ links: items }) },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "link_enrichments",
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              links: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    url: { type: "string" },
                    description: { type: "string" },
                    pricing: {
                      type: "string",
                      enum: ["free", "freemium", "paid", "unknown"],
                    },
                    audience: { type: "string" },
                    sublinks: {
                      type: "array",
                      items: {
                        type: "object",
                        additionalProperties: false,
                        properties: {
                          title: { type: "string" },
                          url: { type: "string" },
                        },
                        required: ["title", "url"],
                      },
                    },
                  },
                  required: [
                    "url",
                    "description",
                    "pricing",
                    "audience",
                    "sublinks",
                  ],
                },
              },
            },
            required: ["links"],
          },
        },
      },
    }),
  });

  if (!response.ok) {
    throw new Error(
      `OpenAI link enrichment failed: ${response.status} ${await response
        .text()}`,
    );
  }

  const payload = await response.json();
  const textOutput = payload.output_text ??
    payload.output
      ?.flatMap(
        (e: { content?: Array<{ text?: string }> }) => e.content ?? [],
      )
      .map((c: { text?: string }) => c.text ?? "")
      .join("");
  const parsed = JSON.parse(textOutput);
  return (parsed.links ?? []) as LinkEnrichOutput[];
}

async function callAIForLinksOllama(
  baseUrl: string,
  model: string,
  items: LinkEnrichInput[],
): Promise<LinkEnrichOutput[]> {
  const response = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content: LINK_ENRICH_SYSTEM_PROMPT +
            "\nReturn a JSON object with a 'links' array.",
        },
        { role: "user", content: JSON.stringify({ links: items }) },
      ],
      response_format: { type: "json_object" },
      stream: false,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Ollama link enrichment failed: ${response.status} ${await response
        .text()}`,
    );
  }

  const payload = await response.json();
  const textOutput: string = payload.choices?.[0]?.message?.content ?? "";
  const parsed = JSON.parse(textOutput);
  return (parsed.links ?? []) as LinkEnrichOutput[];
}

/**
 * Read all per-topic YAML link files into a Map keyed by absolute file path.
 * Only reads exactly 2 levels deep: <linksPath>/<topic>/<file>.yml
 */
async function readLinkFiles(
  linksPath: string,
  topics?: string[],
): Promise<Map<string, Link[]>> {
  const fileMap = new Map<string, Link[]>();
  try {
    for await (const topicEntry of Deno.readDir(linksPath)) {
      if (!topicEntry.isDirectory) continue;
      if (topics && !topics.includes(topicEntry.name)) continue;
      const topicPath = pathJoin(linksPath, topicEntry.name);
      for await (const catEntry of Deno.readDir(topicPath)) {
        if (!catEntry.isFile || !/\.ya?ml$/.test(catEntry.name)) continue;
        const filePath = pathJoin(topicPath, catEntry.name);
        const raw = await readYamlFile<unknown[]>(filePath, []);
        fileMap.set(filePath, z.array(LinkSchema).parse(raw));
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return fileMap;
}

// ─── Model definition ─────────────────────────────────────────────────────────

/** Model definition for site curation. */
export const model = {
  type: "@alvagante/site-curation",
  version: "2026.07.27.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    "feed-items": {
      description: "Fetched feed items normalized for digest generation",
      schema: z.object({
        generated_at: z.string(),
        items: z.array(NewsItemSchema),
      }),
      lifetime: "7d",
      garbageCollection: 14,
    },
    "links": {
      description:
        "Curated links enriched with default favicon and check metadata",
      schema: z.object({
        generated_at: z.string(),
        links: z.array(LinkSchema),
      }),
      lifetime: "30d",
      garbageCollection: 10,
    },
    "digest": {
      description:
        "Daily news digest data matching _data/generated/news/YYYY-MM-DD.yml",
      schema: DigestSchema,
      lifetime: "30d",
      garbageCollection: 30,
    },
    "link-enrichment": {
      description: "Stats and report from a link metadata enrichment run",
      schema: z.object({
        generated_at: z.string(),
        stats: z.object({
          total: z.number(),
          needsEnrichment: z.number(),
          enriched: z.number(),
          descriptionsUpdated: z.number(),
          pricingUpdated: z.number(),
          audienceUpdated: z.number(),
          logosFound: z.number(),
          sublinksAdded: z.number(),
          filesWritten: z.number(),
          errors: z.number(),
          dryRun: z.boolean(),
        }),
      }),
      lifetime: "7d",
      garbageCollection: 5,
    },
  },
  methods: {
    fetch_feeds: {
      description:
        "Fetch all enabled feeds from _data/sources in one fan-out run",
      arguments: FetchFeedsArgsSchema,
      execute: async (args, context) => {
        const globals = GlobalArgsSchema.parse(context.globalArgs);
        const repoDir = globals.repoDir;
        const items = await fetchItems(
          repoDir,
          globals,
          args.maxItemsPerSource,
          args.feedFetchTimeoutMs,
        );
        const handle = await context.writeResource("feed-items", "fetched", {
          generated_at: new Date().toISOString(),
          items,
        });
        return { dataHandles: [handle] };
      },
    },
    enrich_links: {
      description:
        "Normalize curated link metadata and write enriched link output",
      arguments: z.object({}),
      execute: async (_args, context) => {
        const globals = GlobalArgsSchema.parse(context.globalArgs);
        const linksPath = pathJoin(globals.repoDir, globals.linksPath);
        const rawLinks = await readYamlListPath(linksPath);
        const links = z.array(LinkSchema).parse(rawLinks).map((link) => ({
          ...link,
          favicon: link.favicon ||
            `https://www.google.com/s2/favicons?sz=64&domain=${
              new URL(link.url).hostname
            }`,
          last_checked: new Date().toISOString().slice(0, 10),
        }));
        const handle = await context.writeResource("links", "curated", {
          generated_at: new Date().toISOString(),
          links,
        });
        return { dataHandles: [handle] };
      },
    },
    enrich_news_items: {
      description: "Fetch and optionally AI-enrich feed items in one run",
      arguments: z.object({
        openaiApiKey: z.string().optional(),
        openaiModel: z.string().optional(),
        ollamaBaseUrl: z.string().optional(),
        ollamaModel: z.string().optional(),
      }),
      execute: async (args, context) => {
        const globals = GlobalArgsSchema.parse(context.globalArgs);
        const items = await fetchItems(globals.repoDir, globals);
        const apiKey = args.openaiApiKey || globals.openaiApiKey ||
          Deno.env.get("OPENAI_API_KEY");
        const ollamaModel = args.ollamaModel || globals.ollamaModel;
        const enriched = apiKey
          ? await callOpenAI(
            apiKey,
            args.openaiModel || globals.openaiModel,
            items,
            globals.aiRequestTimeoutMs,
          )
          : ollamaModel
          ? await callOllama(
            args.ollamaBaseUrl || globals.ollamaBaseUrl,
            ollamaModel,
            items,
            globals.aiRequestTimeoutMs,
          )
          : items;
        const withSourceMetadata = filterPromotionalItems(
          preserveSourceMetadata(enriched, items),
        );
        const handle = await context.writeResource("feed-items", "enriched", {
          generated_at: new Date().toISOString(),
          items: withSourceMetadata,
        });
        return { dataHandles: [handle] };
      },
    },
    build_daily_digest: {
      description:
        "Fetch, enrich, rank, and write the daily Jekyll digest YAML",
      arguments: BuildDigestArgsSchema,
      execute: async (args, context) => {
        const globals = GlobalArgsSchema.parse(context.globalArgs);
        const date = args.date || new Date().toISOString().slice(0, 10);
        const outDir = pathJoin(globals.repoDir, globals.generatedNewsDir);

        // Collect URLs from the 2 most recent digests from *previous* dates to avoid
        // republishing across days. Digests with the same date as the current run are
        // excluded so that re-runs don't consume that day's article pool.
        const seenUrls = new Set<string>();
        try {
          const existing: string[] = [];
          for await (const entry of Deno.readDir(outDir)) {
            if (
              entry.isFile &&
              /^\d{4}-\d{2}-\d{2}\.ya?ml$/.test(entry.name) &&
              entry.name !== `${date}.yml`
            ) {
              existing.push(entry.name);
            }
          }
          existing.sort().reverse();
          for (const fname of existing.slice(0, 2)) {
            const prev = await readYamlFile<{ items?: Array<{ url: string }> }>(
              pathJoin(outDir, fname),
              {},
            );
            for (const item of (prev.items ?? [])) {
              if (item.url) seenUrls.add(item.url);
            }
          }
        } catch {
          // directory may not exist yet
        }

        const selectionMode = args.feedSelectionMode ??
          globals.feedSelectionMode;
        const fetchLimit = args.maxItemsPerSource ??
          (selectionMode === "latest_per_source"
            ? args.latestItemsPerSource ?? globals.latestItemsPerSource
            : globals.maxItemsPerSource);
        const items = filterPromotionalItems(
          await fetchItems(
            globals.repoDir,
            globals,
            fetchLimit,
            args.feedFetchTimeoutMs,
          ),
        );
        if (items.length === 0) {
          throw new Error(
            "No feed items fetched; refusing to build empty digest",
          );
        }
        const selectedItems = selectItemsForDigest(items, date, globals, args);

        // Drop URLs already present in the last 2 digests
        const freshItems = selectedItems.filter((item) =>
          !seenUrls.has(itemKey(item))
        );
        if (freshItems.length === 0) {
          throw new Error(
            "No fresh feed items remain after de-duplication; refusing to build empty digest",
          );
        }

        const apiKey = args.openaiApiKey || globals.openaiApiKey ||
          Deno.env.get("OPENAI_API_KEY");
        const ollamaModel = args.ollamaModel || globals.ollamaModel;
        const aiRequestTimeoutMs = args.aiRequestTimeoutMs ??
          globals.aiRequestTimeoutMs;
        const enriched = apiKey
          ? await callOpenAI(
            apiKey,
            args.openaiModel || globals.openaiModel,
            freshItems,
            aiRequestTimeoutMs,
          )
          : ollamaModel
          ? await callOllama(
            args.ollamaBaseUrl || globals.ollamaBaseUrl,
            ollamaModel,
            freshItems,
            aiRequestTimeoutMs,
          )
          : freshItems;
        const withSourceMetadata = filterPromotionalItems(
          preserveSourceMetadata(enriched, freshItems),
        );
        const digest = DigestSchema.parse({
          date,
          generated_at: new Date().toISOString(),
          items: sortItems(
            withSourceMetadata,
            args.maxItems ?? globals.maxDigestItems,
          ).map((item) => ({ ...item, summary: capSummary(item.summary) })),
        });

        if (args.writeFile) {
          await Deno.mkdir(outDir, { recursive: true });
          await Deno.writeTextFile(
            pathJoin(outDir, `${date}.yml`),
            stringifyYaml(digest),
          );

          // Thin Jekyll collection stub — gives this date's digest a real,
          // individually fetchable page (/news/<date>/) without duplicating
          // the digest data; the news-day layout reads it back from
          // site.data.generated.news[page.digest_date].
          const newsDayPagesDir = pathJoin(
            globals.repoDir,
            globals.newsDayPagesDir,
          );
          await Deno.mkdir(newsDayPagesDir, { recursive: true });
          await Deno.writeTextFile(
            pathJoin(newsDayPagesDir, `${date}.html`),
            `---\ndigest_date: "${date}"\n---\n`,
          );

          // Same thin stub for the newspaper rendering (/extravagante/<date>/,
          // "Extravagante"), laid out by _layouts/chronicle.html.
          const chroniclePagesDir = pathJoin(
            globals.repoDir,
            globals.chroniclePagesDir,
          );
          await Deno.mkdir(chroniclePagesDir, { recursive: true });
          await Deno.writeTextFile(
            pathJoin(chroniclePagesDir, `${date}.html`),
            `---\ndigest_date: "${date}"\n---\n`,
          );

          if (args.writeRss) {
            const rssPath = pathJoin(globals.repoDir, globals.rssPath);
            const rssDir = directoryName(rssPath);
            if (rssDir) await Deno.mkdir(rssDir, { recursive: true });
            await Deno.writeTextFile(
              rssPath,
              renderRssXml(digest, globals.siteUrl),
            );
          }
        }

        const handle = await context.writeResource("digest", date, digest);
        return { dataHandles: [handle] };
      },
    },
    enrich_link_metadata: {
      description: "Enrich curated link YAML files in three phases: " +
        "(1) AI-inferred descriptions, pricing, and audience; " +
        "(2) upstream HTML fetch for og:image logo and meta description hint; " +
        "(3) AI-suggested canonical sublinks. " +
        "Writes enriched data back to source _data/links files.",
      arguments: EnrichLinkMetadataArgsSchema,
      execute: async (args, context) => {
        const globals = GlobalArgsSchema.parse(context.globalArgs);
        const linksPath = pathJoin(globals.repoDir, globals.linksPath);
        const apiKey = args.openaiApiKey || globals.openaiApiKey ||
          Deno.env.get("OPENAI_API_KEY");
        const ollamaModel = args.ollamaModel || globals.ollamaModel;
        const today = new Date().toISOString().slice(0, 10);

        // Stats counters
        let total = 0;
        let needsEnrichmentCount = 0;
        let enriched = 0;
        let descriptionsUpdated = 0;
        let pricingUpdated = 0;
        let audienceUpdated = 0;
        let logosFound = 0;
        let sublinksAdded = 0;
        let errors = 0;

        // Read all link files into memory, keyed by file path
        const fileMap = await readLinkFiles(linksPath, args.topics);

        // Build a flat index: [{filePath, index, link}]
        type Entry = { filePath: string; index: number; link: Link };
        const allEntries: Entry[] = [];
        for (const [filePath, links] of fileMap) {
          for (let i = 0; i < links.length; i++) {
            allEntries.push({ filePath, index: i, link: links[i] });
            total++;
          }
        }

        // Determine which entries need work
        const needsWork = (link: Link): boolean => {
          if (args.forceReenrich) return true;
          const terseDescript =
            link.description.length < args.descriptionMinLength;
          return (
            (args.phase1 &&
              (terseDescript || link.pricing === "unknown")) ||
            (args.phase2 && !link.logo) ||
            (args.phase3 && link.sublinks.length === 0)
          );
        };

        const targets = allEntries.filter(({ link }) => needsWork(link));
        needsEnrichmentCount = targets.length;

        // ── Phase 2: upstream metadata fetch ─────────────────────────────────
        // Fetch og:image and meta description for each link missing a logo.
        // The meta description is passed as ogHint to Phase 1 for richer AI context.
        const metaMap = new Map<string, SiteMetadata>();

        if (args.phase2) {
          const phase2Targets = targets.filter(({ link }) => !link.logo);
          const metaResults = await pMap(
            phase2Targets,
            async ({ link }) => {
              const meta = await fetchSiteMetadata(link.url);
              return { url: link.url, meta };
            },
            args.concurrency,
          );

          for (const result of metaResults) {
            if (result.error) {
              errors++;
              continue;
            }
            const { url, meta } = result.value!;
            metaMap.set(url, meta);
            if (meta.ogImage) {
              // Find the entry and update its logo in the fileMap in-place
              const entry = targets.find((e) => e.link.url === url);
              if (entry) {
                fileMap.get(entry.filePath)![entry.index].logo = meta.ogImage;
                logosFound++;
              }
            }
          }
        }

        // ── Phase 1 + 3: AI enrichment ────────────────────────────────────────
        // Batch entries that need description, pricing, audience, or sublinks.
        if (args.phase1 || args.phase3) {
          const aiTargets = targets.filter(({ link }) => {
            const terseDescript =
              link.description.length < args.descriptionMinLength;
            return (
              (args.phase1 && (terseDescript || link.pricing === "unknown")) ||
              (args.phase3 && link.sublinks.length === 0)
            );
          });

          if (aiTargets.length > 0 && (apiKey || ollamaModel)) {
            // Split into batches
            const batches: Entry[][] = [];
            for (let i = 0; i < aiTargets.length; i += args.batchSize) {
              batches.push(aiTargets.slice(i, i + args.batchSize));
            }

            for (const batch of batches) {
              const inputs: LinkEnrichInput[] = batch.map(({ link }) => {
                const terseDescript =
                  link.description.length < args.descriptionMinLength;
                const meta = metaMap.get(link.url);
                return {
                  url: link.url,
                  title: link.title,
                  description: link.description,
                  category: link.category,
                  section: link.section,
                  pricing: link.pricing,
                  audience: link.audience,
                  hasSublinks: link.sublinks.length > 0,
                  // Pass upstream site snippet as AI context when available
                  ogHint: meta?.description,
                  needsDescription: args.phase1 && terseDescript,
                  needsPricing: args.phase1 && link.pricing === "unknown",
                  needsSublinks: args.phase3 && link.sublinks.length === 0,
                };
              });

              try {
                const outputs: LinkEnrichOutput[] = apiKey
                  ? await callAIForLinksOpenAI(
                    apiKey,
                    args.openaiModel || globals.openaiModel,
                    inputs,
                  )
                  : await callAIForLinksOllama(
                    args.ollamaBaseUrl || globals.ollamaBaseUrl,
                    ollamaModel!,
                    inputs,
                  );

                const byUrl = new Map(outputs.map((o) => [o.url, o]));

                for (const { filePath, index, link } of batch) {
                  const out = byUrl.get(link.url);
                  if (!out) continue;

                  const fileLinks = fileMap.get(filePath)!;
                  let changed = false;
                  const terseDescript =
                    link.description.length < args.descriptionMinLength;

                  // Only update description if AI produced a longer, non-empty one
                  if (
                    args.phase1 &&
                    terseDescript &&
                    out.description &&
                    out.description.length > link.description.length
                  ) {
                    fileLinks[index].description = out.description;
                    descriptionsUpdated++;
                    changed = true;
                  }

                  // Only override pricing when we have a definitive answer
                  if (
                    args.phase1 &&
                    out.pricing &&
                    out.pricing !== "unknown" &&
                    link.pricing === "unknown"
                  ) {
                    fileLinks[index].pricing = out.pricing;
                    pricingUpdated++;
                    changed = true;
                  }

                  // Update audience when AI returns a different value
                  if (
                    args.phase1 &&
                    out.audience &&
                    out.audience !== link.audience
                  ) {
                    fileLinks[index].audience = out.audience;
                    audienceUpdated++;
                    changed = true;
                  }

                  // Add sublinks only if the entry had none
                  if (
                    args.phase3 &&
                    out.sublinks &&
                    out.sublinks.length > 0 &&
                    link.sublinks.length === 0
                  ) {
                    fileLinks[index].sublinks = out.sublinks;
                    sublinksAdded++;
                    changed = true;
                  }

                  if (changed) enriched++;
                }
              } catch (_err) {
                errors++;
                // Continue with next batch rather than aborting the whole run
              }
            }
          }
        }

        // Update last_checked on all links in touched files
        for (const links of fileMap.values()) {
          for (const link of links) {
            link.last_checked = today;
          }
        }

        // Write back to source files (unless dry run)
        let filesWritten = 0;
        if (!args.dryRun) {
          for (const [filePath, links] of fileMap) {
            await Deno.writeTextFile(filePath, stringifyYaml(links));
            filesWritten++;
          }
        }

        const stats = {
          total,
          needsEnrichment: needsEnrichmentCount,
          enriched,
          descriptionsUpdated,
          pricingUpdated,
          audienceUpdated,
          logosFound,
          sublinksAdded,
          filesWritten,
          errors,
          dryRun: args.dryRun,
        };

        const handle = await context.writeResource(
          "link-enrichment",
          today,
          { generated_at: new Date().toISOString(), stats },
        );
        return { dataHandles: [handle] };
      },
    },
  },
};
