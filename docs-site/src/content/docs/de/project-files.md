---
source:
  start:
    "7d355e401c08d859"
  "#the-folder":
    "ee948bf540b9dd06"
  "#settings":
    "410f90d783108b00"
  "#automations":
    "1138c603a2a9f618"
  "#when-a-change-takes-effect":
    "d245630863d6f852"
  "#what-stays-in-settings":
    "7f09783d1a143859"
  "#when-a-file-has-a-problem":
    "a0f7f73d81d41b2d"
  "#check-a-file-as-you-write-it":
    "1623d7f40c75c64b"
  "#next":
    "d3a924d5333736bd"
title: Projektdateien
description: Bewahre die Automatisierungen und einige Einstellungen eines Repositorys neben seinem Code auf, in einem Ordner .infinitary, damit alle, die daran arbeiten, sie teilen.
---

Ein Repository kann einige seiner eigenen Einstellungen und seine Automatisierungen neben seinem Code aufbewahren, in einem Ordner `.infinitary` ganz oben.
Alle, die das Repository zu Infinitary hinzufügen, teilen dann seine Einstellungen und Automatisierungen, und eine Änderung daran wird geprüft und zusammengeführt wie jede andere Änderung.
Infinitary liest den Ordner nur aus dem Standard-Branch des Repositorys, deshalb ändert eine Bearbeitung in einem anderen Branch, oder eine noch nicht committete, nichts.
Eine Datei kann eine Einstellung oder eine Automatisierung beschreiben, aber nie etwas für dich freigeben: Eine neue Automatisierung wartet, bis du sie einschaltest.

## Der Ordner {#the-folder}

```
.infinitary/
  settings.json
  rules/
    weekly-tidy.json
    weekly-tidy.md
```

- `settings.json` legt die eigenen Einstellungen des Repositorys fest.
- Jede Automatisierung ist ein Dateipaar in `rules`: eine `.json`-Datei mit ihrem Namen und wann sie läuft, und eine `.md`-Datei mit ihrer Nachricht.

Infinitary liest keine andere Datei im Ordner und nennt jede andere Datei, die es dort findet, auf der Seite des Projekts.
Jede Datei ist optional, und jede Datei enthält höchstens 64 KB Text.

## Einstellungen {#settings}

`settings.json` kann vier der Einstellungen auf der Seite eines Projekts unter **Einstellungen → Projekte** festlegen.
Jede ist optional:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

- `scope` ist der **Umfang** des Projekts: welche Arbeit hineingehört, so wie dein erster Offizier es liest, in höchstens 4.000 Zeichen.
- `rigor` ist seine **Sorgfalt**: `quick`, `standard` oder `reviewed`, für **Schnell**, **Standard** oder **Sorgfältig**.
  Neue Aufgaben im Projekt beginnen mit dieser Sorgfalt.
- `requireChecks` ist **Überprüfungen für Pull Requests verlangen**.
  `false` sagt, dass das Repository keine Überprüfungen für seine Pull Requests ausführt, deshalb werden seine Änderungen zusammengeführt, ohne auf Überprüfungen zu warten.
- `workingBranch` ist sein **Arbeitsbranch**: der Branch, von dem neue Arbeit ausgeht und in den sie geht.
  Die Datei selbst wird weiterhin vom Standard-Branch gelesen.

Eine Einstellung, die die Datei nennt, steht auf der Seite des Projekts mit der Datei und der Version, aus der sie stammt, und ändert sich nur in der Datei.
Eine Einstellung, die die Datei weglässt, änderst du weiter in den Einstellungen, und wenn du eine Einstellung aus der Datei entfernst, gilt wieder der Wert, den die Einstellungen behalten haben.
In einem Projekt mit mehreren Repositorys legt die Datei jedes Repositorys nur dessen eigene Einstellungen fest.

## Automatisierungen {#automations}

Jede Automatisierung besteht aus zwei Dateien mit demselben Namen, ihrem Schlüssel: Kleinbuchstaben und Ziffern in Wörtern, die mit Bindestrichen verbunden sind, wie `weekly-tidy`, höchstens 64 Zeichen.

