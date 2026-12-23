"""Generate Android launcher/logo PNGs from the existing PWA icon artwork.

Usage (from the repo root):
    python scripts/gen-android-icons.py

The generated files are committed under android/app/src/main/res so Gradle
builds do not depend on Python or Pillow. Re-run this only when the brand icon
changes.
"""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "public" / "icons"
RES = ROOT / "android" / "app" / "src" / "main" / "res"


def resize_icon(source_name: str, destination: Path, size: int) -> None:
    image = Image.open(SOURCE / source_name).convert("RGBA")
    destination.parent.mkdir(parents=True, exist_ok=True)
    image.resize((size, size), Image.Resampling.LANCZOS).save(destination, optimize=True)
    print(f"wrote {destination.relative_to(ROOT)} ({size}px)")


def main() -> None:
    # minSdk is 26, so adaptive XML icons cover every supported launcher; no
    # legacy density-specific launcher PNGs are needed. The foreground uses the
    # full-bleed maskable artwork on a 108dp canvas.
    resize_icon(
        "icon-maskable-512.png",
        RES / "mipmap-xxxhdpi" / "ic_launcher_foreground.png",
        432,
    )
    # Large lockup logo for the native access-verification header (72dp @ 4x).
    resize_icon("icon-512.png", RES / "drawable-xxxhdpi" / "logo_mark.png", 288)


if __name__ == "__main__":
    main()
