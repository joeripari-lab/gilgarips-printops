<p align="center">
  <img src="assets/logo.png" alt="Gilgarips PrintOps Logo" width="140" />
</p>

# Gilgarips PrintOps (v2.1.0 Desktop)

**Operational 3D print-farm pricing, live slicer ingestion, 3D spatial packaging solver, local Google Drive sync, and Gemini AI multi-channel listing packs.**

---

## Features

- **Real Local File Management & Auto-Scaffolding**:
  - Configurable **Master Storage Directory** (e.g., `G:\My Drive\Gilgarips_Catalog`) with `catalog_state.json` and `settings.json`.
  - Automatically scaffolds `<root>/products/<item-slug>/{meta.json, gcode/, photos/}` when creating or updating items.
  - Drag-and-drop photo ingestion automatically renames product photos (`01_hero.jpg`, `02_detail.jpg`, `03_angle.jpg`, etc.) and serves thumbnails directly from disk.
- **Slicer Parser & 3D Spatial Packaging Engine**:
  - Parses dropped `.gcode` and `.3mf` files (OrcaSlicer, Bambu Studio, PrusaSlicer, Cura) for filament grams, print hours, bed temperature (`°C`), and 3D bounding box (`X × Y × Z`).
  - Adds `+2.0"` clearance padding (`1"` all sides) and tests all **6 3D rotational orientations** against active stock boxes (**UPS Blank Security Small/Medium**, **Poshmark / USPS Priority Suite**, and standard corrugated boxes).
- **Dynamic Marketplace Registry & Backed Patreons Manager**:
  - Toggle active channels (**Mayhem Marketplace, Etsy, eBay, Poshmark, Depop, TikTok Shop**) and manage backed 3D design Patreons & monthly subscription ROI.
  - Platform fee formulas are locked by default with an unlock confirmation guard to prevent accidental margin drift.
- **Native Gemini AI Listing Engine (`google-genai`)**:
  - Generates structured JSON listing packs (`title` <= 140 chars, 13 `tags` <= 20 chars, Markdown `mayhem_description`, and 2-sentence `social_hook` for Reels/TikTok) with instant offline template fallback.
- **Render Studio (Etsy-ready product renders)**:
  - Batch-renders `.stl`, `.3mf` (incl. Bambu Studio multi-file projects), `.obj`, or `.zip` kits into a clean 45° studio shot plus a branded hero image (title, DIGITAL DOWNLOAD badge, file info, studio logo).
  - 3000×2250 (4:3) by default with margins that survive Etsy's 5:4 thumbnail crop; 2000×2000 square option. Adjustable angle, model color.
  - Category color themes for heroes (TTRPG = slate + emerald, Gothic = midnight blue, Misc = charcoal + amber), editable in Render Studio and saved to `settings.json`. Each catalog item has a Category (Auto-guessed from its title or set manually).
  - Heroes from photos: drop a JPG/PNG/WebP, or pick an existing catalog photo or library render (🖼️ on catalog rows). Digital jobs get a DIGITAL DOWNLOAD badge with file info; physical jobs get HANDMADE 3D PRINT with the material.
  - Render from the drop zone, any Not Printed library model (🎨), or a catalog item's STL files; save into the model's `renders/` folder, the product's photos (hero becomes `01_hero.jpg` on an empty folder), or any folder you pick.
- **Printable 4×6 Mayhem Conversion Insert Slip**:
  - 1-click printable 4×6 package insert with configurable VIP coupon code (`DIRECT15`), discount percentage, and storefront callout.

---

## Download & Run (Windows)

Download **`GilgaripsPrintOps.exe`** directly from the [**Releases**](../../releases) page to run the standalone Windows desktop application, or run `python build_installer.py` to build and install to `%LOCALAPPDATA%\Programs\GilgaripsPrintOps` with Desktop & Start Menu shortcuts.
