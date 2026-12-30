# Motion Scout

A community tool for **Motion**, made during the Motion Mogathon: Motion's official leaderboard, each creator's numbers from X and YouTube, and a deck builder for any star cap.

> Community tool for Motion by @NotYur. Updates: [@MotionScout](https://x.com/MotionScout) on X. Not affiliated with Motion.

## What you get

- **Wrapped:** a player's first month on Motion (Nov 30 – Dec 30, 2026) by wallet address: packs, rarest pulls, lineups, prizes and best finish, one number at a time, then as a card or a video to post. No dollar amounts.
- **Build a deck:** the best 5 different creators for any star cap from 8 to 40, valued by Motion's official rank × your card boosts. Add the cards you own, with their rarity and stars, under *My cards*.
- **My lineup this week:** track the five you submitted, from Monday's lineup lock to Friday's results.
- **Leaderboard and Movers:** Motion's official creator ranks with a trend line for each creator, the biggest climbers and fallers since Monday's lock or over the last 24 hours (`?movers=day` opens that view), and social stats from X where available. Hover a chart (or tap it on a phone) to see the rank or the views at each point.
- **Creator pages:** click any creator for their rank history, 7-day rank range (steady or swingy compared with everyone else), X stats, and their posting rhythm: average posts a day and a week, Mon–Fri vs weekends, the busiest weekdays and their best day. Each page has its own link (`#c/<handle>`).
- **Insights:** *Week in Motion*, a recap of each tournament week (who held #1, the biggest climbs and falls, who held their place, the most views and posts on X, the biggest single day); *Who posts the most*, a sortable table of posts a day, average reach (views per post) and views a day on X next to each creator's rank now and their 7-day average rank; *Rank vs activity*, each creator's place by posts, views and interactions a day against their place on the board, with the gap in places (who ranks higher or lower than their X activity suggests); *Steady or swingy*, how much each creator's rank moves; *Does X move the rank?*, a chart of each creator's X activity against their rank change, with a plain-words verdict; and Starter Packs, including *Is a pack worth it?*: what the last 100, 250 or 500 packs' cards sell for today at 14-, 7- or 3-day median prices, and the chance of a bad, average or good pack, selling every card or trading the cheap ones in for new packs, and a day-by-day chart of pack value at each day's prices.
- **Onchain:** Motion's cards on the Fluent blockchain, day by day: a wallet check (what its cards are worth, what it spent and got back, pack luck, and every Marketplace buy and sale, all read from the chain), market cap over time and per creator, cards in existence by rarity, minted vs burned, supply vs holders and cards per holder, revenue (Starter Packs plus the 3% Marketplace fee), Marketplace volume, median sale price by rarity, active wallets, and how many cards any slice of the top wallets holds.
- **Content map:** every creator by format (streams, videos, podcasts & shows, threads & essays, takes, memes, news) and topic, with a rough mix in percent for creators who make more than one kind of content. Click a format or topic to highlight everyone who makes it, and see which formats and topics rank best. Tagged by hand (`js/content-map.js`), so read it as a rough guide. The mix also shows on each creator's page and as a chip on the leaderboard.
- **What's next:** the roadmap.

Stars are ≈ estimated from rank (Fantasy Top's published tier split) until real stars from the game are added.

## How the data works

The order comes from Motion's public leaderboard. A Google Apps Script saves every snapshot of it (about every 4 hours) for rank history, and collects creator stats daily into a Google Sheet. Stats are context for your picks and don't change the order.

## License

All rights reserved. The code is public so you can read it and see how Motion Scout works, not to copy or reuse it: see [LICENSE](LICENSE). For permission, message [@MotionScout](https://x.com/MotionScout) on X.

## Disclaimer

An unofficial planning tool. It isn't Motion's score, and it isn't financial advice.
