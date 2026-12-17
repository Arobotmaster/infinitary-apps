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
title: Fichiers du projet
description: Gardez les automatisations et certains réglages d’un dépôt à côté de son code, dans un dossier .infinitary, pour que tous ceux qui y travaillent les partagent.
---

Un dépôt peut garder certains de ses propres réglages et ses automatisations à côté de son code, dans un dossier `.infinitary` à sa racine.
Tous ceux qui ajoutent le dépôt à Infinitary partagent alors ses réglages et ses automatisations, et une modification de ceux-ci est relue et fusionnée comme toute autre modification.
Infinitary lit le dossier uniquement sur la branche par défaut du dépôt : une modification sur une autre branche, ou pas encore enregistrée dans un commit, ne change rien.
Un fichier peut décrire un réglage ou une automatisation, mais jamais approuver quoi que ce soit à votre place : une nouvelle automatisation attend que vous l’activiez.

## Le dossier {#the-folder}

```
.infinitary/
  settings.json
  rules/
    weekly-tidy.json
    weekly-tidy.md
```

- `settings.json` définit les réglages propres au dépôt.
- Chaque automatisation est une paire de fichiers dans `rules` : un fichier `.json` avec son nom et le moment où elle s’exécute, et un fichier `.md` avec sa consigne.

Infinitary ne lit aucun autre fichier du dossier, et nomme sur la page du projet tout autre fichier qu’il y trouve.
Chaque fichier est facultatif, et chaque fichier contient au plus 64 Ko de texte.

## Réglages {#settings}

`settings.json` peut définir quatre des réglages de la page d’un projet dans **Réglages → Projets**.
Chacun est facultatif :

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

- `scope` est le **Périmètre** du projet : le travail qui lui revient, tel que votre second le lit, en au plus 4 000 caractères.
- `rigor` est son **Soin** : `quick`, `standard` ou `reviewed`, pour **Rapide**, **Par défaut** ou **Minutieux**.
  Les nouvelles tâches du projet commencent avec ce soin.
- `requireChecks` est **Exiger les vérifications des demandes de tirage**.
  `false` indique que le dépôt n’exécute aucune vérification sur ses demandes de tirage, donc ses modifications sont fusionnées sans attendre de vérifications.
- `workingBranch` est sa **Branche de travail** : la branche d’où part le nouveau travail et où il va.
  Le fichier lui-même reste lu sur la branche par défaut.

Un réglage que le fichier nomme apparaît sur la page du projet avec le fichier et la version dont il vient, et ne change que dans le fichier.
Un réglage que le fichier omet reste modifiable dans les Réglages, et retirer un réglage du fichier rend la valeur que les Réglages ont gardée.
Dans un projet de plusieurs dépôts, le fichier de chaque dépôt ne définit que les réglages de ce dépôt.

## Automatisations {#automations}

Chaque automatisation tient en deux fichiers du même nom, sa clé : des lettres minuscules et des chiffres en mots reliés par des traits d’union, comme `weekly-tidy`, en au plus 64 caractères.

`rules/weekly-tidy.json` donne son nom, en au plus 80 caractères, et le moment où elle s’exécute :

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

`rules/weekly-tidy.md` est sa consigne, telle que votre second la reçoit :

```md
List the tasks in this project that waited over a week.
Say which ones to drop.
```

`when` prend l’un de quatre types, les mêmes horaires que propose **Configuration**, sauf **Quand quelque chose se produit** :

| Type | Champs | Exemple |
| --- | --- | --- |
| `every` | `minutes`, au moins 15 | `{ "kind": "every", "minutes": 60 }` |
| `daily` | `times`, et un `timeZone` facultatif | `{ "kind": "daily", "times": ["09:00", "17:30"] }` |
| `weekly` | `days`, `times`, et un `timeZone` facultatif | `{ "kind": "weekly", "days": ["monday", "thursday"], "times": ["08:00"] }` |
| `once` | `at`, une date et une heure avec son décalage | `{ "kind": "once", "at": "2027-03-01T09:00:00+01:00" }` |

