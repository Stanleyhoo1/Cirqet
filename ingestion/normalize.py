"""Shared normalization logic for component records across all sources.

These functions produce a stable key for "is this the same component?" so we
can catch near-duplicates across suppliers (e.g. "Texas Instruments" vs
"Texas Instruments Inc." vs "TEXAS INSTRUMENTS").
"""

_MFR_SUFFIXES = (
    " INCORPORATED", " CORPORATION", " COMPANY",
    " INC.", " INC",
    " CORP.", " CORP",
    " LLC", " LTD.", " LTD", " LIMITED",
    " GMBH", " AG",
    " CO., LTD.", " CO., LTD", " CO. LTD", " CO LTD", " CO.", " CO",
    " S.A.", " SA",
)


def normalize_mpn(mpn: str | None) -> str:
    """Strip whitespace, punctuation, and case from a manufacturer part number."""
    if not mpn:
        return ""
    return "".join(c for c in mpn.upper() if c.isalnum())


def normalize_manufacturer(mfr: str | None) -> str:
    """Uppercase, collapse whitespace, drop legal-form suffixes, drop punctuation."""
    if not mfr:
        return ""
    s = " ".join(mfr.upper().split())
    for suffix in _MFR_SUFFIXES:
        if s.endswith(suffix):
            s = s[: -len(suffix)].rstrip(" ,")
            break
    return "".join(c for c in s if c.isalnum() or c == " ").strip()
