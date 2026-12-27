# Bot-KI, Empirische Benchmarks & Elo-Curriculum

Die Skyjo-Bot-KI entstand nicht durch Bauchgefühl oder neuronale Netze, sondern durch **über 450.000 gespiegelte Turnier-Simulationen** (identische Decks, rotierte Sitzplätze, 2P und 4P, evolutionäre Stabilitätstests `1 vs. 3` und `3 vs. 1`). Alle Bots nutzen **ausschließlich öffentlich sichtbare Informationen** (kein Spicken in verdeckte Karten oder die Deck-Reihenfolge).

---

## 1. Profi v4 (`1500 Elo` — Deterministischer, lernbarer 1-Ply Expectimax)

Definierter Reinkern: `PROFI_V4_FULL` in `public/js/bot.js`. Ziel von Profi v4 ist es, so stark wie möglich zu spielen und gleichzeitig **für Menschen nachvollziehbar & lernbar** zu bleiben. Profi v4 erreicht **92,1 % exakte Übereinstimmung** mit 3-Ply Godmode über 213.620 analysierte Spielentscheidungen und schließt über 70 % der Lücke zwischen altem Profi (`D6+S4`) und Godmode.

### Die 7 Kernregeln von Profi v4
1. **Verdeckte-Karten-Optionswert (`3.8`):** Verdeckte Felder werden mit `3.8` statt dem rohen Deck-Mittel (`760 / 150 = 5.067`) bewertet, um ihren Tausch-Optionswert zu bewahren (erst im erzwungenen letzten Zug greift `5.067`).
2. **Exakter 1-Ply Expectimax bei `CHOOSE_DRAW`:** Statt einer starren Ablage-Schwelle wird der exakte Erwartungswert des Nachziehstapels über alle 15 möglichen Kartenwerte (`-2..12`) gegen die Ablagekarte abgewogen.
3. **`D6 v4` Frühspiel-Tempo & Hochkarten-Rabatt:** Hohe offene Karten (`> 4`) werden früh komprimiert (`earlyHighCardDiscount = 0.85`, `span = 6`), und das Aufdecken verdeckter Karten erhält einen Frühspiel-Bonus (`earlyFlipBonus = 3.2`, `span = 7`). Verhindert z. B., früh eine `8` auf eine offene `10` zu legen statt aufzudecken.
4. **`S4` Hohe-Paare-Synergie + Opfer-Slot (`pairThirdSlotRate = 0.12`):** Baut hohe Paare (`≥ 5`) auf offenen Feldern gezielt auf (`+0.65 · v · τ`), schützt bestehende hohe Paare (`−0.50 · v · τ`) und bewertet die 3. Karte einer Paar-Spalte (`[v, v, x]`) rabattiert, weil eine passende Karte die ganze Spalte abräumt.
5. **Destillierte Regel `B3` (Endspiel-Verdopplung):** Bei der letzten verdeckten Karte wird pro Gegner eine erwartete Schlusszug-Verbesserung (`−3.5` Punkte) eingerechnet, exakt mit dem Post-Move-Punktestand `finalS` gerechnet und eine glatte Verdopplungs-Risikokurve samt Match-Strategie (Bust-Schutz, Comeback-Stall, Safe-Closer) angewandt.
6. **Destillierte Regel `A2` (Letzter Puffer, `bufferPenaltyWeight = 0.25`, `span = 6`):** Vermeidet es, im Frühspiel die letzte hohe offene „Puffer“-Karte unnötig wegzutauschen, damit spätere schlechte Züge noch einen sicheren Ablageplatz haben.
7. **`Taktik F` & Deterministisches `MUST_FLIP`:** Verzerrungsfreier Tie-Break zwischen verdeckten Feldern (inkl. Spalten-Disziplin), priorisiert spaltenstarke Felder bei `MUST_FLIP` und löst visuell identische Gleichstände deterministisch **oberste Reihe zuerst, dann ganz links**.

---

## 2. Godmode v3.1 (`1570 Elo` — Deterministischer 3-Ply Endboss)

Baut direkt auf `PROFI_V4_FULL` auf (`GODMODE_CONFIG` in `public/js/bot.js`) und ergänzt drei deterministische Upgrades (`~0.55 ms/Zug` in JS, **kein** Monte-Carlo-Rauschen):
1. **3-Ply Self-Expectimax (`twoPlyWeight = 0.80`, `threePlyGamma = 0.15`):** Simuliert mittels flacher In-Place-Board-Mutation zwei volle zukünftige Züge voraus (inkl. exakter 15-Wege-Mittelung für aufgedeckte Karten).
2. **Exakter analytischer Verdopplungs-Solver (`useExactEndgame = true`):** Berechnet im 1-verdeckte-Karten-Endspiel die exakte Verdopplungswahrscheinlichkeit $P(\text{doubled} \mid S_{\text{final}})$ gegen alle Gegner inkl. der exakten Karte, die dem direkten Nachfolger auf die Ablage gereicht wird.
3. **Exaktes 1-Schritt-Denial (`exactDenialWeight = 0.85 / (N − 1)`):** Rechnet den exakten Expectimax-Vorteil des nächsten Spielers für alle 15 möglichen abgeworfenen Karten ein.

