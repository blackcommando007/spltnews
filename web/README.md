# SPLTNEWS Web (`web/`)

Next.js (App Router + TypeScript + Tailwind CSS) frontend for **SPLTNEWS** — multi-perspective current-affairs briefings, stakeholder Facets, **The Roundtable — Devil's Advocate** debate room, **Briefing Clusters**, and the **TWTW** 10-question weekly quiz.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

## Environment Variables (Optional Locally)

- `NEXT_PUBLIC_SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Connects live briefings and stakeholder Facets from Supabase (falls back automatically to local seed data if unset).
- `GEMINI_API_KEY`: Enables live Gemini responses in `/api/debate` (defaults to `gemini-3.5-flash-lite`; uses deterministic Devil's Advocate rebuttals if unset).
