import base64
import os
from pathlib import Path
from typing import Optional

STORAGE_PATH = Path(os.getenv("DIAGRAM_STORAGE_PATH", "/data/diagrams"))


def _safe_path(relative_path: str) -> Path:
    root = STORAGE_PATH.resolve()
    candidate = (STORAGE_PATH / relative_path).resolve()
    if not candidate.is_relative_to(root):
        raise ValueError("Invalid diagram path")
    return candidate


def load_diagram_data_url(relative_path: str) -> Optional[str]:
    try:
        file_path = _safe_path(relative_path)
    except ValueError:
        return None
    if not file_path.exists() or not file_path.is_file():
        return None

    with open(file_path, "rb") as f:
        encoded = base64.b64encode(f.read()).decode("utf-8")

    extension = file_path.suffix.lower().lstrip(".")
    mime_ext = "jpeg" if extension == "jpg" else (extension or "png")
    return f"data:image/{mime_ext};base64,{encoded}"
