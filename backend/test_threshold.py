"""
Test script to empirically measure cosine distances produced by the hash-based
embedding function, and determine a practical similarity threshold for cache hits.

Run from the backend directory:
    python test_threshold.py
"""

import sys
import os

# Ensure app package is importable
sys.path.insert(0, os.path.dirname(__file__))

from app.services.vectors import text_to_embedding


def cosine_distance(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = sum(x * x for x in a) ** 0.5
    norm_b = sum(x * x for x in b) ** 0.5
    if norm_a == 0 or norm_b == 0:
        return 1.0
    return 1.0 - dot / (norm_a * norm_b)


# Pairs of (search query, cached content string).
# "MATCH" pairs are expected to hit the cache.
# "NO-MATCH" pairs should NOT hit the cache.
TEST_PAIRS = [
    # --- SHOULD MATCH ---
    ("ATmega328P DIP-28", "ATmega328P-PU DIP-28 microcontroller", True),
    ("ATmega328P DIP-28", "ATmega328P microcontroller 5V", True),
    ("16MHz crystal HC-49S", "16MHz crystal oscillator HC-49", True),
    ("16MHz crystal HC-49S", "16.000MHz crystal HC49S", True),
    ("22pF 0402 ceramic capacitor", "22pF 0402 C0G 50V capacitor", True),
    ("10kohm 0402 resistor 1%", "10k ohm 0402 resistor 1% thick film", True),
    ("330ohm 0402 resistor", "330 ohm 0402 5% resistor", True),
    ("100nF 0402 X7R capacitor", "100nF 0402 X7R 16V MLCC", True),
    ("5mm red LED", "5mm red LED through-hole 20mA", True),
    ("USB-B connector", "USB Type B female connector PCB mount", True),

    # --- SHOULD NOT MATCH ---
    ("ATmega328P DIP-28", "PIC16F877A DIP-40", False),
    ("16MHz crystal HC-49S", "8MHz crystal HC-49S", False),
    ("22pF 0402 ceramic capacitor", "100nF 0402 X7R capacitor", False),
    ("10kohm 0402 resistor 1%", "4.7kohm 0402 resistor", False),
    ("5mm red LED", "3mm green LED", False),
    ("USB-B connector", "USB-C connector", False),
    ("100nF 0402 X7R capacitor", "0.1uF ceramic capacitor", False),
]


print("=" * 100)
print(f"{'Query':<40} {'Cached Content':<40} {'Dist':>6} {'Expect':>8}")
print("=" * 100)

match_dists = []
no_match_dists = []

for query, cached, should_match in TEST_PAIRS:
    emb_q = text_to_embedding(query)
    emb_c = text_to_embedding(cached)
    dist = cosine_distance(emb_q, emb_c)

    tag = "MATCH" if should_match else "NO"
    marker = "  ✓" if should_match else "  ✗"
    print(f"{query:<40} {cached:<40} {dist:>6.4f} {tag:>8}{marker}")

    if should_match:
        match_dists.append(dist)
    else:
        no_match_dists.append(dist)

print("=" * 100)

print(f"\nExpected MATCHES:    min={min(match_dists):.4f}  max={max(match_dists):.4f}  avg={sum(match_dists)/len(match_dists):.4f}")
print(f"Expected NO-MATCH:  min={min(no_match_dists):.4f}  max={max(no_match_dists):.4f}  avg={sum(no_match_dists)/len(no_match_dists):.4f}")

# Ideal threshold: above max(match) but below min(no_match)
gap = min(no_match_dists) - max(match_dists)
midpoint = (max(match_dists) + min(no_match_dists)) / 2

print(f"\nSeparation gap:     {gap:+.4f}  {'(clean separation ✓)' if gap > 0 else '(OVERLAP — some misclassification inevitable)'}")
print(f"Suggested threshold: {midpoint:.4f}")
print(f"Current threshold:   0.8500")

# Test at multiple thresholds
for t in [0.50, 0.65, 0.75, 0.80, 0.85, 0.90, 0.95]:
    tp = sum(1 for d in match_dists if d <= t)
    fp = sum(1 for d in no_match_dists if d <= t)
    fn = sum(1 for d in match_dists if d > t)
    tn = sum(1 for d in no_match_dists if d > t)
    precision = tp / (tp + fp) if (tp + fp) > 0 else 0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0
    print(f"  threshold={t:.2f}  hits={tp}/{len(match_dists)}  false_positives={fp}/{len(no_match_dists)}  precision={precision:.0%}  recall={recall:.0%}")
