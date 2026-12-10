import io
import json
import os
import re
import shutil
import sys
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Dict, Any, List, Optional, Tuple

from backend.packaging import STOCK_BOXES


def _get_writable_app_root() -> Path:
    """
    Returns a writable directory for bootstrap state and staging files.
    When packaged as a desktop .exe (sys.frozen), uses %LOCALAPPDATA%/GilgaripsPrintOps.
    """
    if getattr(sys, "frozen", False):
        local_app_data = os.environ.get("LOCALAPPDATA")
        base = Path(local_app_data) if local_app_data else (Path.home() / "AppData" / "Local")
        app_dir = base / "GilgaripsPrintOps"
        app_dir.mkdir(parents=True, exist_ok=True)
        return app_dir
    return Path(__file__).resolve().parent.parent


def _get_local_secrets_dir() -> Path:
    """
    Machine-local folder for secrets (never inside the synced Master Storage Directory
    and never inside the git checkout): %LOCALAPPDATA%/GilgaripsPrintOps.
    """
    local_app_data = os.environ.get("LOCALAPPDATA")
    base = Path(local_app_data) if local_app_data else (Path.home() / "AppData" / "Local")
    secrets_dir = base / "GilgaripsPrintOps"
    secrets_dir.mkdir(parents=True, exist_ok=True)
    return secrets_dir


PROJECT_ROOT = _get_writable_app_root()
SECRETS_FILE = _get_local_secrets_dir() / "secrets.json"
# Settings keys that are stored in SECRETS_FILE instead of <root>/settings.json.
SECRET_SETTING_KEYS = ("gemini_api_key",)
BOOTSTRAP_FILE = PROJECT_ROOT / ".printops_bootstrap.json"
DEFAULT_STORAGE_DIR = PROJECT_ROOT / "Gilgarips_Catalog"
STAGING_GCODE_DIR = PROJECT_ROOT / ".staging_gcode"

PHOTO_ROLE_SUFFIXES = [
    "hero",
    "detail",
    "angle",
    "scale",
    "lifestyle",
    "packaging",
    "closeup",
    "back",
]

DEFAULT_MONTHS = {
    "Jan": False,
    "Feb": False,
    "Mar": False,
    "Apr": False,
    "May": False,
    "Jun": False,
    "Jul": False,
    "Aug": False,
    "Sep": False,
    "Oct": False,
    "Nov": False,
    "Dec": False,
}

DEFAULT_CHANNELS: List[Dict[str, Any]] = [
    {
        "key": "Mayhem",
        "name": "Mayhem Marketplace",
        "short": "My",
        "active": True,
        "fee_model": "subscription",
        "listing_fee": 0.00,
        "commission_pct": 0.0,
        "processing_pct": 0.0,
        "fixed_fee": 0.00,
        "monthly_sub": 10.00,
        "under_15_flat": 0.00,
        "buyer_pays_label": False,
        "color": "emerald",
        "subtitle": "$10.00/mo flat ($0 cut)",
    },
    {
        "key": "Etsy",
        "name": "Etsy",
        "short": "Et",
        "active": True,
        "fee_model": "standard",
        "listing_fee": 0.20,
        "commission_pct": 6.5,
        "processing_pct": 3.0,
        "fixed_fee": 0.25,
        "monthly_sub": 0.00,
        "under_15_flat": 0.00,
        "buyer_pays_label": False,
        "color": "indigo",
        "subtitle": "6.5% + 3% + $0.45",
    },
    {
        "key": "eBay",
        "name": "eBay",
        "short": "eB",
        "active": True,
        "fee_model": "standard",
        "listing_fee": 0.00,
        "commission_pct": 13.25,
        "processing_pct": 0.0,
        "fixed_fee": 0.40,
        "monthly_sub": 0.00,
        "under_15_flat": 0.00,
        "buyer_pays_label": False,
        "color": "indigo",
        "subtitle": "13.25% + $0.40",
    },
    {
        "key": "Poshmark",
        "name": "Poshmark",
        "short": "Po",
        "active": True,
        "fee_model": "poshmark",
        "listing_fee": 0.00,
        "commission_pct": 20.0,
        "processing_pct": 0.0,
        "fixed_fee": 0.00,
        "monthly_sub": 0.00,
        "under_15_flat": 2.95,
        "buyer_pays_label": True,
        "color": "indigo",
        "subtitle": "20% Flat Cut ($2.95 <$15)",
    },
    {
        "key": "Depop",
        "name": "Depop",
        "short": "Dp",
        "active": True,
        "fee_model": "standard",
        "listing_fee": 0.00,
        "commission_pct": 3.3,
        "processing_pct": 0.0,
        "fixed_fee": 0.45,
        "monthly_sub": 0.00,
        "under_15_flat": 0.00,
        "buyer_pays_label": False,
        "color": "rose",
        "subtitle": "3.3% + $0.45",
    },
    {
        "key": "TikTok",
        "name": "TikTok Shop",
        "short": "TT",
        "active": True,
        "fee_model": "standard",
        "listing_fee": 0.00,
        "commission_pct": 6.0,
        "processing_pct": 0.0,
        "fixed_fee": 0.30,
        "monthly_sub": 0.00,
        "under_15_flat": 0.00,
        "buyer_pays_label": False,
        "color": "cyan",
        "subtitle": "6.0% + $0.30",
    },
]

