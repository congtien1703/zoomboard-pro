# Đóng góp cho ZoomBoard Pro

Cảm ơn bạn đã quan tâm và muốn đóng góp cho **ZoomBoard Pro**!

## Nguyên tắc kỹ thuật của dự án

1. **Zero Dependencies:** Giữ ứng dụng thuần HTML5 / CSS3 / Vanilla ES Modules, không thêm framework hay bundler nặng.
2. **Mượt 60fps:** Không rebuild toàn bộ DOM hay SVG khi đang kéo thả, gõ chữ hoặc đổi màu; ưu tiên cập nhật trực tiếp theo `requestAnimationFrame`.
3. **100% Local-First & An toàn:** Không gửi dữ liệu bảng lên server ngoài. Mọi dữ liệu nhập từ người dùng hoặc tệp `.JSON` đều phải đi qua `validateProjectPayload`, `sanitizeColor`, và `sanitizeRichHtml`.
4. **Sạch code:** Xóa bỏ tính năng nào thì dọn sạch toàn bộ HTML, CSS và JS liên quan, không để code chết.

## Quy trình gửi Pull Request

1. **Fork** repository này và tạo nhánh mới từ `main`:
   ```bash
   git checkout -b feat/ten-tinh-nang
   ```
2. Kiểm tra cú pháp JavaScript trước khi commit:
   ```bash
   node --check app.js && node --check templates.js && node --check simulator.js
   ```
3. Mở **Pull Request** mô tả rõ thay đổi, ảnh/video minh họa (nếu là thay đổi giao diện) và cách kiểm thử.

## Báo lỗi hoặc đề xuất tính năng

Vui lòng sử dụng mẫu **Bug Report** hoặc **Feature Request** trong mục [GitHub Issues](https://github.com/congtien1703/zoomboard-pro/issues).
