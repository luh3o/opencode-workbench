<p align="center">
  <img src="docs/images/workbench-mark.svg" width="100" height="100" alt="OpenCode Workbench">
</p>

<h1 align="center">OpenCode Workbench</h1>

<p align="center"><strong>Theo dõi ngữ cảnh, tốc độ model và chi phí ngay trong OpenCode.</strong></p>

<p align="center">Bấm để xem chi tiết phiên hoặc mở bảng tổng hợp nhiều phiên. Trên Desktop, viền sáng báo khi OpenCode đang xử lý.</p>

<p align="center">
  <a href="#cài-đặt-trên-windows"><img src="https://img.shields.io/badge/OpenCode-Desktop%20%2B%20TUI-3b5b82" alt="OpenCode Desktop and TUI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2e705e" alt="MIT License"></a>
</p>

<p align="center">
  <a href="#cài-đặt-trên-windows">Cài đặt</a> ·
  <a href="#cách-dùng">Cách dùng</a> ·
  <a href="#ảnh-giao-diện">Ảnh giao diện</a> ·
  <a href="README.md">English</a>
</p>

![Bảng tổng hợp Workbench với tổng token, tỷ lệ trúng bộ nhớ đệm, bộ lọc ngày và biểu đồ chi phí 14 ngày](docs/images/desktop-overview.png)

*Bảng tổng hợp trên OpenCode Desktop. Số tiền cụ thể đã được che trong các ảnh.*

## Tính năng mới

- **Ngân sách chi phí:** đặt ngân sách ngày hoặc tháng bằng USD (0 là tắt); chip vàng hiện ở 80% và chip đỏ ở 100% gần ô nhập.
- **Chế độ nhẹ:** tắt viền sáng động và giảm cỡ ảnh nền; hiệu ứng cũng tự dừng khi cửa sổ bị ẩn.
- **Báo khi phiên nền xong:** nhận thông báo hệ thống khi một phiên bạn không đang mở chạy xong.
- **Xuất báo cáo:** xuất khung Tổng quan hiện tại dạng CSV hoặc Markdown.
- **Biểu đồ phong phú hơn:** đổi biểu đồ 14 ngày giữa chi phí và token, so sánh 7 ngày qua với 7 ngày trước.
- **Tìm kiếm dễ hơn:** dừng tìm giữa chừng, xem tiến độ và số kết quả của từng phiên.
- **Git tiện hơn:** sao chép tên nhánh hoặc đường dẫn worktree, mở phiên nháp trong bất kỳ worktree nào.
- **Giao diện dòng lệnh đầy đủ hơn:** chi phí hôm nay, chi tiết token và các phiên đang chạy hoặc chờ.
- **Cài đặt gọn hơn:** chia nhóm theo mục đích, nút mở bảng thống kê ở đầu trang và hỏi xác nhận trước khi khôi phục mặc định.

## Cài đặt trên Windows

Bạn cần Git, PowerShell và OpenCode. Để dùng các tính năng Desktop, hãy dùng bản hỗ trợ API plugin giao diện thử nghiệm 1.22.

Nếu Workbench đã được liên kết trong thư mục tiện ích OpenCode, dùng tiếp liên kết đó và bỏ qua các lệnh trên để tránh cài trùng.

Chạy trong PowerShell:

```powershell
$workbenchSource = Join-Path $env:USERPROFILE 'opencode-workbench'
git clone https://github.com/luh3o/opencode-workbench.git $workbenchSource
$workbenchPlugins = Join-Path $env:USERPROFILE '.config\opencode\plugins'
New-Item -ItemType Directory -Path $workbenchPlugins -Force | Out-Null
New-Item -ItemType Junction -Path (Join-Path $workbenchPlugins 'opencode-workbench') -Target $workbenchSource
```

1. Trong OpenCode Desktop, vào **Cài đặt → Tiện ích mở rộng → Plugin** và bật **OpenCode Workbench**. Nếu chưa thấy tiện ích, hãy tải lại hoặc mở lại Desktop.
2. Nếu muốn dùng viền sáng, cấp quyền `shaders` khi ứng dụng hỏi. Sau khi cập nhật, Desktop có thể yêu cầu duyệt lại các tệp mới.
3. Để cập nhật bản đã tải bằng Git, chạy `git pull` trong thư mục mã nguồn rồi tải lại tiện ích.

Nếu nâng cấp từ bản Workbench đầu tiên, hãy chọn **Sao chép cài đặt JSON** trước khi cập nhật. Sau khi tải lại, bật **OpenCode Workbench** nếu được hỏi rồi chọn **Nhập cài đặt JSON** để khôi phục tùy chọn hiển thị và hiệu ứng.

## Cách dùng