`rules/weekly-tidy.json` gibt ihren Namen an, höchstens 80 Zeichen, und wann sie läuft:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-rule.schema.json",
  "name": "Weekly tidy",
  "when": {
    "kind": "weekly",
    "days": ["monday"],
    "times": ["09:00"],
    "timeZone": "Europe/Berlin"
  }
}
```

`rules/weekly-tidy.md` ist ihre Nachricht, so wie dein erster Offizier sie bekommt:

```md
List the tasks in this project that waited over a week.
Say which ones to drop.
```

`when` nimmt eine von vier Arten, dieselben Zeitpläne, die **Einrichtung** anbietet, außer **Wenn etwas passiert**:

| Art | Felder | Beispiel |
| --- | --- | --- |
| `every` | `minutes`, mindestens 15 | `{ "kind": "every", "minutes": 60 }` |
| `daily` | `times` und optional `timeZone` | `{ "kind": "daily", "times": ["09:00", "17:30"] }` |
| `weekly` | `days`, `times` und optional `timeZone` | `{ "kind": "weekly", "days": ["monday", "thursday"], "times": ["08:00"] }` |
| `once` | `at`, ein Datum und eine Uhrzeit mit ihrem Versatz | `{ "kind": "once", "at": "2027-03-01T09:00:00+01:00" }` |

- Uhrzeiten stehen im 24-Stunden-Format, wie `"17:30"`, und zwei Uhrzeiten eines Tages liegen mindestens 15 Minuten auseinander.
- Tage werden auf Englisch und kleingeschrieben angegeben, von `"sunday"` bis `"saturday"`.
- `timeZone` ist ein Name wie `"America/New_York"`.
  Ohne ihn läuft eine tägliche oder wöchentliche Automatisierung in der Zeitzone des Computers, auf dem dein erster Offizier lebt.

Infinitary zeigt jede Automatisierung unter **Einstellungen → Automatisierung** mit der Datei und der Version, aus der sie stammt.
Eine neue beginnt als Entwurf und läuft erst, wenn du sie einschaltest, wie jede Automatisierung (siehe [Einschalten](/de/automation/#turn-it-on)).
**Einrichtung** zeigt ihren Namen, ihre Zeiten und ihre Nachricht, bearbeitet sie aber nicht: Ändere stattdessen ihre Dateien.
Pausieren und fortsetzen kannst du sie weiterhin.
Um sie zu löschen, entferne beide Dateien aus dem Standard-Branch.

## Wann eine Änderung gilt {#when-a-change-takes-effect}

- Eine Änderung, die du selbst zusammengeführt hast, mit einem Klick auf ihre Karte zum Zusammenführen, gilt, sobald sie auf dem Standard-Branch ist.
  Kommt sie vom Arbeitsbranch in einem einzigen zusammengefassten Commit dorthin, wartet sie stattdessen auf **Übernehmen**.
- Jede andere Änderung wartet, etwa eine, die jemand anderes oder jemand ohne dich zu fragen zusammengeführt hat, oder eine, die direkt in den Standard-Branch gepusht wurde.
  Die Seite des Projekts oder die Seite der Automatisierung zeigt **Vorher**, **Nachher** und **Übernehmen** und behält, was du freigegeben hast, bis du **Übernehmen** wählst.
- Wenn du ein Repository hinzufügst, dessen Ordner schon etwas festlegt, warten seine Einstellungen auf **Übernehmen**, und seine Automatisierungen kommen als Entwürfe an.

Bevor du eine Änderung am Ordner zusammenführst, sagt ihre Karte zum Zusammenführen, was das Zusammenführen bewirkt, etwa „Das Zusammenführen setzt die Sorgfalt dieses Repositorys auf Sorgfältig.“

## Was in den Einstellungen bleibt {#what-stays-in-settings}

Eine Datei kann nie eine Automatisierung einschalten, Arbeit freigeben oder erweitern, was jemand darf.
Tags, **Wohin Änderungen gehen**, **Vor dem Zusammenführen fragen**, **Entscheidungskarten**, das Kostenlimit, Geheimnisse und der Computer, auf dem ein Projekt läuft, bleiben in den Einstellungen.
Eine Datei, die eines davon nennt, wird nicht verwendet, und die Seite des Projekts nennt die Einstellung, die sie festlegen wollte.

## Wenn eine Datei ein Problem hat {#when-a-file-has-a-problem}

Eine Datei, die Infinitary nicht verwenden kann, etwa weil sie kein gültiges JSON ist, eine Einstellung nennt, die es nicht kennt, eine Automatisierungsdatei ohne ihr Gegenstück hat, eine leere Nachricht hat oder öfter als alle 15 Minuten läuft, wird auf der Seite des Projekts unter **Einstellungen → Projekte** genannt, mit der Version, die Infinitary gelesen hat.
Dein erster Offizier sagt es dir außerdem in einem Hinweis, einmal für jede Version mit einem Problem.
Ein Problem hält nur seine eigene Datei zurück: Eine Automatisierung behält ihre zuletzt übernommene Version, die Einstellungen behalten ihre, und alles andere im Ordner gilt weiter.

## Eine Datei beim Schreiben prüfen {#check-a-file-as-you-write-it}

Ein Editor, der JSON Schema versteht, wie Visual Studio Code, prüft eine Datei und schlägt ihre Felder vor, wenn die Datei ihr Schema in `$schema` nennt:

- `https://docs.getinfinitary.com/schemas/project-settings.schema.json` für `settings.json`
- `https://docs.getinfinitary.com/schemas/project-rule.schema.json` für die `.json`-Datei jeder Automatisierung

## Weiter {#next}

- [Projekte](/de/projects/): ein Projekt hinzufügen und wählen, wie seine Änderungen zusammengeführt werden.
- [Automatisierung](/de/automation/): eine Nachricht nach Zeitplan ausführen.
