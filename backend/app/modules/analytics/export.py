"""Relevé de notes en CSV (Excel français : `;`, virgule décimale, BOM UTF-8) ou XLSX."""

import csv
import io
import re
import unicodedata
from datetime import date

# Une cellule qui commence par l'un de ces caractères serait interprétée comme une formule par un
# tableur (injection CSV) : les noms et e-mails viennent des utilisateurs.
FORMULA_START = ("=", "+", "-", "@", "\t", "\r")


def _safe(value) -> str:
    if value is None:
        return ""
    if isinstance(value, float):
        return f"{value:g}".replace(".", ",")
    if isinstance(value, int):
        return str(value)
    text = str(value)
    return "'" + text if text.startswith(FORMULA_START) else text


def to_csv(header: list[str], rows: list[list]) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";", lineterminator="\r\n")
    w.writerow([_safe(h) for h in header])
    for r in rows:
        w.writerow([_safe(v) for v in r])
    return ("﻿" + buf.getvalue()).encode("utf-8")


def to_xlsx(title: str, header: list[str], rows: list[list]) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    wb = Workbook()
    ws = wb.active
    ws.title = "Relevé"
    ws.append(header)
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for r in rows:
        # Les textes sont écrits comme des chaînes : openpyxl ne les évalue pas, mais un texte commençant
        # par « = » deviendrait une formule à l'ouverture. On le neutralise comme en CSV.
        ws.append([v if isinstance(v, (int, float)) or v is None else _safe(v) for v in r])
    ws.freeze_panes = "A2"
    for col in ws.columns:
        width = max(len(str(c.value)) if c.value is not None else 0 for c in col)
        ws.column_dimensions[col[0].column_letter].width = min(max(width + 2, 8), 40)
    wb.properties.title = title
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def filename(title: str, ext: str) -> str:
    ascii_title = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^A-Za-z0-9]+", "-", ascii_title).strip("-").lower()[:60] or "examen"
    return f"releve-{slug}-{date.today().isoformat()}.{ext}"