- **Cài đặt trên Desktop.** Bấm biểu tượng thanh trượt ở góc trên bên phải để mở cài đặt Workbench, chia thành **Giao diện & bảng** (mật độ bảng, thẻ tóm tắt, ảnh nền và độ mờ), **Thanh nhập & hội thoại** (vòng ngữ cảnh, thống kê dưới tin nhắn, tốc độ), **Hiệu năng & cảnh báo** (chế độ nhẹ, thông báo, ngân sách ngày/tháng) và **Hiệu ứng viền sáng**. Nút trên đầu trang mở thẳng bảng thống kê, còn **Khôi phục mặc định** hỏi xác nhận trước khi đổi.
- **Chủ đề.** Chọn một trong sáu chủ đề Workbench trong **Cài đặt › Giao diện**: Ocean, Sunset, Midnight, Matcha, Rose và Lavender (mỗi chủ đề có bản sáng và tối).
- **Ảnh nền.** Trong **Cài đặt Workbench → Giao diện & bảng**, bấm **Chọn ảnh…** để mở hộp thoại chọn tệp của hệ điều hành (PNG, JPG, WebP, GIF, BMP, SVG). OpenCode chỉ cho plugin đọc tệp nằm trong thư mục làm việc đang mở, nên ảnh cần nằm trong thư mục dự án; khi đó ảnh được chép vào thư mục dữ liệu của plugin (tối đa khoảng 3 MB) và vẫn còn sau khi khởi động lại, còn cài đặt chỉ giữ một tham chiếu ngắn; khi xuất cài đặt, ảnh được nhúng dạng data URL. Ảnh ngoài thư mục làm việc sẽ báo lỗi rõ ràng — hãy chép ảnh vào thư mục dự án hoặc dùng nút **Dán URL…** cho URL `http(s)`, data URL `data:image/...` hay đường dẫn tương đối (ví dụ `assets/bg.jpg`). Ảnh phủ toàn cửa sổ, chỉnh **Độ mờ ảnh nền** 5–80% (mặc định 15%) và bấm **Xóa ảnh** để tắt.
- **Xem nhanh.** Bấm nút Workbench trên thanh tiêu đề để xem nhanh chi phí, token, số phiên và số tác vụ đang chạy hoặc chờ phản hồi trong khoảng đã chọn. Huy hiệu ứng dụng đếm các phiên chạy nền đã xong khi bạn vắng mặt cho tới khi bạn mở chúng.
- **Nhẹ hơn & cảnh báo.** Trong cài đặt Workbench, **Chế độ nhẹ** tắt viền sáng động và giảm cỡ ảnh nền để tiết kiệm bộ nhớ; viền sáng cũng tự dừng khi cửa sổ bị ẩn. **Báo khi phiên nền xong** hiện thông báo hệ thống cho phiên bạn không đang mở. Đặt **ngân sách ngày** hoặc **tháng** (USD, 0 là tắt) để thấy chip vàng ở 80% và chip đỏ ở 100% gần ô nhập.
- **Bảng tổng hợp trên Desktop.** Gõ `/workbench` trong ô nhập hoặc chọn **Workbench: Mở bảng thống kê** trong bảng lệnh. Bảng có ba thẻ **Phiên**, **Tổng quan** và **Hoạt động**.
- **Tổng quan.** Lọc theo Hôm nay, 7 ngày, 30 ngày hoặc tất cả, xem tổng số, ô **Hôm nay**, biểu đồ chi phí 14 ngày, mức sử dụng theo dự án, theo nhà cung cấp và theo tác nhân. Chi phí hôm nay, thẻ “Hôm nay” và biểu đồ lấy từ thống kê theo từng bước của OpenCode, nên phiên kéo dài nhiều ngày được tính đúng vào ngày từng bước phát sinh. Mở một dự án để xem mức sử dụng và chuyển đến phiên gần đây. Tìm trong các phiên gần đây, kể cả lệnh và kết quả terminal, tải thêm phiên và thêm kết quả khi cần, có nút **Dừng tìm**, tiến độ và số kết quả. Đổi biểu đồ 14 ngày giữa chi phí và token, so sánh 7 ngày qua với 7 ngày trước, và xuất khung đang xem dạng **CSV** hoặc **Markdown**.
- **Hoạt động.** Xem phiên đang chạy và phiên con, phiên chờ cấp quyền hoặc chờ trả lời, phiên chạy nền vừa hoàn tất và các lỗi gần đây.
- **Chi tiết phiên.** Mở mục lục để nhảy tới lời nhắn, tìm trong mục lục hoặc tìm toàn văn cuộc trò chuyện. Sắp xếp các lượt gần đây theo chi phí, lọc theo model, khoảng thời gian hoặc lượt lỗi, hay sao chép cuộc trò chuyện dạng Markdown. Mở **Nhánh Git** để xem nhánh hiện tại, lọc nhánh, sao chép tên nhánh, liệt kê worktree của dự án với nút **Sao chép** và **Mở phiên nháp**, xem các thay đổi trong thư mục làm việc và bấm một tệp để xem diff chỉ đọc. Gần ô nhập có thư mục làm việc, nhánh Git, tiến độ danh sách việc (ẩn khi xong hết) và cảnh báo hạn mức OpenCode Go khi có dữ liệu.
- **Viền sáng trên Desktop.** Trong cài đặt Workbench, mở **Hiệu ứng viền sáng** để chọn vùng đặt viền, bảng màu (Gemini, Cực quang, Nhiều màu, Neon, Pastel, Than hồng, Băng), kiểu viền (Chạy vòng hoặc Nhịp thở), tốc độ và độ dày. Bật **Xem thử** để xem hiệu ứng.
- **Tin nhắn & tổng quan.** Dưới mỗi tin nhắn là các chip màu cho token vào/ra, suy luận, cache, chi phí và số bước. Đầu phiên giữ nguyên của OpenCode nên nút xem ngữ cảnh mặc định không bị thay đổi. Tổng quan có thêm vòng tròn tỉ lệ cache và tô màu cho ô cache.
- **Giao diện dòng lệnh.** Gõ `/workbench` hoặc `/usage` để mở bảng thống kê. Trang này có thêm chi phí hôm nay, chi tiết token (vào, ra, suy luận, cache đọc và ghi) và danh sách phiên đang chạy hoặc chờ bạn.

