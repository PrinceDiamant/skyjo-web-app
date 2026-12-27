# AI-Agent Briefing: Bot-Algorithmus, Curriculum & Empirische Entscheidungen

Lies dieses Dokument **zwingend**, bevor du irgendetwas an `public/js/bot.js` oder `public/js/skill-curriculum.js` veränderst.

---

## 1. Zwingende Architektur-Invariante (Saubere Trennung!)

Der Nutzer besteht ausdrücklich darauf, dass:
1. **`PROFI_V4_FULL`** in `public/js/bot.js` ein **reiner, deterministischer, menschlich nachvollziehbarer Algorithmus** bleibt — **ohne** eingemischte Zufalls-/Verschlechterungslogik.
2. Alle stufenlosen Skill-Anpassungen (`600 – 1500 Elo`) strikt und deklarativ in `public/js/skill-curriculum.js` (`buildCurriculumBotConfig`) leben.
3. `getBotConfig('elo:1500')` und `getBotConfig('hard')` **100 % bit-identisch** zu `PROFI_V4_FULL` sein müssen (alle 4 Curriculum-Hooks `spreadSetup`, `simpleEndgameScale`, `expectimaxBlend`, `denialScale` stehen dort auf `1.0`, `noise === 0`).
4. **`GODMODE_CONFIG` (`expert`, `1570 Elo`)** als eigener 3-Ply-Endboss-Stepup erhalten bleibt.

---

## 2. Was NICHT (erneut) versucht werden sollte — bereits empirisch widerlegt

Spare dir und dem Nutzer unnötige Experimente zu diesen bereits über Hunderttausende gespiegelte Spiele geprüften Punkten:

| Verworfenes Feature | Empirischer Befund | Konsequenz |
|---|---|---|
| **Card Counting (öffentliches Kartenzählen)** | 5.400+ direkte gespiegelte Godmode-Spiele: `2P 49,82 % (z = −0.20)`, `4P 25,96 % (z = +1.08)`. Im 150er-Deck mit ~80–110 ungesehenen Karten zu schwach. | **Nicht wieder einbauen.** |
| **4-Ply oder 5-Ply Self-Expectimax** | 3-Ply (`γ = 0.15`) schlägt 2-Ply klar (`+3,6 %` 2P / `+4,3 %` 4P, `z = +3.72`), aber 4-Ply/5-Ply werden langsamer (3×–30×) und schwächer, weil sie eigene Züge ohne Gegnerzüge überplanen. | **3-Ply (`γ = 0.15`) beibehalten.** |
| **Einfaches Random Noise auf Profi für niedrigere Stufen** | Führt zu unnatürlichem Spielverhalten („Profi mit Aussetzern“). | **Stattdessen 5-Stufen-Taktik-Curriculum nutzen!** Noise fällt bei `skill = 0.38` (`~1085 Elo`) exakt auf **`0.0`**. |
| **`casualEndgameRestraint` harter Cut bei `s = 0.30`** | Erzeugte eine nicht-monotone Elo-Delle (`S0.30` verlor gegen `S0.20`). | **Stattdessen glatte `simpleEndgameScale`-Rampe ab `s = 0.12..0.78`** (ergab 10/10 streng monotone Schritte). |
| **Neuronales Netz / RL als produktiver Bot** | Nutzer will deterministischen, nachvollziehbaren Entscheidungskode (um menschliche Skyjo-Taktiken abzuleiten). | **Deterministische Heuristik + 1-Ply/3-Ply Expectimax beibehalten.** |

---

## 3. Wichtige Feinheiten im Bot-Code

- **No-Peeking / Fairness-Invariante:** Kein Bot (auch nicht Godmode!) darf jemals `cell.value` einer verdeckten Karte (`!cell.revealed`) oder die Deck-Reihenfolge lesen. Bots müssen auf `sanitizeStateForPlayer()` exakt dieselbe Entscheidung treffen wie auf dem rohen `GameState` (wird in Tests geprüft!).
- **Deterministischer `MUST_FLIP` Tie-Break:** Bei exakt gleichem Bewertungs-Score zwischen verdeckten Feldern (z. B. zwei komplett verdeckte Spalten) wird strikt **oberste Reihe zuerst (`row = 0..2`), dann ganz links (`col = 0..3`)** gewählt — das entspricht einfach dem kleinsten `cellIndex` (`0..11`).
- **Einheitliche Bot-Skala in der UI:**
  - `easy` = `650` (Anfänger — schlagbar für menschliche Einsteiger mit naiver `≤ 4`-Taktik!)
  - `medium` = `1000` (Freizeit — knapp unter der naiven `≤ 4`-Baseline bei `~1065 Elo`)
  - `tactician` = `1250` (Taktiker — 0 % Rauschen, hohe Paare + Endspiel B3)
  - `hard` / `profi` = `1500` (Profi v4 — volle 1-Ply-Stärke)
  - `expert` / `godmode` = `1570` (Godmode v3.1 — 3-Ply Endboss)
- **Pairwise-Elo (`updatePairwiseElo`):** Reines Sieg/Gleichstand/Niederlage-Modell (`1.0 / 0.5 / 0.0`) pro Gegner am Tisch, bewusst **ohne** Punkteabstands-Multiplikator (vom Nutzer explizit so bestätigt: „System reicht so wie es ist“).

---

## 4. Validierungs-Regel bei jeder Bot-Änderung

Ändere niemals Gewichte oder Heuristiken in `bot.js` ohne:
1. **Gespiegelte A/B-Turniere** (identische Decks, rotierte Sitzplätze) sowohl im **2P** als auch **4P (`1 vs. 3` UND `3 vs. 1` ESS-Test)**.
2. **Monotonie-Check** der Elo-Kurve (`600 → 1500`), falls Curriculum-Parameter angepasst werden.
3. **`npm test`** vollständig grün.