### Empirisch verworfene Ansätze (wichtige Erkenntnisse)
- **Kein 4-Ply / 5-Ply:** Benchmarks von 1-Ply bis 5-Ply zeigten, dass **3-Ply (`γ = 0.15`) das globale Optimum** ist (`+3,6 %` 2P / `+4,3 %` 4P über 2-Ply, `z = +3.72`). 4-Ply und 5-Ply planen zu viele eigene Züge ohne Gegner-Interaktion voraus — 3× bis 30× langsamer und im Ergebnis sogar schwächer.
- **Kein Card Counting:** Faires öffentliches Kartenzählen wurde über **5.400+ direkte gespiegelte Spiele** im Godmode A/B-getestet (`2P: 49,82 %, z = −0.20`; `4P: 25,96 %, z = +1.08`). Bei 80–110 ungesehenen Karten im 150er-Deck liefert es keinen statistisch haltbaren Vorteil gegenüber statischem exaktem Expectimax und wurde bewusst entfernt.

---

## 3. Empirische Benchmark-Historie (gespiegelte Decks)

| Entwicklungsschritt | 2P Siegquote *(Basis 50 %)* | 4P Siegquote *(Basis 25 %)* | Signifikanz / Hinweis |
|---|---:|---:|---|
| 1-Ply Expectimax + Taktik F vs. Statik-Profi | **55,48 %** | **29,81 %** | `z = +6.0 / +6.3` |
| + `D6` Frühspiel-Tempo & Hochkarten-Rabatt | **55,38 %** | **29,98 %** | `z = +5.27 / +5.14` |
| + `S4` Hohe Paare aufbauen & schützen (`1v3`) | **54,60 %** | **29,15 %** | `z = +4.51 / +4.29` |
| Godmode v3 (3-Ply) vs. Godmode v2 (2-Ply) | **53,58 %** | **29,25 %** | komb. `z = +3.72` |
| **Profi v4 (destilliert)** vs. Profi v3.1 (`D6+S4`) | **66,8 %** | **33,6 %** *(1v3)* / **83,1 %** *(3v1)* | Schließt >70 % Abstand zu Godmode |
| **Godmode v3.1 (3-Ply)** vs. **Profi v4 (1-Ply)** | **58,0 %** *(−8,6 Pkt.)* | **~29 %** | `1570` vs. `1500` Elo |

---

## 4. Stufenloses 5-Stufen-Taktik-Curriculum & Pairwise-Elo

Statt den Profi-Bot durch simples Zufallsrauschen kaputtzumachen, baut `public/js/skill-curriculum.js` jede Stärke von **`600` bis `1500` Elo** durch schrittweises Freischalten und stufenloses Einblenden echter Skyjo-Taktiken auf — kalibriert über ein 4-Core Bradley-Terry-Turnier (**10/10 streng monotone Stufen**):

| Elo | Rang / Einheitliches Preset | Aktive Taktiken | Anfänger-Rauschen |
|---:|---|---|:---:|
| **600–650** | 🌱 **Anfänger** (`easy` / `650`) | Zufällige Startkarten, grobe Tausch-Schwelle, übersieht oft Drillinge | Leichtes Rauschen (schlägt sich fair gegen Einsteiger) |
| **1000** | 🎲 **Freizeit** (`medium` / `1000`) | Verteilter Start, erkennt Drillinge & Minus-Falle, sanfte Endspiel-Vorsicht | Minimal |
| **~1065** | *(Referenz: Naive `≤ 4`-Mensch-Taktik)* | Alles `≤ 4` nehmen, gegen höchste tauschen, sonst aufdecken | — |
| **1250** | 🎯 **Taktiker** (`tactician` / `1250`) | **0 % Rauschen** (ab `~1085 Elo` strikt `0.0`), hohe Paare `S4`, Taktik F, Endspiel `B3`, Beginn Expectimax & Denial | **`0.0`** |
| **1500** | 🧠 **Profi** (`hard` / `1500`) | 100 % bit-identisch zu `PROFI_V4_FULL` | **`0.0`** |
| **1570** | 👑 **Godmode** (`expert`) | Eigener 3-Ply-Endboss-Algorithmus | **`0.0`** |

### Pairwise-Elo für 2–8 Spieler (`updatePairwiseElo`)
- Startwert: **800 Elo** (K-Faktor: `44` in den ersten 5 Partien, `30` bis Partie 15, danach `22`).
- Eine Partie mit $N$ Spielern wird als $(N - 1)$ parallele 1v1-Vergleiche gegen jeden einzelnen Bot am Tisch gewertet (`Sieg = 1.0`, `Gleichstand = 0.5`, `Niederlage = 0.0`), gemittelt über alle Gegner.
- Funktioniert für **alle** Singleplayer-Partien (Adaptiv wie Manuell) — auch bei gemischten Bot-Stärken am Tisch.
