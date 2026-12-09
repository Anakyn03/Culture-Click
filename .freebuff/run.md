# Run doc — Culture Click dev server

## How to reproduce the uncommitted artifacts

- Copy `.env.example` → `.env.local` in the project root (`Culture Click/`).
  - The app degrades gracefully without `.env.local` (local-only mode), but Supabase auth, cloud-synced wishlist, and other key-based services need real values.
  - Do **NOT** record secret values in this doc. Populate `.env.local` with credentials from the Supabase project dashboard and Open-Meteo (keyless).
  - PROCEDURE: copy `.env.local` from the main checkout if one exists; otherwise start from `.env.example`.

## How to run the server

- Working directory: `Culture Click/` (the folder containing `vite.config.js` and `package.json`).
- Install dependencies: `npm install` (lockfile present; no new packages needed).
- Start dev server: `npm run dev` (Vite, listens on port 5173 by default).
- Production preview: `npm run build && npm run preview` (serves the `dist/` build).
