# OpenCode Workbench

[English](README.md)

OpenCode Workbench là tiện ích do [Luh3o](https://github.com/luh3o) phát triển cho OpenCode Desktop và giao diện dòng lệnh. Tiện ích hiển thị mức sử dụng ngữ cảnh, số token, tỷ lệ trúng bộ nhớ đệm, chi phí và tốc độ model ngay trong phiên làm việc.

[Cài đặt trên Windows](#cài-đặt-trên-windows) · [Ảnh giao diện](#ảnh-giao-diện) · [Cách dùng](#cách-dùng) · [Ghi nhận](#ghi-nhận)

![Bảng tổng hợp Workbench với tổng token, tỷ lệ trúng bộ nhớ đệm, bộ lọc ngày và biểu đồ chi phí 14 ngày](docs/images/desktop-overview.png)

*Bảng tổng hợp trên OpenCode Desktop. Số tiền cụ thể đã được che trong các ảnh.*

## Ảnh giao diện

| Ngữ cảnh | Tốc độ model |
| --- | --- |
| <img src="docs/images/desktop-context.png" width="360" alt="Chi tiết mức sử dụng ngữ cảnh, token đầu vào, đầu ra và tỷ lệ trúng bộ nhớ đệm"> | <img src="docs/images/desktop-speed.png" width="360" alt="Thống kê tốc độ trung bình, cao nhất, gần nhất và biểu đồ tốc độ cùng tỷ lệ trúng bộ nhớ đệm"> |
| Bấm **vòng ngữ cảnh** để xem dung lượng đã dùng, số token và bộ nhớ đệm. Chọn **Mở bảng thống kê → Tổng quan** để xem số liệu của nhiều phiên. | Bấm **đồng hồ cạnh `tok/s`** để xem tốc độ trung bình, cao nhất, gần nhất và biểu đồ theo từng lượt. |

### Viền sáng khi xử lý

Ba chế độ được quay trực tiếp trên OpenCode Desktop. Nội dung chat và tên phiên đã được che. Để thử, vào **Cài đặt Workbench → Hiệu ứng**, chọn **Vùng đặt viền sáng** rồi bật **Xem thử**.

#### Vùng tin nhắn

![Viền sáng chạy quanh vùng tin nhắn phía trên ô nhập](docs/images/desktop-beam-messages.gif)

#### Toàn khung làm việc

![Viền sáng chạy quanh mép ngoài của toàn khung làm việc](docs/images/desktop-beam-working-frame.gif)

#### Thanh bên

![Viền sáng chạy quanh toàn bộ mép thanh bên trái](docs/images/desktop-beam-sidebar.gif)

## Cài đặt trên Windows

Bạn cần Git, PowerShell và OpenCode. Để dùng các tính năng Desktop, hãy dùng bản hỗ trợ API plugin giao diện thử nghiệm 1.22.

Chạy trong PowerShell:

```powershell
$workbenchSource = Join-Path $env:USERPROFILE 'opencode-workbench'
git clone https://github.com/luh3o/opencode-workbench.git $workbenchSource
$workbenchPlugins = Join-Path $env:USERPROFILE '.config\opencode\plugins'
New-Item -ItemType Directory -Path $workbenchPlugins -Force | Out-Null
New-Item -ItemType Junction -Path (Join-Path $workbenchPlugins 'opencode-workbench') -Target $workbenchSource
```

Nếu Workbench đã được liên kết trong thư mục tiện ích OpenCode, dùng tiếp liên kết đó và bỏ qua các lệnh trên để tránh cài trùng.

1. Trong OpenCode Desktop, vào **Cài đặt → Tiện ích mở rộng → Plugin** và bật **OpenCode Workbench**. Nếu chưa thấy tiện ích, hãy tải lại hoặc mở lại Desktop.
2. Nếu muốn dùng viền sáng, cấp quyền `shaders` khi ứng dụng hỏi. Sau khi cập nhật, Desktop có thể yêu cầu duyệt lại các tệp mới.
3. Để cập nhật bản đã tải bằng Git, chạy `git pull` trong thư mục mã nguồn rồi tải lại tiện ích.

Nếu nâng cấp từ bản Workbench đầu tiên, hãy chọn **Sao chép cài đặt JSON** trước khi cập nhật. Sau khi tải lại, bật **OpenCode Workbench** nếu được hỏi rồi chọn **Nhập cài đặt JSON** để khôi phục tùy chọn hiển thị và hiệu ứng.

## Cách dùng

| Vị trí | Thao tác |
| --- | --- |
| Thanh tiêu đề Desktop | Bấm biểu tượng thanh trượt ở góc trên bên phải để vào thẳng cài đặt Workbench. |
| Thanh ô nhập Desktop | Bấm vòng ngữ cảnh để xem token và bộ nhớ đệm. Bấm đồng hồ cạnh `tok/s` để xem thống kê tốc độ. |
| Bảng lệnh hoặc ô nhập Desktop | Chọn **Workbench: Mở bảng thống kê**, hoặc gõ `/workbench` trong ô nhập. |
| Cài đặt Workbench | Chọn vùng đặt viền, bảng màu, tốc độ và độ dày. Bấm **Xem thử** để xem hiệu ứng trước khi gửi tin nhắn. |
| Giao diện dòng lệnh | Gõ `/workbench` hoặc `/usage` để xem bảng thống kê. |

Vòng ngữ cảnh trên Desktop có màu xanh lá khi dùng dưới 50%, cam từ 50% và đỏ từ 90%. Tốc độ có màu cam dưới 25 tok/s, theo màu chữ giao diện từ 25 đến dưới 60 tok/s và xanh lá từ 60 tok/s. Tốc độ là ước tính từ dữ liệu các tin nhắn gần đây và chỉ hiện khi có dữ liệu. Viền sáng chỉ có trên Desktop và tuân theo cài đặt giảm chuyển động.

## Xử lý sự cố

- **Không thấy tiện ích:** Kiểm tra liên kết trỏ vào thư mục đã tải, có `package.json` và `gui/plugin.toml`, rồi mở lại OpenCode.
- **Không thấy viền sáng:** Bật hiệu ứng và cấp quyền `shaders`. Khi bật chế độ giảm chuyển động, hiệu ứng sẽ tạm dừng.
- **Gỡ tiện ích:** Tắt tiện ích trong OpenCode. Để bỏ đăng ký, dùng File Explorer xóa liên kết `opencode-workbench` trong `.config\opencode\plugins`. Thư mục mã nguồn đã tải nằm riêng.

## Phát triển

Dùng Node.js 26 và npm. Trong thư mục mã nguồn, chạy `npm ci`, `npm test` và `npm run typecheck`.

## Ghi nhận

Dự án lấy cảm hứng từ [AGY Powertools](https://github.com/WhiteBr1ck/agy-powertools), tiện ích gốc do WhiteBr1ck phát triển cho Antigravity. OpenCode Workbench được viết cho API plugin của OpenCode.

## Giấy phép

[MIT](LICENSE)
