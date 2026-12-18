"""Rebuild one standings table using only the saved game ledger and field."""
import json
import sys
from fractions import Fraction as F

ledger = json.load(sys.stdin)
games = {n: [] for n in ledger["order"]}
advancement = {}
floor = F(33, 100)


def points(result):
    _, wins, losses, draws = result
    if wins == losses == draws == 0:  # double loss
        return 0
    return 3 if wins > losses else int(wins == losses)


def percentage(rows, match):
    if match:
        num = sum(map(points, rows))
        den = 3 * len(rows)
    else:
        num = sum(3*w + d for _, w, _, d in rows)
        den = sum(3*(w+l+d) for _, w, l, d in rows)
    return max(floor, F(num, den or 1))


def opponents(rows, match):
    rates = [percentage([r for r in games[p] if r[0]], match)
             for p, *_ in rows if p]
    return sum(rates) / len(rates) if rates else floor


def stats(n):
    rows = games[n]
    pts = list(map(points, rows))
    return (sum(pts), opponents(rows, True), percentage(rows, False),
            opponents(rows, False), pts.count(3), pts.count(0), pts.count(1))


games[17].append((None, 0, 2, 0))  # late admission
for i, tables in enumerate(ledger["rounds"], 1):
    for table, a, b, x, y, draws in tables:
        games[a].append((b, x, y, draws))
        if b:
            games[b].append((a, y, x, draws))
        if i > 5:
            advancement[a] = i + int(x > y)
            advancement[b] = i + int(y > x)
    # Stable sort leaves exact ties in the original seeded order.
    order = sorted(ledger["order"], key=lambda n: stats(n)[:4], reverse=True)
    if i == 5:
        swiss = order
    if i > 5:
        order = sorted((n for n in order if n in advancement),
                       key=advancement.get, reverse=True)
        order += [n for n in swiss if n not in advancement]

rows = []
for n in order:
    if n == ledger.get("dq"):
        continue
    pts, omw, gw, ogw, wins, losses, draws = stats(n)
    rows.append([n, len(rows)+1, wins, losses, draws, pts,
                 float(omw), float(gw), float(ogw)])
json.dump(rows, sys.stdout)
