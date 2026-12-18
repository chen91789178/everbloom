# GRAVITY GARDEN — Change Gravity. Create Life.

重力花园：出卡 → 改变重力 → 种子移动 → 花朵绽放 → 获得分数。

A complete, original card strategy game. No armies, no attacking — you and an AI
opponent each tend a floating 4×4 miniature garden. Play a card to plant seeds
or flip gravity up / down / left / right; every unfixed seed in both gardens
slides. Two same-colour seeds touching fuse into a flower and score. Chain
three fusions in one gravity change to trigger **WORLD RESONANCE**.

- 6 real cards: Sun Seed (1), Moonlight Seed (1), Star Seed (2),
  Gravity Shift (2, with trajectory preview), Root Anchor (1), Pollen Pull (2)
- 8 rounds, 3 energy per round, first to 12 points wins; tie goes to overtime
- AI opponent with easy / normal / hard difficulty (default normal)
- Main menu, how-to-play, settings, first-game tutorial, synthesized sound
- Fully offline, no network requests, desktop browser first

## Run locally

```bash
node serve.ts
# open http://localhost:8080
```

Logic tests:

```bash
node tests/logic.test.mjs
```

## About

Built for the make.fun "Make the best card game" bounty
(`best-card-game-20261218-0000`). Screenshots live in `screenshots/`
on the bounty entry; this repository carries the source.

MIT licensed — see `LICENSE`.
