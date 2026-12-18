# AI Four Seasons — Kế hoạch triển khai trong KVPhoto

Tài liệu này áp bản đặc tả "AI Four Seasons" vào ứng dụng KVPhoto hiện có. Nó gồm ba phần:

- Báo cáo khảo sát (Milestone 0).
- Đánh giá khả thi từng yêu cầu.
- Kế hoạch các milestone còn lại.

Đặc tả đã viết lại cho KVPhoto nằm ở [REQUIREMENTS.md](REQUIREMENTS.md). Các giả định chưa được xác nhận nằm ở [ASSUMPTIONS.md](ASSUMPTIONS.md).

Trạng thái: **M0–M3 xong trên máy tính (2026-12-18), chưa thử trên điện thoại. M4–M7 chưa bắt đầu.**

## 1. Khảo sát repository (Milestone 0)

### 1.1. Hiện trạng

| Hạng mục | Thực tế trong repo |
|---|---|
| Ứng dụng | KVPhoto, trình chỉnh ảnh chân dung, chạy trên trình duyệt và Android. Đã phát hành 0.13.0. |
| Công nghệ | React 19, TypeScript, Vite 8, zustand, WebGL2. Bản Android là Capacitor 9 (WebView). Phần Java gốc chỉ dùng cho kết nối máy ảnh/điện thoại (`android/.../tether`). |
| Android | Package `com.editphoto.app` (bản `customer`) và `com.editphoto.app.admin` (bản nội bộ `admin`). minSdk 26, compile/target SDK 37. versionCode = major·10000 + minor·100 + patch. |
| Build | `npm run apk` build thành công bản 0.13.0 ngày 2026-12-18. Ký V2, chứng chỉ SHA-256 `fd608dae…c93b`. |
| Test | Vitest: 8 file, 65 test, tất cả qua. Android chỉ có test mẫu của Capacitor, chưa có instrumentation test. |
| Thiết bị | Không có máy Android nào cắm vào máy build (`adb devices` trống). Chưa đo được gì trên máy thật. |
| Nhận diện | MediaPipe Tasks Vision 1.4 chạy WASM trong WebView. Có sẵn cơ chế thử GPU trước, lỗi thì quay về CPU. |
| Model | Hai model, tải lần đầu từ `storage.googleapis.com/mediapipe-models` rồi lưu cache: `face_landmarker` float16 (khoảng 3,8 MB) và `selfie_multiclass_256x256` float32 (khoảng 16,4 MB). Phần chạy WASM (29 MB) đã nằm sẵn trong app (`public/mediapipe`). |
| Mặt nạ | Chiều dài 1024 px theo cạnh dài của ảnh. `maskB.b` là người (hợp của lớp người và hình bầu dục khuôn mặt). `maskC` là sợi tóc (lọc guided filter). `maskD` là bầu trời (thuật toán riêng trong `sky.ts`). Lớp tóc đến từ model multiclass. |
| Bốn mùa | Có sẵn từ bản 0.13.0. Shader `SEASON` gồm: màu riêng từng cây, ánh sáng theo mùa, mặt nước, bóng phản chiếu, hạt rơi ba lớp; có cường độ và seed. Cấu hình mùa nằm trong `src/engine/season.ts`. |
| Trước/sau | Có "Giữ để xem gốc" và chế độ chia đôi. |
| Cọ | Có hạ tầng cọ tô (`STROKE` shader, công cụ Vùng) và undo/redo cho cả chỉnh sửa. |
| Xuất ảnh | JPEG, PNG, WebP, AVIF, chọn được chất lượng, giữ độ phân giải gốc. Lưu file mới, không ghi đè ảnh gốc. Mọi chỉnh sửa đều không phá huỷ ảnh gốc. |
| Mạng | Có quyền INTERNET và ACCESS_LOCAL_NETWORK, phục vụ: kiểm tra cập nhật trên GitHub, kết nối máy ảnh/điện thoại qua Wi-Fi, tải model lần đầu. Bản trình duyệt trên máy tính còn có "Vẽ lại bằng AI": gửi ảnh tới OpenAI qua Codex. |

### 1.2. Chỗ đặc tả khác với repo

