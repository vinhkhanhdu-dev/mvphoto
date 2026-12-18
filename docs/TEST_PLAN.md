# Kế hoạch và kết quả kiểm thử — Bốn mùa

## Cách chạy

- Kiểm tra kiểu: `npx tsc -b`
- Test tự động: `npm test` (vitest)
- APK: `npm run apk` (cần JDK 21 và Android SDK, xem README)
- Test trên trình duyệt: chạy `npx vite`, mở trang, rồi làm theo các bước ở mục "Test trên trình duyệt".

## Test tự động

| File | Kiểm tra |
|---|---|
| `src/engine/protect.test.ts` | Mặt nạ người: chắc chắn là người thì giữ trọn, nền thì để tự do, viền mềm, thêm tóc. Cọ giữ và cọ cho đổi: đúng bán kính, phủ cả đoạn giữa hai điểm, đúng thứ tự, không sửa mặt nạ gốc. Tỉ lệ giữ. Năm trạng thái kiểm tra mặt nạ. |
| `src/engine/season.test.ts` | Thứ tự mùa khớp shader. Bốn cấu hình hợp lệ, đúng phiên bản schema, mỗi mùa một kiểu riêng. Cấu hình sai phiên bản hoặc sai màu bị từ chối. Mảng uniform đúng kích thước. Chỉnh sửa lưu từ trước vẫn mở được. |

## Test trên trình duyệt

Ảnh thử: `season-test.jpg` (một người trước hồ và núi, 1600×1000) và `in.png` (phong cảnh không người). Đây là ảnh nội bộ, không đưa vào repo. Bộ 100 ảnh có quyền sử dụng vẫn đang chờ (A4).

### Giữ nguyên điểm ảnh người (M3)

**Cách làm:**
- Render mỗi ảnh ở 768 px, lần lượt không có mùa và với từng mùa trong bốn mùa.
- So từng điểm ảnh ở những chỗ mà mọi texel mặt nạ xung quanh đều bằng 255.
- Ở những chỗ người không bị giữ, so ảnh render mới với ảnh render bằng shader cũ (bản 0.13.0) để chắc phần nền không đổi.

| Ảnh | Mùa | Điểm ảnh giữ | Khác ảnh gốc | Điểm ảnh nền | Khác bản 0.13.0 |
|---|---|---|---|---|---|
| season-test.jpg | Xuân | 66.768 | 0 | 290.707 | 4 điểm, lệch tối đa 1/255 |
| | Hạ | 66.768 | 0 | 290.707 | 1 điểm, lệch 1/255 |
| | Thu | 66.768 | 0 | 290.707 | 3 điểm, lệch 1/255 |
| | Đông | 66.768 | 0 | 290.707 | 1 điểm, lệch 1/255 |
| in.png | cả bốn mùa | 12.908 | 0 | 348.004 | 1–3 điểm, lệch 1/255 |

Kết quả: vùng giữ không đổi một điểm ảnh nào ở cả bốn mùa, kể cả hạt rơi và nắng hạ. Phần nền giống bản cũ, chỉ lệch do làm tròn số. Đã xem tận mắt: không có tuyết hay cánh hoa trên người.

### Xoay ảnh theo EXIF (M1)

Tạo JPEG 40×20 (nửa trái đỏ, nửa phải xanh), gắn thẻ Orientation, rồi giải mã bằng `createImageBitmap` như app.

| Orientation | Kích thước | Góc trên trái | Góc dưới phải | Đúng |
|---|---|---|---|---|
| 1 | 40×20 | đỏ | xanh | ✓ |
| 3 (180°) | 40×20 | xanh | đỏ | ✓ |
| 6 (90° theo chiều kim đồng hồ) | 20×40 | đỏ | xanh | ✓ |
| 8 (270°) | 20×40 | xanh | đỏ | ✓ |

File hỏng bị trình duyệt từ chối (`InvalidStateError`). App báo "Không đọc được …" như đã có. WebView Android cũng dùng Chromium nhưng chưa thử trên máy.

### Model nằm sẵn trong app (M1)

- Khi phân tích ảnh, trình duyệt chỉ tải `/mediapipe/models/face_landmarker.task` và `/mediapipe/models/selfie_multiclass_256x256.tflite` từ chính trang. Không có yêu cầu nào tới `storage.googleapis.com`.
- APK có `assets/public/mediapipe/models/` gồm hai model và `LICENSE`.

### Màn sửa vùng giữ nguyên (M2)

| Bước | Kết quả |
|---|---|
| Chọn Đông trên ảnh có người | Bảng ghi "Giữ nguyên 1 người (20% ảnh)…" |
| Bấm "Sửa vùng giữ nguyên" | Vùng giữ hiện màu xanh; có cọ Giữ nguyên, Cho đổi mùa, Cỡ cọ, Về vùng AI tìm, Xong |
| Tô "Cho đổi mùa" lên tay áo | Vệt đó hết xanh, mùa phủ lên |
| Tô "Giữ nguyên" lên núi | Vệt đó chuyển xanh, không đổi mùa |
| Hoàn tác | Bỏ đúng một nét (còn "1 nét") |
| Về vùng AI tìm | Bỏ hết nét, nút tự tắt |
| Mạng trong lúc dùng | Chỉ `localhost` |
| Ảnh phong cảnh `in.png` | Có 4,3% ảnh bị giữ do AI nhầm núi, đá là người. Trạng thái `no-faces` (có test tự động) sẽ hiện cảnh báo "không thấy khuôn mặt nào…". Chưa thử bằng giao diện. |

"Vẽ lại bằng AI" hiện dòng "Ảnh sẽ được gửi qua Internet tới OpenAI…" ngay trên nút.

## Thiết bị đã thử

| Thiết bị | Android | Kết quả |
|---|---|---|
| (chưa có) | | Chờ thiết bị (A3). Chưa thử bật chế độ máy bay trên điện thoại. |

## Còn phải làm

- Thử trên điện thoại thật: chế độ máy bay, ảnh 50 MP, 20 ảnh liên tiếp (M4, M5).
- Bộ 100 ảnh thử (A4).