DEFAULT_PATREONS: List[Dict[str, Any]] = [
    {"name": "Gilgarips 3D", "subCost": 0.0, "color": "text-emerald-400", "active": True},
    {"name": "Fates End", "subCost": 15.0, "color": "text-purple-400", "active": True},
    {"name": "Lightspeed", "subCost": 9.0, "color": "text-amber-400", "active": True},
    {"name": "Akshan Designs", "subCost": 16.0, "color": "text-cyan-400", "active": True},
    {"name": "SkyPrints", "subCost": 15.0, "color": "text-blue-400", "active": True},
    {"name": "None", "subCost": 0.0, "color": "text-slate-400", "active": True},
]


# Hero image color presets per catalog category (Render Studio).
DEFAULT_HERO_THEMES: Dict[str, Dict[str, str]] = {
    "TTRPG": {"bg_top": "#0b1220", "bg_bottom": "#1e293b", "accent": "#10b981"},
    "Gothic": {"bg_top": "#0a0e2a", "bg_bottom": "#191970", "accent": "#5c6bc0"},
    "Misc": {"bg_top": "#1c1917", "bg_bottom": "#292524", "accent": "#d97706"},
}


def slugify_item_name(name: str) -> str:
    """Converts an item title into a clean filesystem-safe slug."""
    if not name:
        return "unnamed-item"
    slug = name.lower().strip()
    slug = re.sub(r"[^a-z0-9]+", "-", slug)
    slug = slug.strip("-")
    return slug or "unnamed-item"


