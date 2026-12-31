/** Shared Roundtable helpers (safe for both server route and client drawer). */

export const MAX_DEBATE_TURNS = 6;

const ACRONYMS = new Set([
  "us",
  "usa",
  "uk",
  "eu",
  "un",
  "uae",
  "nato",
  "ai",
  "nba",
  "fifa",
  "uefa",
  "fia",
  "imf",
  "ceo",
  "opec",
  "asean",
  "ecb",
  "rbi",
  "mas",
  "tsmc",
  "gdp",
]);
const SMALL_WORDS = new Set(["and", "of", "the", "for", "in", "on", "to", "a", "an", "vs"]);

function capitalizeSegment(seg: string): string {
  if (!seg) return seg;
  return seg.charAt(0).toUpperCase() + seg.slice(1).toLowerCase();
}

/** Clean Title Case ("cuban government leadership" -> "Cuban Government Leadership"). */
export function toTitleCase(raw: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned
    .split(" ")
    .map((word, idx) => {
      const bare = word.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (word === "&") return word;
      if (ACRONYMS.has(bare)) {
        return word.replace(/[a-z0-9.]+/gi, (m) => m.toUpperCase());
      }
      if (idx > 0 && SMALL_WORDS.has(bare)) return word.toLowerCase();
      return word.split("-").map(capitalizeSegment).join("-");
    })
    .join(" ");
}

export function formatStakeholderName(raw: string): string {
  const titled = toTitleCase(raw);
  return titled || "Independent Analysts";
}

export function stakeholderKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\(\d+\)/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
