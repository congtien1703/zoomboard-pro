<div align="center">

# ⚡ ZoomBoard Pro

**60fps Infinite Visual Whiteboard built for Zoom Teaching, Marketing Funnels, Mindmaps & Org Charts**

🌐 **Language / Ngôn ngữ:** [🇻🇳 Tiếng Việt](./README.md) | **🇬🇧 English**

[![Live Demo](https://img.shields.io/badge/🚀_Launch_Live-thewholeai.com%2Fzoomboardpro-0284c7?style=for-the-badge)](https://thewholeai.com/zoomboardpro)
[![License: MIT](https://img.shields.io/badge/License-MIT-16a34a?style=for-the-badge)](./LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0_Vanilla_JS-7c3aed?style=for-the-badge)](#%EF%B8%8F-architecture--performance)
[![100% Local-First](https://img.shields.io/badge/Privacy-100%25_Local_Browser-0f172a?style=for-the-badge)](#-privacy--security)

[🌐 Launch App](https://thewholeai.com/zoomboardpro) · [✨ Key Features](#-key-features) · [⌨️ Zoom Shortcuts](#%EF%B8%8F-zoom-teaching-shortcuts) · [💻 Run Locally](#-run-locally) · [🤝 Contributing](./CONTRIBUTING.md)

</div>

---

## 🎯 What is ZoomBoard Pro?

**ZoomBoard Pro** is a blazing-fast, zero-dependency **infinite whiteboard** engineered specifically for **educators, marketing strategists, coaches, and trainers** presenting live on **Zoom or Google Meet**.

Built with pure **HTML5, CSS3, and Vanilla ES Modules**, it delivers smooth **60fps panning, zooming, and drawing** right out of the box—complete with **Funnelytics-style visual funnel blocks**, **multi-color Mindmaps**, **multi-root Org Charts**, **Content Waterfalls**, and a **real-time Traffic / CPA / ROAS / ROI simulator**.

> 🌐 **Try it live now:** **[https://thewholeai.com/zoomboardpro](https://thewholeai.com/zoomboardpro)**  
> 🔒 **100% Local-First Privacy:** Every board is stored locally in your browser (`localStorage`)—no login required, no tracking, zero server uploads.

---

## ✨ Key Features

### 🗂️ Local Project Gallery Home Screen
- **Visual Gallery Dashboard** displaying all locally saved boards with lightweight **live SVG minimap previews**.
- Full local CRUD: **Create, Search, Inline Rename, Duplicate, Delete (2-step confirm)**, plus instant auto-save whenever you edit or return Home.
- **`.JSON` Import / Export** for effortless offline backups and cross-device transfers.

### 📊 Visual Marketing Funnels & Live ROI Simulator
- **4 visual component groups with crisp SVG wireframes:**
  - **Traffic:** Facebook Profile / Fanpage / Group, Meta Ads, TikTok Organic / Ads, YouTube / Shorts, Instagram, Threads, Zalo Profile / Group, Google Search / SEO, Email, Livestream / Podcast, Website / LinkedIn.
  - **Pages:** Opt-in / Lead Magnet, Quiz Funnel, Landing / Sales Page, VSL Page, 1:1 Booking, Nurture Sequence, Zoom Webinar, Community, Thank You Page.
  - **Offers:** Core Offer, Order Bump, VIP Upsell, Downsell, Tripwire, Subscription, High-Ticket 1:1 Coaching.
  - **Configurable Trapezoid Funnels (`2–8` tiers):** **Normal Funnel**, **Reverse Funnel**, **Hybrid Hourglass Funnel**, and **Content Waterfall**.
- **Live Funnelytics Engine (Toggle with `S`):** Calculates **Traffic, Orders, Ad Spend, Revenue, Profit, CPA, ROAS, and ROI** in **VND / USD**, complete with **Scenario A vs. B live delta comparison**.

### 🧠 Interactive Teaching Elements
- **Modern Multi-Color Mindmap:** Every main branch gets a unique color inherited down the tree with smooth SVG cubic bezier curves; press `Tab` to add child nodes, `Enter` for siblings, and `Backspace` on empty nodes to remove.
- **Multi-Root Org Chart (Hierarchy Tree):** Start from **1 or multiple top-level heads** (up to 6 parallel roots) and branch downward to unlimited levels with crisp orthogonal SVG connectors.
- **Interactive Data Tables:** Resize rows & columns dynamically, customize column header, row header, alternating zebra rows, and individual cell colors; tables stretch cleanly to fill the frame.
- **Before / After Comparison Card (`Old Way ❌ vs. New Way ✅`):** High-contrast split layout for teaching mindset shifts and marketing frameworks.
- **White Cards, Sticky Notes, Shapes & 3-Corner Triangle:** Includes **Answer Reveal Mode** (*Hide All* or *Line-by-Line Reveal*), fluorescent highlighter text, color-synchronized 3-corner triangles, drag-drop/paste **Image Frames**, and auto-embed **Video Frames** (YouTube & Google Drive).
- **Resizable Emotion (Emoji) Picker:** Full 4-category emoji library that scales crisply on resize.

### 🎥 Built for Live Zoom Screen Sharing
- **Fading Laser Pointer (`L`)**, **Freehand Pen (`P`)**, **Highlighter (`H`)**, **Eraser**, and selectable/deletable strokes.
- **1-Way & 2-Way Animated Flow Arrows** with a **full custom color picker**.
- **Class Exercise Countdown Timer (`C`)** with Web Audio chime.
- **Zen Presentation Mode (`T`)** hides all toolbars for full-screen Zoom sharing.
- **2x Retina PNG Export** & **1-Shortcut Clipboard Copy (`Shift + C`)** for instant pasting into group chats.
- **Smart Collision-Free Placement:** Newly added elements automatically find the nearest open spot next to your active block.

---

## ⌨️ Zoom Teaching Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `V` | Select, drag & double-click to edit text |
| `W` | Click to create a White Card |
| `X` | Insert Free Text |
| `A` | Connect Arrows & edit conversion rate (%) |
| `P` / `H` / `L` | Pen / Highlighter / Fading Laser Pointer |
| `S` | Toggle Live Funnel Metrics Simulator |
| `C` | Toggle Class Countdown Timer |
| `Shift + C` | **Copy 2x PNG snapshot directly to Clipboard** |
| `T` | Toggle Presentation Mode (hide toolbars) |
| `D` | Switch Whiteboard Light / Neon Dark theme |
| `Space` (hold) | Pan infinite canvas |
| `Ctrl/Cmd + Z` | Undo (`Shift` to Redo) |
| `Ctrl/Cmd + C / V` | Copy / Paste cards or paste clipboard images |
| `Ctrl/Cmd + D` | Duplicate selected elements |
| `?` | Open Shortcuts Reference |

---

## 💻 Run Locally

Zero build step, zero `npm install`. Serve directly with any static HTTP server:

```bash
git clone https://github.com/congtien1703/zoomboard-pro.git
cd zoomboard-pro
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser.

---

## 🏗️ Architecture & Performance

```text
zoomboard-pro/
├── index.html            # Gallery Home, Topbar, Infinite Stage, Modals & SEO Meta
├── styles.css            # Light/Neon themes, Responsive layout & Typography
├── app.js                # 60fps core engine, rAF batching, SVG arrows, Mindmap, Org Chart, PNG 2x
├── templates.js          # Element blueprints, SVG wireframes & Platform icons
├── simulator.js          # Real-time Marketing Funnel KPI engine (Traffic, CPA, ROAS, ROI)
├── manifest.webmanifest  # Web app manifest
├── icon.svg              # Vector app icon
├── vercel.json           # Security headers (CSP, X-Frame-Options) & Routing
├── SECURITY.md           # Security policy
├── CONTRIBUTING.md       # Contribution guide
└── LICENSE               # MIT License
```

- **60fps Engineering:** $O(\text{degree})$ incremental arrow updates during drag, `requestAnimationFrame`-batched layout measurement, $O(1)$ in-place SVG arrow color updates, and crisp vector zoom up to `250%` without raster blur.

---

## 🔒 Privacy & Security

- **100% Local-First:** All boards stay exclusively in your browser's `localStorage`. No accounts, no analytics trackers, no cloud uploads.
- **Defense-in-Depth:** Strict `Content-Security-Policy`, `X-Frame-Options: SAMEORIGIN`, sandboxed video iframes, `sanitizeRichHtml` XSS sanitizer, prototype-pollution-safe JSON parsing, and strict schema validation on `.JSON` imports.
- See [SECURITY.md](./SECURITY.md) for details.

---

## 🤝 Contributing & License

Contributions, bug reports, and feature ideas are warmly welcome! Read [CONTRIBUTING.md](./CONTRIBUTING.md) or open an [Issue](https://github.com/congtien1703/zoomboard-pro/issues).

Released under the **[MIT License](./LICENSE)**.

<div align="center">
  <sub>Built by <b>The Whole AI</b> · Try live at <a href="https://thewholeai.com/zoomboardpro">thewholeai.com/zoomboardpro</a></sub>
</div>
