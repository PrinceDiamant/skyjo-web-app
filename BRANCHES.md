# Branches zum Aussuchen

Jeder Branch geht direkt von `main` (Stand 28.12., `7db308e`) aus, enthält genau einen Commit und läuft allein.
Du kannst jeden einzeln mergen oder weglassen. Alle 13 lassen sich ohne Konflikt mergen, getestet in der Reihenfolge der Tabelle.
[`alles-zusammen`](https://github.com/PrinceDiamant/skyjo-web-app/tree/alles-zusammen) enthält alle auf einmal.

Ein Klick auf einen Branch-Namen zeigt genau, was er im Code ändert.

## So probierst du es aus

```
git clone -b alles-zusammen https://github.com/PrinceDiamant/skyjo-web-app
cd skyjo-web-app
npm install
npm start
```

Dann im Browser die Adresse öffnen, die in der Konsole steht. Für einen einzelnen Branch `alles-zusammen` durch seinen Namen ersetzen.

So übernimmst du einen in dein Repo:

```
git fetch https://github.com/PrinceDiamant/skyjo-web-app design/light-mode
git merge FETCH_HEAD
```

## Bilder

Alle zeigen `alles-zusammen`.

| Helles Design, Gegner-Fortschritt | Einstellungen | Letzte Runde |
|---|---|---|
| ![](uebersicht/hell.jpg) | ![](uebersicht/einstellungen.jpg) | ![](uebersicht/letzte-runde.jpg) |

| Bot-Stufen | Gegner groß | Rundenende |
|---|---|---|
| ![](uebersicht/bot-stufen.jpg) | ![](uebersicht/gegner-zoom.jpg) | ![](uebersicht/rundenende.jpg) |

Desktop:

![](uebersicht/desktop.jpg)

Handy im Querformat:

![](uebersicht/querformat.jpg)

## Fehler behoben

| Branch | Was sich ändert |
|---|---|
| [`fix/desktop-tisch`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...fix/desktop-tisch) | Gegner mittig, eigene Karten verdecken nichts mehr, beim Umdrehen nie Spiegelschrift |
| [`fix/spielernamen`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...fix/spielernamen) | „Du“ steht nur noch beim eigenen Platz, Unbenannte heißen „Spieler 1“, „Spieler 2“ usw. |
| [`feature/raum-bleibt-nach-spiel`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...feature/raum-bleibt-nach-spiel) | Nach der Partie bleiben alle im Raum: Revanche oder zurück zur Lobby. Behebt auch einen Hänger beim Start mit getrenntem Spieler |
| [`fix/handy-groessen`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...fix/handy-groessen) | Querformat ist spielbar, nichts liegt seitlich unter der Notch, Tischknöpfe reagieren auf größerer Fläche |

## Neu

| Branch | Was sich ändert |
|---|---|
| [`feature/bot-stufen-auswahl`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...feature/bot-stufen-auswahl) | Bot-Stärke über eigene Knöpfe statt Systemmenü, auch pro Bot |
| [`feature/felder-ansehen`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...feature/felder-ansehen) | Nach Runde oder Partie die Felder aller Spieler ansehen |
| [`feature/sieg-und-niederlage-sounds`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...feature/sieg-und-niederlage-sounds) | Eigene Klänge für Sieg und Niederlage |
| [`feature/gegner-fortschritt`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...feature/gegner-fortschritt) | „noch 5“ und ein Balken je Gegner, letzte Karte umrandet, Schätzung in der Großansicht |
| [`feature/bot-stratege`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...feature/bot-stratege) | Neue Stufe Stratege (1375) zwischen Taktiker und Profi. `bot.js` bleibt unverändert |
| [`feature/spielgefuehl`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...feature/spielgefuehl) | Gute Tauschzüge in Folge klingen höher, Punkte zählen hoch, nächstes Siegziel im Singleplayer |
| [`feature/einstellungen`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...feature/einstellungen) | Ein Einstellungsmenü statt Ton- und Designknopf: Aussehen, Tischfarbe, Lautstärke, Vibration, Bot-Tempo |

## Aussehen

| Branch | Was sich ändert |
|---|---|
| [`design/light-mode`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...design/light-mode) | Helles Design deutlich weniger grell |
| [`design/hintergrund`](https://github.com/PrinceDiamant/skyjo-web-app/compare/main...design/hintergrund) | Hintergrund aus den Flächen der Kartenrückseite, in der letzten Runde andere Farbe |

## Beim Mergen

- Alle Branches setzen `CACHE_NAME` in `public/sw.js` auf `v24`. Wer Branches nach und nach veröffentlicht, muss die Nummer jedes Mal weiter erhöhen, sonst sehen Handys die alte Version.
- `fix/handy-groessen` wirkt im Hochformat erst zusammen mit `fix/desktop-tisch` richtig: Der zweite berechnet die Kartengröße aus dem freien Platz.
- Auf sehr kleinen Handys gehört zu `feature/gegner-fortschritt` auch `fix/handy-groessen`, sonst werden die eigenen Karten klein.
- Branches mit neuen Tests stellen `npm test` auf `node --test` um. Das führt alles in `test/` aus.

## Geprüft

`npm test` auf jedem Branch und auf `alles-zusammen`. Im Browser auf jedem Branch eine ganze Runde gegen Bots und `alles-zusammen` auf 12 simulierten Geräten, beides noch auf dem vorigen `main` (`418adf1`).
Nicht geprüft: echte Handys sowie Klang und Vibration von Hand.
