# BitWorth

**Your net worth, without the spreadsheet.**

BitWorth is a privacy-first personal net worth tracker. You manually enter your assets and liabilities across multiple currencies — no bank connections, no data sharing — and BitWorth converts everything to your chosen display currency with live exchange rates, saves monthly snapshots, charts your trend over time, and projects your path to financial independence.

<p>
  <img alt="Astro 6" src="https://img.shields.io/badge/Astro-6-FF5D01?logo=astro&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" />
  <img alt="TypeScript 5" src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" />
  <img alt="Tailwind CSS 4" src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white" />
  <img alt="Supabase" src="https://img.shields.io/badge/Supabase-SSR-3FCF8E?logo=supabase&logoColor=white" />
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white" />
  <img alt="PWA" src="https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white" />
</p>

![BitWorth dashboard — net worth, deltas, FIRE progress, and trend chart](docs/screenshots/dashboard.png)

---

## Why BitWorth

Tracking net worth in a spreadsheet works until it doesn't: formulas drift, currency conversion is manual, and you have no visual history. BitWorth keeps the privacy and control of a spreadsheet while removing the maintenance:

- **Privacy-first** — manual entry only. No bank links, no aggregators, no third-party data sharing. Every row is yours and isolated by row-level security.
- **Multi-currency, automatically** — hold assets in PLN, USD, and EUR; BitWorth converts everything to your display currency using live rates (cached, with graceful fallback).
- **One number, with context** — a single net worth figure plus month-over-month and year-to-date deltas.
- **History you can see** — one-click snapshots feed an overall trend chart, top movers, and per-asset trend lines.
- **Plan ahead** — a built-in FIRE calculator projects when you can retire, and an optional dashboard card keeps your progress toward financial independence front and center.

![Landing page](docs/screenshots/landing.png)

## Features

- **Asset & liability tracking** — full CRUD across 13 categories (checking, savings, business, cash, stocks, funds, bonds, crypto, precious metals, real estate, vehicles, loans, P2P). Liabilities subtract from net worth.
- **Net worth calculation** — assets minus liabilities, every currency converted to your display currency, with "vs last month" and "vs Jan 1st" deltas.
- **Snapshots** — save your net worth on demand. Each snapshot also captures a per-asset breakdown, which powers top movers and per-asset trends.
- **Trend chart** — a Recharts line chart over all snapshots, with a "Start" baseline reference line.
- **Top movers** — see which assets rose and fell the most since your last snapshot (top gainers + losers, with amount and percentage); a friendly placeholder prompts the first snapshot when there's nothing to compare against.
- **Asset trends** — opt any asset into a dedicated trend chart and watch each one move across your snapshot history. Toggle between indexed (%) and absolute scales; lines are color-distinct, gaps stay honest (no bridging), and liabilities read in their natural direction (debt paydown trends up).
- **Live crypto prices** — adding or editing a crypto holding fetches the current market price from CoinGecko (cached, with manual-entry fallback). Top coins are mapped out of the box (BTC, ETH, SOL, and more).
- **FIRE calculator** — enter your income, expenses, return, inflation, and safe withdrawal rate to compute your FIRE number, years to FI, estimated retirement age, plus Coast and Barista FIRE — with a year-by-year projection chart in today's money.
- **FIRE progress card** — a settings-gated card on the dashboard (on by default) that turns your saved FIRE inputs into an at-a-glance view: a progress bar for percent of your FIRE number reached, months of runway at zero income, years to FI, and the FIRE number — all in your display currency. Before you've entered any FIRE data it shows a placeholder linking to the calculator.
- **Asset balancer** — a dedicated **Balance** page where you pick an investment set from your assets (via a single-choice dropdown with add/remove controls), assign a target % to each, and compare your **declared** allocation against the **real** current-value split as two side-by-side donut charts that share one color per asset. A live "targets sum" indicator warns when your declared percentages don't add up to 100% — without blocking save (the declared pie shows your raw percentages; the real pie is normalized by construction). You can keep **multiple portfolio cards** side by side, each with its own target set. Enter a cash budget and the **buy plan** computes a buy-only, water-filling deployment across your under-target assets — in your chosen currency. Each assets-list row also gains a muted **"% of all assets"** share label.
- **Settings** — choose your display currency (PLN/USD/EUR), theme (light/dark/system), and whether the FIRE progress card appears on your dashboard; everything is persisted per user.
- **Auth** — email/password authentication via Supabase SSR, with protected dashboard routes.

| Assets                                                                     | FIRE calculator                                                            |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [![Assets list](docs/screenshots/assets.png)](docs/screenshots/assets.png) | [![FIRE calculator](docs/screenshots/fire.png)](docs/screenshots/fire.png) |