1. **Công nghệ (mục 3.1).**
   - Đặc tả muốn Kotlin, Jetpack Compose, Coroutines. Repo là React/WebGL trong Capacitor.
   - Viết lại thành Kotlin gốc nghĩa là làm lại toàn bộ KVPhoto: chỉnh màu, đường cong, HSL, retouch, trang điểm, ảnh thẻ, thay trời, vùng, kết nối máy ảnh, kích hoạt, cập nhật, bản trình duyệt. Chi phí rất lớn, và bản trình duyệt sẽ mất.
   - **Đề xuất:** giữ công nghệ hiện tại và làm đặc tả trong đó. Chỉ viết Kotlin/Java gốc cho phần thật sự cần, ví dụ runtime AI tạo ảnh chạy trên máy (Milestone 6), dưới dạng plugin Capacitor.
2. **Quyền riêng tư (FR-10, mục 14).**
   - Đặc tả cấm gửi ảnh ra mạng. "Vẽ lại bằng AI" trên máy tính (đã phát hành 0.13.0) gửi ảnh tới OpenAI.
   - Phần 5 đang làm dở cũng vậy: điện thoại gửi ảnh sang máy tính, máy tính gửi tiếp tới OpenAI. Phần này chưa commit.
   - Cần chủ dự án quyết định, xem A1 trong ASSUMPTIONS.
3. **Chạy offline sau khi cài (mục 1.2, FR-10).** Model chưa nằm trong APK, nên lần đầu cần mạng. Cần đóng gói hai model vào app (thêm khoảng 20 MB).
4. **Bảo vệ chủ thể (2.1, FR-06).** Shader hiện tại có hai chỗ chưa đạt:
   - Hạt rơi (cánh hoa, lá, tuyết) được vẽ cả lên người.
   - Ánh sáng mùa vẫn phủ lên người ở mức 40–45%.

   Cả hai trái với "không áp hiệu ứng lên protected regions" và "không phủ tuyết/hoa/lá lên chủ thể".
5. **Màn chỉnh mặt nạ (FR-04).** Chưa có. Đã có cọ và undo/redo để dùng lại.
6. **Cấu hình mùa có version (mục 9).** Hiện là hằng số TypeScript cộng code shader, chưa có schema hay version.
7. **Kiểm tra mặt nạ hỏng (FR-03).** Chưa có bước báo khi mặt nạ rỗng hoặc phủ gần hết ảnh. Chỉ có chỗ "không có khuôn mặt thì không dán người" ở bản AI.
8. **Đo hiệu năng (NFR-01).** Chưa có số đo theo từng bước, và chưa có thiết bị.
9. **Bộ ảnh thử 100 ảnh (mục 12).** Chưa có. Ảnh thử hiện có đều là người nổi tiếng, không dùng được cho bộ test.

## 2. Đánh giá khả thi

| Yêu cầu | Khả thi | Ghi chú |
|---|---|---|
| FR-01 Nạp ảnh, EXIF | Cao, phần lớn đã có | Cần kiểm tra EXIF orientation trên WebView Android và HEIC trên từng máy; thêm thông báo lỗi giải mã rõ ràng. |
| FR-02 Phân tích | Cao, đã có | Cần đóng gói model để chạy offline; ảnh không người phải có thông báo riêng. |
| FR-03 Protected mask | Cao | Ghép mặt, tóc, người đã có. Cần thêm: kiểm tra mặt nạ, viền mềm chuẩn hoá, xem lớp phủ. |
| FR-04 Sửa mặt nạ | Cao, công sức vừa | Dùng lại cọ của công cụ Vùng; mặt nạ sửa tay lưu theo ảnh như các chỉnh sửa khác. |
| FR-05/06 Bốn mùa Classic | Cao, đã có | Cần sửa phần bảo vệ chủ thể (1.2 mục 4) và tách cấu hình có version. |
| FR-07 AI tạo ảnh trên máy | **Thấp ở thời điểm này** | Xem mục 2.1. |
| FR-08 Xem trước | Đã có | Xem trước GPU tức thì; đổi mùa không cần huỷ job vì shader chạy mỗi khung hình. |
| FR-09 Xuất ảnh | Đã có | Cần kiểm tra lỗi hết bộ nhớ với ảnh 50 MP trên máy thật. |
| FR-10 Offline, riêng tư | Cao cho Classic | Bốn mùa Classic không dùng mạng. Phần AI đám mây cần quyết định A1. |
| NFR-01..04 | Chưa đánh giá được | Cần máy tầm trung và máy flagship (A3). |

### 2.1. AI tạo ảnh chạy trên máy (Milestone 6)

Đã tra nguồn chính thức. Chưa tải hay chạy model nào.

- **MediaPipe Image Generator** (Google):
  - Tài liệu chỉ nêu tạo ảnh từ chữ, tạo ảnh có điều kiện kèm ảnh tham chiếu, và LoRA. Không thấy chức năng inpainting (vẽ lại trong vùng mặt nạ).
  - Model nền phải theo định dạng Stable Diffusion 1.5.
  - Bài công bố gọi đây là giải pháp thử nghiệm.
