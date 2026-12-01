# motion-log

History of Motion's public creator analytics, saved every 2 hours by `.github/workflows/motion-snapshot.yml` (on `main`).
Motion's API only shows the latest numbers, so this branch keeps them for analysis.

- `scores/YYYY-MM.csv` — global creator leaderboard (7-day Motion Score, stars, coverage), one block per update
- `metrics/YYYY-MM-DD.json` — each creator's 3-day X / YouTube / Instagram / TikTok sums and change vs the previous 3 days
- `tournaments/<id>.jsonl` — tournament creator leaderboards and entrant counts while a tournament runs

Source: https://motion.game/api (public, no key).
