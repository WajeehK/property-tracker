# Property Tracker

A private, installable (PWA) tracker for property holdings in Pakistan — houses, plots, flats, shops and agricultural land.

**Live app:** https://wajeehk.github.io/property-tracker/

## Privacy first
This repository contains **only the app's code**. No property data, documents or personal information is ever stored here or sent to a server. Everything you enter lives in your own browser's IndexedDB on your own device. Use *Settings → Export backup* to keep a JSON copy (documents and photos are embedded as base64) and *Import backup* to restore it on another device.

Network use is limited to:
- live PKR exchange rates ([open.er-api.com](https://open.er-api.com), keyless)
- OpenStreetMap map tiles, and optional place search (Nominatim)
- area headlines from [Google News RSS](https://news.google.com), fetched through [rss2json](https://rss2json.com) when you open a property

No listing prices are scraped or invented. Area “sales & listings” are deep links to Zameen and Graana, plus your own recorded value history.

## Features
- **Properties** with type, city/society (autocomplete presets, free text allowed), size (default unit: marla), purchase date and price, and a **value history** you update over time
- **Portfolio dashboard**: total cost, current value, gain/loss, value-over-time chart
- **Currency switcher** (PKR / GBP / USD) — live rates, 6-hour cache, manual override
- **3D models** (Three.js, bundled for offline use): typological models for house, flat, shop and agricultural land; **plots are drawn to scale** from size (default 35:65 street-front ratio, e.g. a 10-marla plot is about 35×65 ft) with editable width/depth, boundary walls, a road side and dimension labels. Optional photo instead of the model.
- **Expenses, tax and bills**, **documents**, **maps**, **instalment plans**
- **Area intel**: real Google News headlines for the society/city, plus Zameen/Graana search links
- Liquid-glass tab bar with a single sliding pill, swipe between tabs, optional PIN lock, installable PWA

## Run locally
Static site, no build step: `python3 -m http.server` and open http://localhost:8000.

Vendored: Leaflet 1.9.4 (BSD-2-Clause), Three.js r160 (MIT), Outfit and Cormorant Garamond (OFL) under `fonts/`.
