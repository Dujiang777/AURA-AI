"""Run from the repository root using the backend virtual environment."""

import base64
import io
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.skills.catalog import FEATURED, MARKET
from app.skills.packages import files_for, imported


def build(name, packages):
    # Stable metadata keeps an unchanged directory byte-identical across builds.
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as output:
        for skill in packages:
            for path, data in files_for(skill).items():
                info = zipfile.ZipInfo(skill.name + "/" + path)
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                output.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
    content = buffer.getvalue()
    if imported({"zip": base64.b64encode(content).decode()}) != packages:
        raise ValueError(f"Catalog round trip failed for {name}")
    (ROOT / "docs" / name).write_bytes(content)
    print(name, len(packages), len(content))


if __name__ == "__main__":
    build("AURA-Skills.zip", list(MARKET.values()))
    build("AURA-Team-Skills.zip", FEATURED)
