# Jaidad · جائیداد

*Jaidad* (Urdu for “property / estate”) — a private, installable (PWA) tracker for property holdings in Pakistan — houses, plots, flats, shops and agricultural land.

**Live app:** https://wajeehk.github.io/property-tracker/

## Privacy first
This repository contains **only the app's code**. No property data, documents or personal information is ever stored here or sent to a server. Everything you enter lives in your own browser's IndexedDB on your own device. Use *Settings → Export backup* to keep a JSON copy (documents and photos are embedded as base64) and *Import backup* to restore it on another device.

Network use is limited to:
- live PKR exchange rates ([open.er-api.com](https://open.er-api.com), keyless)
- OpenStreetMap map tiles, and optional place search (Nominatim)
- area headlines from [Google News RSS](https://news.google.com), fetched through [rss2json](https://rss2json.com) when you open a property
- **the AI provider you configure yourself** (OpenAI, xAI, Google Gemini or Anthropic) — only when you use the AI tab or an estimate runs; see below

No listing prices are scraped or invented. Area “sales & listings” are deep links to Zameen and Graana, plus your own recorded value history.

## AI assistant (bring your own key)
The **AI** tab is a chat assistant with tool calling. It can read everything in the app (properties, values, expenses, instalment plans, the *list* of documents — never their contents) and it can add or update properties, values, expenses and instalments. **Every write is shown as a confirmation card in the chat and only happens if you press Confirm.**

- **No key is in this repository.** Paste your own key in *Settings → AI assistant*. It is stored only in this browser's IndexedDB on your device, is excluded from backups and survives imports, and requests go directly from your device to the provider.
- Providers (auto-detected by key prefix, or pick from the dropdown): OpenAI (`sk-`, chat completions), xAI Grok (`xai-`), Google Gemini (`AIza`) and Anthropic (`sk-ant-`, called with the `anthropic-dangerous-direct-browser-access` header). The model name is editable and *Load list* fetches the models your key can use.
- Streaming replies with Markdown (lists, tables, bold), a typing indicator, saved conversation history (rename / delete / new chat) in IndexedDB.

### Automatic value estimates
You no longer have to type a current value. When you add a property — and whenever you open one whose last estimate is older than 7 days (unless you set a value yourself within the last 7 days) — Jaidad asks the AI for a range, a midpoint and a one-to-two-line rationale using the society, city, size, type, purchase date and price plus fetched area headlines. xAI (`web_search` tool) and Gemini (Google Search grounding) also search the web; OpenAI and Anthropic answer from general knowledge and the headlines. The result is saved to the value history as an **AI estimate** (with range, date and sources) and shown as the current value with an *AI estimate · date* badge. **It is an estimate, not a fact or a formal valuation.** Without a key the property shows *Add AI key in Settings to get an estimate*; you can always use *Set value manually*.

## Features
- **Properties** with type, city/society, size (default unit: marla), purchase date and price, and a **value history**
- A multi-step **add-property sheet**: type cards, society autocomplete, size with live marla / sq ft / m², price with crore/lac chips and a live PKR/GBP/USD preview, optional map pin, and a review step
- **Portfolio dashboard**: total cost, current value, gain/loss, value-over-time chart
- **Currency switcher** (PKR / GBP / USD) — live rates, 6-hour cache, manual override
- **3D models** (Three.js, bundled for offline use) in an isometric 3/4 view with soft light and shadows, textured lawn, boundary walls and a marked road. **Plots are drawn to scale** from size (default 35:65 street-front ratio; editable width/depth, road side), with camera-facing dimension labels, a gentle intro and an auto-rotate that pauses when you touch it. Optional photo instead of the model.
- **Expenses, tax and bills**, **documents**, **maps** (inside each property, plus a Map button on Properties), **instalment plans**
- **Area intel**: real Google News headlines for the society/city, plus Zameen/Graana search links
- **Motion**: spring-stretch glass dock (drag to scrub), direction-aware page transitions, staggered card entrances and smooth count-ups. *Settings → Reduce motion* turns it off.
- Optional PIN lock, installable PWA

## Run locally
Static site, no build step: `python3 -m http.server` and open http://localhost:8000.

Vendored: Leaflet 1.9.4 (BSD-2-Clause), Three.js r160 (MIT), Outfit, Cormorant Garamond and a Noto Nastaliq Urdu subset for the wordmark (all OFL) under `fonts/`.
