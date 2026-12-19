# OpenCode Workbench

[English](README.md)

OpenCode Workbench là tiện ích do [Luh3o](https://github.com/luh3o) phát triển cho OpenCode Desktop và giao diện dòng lệnh. Tiện ích hiển thị mức sử dụng ngữ cảnh, số token, tỷ lệ trúng bộ nhớ đệm, chi phí và tốc độ model ngay trong phiên làm việc.

Dự án lấy cảm hứng từ [AGY Powertools](https://github.com/WhiteBr1ck/agy-powertools), tiện ích gốc do WhiteBr1ck phát triển cho Antigravity. OpenCode Workbench được viết cho API plugin của OpenCode.

## Cài đặt trên Windows

Dùng bản OpenCode v2 mới. Các tính năng Desktop cần hỗ trợ giao diện plugin thử nghiệm 1.22. Bạn cần có quyền truy cập kho GitHub để tải mã nguồn.

Chạy trong PowerShell:

```powershell
$workbenchSource = Join-Path $env:USERPROFILE 'opencode-workbench'
git clone https://github.com/luh3o/opencode-workbench.git $workbenchSource
$workbenchPlugins = Join-Path $env:USERPROFILE '.config\opencode\plugins'
New-Item -ItemType Directory -Path $workbenchPlugins -Force | Out-Null
New-Item -ItemType Junction -Path (Join-Path $workbenchPlugins 'opencode-workbench') -Target $workbenchSource
```

Nếu đã liên kết dự án dưới tên `opencode-powertools`, dùng tiếp liên kết đó và bỏ qua các lệnh trên. Thêm liên kết thứ hai có thể khiến OpenCode nhận cùng một tiện ích hai lần.

1. Trong OpenCode Desktop, vào **Cài đặt → Tiện ích mở rộng → Plugin** và bật **OpenCode Workbench**. Nếu chưa thấy tiện ích, hãy tải lại hoặc mở lại Desktop.
2. Nếu muốn dùng viền sáng, cấp quyền `shaders` khi ứng dụng hỏi. Sau khi cập nhật, Desktop có thể yêu cầu duyệt lại các tệp mới.
3. Để cập nhật bản đã tải bằng Git, chạy `git pull` trong thư mục mã nguồn rồi tải lại tiện ích.

## Cách dùng

| Vị trí | Thao tác |
| --- | --- |
| Thanh tiêu đề Desktop | Bấm biểu tượng thanh trượt ở góc trên bên phải để vào thẳng cài đặt Workbench. |
| Thanh ô nhập Desktop | Bấm vòng ngữ cảnh để xem token và bộ nhớ đệm. Bấm đồng hồ cạnh `tok/s` để xem thống kê tốc độ. |
| Bảng lệnh hoặc ô nhập Desktop | Chọn **Workbench: Mở bảng thống kê** hoặc gõ `/powertools`. |
| Cài đặt Workbench | Chọn vùng đặt viền, bảng màu, tốc độ và độ dày. Bấm **Xem thử** để xem hiệu ứng trước khi gửi tin nhắn. |
| Giao diện dòng lệnh | Mở OpenCode và gõ `/powertools` hoặc `/usage` để xem bảng thống kê. |

Vòng ngữ cảnh trên Desktop có màu xanh lá khi dùng dưới 50%, cam từ 50% và đỏ từ 90%. Tốc độ có màu cam dưới 25 tok/s, theo màu chữ giao diện từ 25 đến dưới 60 tok/s và xanh lá từ 60 tok/s. Tốc độ là ước tính từ dữ liệu các tin nhắn gần đây và chỉ hiện khi có dữ liệu. Viền sáng chỉ có trên Desktop và tuân theo cài đặt giảm chuyển động.

## Phát triển

Dùng Node.js 26 và npm. Trong thư mục mã nguồn, chạy `npm ci`, `npm test` và `npm run typecheck`.

## Giấy phép

[MIT](LICENSE)
