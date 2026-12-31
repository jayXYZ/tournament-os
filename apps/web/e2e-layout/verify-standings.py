"""Read browser bytes and reconstruct the prize sheet from the separate print query."""

import csv
import io
import json
import sys
from decimal import Decimal
from pathlib import Path

fixture, download, scope = sys.argv[1:]
paper = json.loads(Path(fixture).read_text(encoding="utf-8"))["paper"]
header = "event,phase,round,scope,rank,player,match_wins,match_losses,match_draws,match_points,omw_pct,gw_pct,ogw_pct"
expected = io.StringIO(newline="")
expected.write(header + "\r\n")
writer = csv.writer(expected, quoting=csv.QUOTE_NONNUMERIC)
for rank, row in enumerate(paper["rows"], 1):
    assert row["rank"] == rank
    player = row["player"]
    name = player["name"]
    if name.lstrip(" \t\r\n\u200b").startswith(("=", "+", "-", "@")):
        name = "'" + name
    writer.writerow([
        paper["tournament"], paper["phase"].split(" · ")[0],
        int(paper["round"].split()[1]), scope, rank, f"{name} #{player['number']}",
        row["matchWins"], row["matchLosses"], row["matchDraws"], row["matchPoints"],
        *(Decimal(f"{row[key] * 100:.4f}") for key in
          ["opponentMatchWinPct", "gameWinPct", "opponentGameWinPct"]),
    ])

data = Path(download).read_bytes()
parsed = list(csv.reader(io.StringIO(data.decode("utf-8"), newline=""), strict=True))
assert parsed[0] == header.split(",")
assert len(parsed) == (32 if scope == "round" else 18)
assert all(len(record) == 13 for record in parsed)
assert data == expected.getvalue().encode("utf-8")
