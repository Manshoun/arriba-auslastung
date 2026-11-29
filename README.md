# Arriba Auslastung

Wann ist im Arriba Erlebnisbad am wenigsten los? Dieses Projekt speichert alle fünf
Minuten die öffentlich angezeigte Besucherzahl von Erlebnisbad und Sauna und baut
daraus über die Wochen eine Statistik nach Wochentag und Uhrzeit.

Läuft komplett auf Cloudflare: ein Worker mit Cron-Trigger, eine D1-Datenbank und ein
kleines Dashboard ohne Framework und ohne Abhängigkeiten im Frontend. Der Free Plan
reicht aus.

![Dashboard mit Beispieldaten](docs/dashboard.jpg)

<sub>Screenshot mit lokal erzeugten Beispieldaten.</sub>

## Funktionsweise

Die Seite [arriba-erlebnisbad.de/besucherauslastung](https://arriba-erlebnisbad.de/besucherauslastung/)
bindet ein Zähler-Widget von Ticos ein. Das Widget fragt einen JSON-Endpoint ab:

```
GET https://counter.ticos-systems.cloud/api/gates/counter?organizationUnitIds=10001,10002

[{"organizationUnitId":10001,"personCount":265,"maxPersonCount":1200},
 {"organizationUnitId":10002,"personCount":22,"maxPersonCount":135}]
```

Genau diesen Endpoint ruft der Worker auf, es wird kein HTML geparst.

1. **Erfassung:** Der Cron-Trigger (`*/5 * * * *`) speichert pro Bereich einen Messpunkt
   in der Tabelle `samples`.
2. **Aggregation:** Bei jedem Messpunkt wird die laufende Stunde in `hourly` aus den
   Rohdaten neu berechnet (Ortszeit Europe/Berlin). Wiederholte Läufe sind dadurch
   unkritisch, und die Tabelle lässt sich jederzeit aus `samples` neu aufbauen.
3. **Auswertung:** Stunden, in denen der Zähler durchgehend 0 zeigt, gelten als
   geschlossen und gehen nicht in die Durchschnitte ein. Jeder Messtag zählt gleich
   stark, unabhängig von der Zahl der Messpunkte.

Das Dashboard zeigt:

- den aktuellen Stand mit dem üblichen Wert zur gleichen Uhrzeit,
- den ruhigsten 2-Stunden-Zeitraum je Wochentag,
- eine Heatmap Wochentag × Uhrzeit (auch als Tabelle),
- den heutigen Verlauf im Vergleich zum typischen Verlauf dieses Wochentags.

## Projektstruktur

```
src/index.ts             Worker: Cron-Erfassung und JSON-API
src/time.ts              Umrechnung in Ortszeit Europe/Berlin
migrations/0001_init.sql Tabellen samples und hourly
public/                  Dashboard (HTML, CSS, JavaScript)
scripts/seed-local.mjs   Beispieldaten für die lokale Entwicklung
wrangler.jsonc           Worker-Konfiguration
```

## Einrichtung

Voraussetzungen: Node.js 20 oder neuer und ein Cloudflare-Account.

```sh
git clone https://github.com/Manshoun/arriba-auslastung.git
cd arriba-auslastung
npm install
npx wrangler login
npx wrangler deploy
npm run db:migrate:remote
```

`wrangler deploy` legt die D1-Datenbank beim ersten Mal automatisch an. Danach läuft
die Erfassung selbstständig, das Dashboard ist unter der `workers.dev`-Adresse
erreichbar, die Wrangler ausgibt. Logs gibt es im Cloudflare-Dashboard oder mit
`npx wrangler tail`.

Die Statistik beginnt mit dem ersten Messpunkt. Nach einer Woche hat jeder Wochentag
einen Messtag, belastbar sind die Werte nach etwa vier bis sechs Wochen.

## Lokale Entwicklung

```sh
npm run db:migrate:local
npm run seed:local   # optional: acht Wochen Beispieldaten, nur in die lokale Datenbank
npm run dev          # http://127.0.0.1:8787
npm run check        # Typprüfung
```

Einen Cron-Lauf lokal auslösen:
`http://127.0.0.1:8787/__scheduled?cron=*/5+*+*+*+*`

Unter Windows kann die lokale D1 mit „internal error“ abbrechen, wenn das Projekt sehr
tief im Dateisystem liegt und der Pfad zur SQLite-Datei 260 Zeichen überschreitet.
Abhilfe: das Projekt in einen kürzeren Pfad legen oder `--persist-to <kurzer-pfad>` an
die `wrangler`-Befehle anhängen.

## API

| Route | Beschreibung |
|---|---|
| `GET /api/now` | letzter Messpunkt je Bereich |
| `GET /api/stats?weeks=8` | Durchschnitt je Wochentag und Stunde, `weeks=0` für den gesamten Zeitraum |
| `GET /api/day?area=10001&date=YYYY-MM-DD` | alle Messpunkte eines Tages, ohne `date` der heutige |

## Andere Bäder

Das Projekt funktioniert auch für andere Bäder, die den Ticos-Zähler einsetzen. Im
Quelltext ihrer Auslastungsseite steht dann ein Element wie:

```html
<app-ticos-counter tenant="101" organizations="[10001, 10002]" displays='["Erlebnisbad", "Sauna"]'>
```

Die IDs aus `organizations` und die Namen aus `displays` in `AREAS` in
[`src/index.ts`](src/index.ts) eintragen, dazu Titel und Links in
[`public/index.html`](public/index.html) anpassen.

## Datensicherung

```sh
npx wrangler d1 export arriba-auslastung --remote --output arriba.sql
```

## Hinweise

Inoffizielles Projekt ohne Verbindung zum Arriba Erlebnisbad oder zu Ticos. Es nutzt
ausschließlich die öffentlich angezeigten Zahlen, mit einer Abfrage alle fünf Minuten.
Das Widget auf der Website selbst fragt alle 30 Sekunden pro Besucher ab. Bitte das
Intervall nicht verkürzen. Ferien, Feiertage und Wetter sind in der Statistik nicht
berücksichtigt.

## Lizenz

[MIT](LICENSE)
