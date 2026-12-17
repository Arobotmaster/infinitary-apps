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
title: Tệp của dự án
description: Giữ các tự động hóa và một số cài đặt của một kho lưu trữ ngay bên cạnh mã của nó, trong thư mục .infinitary, để mọi người làm việc trên đó cùng dùng chung.
---

Một kho lưu trữ có thể giữ một số cài đặt của riêng nó và các tự động hóa của nó bên cạnh mã, trong thư mục `.infinitary` ở cấp trên cùng.
Mọi người thêm kho lưu trữ đó vào Infinitary sẽ dùng chung các cài đặt và tự động hóa này, và một thay đổi đối với chúng được xem xét và gộp như mọi thay đổi khác.
Infinitary chỉ đọc thư mục này từ nhánh mặc định của kho lưu trữ, nên một chỉnh sửa trên nhánh khác, hoặc một chỉnh sửa chưa được commit, không thay đổi gì.
Một tệp có thể mô tả một cài đặt hoặc một tự động hóa, nhưng không bao giờ duyệt điều gì thay bạn: một tự động hóa mới chờ bạn bật nó.

## Thư mục {#the-folder}

```
.infinitary/
  settings.json
  rules/
    weekly-tidy.json
    weekly-tidy.md
```

- `settings.json` đặt các cài đặt của riêng kho lưu trữ.
- Mỗi tự động hóa là một cặp tệp trong `rules`: một tệp `.json` chứa tên và thời điểm chạy, và một tệp `.md` chứa yêu cầu của nó.

Infinitary không đọc tệp nào khác trong thư mục, và nêu tên mọi tệp khác mà nó tìm thấy ở đó trên trang của dự án.
Tệp nào cũng không bắt buộc, và mỗi tệp chứa tối đa 64 KB văn bản.

## Cài đặt {#settings}

`settings.json` có thể đặt bốn cài đặt trên trang của một dự án trong **Cài đặt → Dự án**.
Mỗi cài đặt đều không bắt buộc:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

- `scope` là **Phạm vi** của dự án: công việc nào thuộc về nó, như thuyền phó của bạn đọc, tối đa 4.000 ký tự.
- `rigor` là **Độ kỹ lưỡng** của nó: `quick`, `standard` hoặc `reviewed`, tương ứng với **Nhanh**, **Mặc định** hoặc **Cẩn thận**.
  Các tác vụ mới trong dự án bắt đầu ở độ kỹ lưỡng này.
- `requireChecks` là **Yêu cầu các kiểm tra pull request**.
  `false` cho biết kho lưu trữ không chạy kiểm tra nào trên các pull request của nó, nên các thay đổi của nó được gộp mà không chờ kiểm tra.
- `workingBranch` là **Nhánh làm việc** của nó: nhánh mà công việc mới bắt đầu từ đó và đi vào đó.
  Bản thân tệp vẫn được đọc từ nhánh mặc định.

Một cài đặt mà tệp nêu ra sẽ hiển thị trên trang của dự án cùng với tệp và phiên bản mà nó lấy từ đó, và chỉ thay đổi được trong tệp.
Một cài đặt mà tệp bỏ qua vẫn do bạn thay đổi trong Cài đặt, và việc gỡ một cài đặt khỏi tệp sẽ đưa lại giá trị mà Cài đặt đã giữ.
Trong một dự án gồm nhiều kho lưu trữ, tệp của mỗi kho lưu trữ chỉ đặt các cài đặt của riêng nó.

## Tự động hóa {#automations}

Mỗi tự động hóa là hai tệp cùng tên, là khóa của nó: các từ gồm chữ thường và số, nối với nhau bằng dấu gạch nối, chẳng hạn `weekly-tidy`, tối đa 64 ký tự.

`rules/weekly-tidy.json` cho biết tên của nó, tối đa 80 ký tự, và thời điểm nó chạy:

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

`rules/weekly-tidy.md` là yêu cầu của nó, đúng như thuyền phó của bạn nhận được:

```md
List the tasks in this project that waited over a week.
Say which ones to drop.
```

`when` nhận một trong bốn loại, cũng là các lịch mà **Thiết lập** cung cấp, trừ **Khi có sự kiện xảy ra**:

| Loại | Trường | Ví dụ |
| --- | --- | --- |
| `every` | `minutes`, ít nhất 15 | `{ "kind": "every", "minutes": 60 }` |
| `daily` | `times`, và `timeZone` không bắt buộc | `{ "kind": "daily", "times": ["09:00", "17:30"] }` |
| `weekly` | `days`, `times`, và `timeZone` không bắt buộc | `{ "kind": "weekly", "days": ["monday", "thursday"], "times": ["08:00"] }` |
| `once` | `at`, một ngày giờ kèm độ lệch múi giờ | `{ "kind": "once", "at": "2027-03-01T09:00:00+01:00" }` |