- Les heures s’écrivent sur 24 heures, comme `"17:30"`, et deux heures d’une même journée sont espacées d’au moins 15 minutes.
- Les jours s’écrivent en anglais et en minuscules, de `"sunday"` à `"saturday"`.
- `timeZone` est un nom comme `"America/New_York"`.
  Sans lui, une automatisation quotidienne ou hebdomadaire s’exécute dans le fuseau horaire de l’ordinateur où vit votre second.

Infinitary affiche chaque automatisation dans **Réglages → Automatisation** avec le fichier et la version dont elle vient.
Une nouvelle commence comme brouillon et ne s’exécute qu’une fois que vous l’activez, comme toute automatisation (voir [La mettre en marche](/fr/automation/#turn-it-on)).
**Configuration** affiche son nom, ses horaires et sa consigne sans les modifier : modifiez plutôt ses fichiers.
Vous pouvez toujours la mettre en pause et la reprendre.
Pour la supprimer, retirez ses deux fichiers de la branche par défaut.

## Quand une modification s’applique {#when-a-change-takes-effect}

- Une modification que vous avez fusionnée vous-même, d’un clic sur sa carte de fusion, s’applique dès qu’elle est sur la branche par défaut.
  Si elle y arrive depuis votre branche de travail en un seul commit écrasé, elle attend **Appliquer** à la place.
- Toute autre modification attend, comme celle qu’une autre personne a fusionnée ou qui a été fusionnée sans vous demander, ou celle poussée directement sur la branche par défaut.
  La page du projet, ou celle de l’automatisation, affiche **Avant**, **Après** et **Appliquer**, et garde ce que vous avez approuvé jusqu’à ce que vous choisissiez **Appliquer**.
- Quand vous ajoutez un dépôt dont le dossier définit déjà quelque chose, ses réglages attendent **Appliquer** et ses automatisations arrivent comme brouillons.

Avant que vous fusionniez une modification du dossier, sa carte de fusion dit ce que fait la fusion, comme « La fusion règle le soin de ce dépôt sur Minutieux. »

## Ce qui reste dans les Réglages {#what-stays-in-settings}

Un fichier ne peut jamais activer une automatisation, approuver du travail ni élargir ce que quiconque peut faire.
Les étiquettes, **Où vont les modifications**, **Demander avant de fusionner**, **Cartes de décision**, la limite de coût, les secrets et l’ordinateur sur lequel tourne un projet restent dans les Réglages.
Un fichier qui nomme l’un d’eux n’est pas utilisé, et la page du projet nomme le réglage qu’il a tenté de définir.

## Quand un fichier pose problème {#when-a-file-has-a-problem}

Un fichier qu’Infinitary ne peut pas utiliser, par exemple parce qu’il n’est pas du JSON valide, nomme un réglage inconnu, a un fichier d’automatisation sans son partenaire, a une consigne vide ou s’exécute plus souvent que toutes les 15 minutes, est nommé sur la page du projet dans **Réglages → Projets**, avec la version qu’Infinitary a lue.
Votre second vous le dit aussi dans une note, une fois pour chaque version qui pose problème.
Un problème ne retient que son propre fichier : une automatisation garde sa dernière version appliquée, les réglages gardent la leur, et tout le reste du dossier s’applique toujours.

## Vérifier un fichier pendant que vous l’écrivez {#check-a-file-as-you-write-it}

Un éditeur qui comprend JSON Schema, comme Visual Studio Code, vérifie un fichier et suggère ses champs quand le fichier nomme son schéma dans `$schema` :

- `https://docs.getinfinitary.com/schemas/project-settings.schema.json` pour `settings.json`
- `https://docs.getinfinitary.com/schemas/project-rule.schema.json` pour le fichier `.json` de chaque automatisation

## Pour la suite {#next}

- [Projets](/fr/projects/) : ajouter un projet et choisir comment ses modifications sont fusionnées.
- [Automatisation](/fr/automation/) : exécuter une consigne selon un horaire.
