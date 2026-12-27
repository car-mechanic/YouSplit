# Changelog

## 1.7.1
- PDF import is more robust. Reading a statement now has limits for time and
  size, and only one PDF is read at a time. If a PDF is too large or too
  complex, or another one is being read, you get a message.
- A file or request above the size limit is rejected with a clear message
  (PDF: max. 15 MB).
- Amounts: "1.234" is now read as 1234. "12.50" and "1,234" keep their decimal
  meaning.
- Saving an expense in a foreign currency no longer stalls the app while the
  exchange rate is being looked up.

## 1.7.0
- **IMPORTANT: create a backup before this update.** The first start changes the
  database (see "Database updates" below). To go back to an older version,
  restore the backup.
- Snowfall: snow falls over the app and piles up on cards and at the bottom of
  the window. It is on by default. The snowflake button next to the dark mode
  button switches it, and each browser remembers the choice. If your system
  asks for reduced motion, it stays off until you click the button.
- Sparkasse statements are read more reliably: card terminal lines ("30.07.
  17.12 UHR 32,49 EUR") no longer become extra bookings, words like "Saldo" in
  the purpose no longer cut off the merchant, page footers are left out and
  "40,00 -" is read as an expense. Built from the documented layout, not yet
  tested with a real Sparkasse statement.
- More German grocery stores are recognized: regional chains such as K+K, Mix
  Markt, Tante Enso and aktiv & irma, and more Edeka and Rewe operators.
- Bank statement import: a dated line that may be a balance or a booking (e.g.
  "Übertrag") is now kept and reported instead of dropped. For Sparkasse
  statements a warning appears if the bookings do not add up to the closing
  balance.
- Bank statement import: an amount printed alone below a dated line is no longer
  lost, a purchase keeps the merchant printed below a card terminal line, and
  "Neuer Saldo zu Ihren Gunsten" is no longer read as a booking.
- The import preview marks each line that may not be a booking of its own. Such
  lines are never ticked automatically, not even by "Alle auswählen".
- The import preview no longer ticks a booking whose grocery store is printed
  below the next line and may belong to that one. It is marked instead.
- Bank statement import: every ticked booking has its own category. It starts
  with the recognized one and can be changed in the preview. Bookings without a
  recognized category start with "Sonstiges" instead of "Lebensmittel".
- Remembered merchants work with every category, not only groceries. Example:
  "Stadtwerke" as "Haushalt". Only groceries are ticked automatically.
  Deleting a merchant also resets the category it gave the booking it was
  remembered from. Categories picked by hand stay.
- A category picked while a merchant is being saved no longer loses its tick.
- The import preview groups expenses by category, each with count, sum and
  "Alle auswählen". Groceries come first and are expanded, possible duplicates
  are never ticked by "Alle auswählen".
- The import preview shows income, expenses and the difference of the statement.
  Income has its own group and is never imported. It only gets a category from
  your remembered merchants, for example "Gehalt", so a refund from a
  supermarket never counts as groceries.
- Bookings whose sign was not readable in the PDF are marked, and the totals
  then say "Vorzeichen teils geschätzt".
- Merchant keywords no longer appear in the log. The import view now says that
  everyone with the list link can see remembered merchants.
- Home Assistant: "Meine Listen" only shows lists you created and lists you are
  linked to as a person. Lists without a known creator (created before this
  version or via port 8099) stay visible to everyone who has opened them.
- Home Assistant: only the creator can rename or delete a list. Lists without a
  known creator can still be managed by everyone, and so can any list via its
  share link on port 8099.
- Expenses in Bulgarian lev (BGN) can be saved again. The rate service dropped
  the currency when Bulgaria joined the euro; the fixed rate is used now.
- The API no longer accepts cross-origin requests from `http://localhost:5173`.
  The add-on serves frontend and API from one origin and needs no CORS.
- Database updates now run through versioned migrations (Alembic). Existing data
  is taken over automatically on the first start. If an update of the database
  fails, it is rolled back completely and the add-on does not start.

## 1.6.2
- Volksbank statements: the closing note ("Anlage 1") that itemises interest
  and fees no longer shows up as an extra expense in the import preview.

## 1.6.1
- Bank statement import now reads comdirect "Finanzreport" PDFs. Previously
  they failed because of embedded font CMaps (no text was recognized) and
  missing spaces in the extracted text. Rows such as "Übertrag / Überweisung"
  are no longer discarded as balance lines.

## 1.6.0
- Bank statement import: remembered merchants. For an unrecognized or
  overridden booking, choose "Remember merchant", confirm or edit the
  suggested keyword and mark it as groceries or not groceries. The rule is
  stored per list, takes precedence over the built-in merchant list and the
  heuristic, and matches whole words only. The preview is reclassified
  immediately. Rules can be viewed and deleted under "Remembered merchants".

## 1.5.0
- Bank statement import recognizes more grocery merchants: the abbreviation EDK
  for Edeka, more Edeka and Rewe name formats, regional Edeka companies and
  large independent retailers.
- Owner-run markets that appear under their company name are now detected too:
  a legal form (e.K., oHG, KG, ...) plus a grocery word such as "Markt" or
  "Lebensmittel". DIY, electronics, furniture, restaurants and similar
  businesses are excluded.

## 1.4.0
- Neu: Drei-Punkte-Menü an jeder Liste in der Übersicht mit „Umbenennen“ und
  „Löschen“. Löschen entfernt die Liste samt Ausgaben für alle Personen.
- Der Darkmode-Schalter sitzt jetzt oben rechts, „← Übersicht“ oben links.
- In Home Assistant ist „Link teilen“ ausgegraut: Listen teilst du dort, indem
  du Benutzer als Personen einträgst.
- Neuer Text auf der Startseite.

## 1.3.0
- Neu: Darkmode. Der Schalter (Mond/Sonne) sitzt oben links; die Wahl wird je
  Gerät gemerkt, beim ersten Besuch gilt die Systemeinstellung.

## 1.2.0
- Behoben: Listen vom Handy fehlten am PC. Die Startseite kannte nur die Listen,
  die auf dem jeweiligen Gerät geöffnet wurden. Über Home Assistant stehen sie
  jetzt als „Meine Listen“ auf dem Server und sind auf allen Geräten gleich.
  Bisher nur lokal gemerkte Listen werden beim ersten Aufruf übernommen.
- Personen lassen sich direkt aus den Home-Assistant-Benutzern auswählen.
  Verknüpfte Benutzer sehen die Liste automatisch und werden als Zahler
  vorgeschlagen. „Wer bist du?“ im Tutorial verknüpft dein eigenes Konto.
- Offene Listen aktualisieren sich selbst (alle 10 s und beim Zurückkehren in
  den Tab): Einträge anderer Geräte erscheinen ohne Neuladen.
- YouSplit steht jetzt allen HA-Benutzern in der Seitenleiste zur Verfügung,
  nicht nur Administratoren (`panel_admin: false`).
- Neue Berechtigung `homeassistant_api`: nötig für die Benutzerliste.

## 1.1.0
- Oberfläche über Ingress direkt in Home Assistant, optional in der Seitenleiste
  (Add-on-Info → „In Seitenleiste anzeigen“).
- Neue Option `public_url`: öffentliche Adresse für Share-Links.

## 1.0.0
- Erste Version als Home-Assistant-Add-on (Frontend + Backend in einem Container, PostgreSQL).
