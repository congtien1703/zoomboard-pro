# Chính sách Bảo mật (Security Policy)

## Kiến trúc bảo mật của ZoomBoard Pro

- **100% Client-Side (Local-First):** Dự án không có backend lưu trữ dữ liệu người dùng. Mọi bảng giảng dạy được lưu cục bộ trên trình duyệt qua `localStorage`.
- **Chống XSS & Injection:**
  - Áp dụng `Content-Security-Policy` chặt (`script-src 'self'`, `object-src 'none'`, giới hạn `frame-src` chỉ YouTube & Google Drive).
  - Áp dụng `X-Frame-Options: SAMEORIGIN` và `X-Content-Type-Options: nosniff`.
  - Mọi nội dung rich text đều được lọc qua `sanitizeRichHtml`, dữ liệu `.JSON` qua `safeJsonParse` (chặn prototype pollution) và `validateProjectPayload`, ảnh tải lên/nhập vào chỉ chấp nhận định dạng ảnh raster hợp lệ (`png`, `jpeg`, `webp`, `gif`).

## Báo cáo lỗ hổng bảo mật

Nếu bạn phát hiện bất kỳ lỗ hổng bảo mật nào, vui lòng **không** công khai trực tiếp trên Issue công cộng. Hãy liên hệ riêng qua mục **Security Advisories** trên GitHub của repository này để chúng tôi kiểm tra và khắc phục nhanh nhất.
