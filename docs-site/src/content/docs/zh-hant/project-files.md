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
title: 專案檔案
description: 把存放庫的自動化和部分設定放在程式碼旁邊的 .infinitary 資料夾裡，讓參與這個存放庫的每個人共用它們。
---

存放庫可以把自己的部分設定和自動化放在程式碼旁邊，放在最上層的 `.infinitary` 資料夾裡。
把這個存放庫加入 Infinitary 的每個人都會共用這些設定和自動化，對它們的變更也像其他變更一樣經過審查和合併。
Infinitary 只從存放庫的預設分支讀取這個資料夾，所以在其他分支上的修改，或尚未提交的修改，都不會改變任何東西。
檔案可以描述一項設定或一個自動化，但永遠不會替你核准任何事：新的自動化會等你開啟它。

## 資料夾 {#the-folder}

```
.infinitary/
  settings.json
  rules/
    weekly-tidy.json
    weekly-tidy.md
```

- `settings.json` 設定存放庫自己的設定。
- 每個自動化是 `rules` 裡的一對檔案：一個寫著名稱和執行時間的 `.json` 檔案，一個寫著提示的 `.md` 檔案。

Infinitary 不會讀取資料夾裡的其他檔案，並會在專案頁面上列出它在那裡找到的其他檔案。
每個檔案都是選用的，每個檔案最多容納 64 KB 文字。

## 設定 {#settings}

`settings.json` 可以設定 **設定 → 專案** 中專案頁面上的四項設定。
每一項都是選用的：

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

- `scope` 是專案的 **範圍**：哪些工作屬於它，供你的大副閱讀，最多 4,000 個字元。
- `rigor` 是它的 **謹慎度**：`quick`、`standard` 或 `reviewed`，分別對應 **快速**、**預設** 或 **謹慎**。
  專案裡的新任務會以這個謹慎度開始。
- `requireChecks` 是 **要求 pull request 檢查**。
  `false` 表示這個存放庫不會在 pull request 上執行檢查，所以它的變更合併時不等待檢查。
- `workingBranch` 是它的 **工作分支**：新工作從這個分支開始，也進入這個分支。
  檔案本身仍從預設分支讀取。

檔案指定的設定會顯示在專案頁面上，附帶它來自的檔案和版本，並且只能在檔案中變更。
檔案未指定的設定仍可由你在設定中變更；從檔案中移除某項設定，會恢復設定中儲存的值。
在包含多個存放庫的專案中，每個存放庫的檔案只設定它自己的設定。

## 自動化 {#automations}

每個自動化是兩個同名的檔案，這個名字就是它的鍵：由小寫字母和數字組成、以連字號連接的詞，例如 `weekly-tidy`，最多 64 個字元。

`rules/weekly-tidy.json` 寫出它的名稱（最多 80 個字元）和執行時間：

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

`rules/weekly-tidy.md` 是它的提示，和你的大副收到的完全一樣：

```md
List the tasks in this project that waited over a week.
Say which ones to drop.
```

`when` 取四種類型之一，和 **設定** 分頁提供的排程相同，但不含 **當某件事發生時**：

| 類型 | 欄位 | 範例 |
| --- | --- | --- |
| `every` | `minutes`，至少 15 | `{ "kind": "every", "minutes": 60 }` |
| `daily` | `times`，以及選用的 `timeZone` | `{ "kind": "daily", "times": ["09:00", "17:30"] }` |
| `weekly` | `days`、`times`，以及選用的 `timeZone` | `{ "kind": "weekly", "days": ["monday", "thursday"], "times": ["08:00"] }` |
| `once` | `at`，帶有時區偏移的日期和時間 | `{ "kind": "once", "at": "2027-03-01T09:00:00+01:00" }` |

- 時間採用 24 小時制，例如 `"17:30"`，同一天的兩個時間至少相隔 15 分鐘。
- 星期以英文小寫書寫，從 `"sunday"` 到 `"saturday"`。
- `timeZone` 是一個名稱，例如 `"America/New_York"`。
  沒有時區時，每天或每週的自動化會依你的大副所在的電腦的時區執行。

Infinitary 會在 **設定 → 自動化** 中列出每個自動化，並註明它來自的檔案和版本。
新的自動化以草稿開始，只有你開啟後才會執行，和其他自動化一樣（請看 [開啟它](/zh-hant/automation/#turn-it-on)）。
**設定** 分頁會顯示它的名稱、時間和提示，但不能編輯它們：請改為修改它的檔案。
你仍然可以暫停和繼續它。
要刪除它，請從預設分支上移除這兩個檔案。

## 變更何時生效 {#when-a-change-takes-effect}

- 你親自合併的變更（點選它的合併卡片）在進入預設分支後生效。
  如果它從你的工作分支以一個壓縮提交進入預設分支，則改為等待 **套用**。
- 其他變更都會等待，例如由別人合併的、沒有問過你就合併的，或直接推送到預設分支的變更。
  專案頁面或自動化頁面會顯示 **之前**、**之後** 和 **套用**，並保留你核准過的內容，直到你選擇 **套用**。
- 當你加入一個資料夾裡已經設定了內容的存放庫時，它的設定會等待 **套用**，它的自動化會以草稿的形式到來。

在你合併對這個資料夾的變更之前，它的合併卡片會說明合併會做什麼，例如「合併後，此存放庫的謹慎度設為謹慎。」

## 留在設定中的內容 {#what-stays-in-settings}

檔案永遠不能開啟自動化、核准工作，或擴大任何人可做的事。
標籤、**變更去向**、**合併前先問過你**、**決定卡片**、費用上限、機密，以及專案執行所在的電腦，都留在設定中。
指定了其中任何一項的檔案不會被使用，專案頁面會列出它試圖設定的那一項。

## 檔案有問題時 {#when-a-file-has-a-problem}

Infinitary 無法使用的檔案，例如不是有效 JSON 的檔案、指定了未知設定的檔案、缺少配對檔案的自動化檔案、提示為空的檔案，或執行頻率高於每 15 分鐘一次的檔案，會在 **設定 → 專案** 的專案頁面上列出，並附上 Infinitary 讀取的版本。
你的大副也會用一則筆記告訴你，每個有問題的版本告訴一次。
問題只會擋住它自己的檔案：自動化保留上次套用的版本，設定保留它們的版本，資料夾裡的其他內容照常生效。

## 邊寫邊檢查檔案 {#check-a-file-as-you-write-it}

能理解 JSON Schema 的編輯器（例如 Visual Studio Code）會在檔案以 `$schema` 指定其結構描述時檢查檔案，並提示它的欄位：

- `https://docs.getinfinitary.com/schemas/project-settings.schema.json` 用於 `settings.json`
- `https://docs.getinfinitary.com/schemas/project-rule.schema.json` 用於每個自動化的 `.json` 檔案

## 接下來 {#next}

- [專案](/zh-hant/projects/)：加入專案，並選擇它的變更如何合併。
- [自動化](/zh-hant/automation/)：依排程執行一段提示。