![Asset Trends — per-asset trend lines over snapshot history, indexed mode](docs/screenshots/asset-trends.png)

![Asset Balancer — declared vs real allocation as side-by-side donut charts, with a dropdown + add/remove asset picker and a live targets-sum indicator](docs/screenshots/balancer.png)

![Buy plan — enter a cash budget and get a buy-only, water-filling deployment across under-target assets, in your chosen currency](docs/screenshots/buy-plan/buy-plan-card-dark.png)

![Settings — display currency, theme, FIRE progress card toggle, and backup/restore](docs/screenshots/settings.png)

> Screenshots show the canonical paper-light theme. BitWorth also ships a committed "night ink" dark theme (and a "system" option) — here's the dashboard and FIRE calculator at night:
>
> | Dashboard (dark)                                                                                    | FIRE (dark)                                                                          |
> | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
> | [![Dashboard, dark theme](docs/screenshots/dashboard-dark.png)](docs/screenshots/dashboard-dark.png) | [![FIRE, dark theme](docs/screenshots/fire-dark.png)](docs/screenshots/fire-dark.png) |

## Mobile & PWA

BitWorth is a real installable Progressive Web App and is built mobile-first.

<p>
  <img alt="Mobile dashboard" src="docs/screenshots/mobile-dashboard.png" width="30%" />
  <img alt="Mobile assets (card reflow)" src="docs/screenshots/mobile-assets.png" width="30%" />
  <img alt="Mobile asset balancer (stacked donut charts)" src="docs/screenshots/mobile-balancer.png" width="30%" />
  <img alt="iOS install instructions" src="docs/screenshots/mobile-install.png" width="30%" />
</p>

- **Installable on iOS and Android.** Android/Chrome surfaces a native install button via `beforeinstallprompt` ([`InstallButton.tsx`](src/components/InstallButton.tsx)); iOS Safari gets a dismissible "Add to Home Screen" guide ([`InstallInstructionsModal.tsx`](src/components/InstallInstructionsModal.tsx)).
- **Standalone app shell.** The [web manifest](public/manifest.webmanifest) launches the app at `/dashboard` in `standalone` display mode with a dark theme color and maskable icons (192/512/maskable).
- **Service worker** (Workbox via a custom [Astro integration](src/integrations/pwa.ts)): auto-updates on next navigation; `CacheFirst` for icons, `StaleWhileRevalidate` for hashed `_astro/*` assets; API and Supabase requests always go to the network (never cached).
- **Offline fallback.** Failed navigations fall back to a self-contained [`offline.html`](public/offline.html) shell — no JS, no network calls.
- **Responsive UI.** Tailwind breakpoints throughout; the asset table reflows into cards on narrow viewports (see the mobile assets shot above), and the layout respects safe-area insets for notched devices.

## Tech stack

| Area          | Choice                                     | Version           |
| ------------- | ------------------------------------------ | ----------------- |
| Framework     | Astro (SSR)                                | ^6.3.1            |
| UI islands    | React                                      | ^19.2.6           |
| Language      | TypeScript (strict)                        | ^5.9.3            |
| Styling       | Tailwind CSS (via `@tailwindcss/vite`)     | ^4.2.4            |
| Auth & DB     | Supabase (`@supabase/ssr` / `supabase-js`) | ^0.10.3 / ^2.99.1 |
| Charts        | Recharts                                   | ^3.8.1            |
| UI primitives | Radix UI, Lucide icons                     | ^2.1.16 / ^1.14.0 |
| PWA           | `vite-plugin-pwa` + Workbox                | ^1.3.0            |
| Deployment    | Cloudflare Workers (`@astrojs/cloudflare`) | ^14.x             |
| Testing       | Vitest (unit) + Playwright (E2E)           | ^3.2.6 / ^1.60.0  |

## Getting started (local dev)

**Prerequisites**

- Node.js `22.24.0` (see [`.nvmrc`](.nvmrc)); Astro needs 22.23.4 or later
- Docker — required to run the local Supabase stack

**Setup**

```bash
# 1. Install dependencies
npm install

# 2. Start local Supabase (Postgres + Auth + Studio) via Docker
npx supabase start
#    Copies out a SUPABASE_URL (http://127.0.0.1:54321) and an anon key.

# 3. Configure environment — Astro reads .env, Wrangler reads .dev.vars
cp .env.example .env
cp .env.example .dev.vars
#    Fill SUPABASE_URL and SUPABASE_KEY (the anon key from `supabase start`).
#    Optional: COINGECKO_API_KEY (a free Demo key) for reliable crypto prices,
#    METALS_API_KEY (a GoldAPI.io key) for gold and silver prices,
#    SUPABASE_SECRET_KEY (the service-role key from `supabase start`) to cache fetched prices.

# 4. Generate Supabase types (optional but recommended)
npx astro sync

# 5. Run the dev server
npm run dev
```