class FileManager:
    """
    Manages the Master Storage Directory (<root>), catalog_state.json, settings.json,
    and per-product directories (<root>/products/<item-slug>/{meta.json, gcode/, photos/}).
    """

    def __init__(self) -> None:
        self.storage_root: Path = self._load_bootstrap_root()
        self.ensure_root_structure()

    def _load_bootstrap_root(self) -> Path:
        if BOOTSTRAP_FILE.exists():
            try:
                data = json.loads(BOOTSTRAP_FILE.read_text(encoding="utf-8"))
                custom_path = data.get("storage_root")
                if custom_path:
                    p = Path(custom_path)
                    p.mkdir(parents=True, exist_ok=True)
                    return p
            except Exception:
                pass
        DEFAULT_STORAGE_DIR.mkdir(parents=True, exist_ok=True)
        return DEFAULT_STORAGE_DIR

    def _save_bootstrap_root(self, new_root: Path) -> None:
        BOOTSTRAP_FILE.write_text(
            json.dumps({"storage_root": str(new_root)}, indent=2),
            encoding="utf-8",
        )

    def ensure_root_structure(self) -> None:
        self.storage_root.mkdir(parents=True, exist_ok=True)
        (self.storage_root / "products").mkdir(parents=True, exist_ok=True)
        (self.storage_root / "unprinted_stls").mkdir(parents=True, exist_ok=True)
        STAGING_GCODE_DIR.mkdir(parents=True, exist_ok=True)

        if not self.settings_path.exists():
            self.save_settings(self.get_default_settings())
        if not self.catalog_path.exists():
            self.save_catalog_state(
                {
                    "catalog": [],
                    "uploadedMonths": dict(DEFAULT_MONTHS),
                    "updatedAt": datetime.now().isoformat(),
                }
            )

    @property
    def settings_path(self) -> Path:
        return self.storage_root / "settings.json"

    @property
    def catalog_path(self) -> Path:
        return self.storage_root / "catalog_state.json"

    @property
    def products_dir(self) -> Path:
        return self.storage_root / "products"

    @property
    def unprinted_dir(self) -> Path:
        return self.storage_root / "unprinted_stls"

    def get_default_settings(self) -> Dict[str, Any]:
        return {
            "storage_root": str(self.storage_root),
            "auto_download_json": False,
            "gemini_model": "gemini-2.5-flash",
            "brand_persona": (
                "You are the lead copywriter for Gilgarips 3D Studio in St. Clair Shores, Michigan. "
                "We craft precision 3D-printed tabletop RPG gaming gear, dice towers, miniatures accessories, "
                "and gothic home decor using high-grade PLA Pro, Matte PLA, PETG, and Dual-Color Silk filaments. "
                "Write evocative, high-converting, SEO-optimized copy that appeals to D&D dungeon masters, "
                "tabletop gamers, and gothic decor collectors."
            ),
            "slip_config": {
                "studio_name": "Gilgarips 3D Studio",
                "tagline": "Tabletop Gaming Gear & Gothic Home Decor",
                "coupon_code": "DIRECT15",
                "discount_pct": 15,
                "store_url": "Mayhem Marketplace / Gilgarips3D",
            },
            "channels": [dict(c) for c in DEFAULT_CHANNELS],
            "patreons": [dict(p) for p in DEFAULT_PATREONS],
            "stock_boxes": [dict(b) for b in STOCK_BOXES],
            "hero_themes": {k: dict(v) for k, v in DEFAULT_HERO_THEMES.items()},
        }

    # ==================== MACHINE-LOCAL SECRETS ====================

    @staticmethod
    def _load_secrets() -> Dict[str, Any]:
        try:
            data = json.loads(SECRETS_FILE.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    @staticmethod
    def _write_secrets(data: Dict[str, Any]) -> None:
        SECRETS_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")

    def _update_secrets(self, updates: Dict[str, Any]) -> None:
        current = self._load_secrets()
        changed = False
        for key, value in updates.items():
            value = (value or "").strip() if isinstance(value, str) else value
            if value:
                if current.get(key) != value:
                    current[key] = value
                    changed = True
            elif key in current:
                del current[key]
                changed = True
        if changed:
            self._write_secrets(current)

    def _effective_secrets(self) -> Dict[str, str]:
        stored = self._load_secrets()
        return {
            "gemini_api_key": stored.get("gemini_api_key") or os.environ.get("GEMINI_API_KEY", ""),
        }

    def _migrate_secrets_out_of_settings_file(self, loaded: Dict[str, Any]) -> Dict[str, Any]:
        """
        Older versions wrote the Gemini key into <root>/settings.json (often a Google Drive folder).
        Move any such value into the local secrets file and rewrite settings.json without it.
        """
        found = {k: loaded[k] for k in SECRET_SETTING_KEYS if k in loaded}
        if not found:
            return loaded
        stored = self._load_secrets()
        to_store = {k: v for k, v in found.items() if isinstance(v, str) and v.strip() and not stored.get(k)}
        if to_store:
            self._update_secrets(to_store)
        cleaned = {k: v for k, v in loaded.items() if k not in SECRET_SETTING_KEYS}
        self.settings_path.write_text(json.dumps(cleaned, indent=2), encoding="utf-8")
        return cleaned

    def get_settings(self) -> Dict[str, Any]:
        defaults = self.get_default_settings()
        if not self.settings_path.exists():
            self.save_settings(defaults)
            return {**defaults, **self._effective_secrets()}
        try:
            loaded = json.loads(self.settings_path.read_text(encoding="utf-8"))
            loaded = self._migrate_secrets_out_of_settings_file(loaded)
            merged = {**defaults, **loaded}
            merged["storage_root"] = str(self.storage_root)
            if "slip_config" not in merged or not isinstance(merged["slip_config"], dict):
                merged["slip_config"] = defaults["slip_config"]
            else:
                merged["slip_config"] = {**defaults["slip_config"], **merged["slip_config"]}

            # Ensure all 6 channels exist
            existing_by_key = {c["key"]: c for c in merged.get("channels", []) if "key" in c}
            merged_channels = []
            for def_ch in DEFAULT_CHANNELS:
                if def_ch["key"] in existing_by_key:
                    merged_channels.append({**def_ch, **existing_by_key[def_ch["key"]]})
                else:
                    merged_channels.append(dict(def_ch))
            merged["channels"] = merged_channels

            if not merged.get("patreons") or not isinstance(merged.get("patreons"), list):
                merged["patreons"] = [dict(p) for p in DEFAULT_PATREONS]
            if not merged.get("stock_boxes"):
                merged["stock_boxes"] = [dict(b) for b in STOCK_BOXES]
            saved_themes = merged.get("hero_themes") if isinstance(merged.get("hero_themes"), dict) else {}
            merged["hero_themes"] = {
                key: {**theme, **(saved_themes.get(key) if isinstance(saved_themes.get(key), dict) else {})}
                for key, theme in DEFAULT_HERO_THEMES.items()
            }
            merged.update(self._effective_secrets())
            return merged
        except Exception:
            return {**defaults, **self._effective_secrets()}

    def save_settings(self, settings_data: Dict[str, Any]) -> Dict[str, Any]:
        new_root_str = settings_data.get("storage_root")
        if new_root_str and str(new_root_str).strip():
            candidate = Path(str(new_root_str).strip())
            if candidate != self.storage_root:
                self.change_storage_root(candidate)

        # Secrets go to the machine-local secrets file, never to the synced settings.json.
        secret_updates = {k: settings_data[k] for k in SECRET_SETTING_KEYS if k in settings_data}
        if secret_updates:
            self._update_secrets(secret_updates)

        current = self.get_default_settings()
        updated = {**current, **settings_data}
        updated["storage_root"] = str(self.storage_root)
        for k in SECRET_SETTING_KEYS:
            updated.pop(k, None)

        self.settings_path.write_text(
            json.dumps(updated, indent=2), encoding="utf-8"
        )
        return {**updated, **self._effective_secrets()}

    def change_storage_root(self, new_root: Path) -> Path:
        """
        Switches the Master Storage Directory to new_root.
        If new_root doesn't have catalog_state.json, settings.json, or product files yet,
        copies existing state and product assets over so user data is never lost when switching directories.
        """
        old_root = self.storage_root
        new_root.mkdir(parents=True, exist_ok=True)
        (new_root / "products").mkdir(parents=True, exist_ok=True)

        old_catalog = old_root / "catalog_state.json"
        new_catalog = new_root / "catalog_state.json"
        if old_catalog.exists() and not new_catalog.exists():
            shutil.copy2(old_catalog, new_catalog)

        old_settings = old_root / "settings.json"
        new_settings = new_root / "settings.json"
        if old_settings.exists() and not new_settings.exists():
            shutil.copy2(old_settings, new_settings)

        # Copy existing product files (photos, gcodes, metadata) if destination is empty
        old_products = old_root / "products"
        new_products = new_root / "products"
        if old_products.exists():
            for item_dir in old_products.iterdir():
                if item_dir.is_dir():
                    dest_item_dir = new_products / item_dir.name
                    if not dest_item_dir.exists():
                        shutil.copytree(item_dir, dest_item_dir)

        self.storage_root = new_root
        self._save_bootstrap_root(new_root)
        self.ensure_root_structure()
        return self.storage_root

    def get_catalog_state(self) -> Dict[str, Any]:
        self.ensure_root_structure()
        try:
            raw = json.loads(self.catalog_path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                state = {
                    "catalog": raw,
                    "uploadedMonths": dict(DEFAULT_MONTHS),
                    "printQueue": [],
                }
            else:
                state = {
                    "catalog": raw.get("catalog", []),
                    "uploadedMonths": {**DEFAULT_MONTHS, **raw.get("uploadedMonths", {})},
                    "printQueue": raw.get("printQueue", []),
                }
        except Exception:
            state = {
                "catalog": [],
                "uploadedMonths": dict(DEFAULT_MONTHS),
                "printQueue": [],
            }

        # Enrich every item with its slug, photos list, and gcode files from disk
        for item in state["catalog"]:
            self._enrich_item_disk_assets(item)

        return state

    def save_catalog_state(self, state: Dict[str, Any]) -> Dict[str, Any]:
        catalog_list = state.get("catalog", [])
        uploaded_months = {**DEFAULT_MONTHS, **(state.get("uploadedMonths") or {})}
        print_queue = state.get("printQueue", [])

        for item in catalog_list:
            self.scaffold_product_directory(item)

        payload = {
            "catalog": catalog_list,
            "uploadedMonths": uploaded_months,
            "printQueue": print_queue,
            "updatedAt": datetime.now().isoformat(),
        }
        self.catalog_path.write_text(
            json.dumps(payload, indent=2), encoding="utf-8"
        )
        return payload

    def scaffold_product_directory(
        self,
        item: Dict[str, Any],
        staged_gcode_filename: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Ensures <root>/products/<item-slug>/ exists with:
        ├── meta.json
        ├── gcode/
        └── photos/
        """
        slug = item.get("slug") or slugify_item_name(item.get("name", "unnamed-item"))
        # If item name changed, update slug
        expected_slug = slugify_item_name(item.get("name", "unnamed-item"))
        if slug != expected_slug:
            old_dir = self.products_dir / slug
            new_dir = self.products_dir / expected_slug
            if old_dir.exists() and not new_dir.exists():
                shutil.move(str(old_dir), str(new_dir))
            slug = expected_slug

        item["slug"] = slug
        prod_dir = self.products_dir / slug
        gcode_dir = prod_dir / "gcode"
        photos_dir = prod_dir / "photos"
        stl_dir = prod_dir / "stl"

        prod_dir.mkdir(parents=True, exist_ok=True)
        gcode_dir.mkdir(parents=True, exist_ok=True)
        photos_dir.mkdir(parents=True, exist_ok=True)
        stl_dir.mkdir(parents=True, exist_ok=True)

        # If there are staged gcode files from dropzone, move/copy them into gcode/
        staged_names = item.get("stagedGcodeFiles") or []
        staged_name = staged_gcode_filename or item.get("stagedGcodeFile")
        if staged_name and staged_name not in staged_names:
            staged_names.append(staged_name)

        for s_name in staged_names:
            if s_name:
                staged_path = STAGING_GCODE_DIR / s_name
                if staged_path.exists():
                    dest_path = gcode_dir / s_name
                    shutil.copy2(staged_path, dest_path)

        self._enrich_item_disk_assets(item)

        # Save meta.json inside <root>/products/<item-slug>/meta.json
        meta_path = prod_dir / "meta.json"
        meta_payload = {
            **item,
            "lastSyncedAt": datetime.now().isoformat(),
        }
        meta_path.write_text(json.dumps(meta_payload, indent=2), encoding="utf-8")
        return item

    def _enrich_item_disk_assets(self, item: Dict[str, Any]) -> None:
        slug = item.get("slug") or slugify_item_name(item.get("name", "unnamed-item"))
        item["slug"] = slug
        prod_dir = self.products_dir / slug
        photos_dir = prod_dir / "photos"
        gcode_dir = prod_dir / "gcode"
        stl_dir = prod_dir / "stl"

        photos: List[str] = []
        if photos_dir.exists():
            for f in sorted(photos_dir.iterdir()):
                if f.is_file() and f.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp", ".gif"}:
                    photos.append(f"/media/products/{slug}/photos/{f.name}")

        gcodes: List[str] = []
        if gcode_dir.exists():
            for f in sorted(gcode_dir.iterdir()):
                if f.is_file() and f.suffix.lower() in {".gcode", ".3mf"}:
                    gcodes.append(f.name)

        stls: List[str] = []
        if stl_dir.exists():
            for f in sorted(stl_dir.rglob("*")):
                if f.is_file() and f.suffix.lower() in {".stl", ".3mf", ".obj"}:
                    stls.append(str(f.relative_to(stl_dir)).replace("\\", "/"))

        item["photos"] = photos
        item["thumbnail"] = photos[0] if photos else None
        item["gcodeFiles"] = gcodes
        item["stlFiles"] = stls
        item["productFolder"] = str(prod_dir)

    def save_slicer_file(
        self,
        file_bytes: bytes,
        filename: str,
        item_name_or_slug: Optional[str] = None,
    ) -> Dict[str, str]:
        """
        Saves a dropped .gcode/.3mf file to staging AND directly to
        <root>/products/<item-slug>/gcode/ if an item slug or name is provided.
        """
        safe_name = re.sub(r"[^a-zA-Z0-9._-]", "_", filename)
        STAGING_GCODE_DIR.mkdir(parents=True, exist_ok=True)
        staged_path = STAGING_GCODE_DIR / safe_name
        staged_path.write_bytes(file_bytes)

        saved_product_path = None
        if item_name_or_slug:
            slug = slugify_item_name(item_name_or_slug)
            gcode_dir = self.products_dir / slug / "gcode"
            gcode_dir.mkdir(parents=True, exist_ok=True)
            dest = gcode_dir / safe_name
            dest.write_bytes(file_bytes)
            saved_product_path = str(dest)

        return {
            "staged_filename": safe_name,
            "product_gcode_path": saved_product_path or str(staged_path),
        }

    def ingest_product_photos(
        self,
        slug: str,
        files_data: List[ Tuple[str, bytes] ],
    ) -> List[str]:
        """
        Saves uploaded/dropped photos directly to <root>/products/<slug>/photos/
        renamed cleanly as 01_hero.jpg, 02_detail.jpg, 03_angle.jpg, etc.
        Updates catalog_state.json and meta.json if the item exists in catalog.
        """
        clean_slug = slugify_item_name(slug)
        prod_dir = self.products_dir / clean_slug
        photos_dir = prod_dir / "photos"
        gcode_dir = prod_dir / "gcode"
        photos_dir.mkdir(parents=True, exist_ok=True)
        gcode_dir.mkdir(parents=True, exist_ok=True)

        existing_photos = sorted(
            [
                f
                for f in photos_dir.iterdir()
                if f.is_file() and f.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp", ".gif"}
            ]
        )
        next_index = len(existing_photos) + 1

        for orig_name, content_bytes in files_data:
            role_idx = next_index - 1
            role_name = (
                PHOTO_ROLE_SUFFIXES[role_idx]
                if role_idx < len(PHOTO_ROLE_SUFFIXES)
                else "detail"
            )
            clean_filename = f"{next_index:02d}_{role_name}.jpg"
            dest_path = photos_dir / clean_filename
            dest_path.write_bytes(content_bytes)
            next_index += 1

        # Refresh item in catalog_state.json if present
        state = self.get_catalog_state()
        for item in state["catalog"]:
            if slugify_item_name(item.get("name", "")) == clean_slug or item.get("slug") == clean_slug:
                self.scaffold_product_directory(item)
        self.catalog_path.write_text(json.dumps(state, indent=2), encoding="utf-8")

        all_urls = [
            f"/media/products/{clean_slug}/photos/{f.name}"
            for f in sorted(photos_dir.iterdir())
            if f.is_file() and f.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp", ".gif"}
        ]
        return all_urls

    # ==================== STL ORGANIZATION (PRINTED & NOT PRINTED) ====================

    @staticmethod
    def _sanitize_folder_label(name: str, fallback: str = "Unsorted") -> str:
        cleaned = re.sub(r'[<>:"/\\|?*]+', "_", (name or "").strip()).strip(". ")
        return cleaned[:100] if cleaned else fallback

    @classmethod
    def _safe_extract_zip(
        cls,
        zip_bytes: bytes,
        dest_dir: Path,
        allowed_exts: Optional[set] = None,
        _depth: int = 0,
    ) -> int:
        """
        Safely extracts a .zip archive into dest_dir across unlimited subfolder depths,
        preventing Zip Slip path traversal, normalizing Windows/POSIX separators,
        stripping redundant single-folder wrappers, and recursively unpacking nested .zip files.
        Returns count of extracted files.
        """
        if _depth > 4:
            return 0

        dest_dir.mkdir(parents=True, exist_ok=True)
        extracted_count = 0

        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
            raw_members = []
            for m in zf.infolist():
                if m.is_dir():
                    continue
                parts = [p for p in re.split(r"[\\/]+", m.filename) if p not in ("", ".", "..")]
                if not parts:
                    continue
                if parts[0] == "__MACOSX" or parts[-1].startswith("._") or parts[-1] in {".DS_Store", "Thumbs.db"}:
                    continue
                raw_members.append((m, parts))

            if not raw_members:
                return 0

            # Iteratively strip redundant single top-level wrapper directories
            while len(raw_members) > 0:
                first_parts = {parts[0] for _, parts in raw_members if len(parts) > 1}
                all_nested = all(len(parts) > 1 for _, parts in raw_members)
                if all_nested and len(first_parts) == 1:
                    raw_members = [(m, parts[1:]) for m, parts in raw_members]
                else:
                    break

            resolved_dest = dest_dir.resolve()
            for member, rel_parts in raw_members:
                if not rel_parts:
                    continue

                filename = rel_parts[-1]
                ext = Path(filename).suffix.lower()

                # Recursively unpack nested .zip archives inside the zip
                if ext == ".zip":
                    try:
                        inner_bytes = zf.read(member)
                        inner_target = dest_dir / cls._sanitize_folder_label(Path(filename).stem, "nested_pack")
                        extracted_count += cls._safe_extract_zip(
                            inner_bytes,
                            inner_target,
                            allowed_exts=allowed_exts,
                            _depth=_depth + 1,
                        )
                    except Exception:
                        pass
                    continue

                if allowed_exts and ext not in allowed_exts:
                    continue

                safe_parts = [cls._sanitize_folder_label(p, "item") for p in rel_parts]
                target_path = (dest_dir / Path(*safe_parts)).resolve()
                if not str(target_path).startswith(str(resolved_dest)):
                    continue

                # Guard against Windows 260-char MAX_PATH on deeply nested folders
                if len(str(target_path)) > 235:
                    target_path = (dest_dir / safe_parts[-1]).resolve()
                    if target_path.exists():
                        stem = Path(safe_parts[-1]).stem
                        target_path = (dest_dir / f"{stem}_{extracted_count + 1}{ext}").resolve()

                target_path.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(member) as src, open(target_path, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                extracted_count += 1

        return extracted_count

    def ingest_product_stls(
        self,
        slug: str,
        files_data: List[Tuple[str, bytes]],
    ) -> List[str]:
        """
        Copies dropped .stl / .3mf / .obj files (or extracts .zip archives containing them)
        into <root>/products/<slug>/stl/.
        """
        clean_slug = slugify_item_name(slug)
        prod_dir = self.products_dir / clean_slug
        stl_dir = prod_dir / "stl"
        stl_dir.mkdir(parents=True, exist_ok=True)

        model_exts = {".stl", ".3mf", ".obj"}
        for orig_name, content_bytes in files_data:
            p = Path(orig_name)
            ext = p.suffix.lower()
            if ext == ".zip":
                self._safe_extract_zip(content_bytes, stl_dir, allowed_exts=model_exts)
            elif ext in model_exts:
                safe_name = re.sub(r"[^a-zA-Z0-9._-]", "_", p.name)
                (stl_dir / safe_name).write_bytes(content_bytes)

        # Refresh item in catalog_state.json
        state = self.get_catalog_state()
        for item in state["catalog"]:
            if slugify_item_name(item.get("name", "")) == clean_slug or item.get("slug") == clean_slug:
                self.scaffold_product_directory(item)
        self.save_catalog_state(state)

        return [
            str(f.relative_to(stl_dir)).replace("\\", "/")
            for f in sorted(stl_dir.rglob("*"))
            if f.is_file() and f.suffix.lower() in model_exts
        ]

    def list_unprinted_stls(self) -> List[Dict[str, Any]]:
        """
        Scans <root>/unprinted_stls/<Creator>/<Model Name>/ and returns grouped model entries.
        """
        self.unprinted_dir.mkdir(parents=True, exist_ok=True)
        model_exts = {".stl", ".3mf", ".obj"}
        entries: List[Dict[str, Any]] = []

        for creator_dir in sorted(self.unprinted_dir.iterdir()):
            if not creator_dir.is_dir():
                continue
            creator_name = creator_dir.name
            for model_dir in sorted(creator_dir.iterdir()):
                if not model_dir.is_dir():
                    continue
                files: List[str] = []
                total_size = 0
                for f in sorted(model_dir.rglob("*")):
                    if f.is_file() and f.suffix.lower() in model_exts:
                        files.append(str(f.relative_to(model_dir)).replace("\\", "/"))
                        total_size += f.stat().st_size

                # Include folder even if it has non-STL files (e.g., images/docs), or show count
                all_files_count = sum(1 for f in model_dir.rglob("*") if f.is_file())
                if all_files_count == 0:
                    continue

                renders_dir = model_dir / "renders"
                renders = (
                    sorted(
                        f.name
                        for f in renders_dir.iterdir()
                        if f.is_file() and f.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}
                    )
                    if renders_dir.is_dir()
                    else []
                )

                entries.append(
                    {
                        "creator": creator_name,
                        "model_name": model_dir.name,
                        "renders": renders,
                        "folder_path": str(model_dir),
                        "stl_files": files,
                        "stl_count": len(files),
                        "total_files": all_files_count,
                        "total_size_mb": round(total_size / (1024 * 1024), 2),
                    }
                )
        return entries

    def ingest_unprinted_upload(
        self,
        creator: str,
        model_name: str,
        files_data: List[Tuple[str, bytes, Optional[str]]],
    ) -> Dict[str, Any]:
        """
        Organizes uploaded files, folders (via relative_path), or .zip archives into:
        <root>/unprinted_stls/<Creator>/<Model Name>/
        Always copies (never deletes user originals).
        """
        self.unprinted_dir.mkdir(parents=True, exist_ok=True)
        safe_creator = self._sanitize_folder_label(creator, "Unsorted")
        creator_dir = self.unprinted_dir / safe_creator
        creator_dir.mkdir(parents=True, exist_ok=True)

        explicit_model = (model_name or "").strip()
        added_count = 0

        for orig_name, content_bytes, rel_path in files_data:
            p = Path(orig_name)
            ext = p.suffix.lower()

            if ext == ".zip":
                target_model = self._sanitize_folder_label(explicit_model or p.stem, "Untitled_Model")
                model_dir = creator_dir / target_model
                added_count += self._safe_extract_zip(content_bytes, model_dir)
                continue

            # If dropped as a folder via webkitGetAsEntry, rel_path looks like "FolderName/sub/part.stl"
            if rel_path and "/" in rel_path.replace("\\", "/"):
                parts = [part for part in rel_path.replace("\\", "/").split("/") if part not in ("", ".", "..")]
                if len(parts) >= 2:
                    folder_root = self._sanitize_folder_label(explicit_model or parts[0], "Untitled_Model")
                    sub_parts = parts[1:]
                    target_path = creator_dir / folder_root / Path(*sub_parts)
                    target_path.parent.mkdir(parents=True, exist_ok=True)
                    target_path.write_bytes(content_bytes)
                    added_count += 1
                    continue

            # Loose file(s)
            target_model = self._sanitize_folder_label(explicit_model or p.stem, "Untitled_Model")
            model_dir = creator_dir / target_model
            model_dir.mkdir(parents=True, exist_ok=True)
            safe_file = self._sanitize_folder_label(p.name, "model.stl")
            (model_dir / safe_file).write_bytes(content_bytes)
            added_count += 1

        return {
            "creator": safe_creator,
            "added_count": added_count,
            "unprinted": self.list_unprinted_stls(),
        }

    def ingest_unprinted_folder_from_disk(self, creator: str, source_folder: Path) -> Dict[str, Any]:
        """
        Copies an entire folder from disk into <root>/unprinted_stls/<Creator>/<FolderName>/
        without streaming large files over HTTP.
        """
        self.unprinted_dir.mkdir(parents=True, exist_ok=True)
        safe_creator = self._sanitize_folder_label(creator, "Unsorted")
        safe_model = self._sanitize_folder_label(source_folder.name, "Untitled_Model")
        dest_dir = self.unprinted_dir / safe_creator / safe_model

        if dest_dir.exists():
            # Merge/copy into existing folder without clobbering
            for src_file in source_folder.rglob("*"):
                if src_file.is_file():
                    rel = src_file.relative_to(source_folder)
                    dst_file = dest_dir / rel
                    dst_file.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src_file, dst_file)
        else:
            shutil.copytree(source_folder, dest_dir)

        return {
            "creator": safe_creator,
            "model_name": safe_model,
            "unprinted": self.list_unprinted_stls(),
        }

    def promote_unprinted_to_printed(
        self,
        creator: str,
        model_name: str,
        target_slug: str,
        remove_from_unprinted: bool = True,
    ) -> Dict[str, Any]:
        """
        Moves/copies ALL associated files from unprinted_stls/<creator>/<model_name>/
        into products/<target_slug>/ routed cleanly by file type:
        - .gcode / .gcode.3mf -> gcode/
        - .jpg/.jpeg/.png/.webp/.gif -> photos/
        - .stl / .3mf / .obj and any supporting files -> stl/ (preserving relative paths)
        Optionally removes the unprinted folder once merged.
        """
        safe_creator = self._sanitize_folder_label(creator, "Unsorted")
        safe_model = self._sanitize_folder_label(model_name, "")
        src_dir = self.unprinted_dir / safe_creator / safe_model
        if not src_dir.exists():
            raise FileNotFoundError(f"Unprinted folder not found: {src_dir}")

        clean_slug = slugify_item_name(target_slug)
        prod_dir = self.products_dir / clean_slug
        dest_stl_dir = prod_dir / "stl"
        dest_gcode_dir = prod_dir / "gcode"
        dest_photos_dir = prod_dir / "photos"
        dest_stl_dir.mkdir(parents=True, exist_ok=True)
        dest_gcode_dir.mkdir(parents=True, exist_ok=True)
        dest_photos_dir.mkdir(parents=True, exist_ok=True)

        image_exts = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
        existing_photos = sorted(
            [f for f in dest_photos_dir.iterdir() if f.is_file() and f.suffix.lower() in image_exts]
        )
        next_photo_idx = len(existing_photos) + 1

        copied_files: List[str] = []
        for f in sorted(src_dir.rglob("*")):
            if not f.is_file():
                continue
            name_lower = f.name.lower()
            ext = f.suffix.lower()
            rel = f.relative_to(src_dir)

            if name_lower.endswith(".gcode") or name_lower.endswith(".gcode.3mf"):
                dst = dest_gcode_dir / f.name
                if dst.exists():
                    dst = dest_gcode_dir / f"{f.stem}_{len(copied_files) + 1}{ext}"
                shutil.copy2(f, dst)
                copied_files.append(f"gcode/{dst.name}")
            elif ext in image_exts:
                role_idx = next_photo_idx - 1
                role_name = (
                    PHOTO_ROLE_SUFFIXES[role_idx]
                    if role_idx < len(PHOTO_ROLE_SUFFIXES)
                    else "detail"
                )
                clean_photo_name = f"{next_photo_idx:02d}_{role_name}{ext if ext != '.jpeg' else '.jpg'}"
                dst = dest_photos_dir / clean_photo_name
                shutil.copy2(f, dst)
                next_photo_idx += 1
                copied_files.append(f"photos/{dst.name}")
            else:
                dst = dest_stl_dir / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(f, dst)
                copied_files.append(f"stl/{str(rel).replace(chr(92), '/')}")

        if remove_from_unprinted:
            shutil.rmtree(src_dir, ignore_errors=True)
            creator_dir = self.unprinted_dir / safe_creator
            if creator_dir.exists() and not any(creator_dir.iterdir()):
                creator_dir.rmdir()

        # Refresh catalog state
        state = self.get_catalog_state()
        for item in state["catalog"]:
            if slugify_item_name(item.get("name", "")) == clean_slug or item.get("slug") == clean_slug:
                self.scaffold_product_directory(item)
        self.save_catalog_state(state)

        return {
            "copied_files": copied_files,
            "catalog": state["catalog"],
            "unprinted": self.list_unprinted_stls(),
        }

    def delete_unprinted_model(self, creator: str, model_name: str) -> List[Dict[str, Any]]:
        safe_creator = self._sanitize_folder_label(creator, "Unsorted")
        safe_model = self._sanitize_folder_label(model_name, "")
        target_dir = self.unprinted_dir / safe_creator / safe_model
        if target_dir.exists() and target_dir.is_dir():
            shutil.rmtree(target_dir, ignore_errors=True)
        creator_dir = self.unprinted_dir / safe_creator
        if creator_dir.exists() and not any(creator_dir.iterdir()):
            creator_dir.rmdir()
        return self.list_unprinted_stls()


    # ==================== RENDER STUDIO (MODEL READ & RENDER SAVE) ====================

    RENDERABLE_MODEL_EXTS = {".stl", ".3mf", ".obj"}
    RENDER_IMAGE_EXTS = {".jpg", ".jpeg", ".png"}

    def _unprinted_model_dir(self, creator: str, model_name: str) -> Path:
        safe_model = self._sanitize_folder_label(model_name, "")
        if not safe_model:
            raise FileNotFoundError("Model name is required")
        return self.unprinted_dir / self._sanitize_folder_label(creator, "Unsorted") / safe_model

    def resolve_model_file(
        self,
        source: str,
        rel_path: str,
        slug: str = "",
        creator: str = "",
        model_name: str = "",
    ) -> Path:
        """
        Resolves a renderable model file inside either a catalog product's stl/ folder or a
        Not Printed library model folder. Refuses anything that escapes that folder.
        """
        if source == "product":
            base = self.products_dir / slugify_item_name(slug) / "stl"
        elif source == "unprinted":
            base = self._unprinted_model_dir(creator, model_name)
        else:
            raise FileNotFoundError(f"Unknown model source: {source}")

        base_resolved = base.resolve()
        target = (base / (rel_path or "")).resolve()
        if base_resolved not in target.parents:
            raise FileNotFoundError("Model path is outside its folder")
        if not target.is_file() or target.suffix.lower() not in self.RENDERABLE_MODEL_EXTS:
            raise FileNotFoundError("Model file not found")
        return target

    def resolve_unprinted_render(self, creator: str, model_name: str, filename: str) -> Path:
        """Path to an image in <root>/unprinted_stls/<Creator>/<Model>/renders/ (name-only, images only)."""
        renders_dir = self._unprinted_model_dir(creator, model_name) / "renders"
        target = renders_dir / Path(filename or "").name
        if target.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"} or not target.is_file():
            raise FileNotFoundError("Render image not found")
        return target

    def save_unprinted_renders(
        self,
        creator: str,
        model_name: str,
        files_data: List[Tuple[str, bytes]],
    ) -> Dict[str, Any]:
        """Saves rendered images into <root>/unprinted_stls/<Creator>/<Model>/renders/."""
        model_dir = self._unprinted_model_dir(creator, model_name)
        if not model_dir.is_dir():
            raise FileNotFoundError("Model folder not found")
        renders_dir = model_dir / "renders"
        renders_dir.mkdir(parents=True, exist_ok=True)

        saved: List[str] = []
        for orig_name, content in files_data:
            safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", Path(orig_name or "render.jpg").name)
            if Path(safe_name).suffix.lower() not in self.RENDER_IMAGE_EXTS:
                safe_name = f"{Path(safe_name).stem or 'render'}.jpg"
            (renders_dir / safe_name).write_bytes(content)
            saved.append(safe_name)
        return {"saved": saved, "folder": str(renders_dir)}

    def export_renders_to_folder(
        self,
        dest_root: Path,
        files_data: List[Tuple[str, bytes]],
    ) -> Dict[str, Any]:
        """Writes rendered images (relative paths like '<model>/<model>-hero.jpg') under dest_root."""
        dest_root = Path(dest_root)
        dest_root.mkdir(parents=True, exist_ok=True)
        written: List[str] = []
        for rel_path, content in files_data:
            parts = [p for p in re.split(r"[\/]+", rel_path or "") if p not in ("", ".", "..")]
            parts = [self._sanitize_folder_label(p, "render") for p in parts] or ["render.jpg"]
            if Path(parts[-1]).suffix.lower() not in self.RENDER_IMAGE_EXTS:
                parts[-1] = f"{Path(parts[-1]).stem}.jpg"
            target = dest_root.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
            written.append("/".join(parts))
        return {"folder": str(dest_root), "written": written}
