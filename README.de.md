# YouSplit

🇬🇧 **English version: [README.md](README.md)**

Gemeinsame Ausgaben eintragen und auf einen Blick sehen, wer wem wie viel schuldet.

## Worum geht's?

Die Idee hinter YouSplit ist ganz einfach: Man will **ohne viel Aufwand sehen,
wer wie viel im Monat für Lebensmittel ausgibt** und **wie hoch die gemeinsamen
Ausgaben sind**.

Dafür braucht es kein Benutzerkonto und keine Cloud. Du legst eine Liste an,
teilst den Link mit deinen Mitbewohnern oder deiner Familie, und alle tragen
dort ihre Ausgaben ein. YouSplit rechnet aus, wer wem noch Geld schuldet.

## So geht's am einfachsten: einmal im Monat den Kontoauszug hochladen

Ausgaben einzeln abzutippen ist mühsam. Schneller geht es so:

1. **Jede Person lädt einmal im Monat ihren Kontoauszug hoch** (als PDF aus dem
   Online-Banking).
2. **YouSplit erkennt die Lebensmitteleinkäufe automatisch** und hakt sie schon an.
3. **Kurz drüberschauen:** Stimmt alles? Fehlt ein Einkauf, kannst du ihn
   nachträglich anhaken. Gehört einer nicht dazu, nimmst du den Haken raus.
4. Auswählen, wer bezahlt hat, und auf **„Buchungen anlegen“** klicken. Fertig.
5. **Den Kontoauszug danach wieder löschen.** YouSplit speichert das PDF
   sowieso nicht. Übernommen werden nur die angehakten Einkäufe mit Datum,
   Betrag und Geschäft.

**Warum das sicher ist:** YouSplit läuft auf deinem eigenen Gerät oder Server.
Dein Kontoauszug wird dort ausgewertet und geht an niemanden sonst. Deine
sensiblen Bankdaten landen also nicht bei irgendwelchen Drittanbietern.

Gut zu wissen:

- Es funktionieren PDFs, in denen man den Text markieren kann, so wie sie
  das Online-Banking liefert. Eingescannte Papier-Auszüge gehen nicht.
- Der Import ist auf Kontoauszüge deutscher Banken ausgelegt. Sparkassen-Auszüge
  werden nach dem dokumentierten Aufbau gelesen, aber noch nicht mit einem echten
  Auszug getestet. Prüfe dort die Vorschau.
- Ausgaben, die schon in der Liste stehen, erkennt YouSplit und hakt sie
  nicht doppelt an.
- Drogerien wie dm oder Rossmann zählen als Lebensmittel, weil man dort
  oft auch Essen kauft.

### Welche Geschäfte erkannt werden

Die Geschäfte stehen in der Datei
[`backend/food_merchants.txt`](backend/food_merchants.txt). Ich habe sie von
Hand zusammengestellt. Der Schwerpunkt liegt auf **bekannten Supermärkten,
Discountern, Bäckern und Metzgern aus Deutschland und Europa**. Dazu kommen
große Ketten aus anderen Ländern.

Die Liste ist bestimmt nicht vollständig. Fehlt dein Markt, kannst du ihn
einfach selbst eintragen. Wie das geht, steht oben in der Datei.

## Was YouSplit kann

- Listen ohne Benutzerkonto, geteilt per Link
- In Home Assistant: HA-Benutzer als Personen auswählen; ihre Listen erscheinen auf all ihren Geräten und aktualisieren sich live
- Ausgaben mit Zahler, Kategorie und Datum
- Kontoauszug-Import: Lebensmittel sind vorausgewählt, andere Ausgaben lassen sich mit eigener Kategorie übernehmen
- Kosten frei aufteilen: gleichmäßig, in Prozent, nach Beträgen oder Anteilen
- Kassensturz: wer wem wie viel zahlen muss
- Statistiken nach Kategorie und Person
- Fremdwährungen, automatisch in Euro umgerechnet
- Schneefall, der auf den Karten liegen bleibt, mit Schalter neben dem Dark-Mode-Knopf

## Deine Daten

**Alles, was du einträgst, bleibt auf dem Gerät, auf dem YouSplit läuft.**
Es gibt keine Cloud, keine Werbung und keine Statistik-Dienste.