- Giờ được viết theo đồng hồ 24 giờ, chẳng hạn `"17:30"`, và hai giờ trong cùng một ngày cách nhau ít nhất 15 phút.
- Các ngày được viết bằng tiếng Anh, chữ thường, từ `"sunday"` đến `"saturday"`.
- `timeZone` là một tên như `"America/New_York"`.
  Nếu không có, một tự động hóa hằng ngày hoặc hằng tuần chạy theo múi giờ của máy tính nơi thuyền phó của bạn hoạt động.

Infinitary liệt kê mỗi tự động hóa trong **Cài đặt → Tự động hóa** cùng với tệp và phiên bản mà nó lấy từ đó.
Một tự động hóa mới bắt đầu dưới dạng bản nháp và chỉ chạy khi bạn bật nó, như mọi tự động hóa khác (xem [Bật tự động hóa](/vi/automation/#turn-it-on)).
**Thiết lập** hiện tên, thời điểm và yêu cầu của nó nhưng không chỉnh sửa chúng: hãy thay đổi các tệp của nó.
Bạn vẫn có thể tạm dừng và tiếp tục nó.
Để xóa nó, hãy gỡ cả hai tệp khỏi nhánh mặc định.

## Khi nào một thay đổi có hiệu lực {#when-a-change-takes-effect}

- Một thay đổi do chính bạn gộp, bằng cách nhấp vào thẻ gộp của nó, có hiệu lực khi nó đã ở trên nhánh mặc định.
  Nếu nó đến nhánh mặc định từ nhánh làm việc của bạn trong một commit gộp duy nhất, nó sẽ chờ **Áp dụng**.
- Mọi thay đổi khác đều phải chờ, chẳng hạn một thay đổi do người khác gộp hoặc được gộp mà không hỏi bạn, hoặc được đẩy thẳng lên nhánh mặc định.
  Trang của dự án, hoặc trang của tự động hóa, hiện **Trước**, **Sau** và **Áp dụng**, và giữ những gì bạn đã duyệt cho đến khi bạn chọn **Áp dụng**.
- Khi bạn thêm một kho lưu trữ mà thư mục của nó đã đặt sẵn điều gì đó, các cài đặt của nó chờ **Áp dụng** và các tự động hóa của nó đến dưới dạng bản nháp.

Trước khi bạn gộp một thay đổi đối với thư mục, thẻ gộp của nó cho biết việc gộp sẽ làm gì, chẳng hạn “Gộp sẽ đặt độ kỹ lưỡng của kho lưu trữ này thành Cẩn thận.”

## Những gì vẫn ở trong Cài đặt {#what-stays-in-settings}

Một tệp không bao giờ có thể bật một tự động hóa, duyệt công việc, hay mở rộng những gì bất kỳ ai được phép làm.
Nhãn, **Nơi chuyển các thay đổi**, **Hỏi trước khi gộp**, **Thẻ quyết định**, giới hạn chi phí, các bí mật, và máy tính mà một dự án chạy trên đó vẫn nằm trong Cài đặt.
Một tệp nêu một trong những thứ này sẽ không được dùng, và trang của dự án nêu tên cài đặt mà nó đã cố đặt.

## Khi một tệp có vấn đề {#when-a-file-has-a-problem}

Một tệp Infinitary không dùng được, chẳng hạn một tệp không phải JSON hợp lệ, nêu một cài đặt mà Infinitary không biết, có một tệp tự động hóa thiếu tệp đi cùng, có yêu cầu trống hoặc chạy thường xuyên hơn 15 phút một lần, sẽ được nêu tên trên trang của dự án trong **Cài đặt → Dự án**, cùng với phiên bản mà Infinitary đã đọc.
Thuyền phó của bạn cũng báo cho bạn trong một ghi chú, một lần cho mỗi phiên bản có vấn đề.
Một vấn đề chỉ giữ lại tệp của chính nó: một tự động hóa giữ phiên bản đã áp dụng gần nhất, các cài đặt giữ phiên bản của chúng, và mọi thứ khác trong thư mục vẫn được áp dụng.

## Kiểm tra một tệp khi bạn viết nó {#check-a-file-as-you-write-it}

Một trình soạn thảo hiểu JSON Schema, chẳng hạn Visual Studio Code, sẽ kiểm tra một tệp và gợi ý các trường của nó khi tệp nêu lược đồ của nó trong `$schema`:

- `https://docs.getinfinitary.com/schemas/project-settings.schema.json` cho `settings.json`
- `https://docs.getinfinitary.com/schemas/project-rule.schema.json` cho tệp `.json` của mỗi tự động hóa

## Tiếp theo {#next}

- [Dự án](/vi/projects/): thêm một dự án và chọn cách các thay đổi của nó được gộp.
- [Tự động hóa](/vi/automation/): chạy một yêu cầu theo lịch.