The local Supabase instance seeds the 13 asset categories automatically and has email confirmation **disabled**, so you can sign up at `/auth/signup` and use the app immediately.

> Required environment variables: `SUPABASE_URL`, `SUPABASE_KEY`. Optional: `COINGECKO_API_KEY`, `METALS_API_KEY`, `SUPABASE_SECRET_KEY`. Without them the app still runs, but crypto prices may hit CoinGecko's rate limit, gold and silver prices cannot be fetched, and fetched prices are not cached. Both `.env` and `.dev.vars` are gitignored — never commit credentials.

## Scripts

| Command                             | Description                                      |
| ----------------------------------- | ------------------------------------------------ |
| `npm run dev`                       | Start the Astro dev server                       |
| `npm run build`                     | Production build                                 |
| `npm run preview`                   | Preview the production build (serves on `:4321`) |
| `npm run lint` / `npm run lint:fix` | ESLint (with optional auto-fix)                  |
| `npm run typecheck`                 | `tsc --noEmit`                                   |
| `npm run format`                    | Prettier write                                   |
| `npm run test` / `npm run test:run` | Vitest (watch / single run)                      |
| `npm run test:e2e`                  | Playwright E2E tests                             |

## Project structure

```
src/
  pages/              Astro routes (landing, auth, dashboard, API endpoints)
    api/              Server routes: assets, snapshots, categories, rates, crypto-price, allocation-targets, user-preferences, auth
    dashboard/        Dashboard, assets, FIRE, balancer, settings pages
  components/         React islands + Astro components (assets/, fire/, balancer/, settings/, Install*, NetWorthChart…)
  lib/                Pure business logic: net-worth, fire, allocation, exchange-rates, crypto-prices, supabase
  layouts/            Layout + DashboardLayout (SW registration, head tags, safe-area)
  integrations/pwa.ts Custom Astro integration wrapping vite-plugin-pwa
  middleware.ts       Auth gate for protected routes + preference loading
supabase/
  migrations/         Schema, RLS policies, crypto/FIRE columns
  seed.sql            13 asset categories
e2e/                  Playwright tests + screenshot capture utility
public/               manifest.webmanifest, offline.html, icons/
```

## Architecture notes

- **Astro SSR + React islands.** Pages fetch data server-side; interactive pieces (forms, charts, install UI) hydrate as React islands.
- **Auth in middleware.** [`src/middleware.ts`](src/middleware.ts) gates protected routes and loads user preferences (display currency, theme) into `Astro.locals` for every request.
- **Pure logic in `src/lib/`.** [`net-worth.ts`](src/lib/net-worth.ts), [`fire.ts`](src/lib/fire.ts), [`exchange-rates.ts`](src/lib/exchange-rates.ts), and [`crypto-prices.ts`](src/lib/crypto-prices.ts) keep calculations testable and side-effect free.
- **Resilient external calls.** Exchange-rate and crypto-price fetches cache results and fall back gracefully, so the UI never breaks when an upstream API is down or rate-limited.
- **Row-level security.** Every user-owned table is RLS-isolated; users can only read and write their own rows.
- **Consistent error shape.** API routes always return `{ error: { code, message, context? } }`.

## Deployment

BitWorth deploys to **Cloudflare Workers** via the `@astrojs/cloudflare` adapter and Wrangler. Production needs both runtime secrets (`wrangler secret put SUPABASE_URL/SUPABASE_KEY`) and the same values set as Build environment variables in the Cloudflare dashboard (the Workers Builds pipeline reads those). See [`CLAUDE.md`](CLAUDE.md) for the full two-step setup.

## Regenerating screenshots

The images in `docs/screenshots/` are generated by a Playwright utility that seeds a throwaway demo account (realistic multi-currency assets, backdated monthly snapshots, FIRE inputs) in your **local** Supabase and captures desktop + mobile views (dark theme as primary, plus a couple of light-theme shots):

```bash
npx supabase start
export $(grep -v '^#' .env | xargs)   # SUPABASE_URL + SUPABASE_KEY
npm run build && npm run preview        # serves on :4321
npx playwright test e2e/capture-screenshots.spec.ts
```

See [`e2e/capture-screenshots.spec.ts`](e2e/capture-screenshots.spec.ts) for the seed data and capture steps.

---

Built as a 10xDevs project.