Nur bei Ausgaben in einer Fremdwährung fragt YouSplit den aktuellen
Wechselkurs bei [Frankfurter](https://www.frankfurter.app) ab. Dabei wird nur
die Währung übertragen (zum Beispiel „USD“), keine Beträge und keine Namen.

### Wer eine Liste öffnen kann

**Der Link ist der Schlüssel.** Wer den Link zu einer Liste hat, kann sie
ansehen, ändern und löschen. Gib ihn nur an Leute, die mitrechnen sollen.

Das ist bewusst so entschieden, weil YouSplit ohne Konten auskommt:

- **Keine PIN und keine Nur-Lese-Links.** Alle Beteiligten tragen Ausgaben ein,
  und eine PIN würde meist zusammen mit dem Link weitergegeben.
- **Kein Rate-Limiting gegen Erraten.** Der Link enthält eine zufällige UUID
  (Version 4, 122 zufällige Bits). Sie zu erraten ist auch ohne Limit nicht
  realistisch. Gegen einen weitergegebenen Link hilft ein Limit ebenso wenig.
- **Ein Link lässt sich nicht sperren.** Gerät er an die Falschen, hilft nur,
  eine neue Liste anzulegen und die alte zu löschen.

**Ist YouSplit aus dem Internet erreichbar, setze eine Anmeldung davor**, zum
Beispiel Cloudflare Access auf dem Hostnamen des Tunnels. Jeder, der einen
Share-Link öffnet, muss dann durch diese Anmeldung. Ohne sie kann außerdem
jeder auf deinem Server Listen anlegen. Gib Port 8099 des Add-ons nicht ins
Internet frei, zum Beispiel per Portfreigabe im Router.

## Installation

### In Home Assistant (Add-on)

1. In Home Assistant: *Einstellungen → Add-ons → Add-on Store → ⋮ → Repositories*
2. Diese Adresse hinzufügen: `https://github.com/car-mechanic/YouSplit`
3. **YouSplit** installieren und starten
4. Auf **„Benutzeroberfläche öffnen“** klicken. YouSplit öffnet sich in Home Assistant.
5. Optional: auf der Add-on-Seite **„In Seitenleiste anzeigen“** einschalten.

Share-Links müssen ohne Home-Assistant-Login funktionieren. Deshalb bleibt
Port 8099 im Heimnetz zusätzlich erreichbar. Trag die Adresse für Share-Links in
der Add-on-Konfiguration als `public_url` ein, dann kopiert „Link kopieren“ diese
Adresse. Für den Zugriff von außen siehe
[Wer eine Liste öffnen kann](#wer-eine-liste-öffnen-kann).

Deine Daten sind automatisch in den Home-Assistant-Backups enthalten.
Mehr dazu: [`yousplit/DOCS.md`](yousplit/DOCS.md)

### Als einzelner Docker-Container (ohne Home Assistant)

Ein Container enthält alles: Datenbank und Oberfläche.

```bash
docker run -d --init --name yousplit -p 8099:8099 \
  -v yousplit-data:/data --restart unless-stopped \
  ghcr.io/car-mechanic/yousplit-addon-amd64
```

- Auf einem Raspberry Pi 4 oder 5 statt `amd64` einfach `aarch64` nehmen.
- Danach im Browser `http://<IP-des-Geräts>:8099` öffnen.
- Deine Daten liegen im Docker-Volume `yousplit-data`.
- `--init` bitte nicht weglassen. Sonst wird die Datenbank beim Stoppen nicht
  sauber beendet.

Lieber selbst bauen? Das geht so:

```bash
docker build -f Dockerfile.addon -t yousplit .
```

### Zum Entwickeln (Docker Compose)

Frontend, Backend und Datenbank laufen in getrennten Containern. Änderungen
am Code sind sofort sichtbar.

```bash
docker compose up --build
```

- Oberfläche: http://localhost:5173
- API-Dokumentation: http://localhost:8000/docs

Ruft ein Frontend von einem anderen Host oder Port die API direkt auf, trage
seinen Origin in `CORS_ORIGINS` ein (kommagetrennt, Standard
`http://localhost:5173`, `*` ist nicht erlaubt).

### Auf einem Server (Docker Compose, Produktion)

`docker-compose.prod.yml` startet gebautes Frontend und Backend in einem
Container. Die Datenbank ist vom Host aus nicht erreichbar, ihre Zugangsdaten
kommen aus `.env`.

```bash
cp .env.example .env      # danach POSTGRES_PASSWORD setzen
docker compose -p yousplit-prod -f docker-compose.prod.yml up -d --build
```

Lass `-p yousplit-prod` in keinem Produktionsbefehl weg. Sonst sorgt ein
`COMPOSE_PROJECT_NAME` in der Shell oder in `.env` dafür, dass beide Varianten
sich ein Datenbank-Volume teilen.

YouSplit läuft dann unter http://localhost:8000 (Port: `APP_PORT`). Beim
Cloudflare-Tunnel muss der Public Hostname auf `http://app:8000` zeigen.

Die Produktionsvariante hat eine eigene, anfangs leere Datenbank. So übernimmst
du vor dem ersten Start die Daten der Entwicklungsvariante (Bash, nicht
PowerShell, den Block als Ganzes ausführen). Er importiert nur in eine
Produktionsdatenbank ohne YouSplit-Daten:

```bash
docker compose -p yousplit-prod -f docker-compose.prod.yml up -d --wait db &&
docker compose -p yousplit-prod -f docker-compose.prod.yml exec -T db psql -q -U yousplit -d yousplit -c 'DO $$BEGIN IF to_regclass($t$public.shared_lists$t$) IS NOT NULL THEN RAISE EXCEPTION $t$Stopped, nothing was changed: the production database already contains YouSplit data.$t$; END IF; END$$' &&
docker compose -f docker-compose.yml --profile tunnel stop backend frontend cloudflared &&
docker compose -f docker-compose.yml up -d --wait db &&
docker compose -f docker-compose.yml exec -T db pg_dump -U yousplit --no-owner yousplit > backup.sql &&
grep -q "CREATE TABLE public.shared_lists" backup.sql &&
docker compose -p yousplit-prod -f docker-compose.prod.yml exec -T db psql -q -U yousplit -d yousplit -v ON_ERROR_STOP=1 --single-transaction -c "DROP SCHEMA public CASCADE" -c "CREATE SCHEMA public" -f - < backup.sql &&
docker compose -p yousplit-prod -f docker-compose.prod.yml up -d --build
```

- Die ersten beiden Befehle prüfen die Produktionsdatenbank. Enthält sie schon
  YouSplit-Tabellen, bricht der Block dort ab und ändert nichts. Ein späterer
  zweiter Lauf kann also keine neueren Einträge löschen.
- Der dritte Befehl stoppt die alte App und ihren Cloudflare-Tunnel. Sonst fehlen
  Einträge, die nach dem Dump entstehen, Port 8000 ist belegt, und beide Tunnel
  teilen sich ein Token.
- Jeder Befehl läuft nur, wenn der vorige geklappt hat. Ein fehlgeschlagener
  oder leerer Dump erreicht die Produktionsdatenbank nie, ein fehlgeschlagener
  Import wird zurückgerollt. Behebe in beiden Fällen die Ursache und starte den
  Block erneut. Ist nur der letzte Befehl fehlgeschlagen, sind die Daten schon
  importiert: Wiederhole dann nur diesen Befehl.
- Hast du die Produktion schon einmal gestartet, gibt es die Tabellen auch ohne
  Einträge. Willst du trotzdem importieren, führe vorher
  `docker compose -p yousplit-prod -f docker-compose.prod.yml down -v` aus. Das löscht
  **alle** Einträge der Produktion endgültig.
- Hast du `POSTGRES_USER` oder `POSTGRES_DB` in `.env` geändert, passe beide
  `psql`-Zeilen an.
- Die alten Daten bleiben im Volume der Entwicklungsvariante. Prüfe das
  Ergebnis, stoppe dann die alte Datenbank mit
  `docker compose -f docker-compose.yml stop db` und lösche `backup.sql`. Die
  Datei enthält alle Einträge im Klartext.

## Technik

React + TypeScript (Vite, Tailwind) · FastAPI · PostgreSQL

## Lizenz

[GNU AGPL-3.0](LICENSE). Du darfst YouSplit frei nutzen, verändern und
weitergeben. Wer eine veränderte Version als Online-Dienst anbietet, muss
seinen geänderten Quellcode ebenfalls veröffentlichen.