- **Stable Diffusion lượng tử hoá của Qualcomm AI Hub**:
  - Bản biên dịch sẵn dành cho NPU Snapdragon, trái với quy tắc "không gắn cứng một chipset".
  - Giấy phép là CreativeML OpenRAIL-M, cộng thêm điều khoản riêng của Qualcomm.
  - Không có số đo inpainting trọn vẹn từ đầu đến cuối.
- **Chạy Stable Diffusion trên CPU** để có phương án dự phòng: cần model khoảng 1–2 GB và nhiều phút cho mỗi ảnh. Con số này chưa đo, chỉ ước lượng.
- WebView không chạy được các runtime này. Phải viết plugin gốc (Kotlin/Java, ONNX Runtime Mobile hoặc LiteRT).

**Kết luận:** chưa đủ cơ sở để cam kết. Milestone 6 chỉ nên là nghiên cứu: chọn hai ứng viên, đọc giấy phép, đo trên máy thật. Classic MVP không phụ thuộc vào Milestone 6.

Nguồn:
- [MediaPipe Image Generator cho Android](https://developers.google.com/edge/mediapipe/solutions/vision/image_generator/android)
- [Bài công bố MediaPipe text-to-image](https://developers.googleblog.com/2023/10/mediapipe-on-device-text-to-image-generation-solution-now-available-for-android-developers.html)
- [Qualcomm AI Hub: Stable Diffusion quantized](https://aihub.qualcomm.com/models/stable_diffusion_quantized)
- [Qualcomm Stable-Diffusion trên Hugging Face](https://huggingface.co/qualcomm/Stable-Diffusion)
- [MediaPipe Image Segmenter](https://developers.google.com/edge/mediapipe/solutions/vision/image_segmenter)

## 3. Kế hoạch milestone

Sau mỗi milestone đều phải: chạy `npx tsc -b`, chạy vitest, chạy `npm run apk`, thử trên trình duyệt, rồi cập nhật bảng trạng thái ở mục 4.

### M1 — Nạp ảnh và phân đoạn chạy offline
- Đóng gói `face_landmarker.task` và `selfie_multiclass_256x256.tflite` vào `public/mediapipe/models/`, ghi checksum vào `docs/MODEL_EVALUATION.md`. Vẫn giữ đường tải từ mạng cho bản trình duyệt nếu thiếu file.
  - File dự kiến: `src/engine/analyze.ts`, `scripts/`, `docs/MODEL_EVALUATION.md`.
- Kiểm tra EXIF orientation (ảnh xoay 90°, 180°, 270°) và báo lỗi khi giải mã hỏng.
  - File dự kiến: `src/media.ts`, test mới.
- Ảnh không có người: hiện thông báo "Không thấy người, đổi mùa cho cả cảnh".
- **Xong khi:** tắt mạng trên điện thoại vẫn nhận diện được ảnh, ảnh xoay đúng chiều, có test giải mã lỗi.

### M2 — Mặt nạ bảo vệ và màn sửa mặt nạ
- Tạo `protectedMask = hợp(mặt, tóc, người)`, có viền mềm, và kiểm tra: rỗng, hoặc phủ trên 90% ảnh, thì cảnh báo.
  - File dự kiến: `src/engine/protect.ts` cùng test.
- Màn sửa mặt nạ:
  - Lớp phủ bán trong suốt.
  - Cọ "bảo vệ" và cọ "cho phép đổi".
  - Undo/redo, đặt lại.
  - Phóng to, kéo.
  - File dự kiến: `src/components/MaskEditor.tsx`, `src/engine/edit.ts` (lưu nét cọ trong `season`), renderer.
- **Xong khi:** người dùng thấy và sửa được vùng bảo vệ, và kết quả đổi mùa theo đúng vùng đã sửa.

### M3 — Bốn mùa Classic đạt yêu cầu bảo vệ
- Hạt rơi và ánh sáng mùa không chạm vùng bảo vệ. Có tuỳ chọn "Giữ nguyên tuyệt đối pixel người", bật sẵn.
- Cấu hình mùa có `schemaVersion: 1`, đủ bốn mùa; shader đọc tham số từ cấu hình.
  - File dự kiến: `src/engine/season.ts`, `src/engine/shaders.ts`, `src/engine/renderer.ts`.
- Test đơn vị cho:
  - Phép toán mặt nạ.
  - Cấu hình mùa.
  - Ghép ảnh: so điểm ảnh vùng người trước và sau, sai số bằng 0.
- **Xong khi:** cả bốn mùa chạy offline và test chứng minh vùng bảo vệ không đổi.

### M4 — Trình sửa và xuất ảnh
- Kiểm tra lại trước/sau, phóng to, xuất JPEG/PNG có chọn chất lượng, lưu MediaStore.
- Ảnh lớn bị hết bộ nhớ: giảm kích thước và báo cho người dùng.
- **Xong khi:** đi trọn từ chọn ảnh đến lưu ảnh trên máy thật, kể cả ảnh 50 MP.

### M5 — Đo hiệu năng
- Ghi thời gian từng bước (giải mã, phân đoạn, mặt, mặt nạ, đổi mùa, ghép, xuất) vào nhật ký kỹ thuật, không chứa nội dung ảnh.
- Đo trên máy tầm trung và máy flagship; thử 20 ảnh liên tiếp để kiểm tra rò rỉ bộ nhớ.
- File dự kiến: `docs/TEST_PLAN.md`, `docs/BENCHMARK.md`.
- **Phụ thuộc:** thiết bị và bộ ảnh thử có quyền sử dụng (A3, A4).

### M6 — Nghiên cứu AI tạo ảnh trên máy
Xem mục 2.1. Không bắt buộc để phát hành bản Classic.

### M7 — Phát hành
Chạy lại toàn bộ test, rà soát quyền riêng tư và giấy phép, build, kiểm tra APK, cập nhật README.

### Đã đổi so với kế hoạch

- **Cấu hình mùa:** shader vẫn giữ cách vẽ riêng của từng mùa (hình hoa, lá, tuyết, cách nhận cây và nước). Màu sắc và độ mạnh nằm trong cấu hình. Không có trường `generation.prompt`: AI tạo ảnh chưa làm (M6), và lời nhắc cho AI đám mây nằm ở `server/openai.ts`.
- **Ánh sáng mùa nhẹ trên người (A6):** không làm tuỳ chọn này. Người luôn giữ nguyên tuyệt đối. Viền mềm của người vẫn nhận một phần ánh sáng để không lộ đường cắt.
- **Mặt nạ không đáng tin:** không chặn hiệu ứng, chỉ cảnh báo và chỉ tới màn sửa. Bốn mùa không phá huỷ ảnh gốc, bỏ lúc nào cũng được.

### Kết quả lệnh sau M1–M3

- `npx tsc -b`: không lỗi.
- vitest: 9 file, 84 test, tất cả qua.
- `npm run apk`: thành công. APK có hai model và `LICENSE`, ký bằng chứng chỉ `fd608dae…c93b`. Bản thử lưu ở `KVPhoto-0.13.0-bonmua-test.apk`, chưa đổi số phiên bản.

## 4. Trạng thái

| Milestone | Trạng thái | Ghi chú |
|---|---|---|
| M0 Khảo sát | Xong (2026-12-18) | Build 0.13.0 thành công, 65/65 test qua, chưa có thiết bị. |
| M1 | Xong trên máy tính | Hai model (Apache 2.0) nằm sẵn trong app, có kiểm checksum khi build và khi chạy. Ảnh xoay đúng EXIF (thử 4 hướng). Ảnh không người có thông báo. Chưa thử chế độ máy bay trên điện thoại. |
| M2 | Xong trên máy tính | `src/engine/protect.ts` cùng 14 test. Có kiểm tra mặt nạ (5 trạng thái). Màn sửa: cọ Giữ nguyên / Cho đổi mùa, cỡ cọ, hoàn tác từng nét, Về vùng AI tìm, lớp phủ xanh. |
| M3 | Xong trên máy tính | Vùng giữ khác ảnh gốc 0 điểm ảnh ở cả bốn mùa. Hạt rơi và ánh sáng không chạm người. Cấu hình `SEASON_CONFIGS` có `schemaVersion: 1`. Chi tiết ở TEST_PLAN. |
| M4 | Chưa bắt đầu | Phần lớn đã có sẵn. |
| M5 | Bị chặn | Cần thiết bị và bộ ảnh thử. |
| M6 | Chưa bắt đầu | Chỉ nghiên cứu. |
| M7 | Chưa bắt đầu | |
| Phần 5 (AI qua máy tính) | Giữ làm tính năng riêng, chưa commit | Đã thử trên máy tính. Chưa thử trên điện thoại. Có dòng báo ảnh gửi tới OpenAI. |