Vòng ngữ cảnh trên Desktop có màu xanh lá khi dùng dưới 50%, cam từ 50% và đỏ từ 90%. Tốc độ có màu cam dưới 25 tok/s, theo màu chữ giao diện từ 25 đến dưới 60 tok/s và xanh lá từ 60 tok/s. Tốc độ là ước tính từ dữ liệu các tin nhắn gần đây và chỉ hiện khi có dữ liệu. Viền sáng chỉ có trên Desktop và tuân theo cài đặt giảm chuyển động.

## Ảnh giao diện

### Ngữ cảnh

Bấm vòng ngữ cảnh để xem số token và tỷ lệ trúng bộ nhớ đệm. Chọn **Mở bảng thống kê → Tổng quan** để xem số liệu của nhiều phiên.

<img src="docs/images/desktop-context.png" width="360" alt="Ngữ cảnh · OpenCode Workbench">

### Tốc độ model

Bấm đồng hồ cạnh `tok/s` để xem tốc độ gần nhất, trung bình, cao nhất và biểu đồ tốc độ cùng tỷ lệ trúng bộ nhớ đệm.

<img src="docs/images/desktop-speed.png" width="360" alt="Tốc độ model · OpenCode Workbench">

### Viền sáng khi xử lý

Ba chế độ được quay trực tiếp trên OpenCode Desktop. Nội dung chat và tên phiên đã được che. Để thử, vào **Cài đặt Workbench → Hiệu ứng**, chọn **Vùng đặt viền sáng** rồi bật **Xem thử**.

#### Vùng tin nhắn

![Viền sáng chạy quanh vùng tin nhắn phía trên ô nhập](docs/images/desktop-beam-messages.gif)

#### Toàn khung làm việc

![Viền sáng chạy quanh mép ngoài của toàn khung làm việc](docs/images/desktop-beam-working-frame.gif)

#### Thanh bên

![Viền sáng chạy quanh toàn bộ mép thanh bên trái](docs/images/desktop-beam-sidebar.gif)

## Xử lý sự cố

- **Không thấy tiện ích:** Kiểm tra liên kết trỏ vào thư mục đã tải, có `package.json` và `gui/plugin.toml`, rồi mở lại OpenCode.
- **Không thấy viền sáng:** Bật hiệu ứng và cấp quyền `shaders`. Khi bật chế độ giảm chuyển động, hiệu ứng sẽ tạm dừng.
- **Gỡ tiện ích:** Tắt tiện ích trong OpenCode. Để bỏ đăng ký, dùng File Explorer xóa liên kết `opencode-workbench` trong `.config\opencode\plugins`. Thư mục mã nguồn đã tải nằm riêng.

## Phát triển

Dùng Node.js 26 và npm. Trong thư mục mã nguồn, chạy `npm ci`, `npm test` và `npm run typecheck`.

## Ghi nhận

OpenCode Workbench do [Luh3o](https://github.com/luh3o) phát triển.

Dự án lấy cảm hứng từ [AGY Powertools](https://github.com/WhiteBr1ck/agy-powertools), tiện ích gốc do WhiteBr1ck phát triển cho Antigravity. OpenCode Workbench được viết cho API plugin của OpenCode.

## Giấy phép

[MIT](LICENSE)
