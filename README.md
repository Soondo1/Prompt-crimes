# Prompt Crimes

Collaborative AI crime-sketch chaos. Players join a shared precinct room via a 4-letter Case File code, take turns feeding unhinged twists to an AI police sketch artist, and inspect every stamped Polaroid exhibit side-by-side on **The Evidence Board**.

## Stack

- **Frontend:** Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS v4
- **Backend & Realtime:** Supabase (Postgres, Anonymous Auth, Realtime Presence/Broadcast/Postgres Changes, Storage, Deno Edge Functions)
- **AI Image Generation:** Google Gemini image generation/editing (`gemini-2.5-flash-image` by default, with a built-in `MOCK_AI=true` deterministic doodle mode for offline/cost-free testing)

## Features

- **4-letter Case File rooms** with direct invite links and instant alias check-in
- **Live multiplayer lobby** powered by Supabase Presence, duplicate-alias conflict protection, and host-configurable turn counts (`2 / 4 / 6 / 8`)
- **Turn-based sketch mutation** where each exhibit builds on the previous drawing via the `generate-turn` Supabase Edge Function
- **AFK & disconnect recovery** with online/offline status badges, a live turn timer, and host **Skip Turn** support
- **The Evidence Board** gallery with per-exhibit PNG downloads, shareable board link, and one-click **Play Again** rematch rooms

## Local Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Configure environment variables by copying `.env.local.example` to `.env.local`:

   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
   ```

3. Configure your Supabase project:
   - Enable **Anonymous Sign-Ins** in **Supabase Dashboard → Authentication → Sign In / Providers**.
   - Apply the SQL migrations in `supabase/migrations/` (`001_init.sql` and `002_security_and_gameplay.sql`).
   - Deploy `supabase/functions/generate-turn/index.ts` (with JWT verification enabled).
   - Set Edge Function secrets in **Supabase Dashboard → Edge Functions → Secrets**:
     - `GEMINI_API_KEY` — Google AI Studio API key
     - `MOCK_AI=false` — set to `true` to use the built-in placeholder doodle generator instead of calling Gemini
     - `GEMINI_IMAGE_MODEL` *(optional)* — defaults to `gemini-2.5-flash-image`

4. Run the development server:

   ```bash
   npm run dev
   ```

Open [http://localhost:3000](http://localhost:3000) in two browser tabs to test a multiplayer session.

## Deployment (Vercel)

1. Import this repository into Vercel.
2. Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel Project Settings → Environment Variables.
3. Deploy.
