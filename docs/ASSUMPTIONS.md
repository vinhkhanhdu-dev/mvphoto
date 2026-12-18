# AI Four Seasons — Giả định và quyết định chưa xác nhận

Mỗi mục ghi rõ: giả định đang dùng, lý do, và việc gì phụ thuộc vào nó. Mục nào được chủ dự án xác nhận thì chuyển sang phần "Đã quyết định".

## Chờ quyết định

### A3. Thiết bị đo
- **Giả định:** chưa có thiết bị nào. Đặc tả cần tối thiểu một máy tầm trung và một máy flagship.
- **Phụ thuộc:** M5, và mọi con số hiệu năng.

### A4. Bộ ảnh thử
- **Giả định:** chủ dự án cung cấp bộ ảnh có quyền sử dụng (đặc tả: 100 ảnh).
- Không đưa ảnh vào repo công khai. Bộ ảnh để ở thư mục ngoài repo, mỗi ảnh có mã riêng.

### A6. Mức bảo vệ chủ thể
- **Đang làm:** giữ nguyên tuyệt đối pixel người. Không ánh sáng mùa, không hạt rơi trên người. Chưa có tuỳ chọn "ánh sáng mùa nhẹ trên người"; chỉ thêm nếu chủ dự án muốn.

### A7. Phạm vi "mùa"
- **Giả định:** Classic chỉ đổi màu, ánh sáng và thêm hạt rơi; không vẽ thêm vật thể như cây mới, tuyết dày hay hoa thật.
- Muốn đổi loại cây hoặc vẽ cảnh mới thì cần AI tạo ảnh (M6) hoặc AI đám mây (A1).

## Đã quyết định
- **A1. Ảnh rời khỏi máy** (2026-12-18): giữ "Vẽ lại bằng AI" và phần 5 làm tính năng riêng, người dùng tự bấm. Ngay trên nút có dòng "Ảnh sẽ được gửi qua Internet tới OpenAI…". Bốn mùa trên máy không gửi ảnh đi.
- **A5. Giấy phép model** (2026-12-18): cả 4 model card chính thức của Google (Multiclass Segmentation, BlazeFace short range, Face Mesh V2, Blendshape V2) đều ghi Apache License 2.0. Model được đóng gói vào app, kèm bản giấy phép. Xem [MODEL_EVALUATION.md](MODEL_EVALUATION.md).
- **A2. Công nghệ** (2026-12-18): giữ React/WebGL trong Capacitor, tích hợp bốn mùa vào KVPhoto hiện có, không viết lại thành Kotlin/Compose. Đặc tả đã viết lại theo hướng này ở [REQUIREMENTS.md](REQUIREMENTS.md).
- Phiên bản phát hành gần nhất: 0.13.0.
- App KVPhoto Admin là ứng dụng nội bộ, không phát hành.
