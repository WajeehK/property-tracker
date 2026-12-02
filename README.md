# Property Tracker

A private, installable (PWA) tracker for property holdings in Pakistan — houses, plots, flats, shops and agricultural land.

**Live app:** https://wajeehk.github.io/property-tracker/

## Privacy first
This repository contains **only the app's code**. No property data, documents or personal information is ever stored here or sent to a server. Everything you enter lives in your own browser's IndexedDB on your own device. Use *Settings → Export backup* to keep a JSON copy (documents are embedded as base64) and *Import backup* to restore it on another device.

Network use is limited to: live PKR exchange rates ([open.er-api.com](https://open.er-api.com), keyless), OpenStreetMap map tiles, and optional place search (Nominatim) when you use the location search box.

## Features
- **Properties** with type, city/society, size (marla / kanal / sq ft / acre), purchase date and price, and a **value history** you update over time
- **Portfolio dashboard**: total cost, current value, gain/loss (amount and %), a value-over-time chart
- **Global currency switcher** (PKR / GBP / USD) in the header — everything converts at live rates (PKR base, cached 6 h, with manual override). Entry defaults to PKR; amounts accept `2.5 crore`, `45 lac`, `25,000,000`
- **Expenses, property tax and bills** per property with category totals and recurring flag
- **Documents** (registry, fard, allotment letter, transfer letter, NOC, other): photos/PDFs stored on-device, viewable in-app
- **Maps** (Leaflet + OpenStreetMap): pin each property, plus an all-properties map
- **Instalment plans**: down payment, monthly/quarterly schedule, balloon payments, mark-as-paid, paid vs remaining, next-due highlight
- Optional **PIN lock** (hashed locally), offline support, installable on Android Chrome / tablets

## Run locally
It's a static site with no build step: `python3 -m http.server` and open http://localhost:8000.

Leaflet 1.9.4 is vendored under `vendor/leaflet` (BSD-2-Clause).
