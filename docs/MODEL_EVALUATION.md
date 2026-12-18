# Đánh giá model

Các model KVPhoto dùng cho bốn mùa và nhận diện người. Số đo trên điện thoại chưa có vì chưa có thiết bị (A3 trong [ASSUMPTIONS.md](ASSUMPTIONS.md)).

## Model đang dùng

| | Face Landmarker | Selfie Multiclass |
|---|---|---|
| File | `face_landmarker.task` (gồm BlazeFace short range, Face Mesh V2, Blendshape V2) | `selfie_multiclass_256x256.tflite` |
| Phiên bản | float16, bản `1` | float32, bản `1` |
| Nguồn chính thức | `storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/` | `storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/` |
| Giấy phép | Apache License 2.0 | Apache License 2.0 |
| Kích thước | 3.758.596 byte | 16.371.837 byte |
| SHA-256 | `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` | `c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0` |
| Đầu vào | Ảnh RGB; app đưa ảnh 1024 px theo cạnh dài | 256×256 RGB |
| Đầu ra | Tối đa 8 khuôn mặt, 478 điểm mốc mỗi mặt | 6 lớp: nền, tóc, da người, da mặt, quần áo, khác |
| Runtime | MediaPipe Tasks Vision 1.4 (WASM) trong trình duyệt và WebView Android | như bên trái |
| GPU / CPU | Thử GPU (WebGL) trước, lỗi thì dùng CPU | như bên trái |
| Đã thử | Chrome trên máy tính Windows | như bên trái |
| Chưa thử | Mọi điện thoại Android | như bên trái |

### Nguồn của giấy phép

Model card chính thức của Google đều ghi "LICENSED UNDER Apache License, Version 2.0":
- [Model card Multiclass Segmentation](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf)
- [Model card BlazeFace (Short Range)](https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20(Short%20Range).pdf)
- [Model card Face Mesh V2](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Face%20Mesh%20V2.pdf)
- [Model card Blendshape V2](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Blendshape%20V2.pdf)

Model card cũng liệt kê những việc không nên dùng model, như giám sát hay nhận dạng danh tính. Đây là ghi chú về cách dùng, không phải điều khoản giấy phép. KVPhoto chỉ dùng model để tìm vùng người, nên không thuộc các trường hợp đó.

Apache 2.0 yêu cầu gửi kèm bản giấy phép cho người nhận. `scripts/models.mjs` chép file `LICENSE` của gói `@mediapipe/tasks-vision` vào `mediapipe/models/LICENSE`, và file này nằm trong APK.

## Cách model vào app

- `scripts/models.mjs` chạy mỗi lần khởi động Vite (`npm run dev`, `npm run build`, `npm run apk`):
  - Tải hai file từ nguồn chính thức vào `public/mediapipe/models/`.
  - Kiểm tra SHA-256. File đã có và đúng checksum thì không tải lại.
- Thư mục `public/mediapipe` nằm trong `.gitignore`, nên model không vào Git.
- `scripts/apk.mjs` kiểm tra checksum hai file trong `android/app/src/main/assets/public/mediapipe/models/`. Thiếu hoặc sai thì không build APK.
- Lúc chạy, `src/engine/analyze.ts` đọc model kèm theo app trước và kiểm tra lại SHA-256:
  - Đúng: dùng luôn, không cần mạng.
  - Thiếu hoặc sai (ví dụ bản trình duyệt đặt trên hosting không có model): tải từ Google một lần, kiểm tra checksum, rồi lưu cache.
- APK 0.13.0 kèm model nặng khoảng 33 MB.

## Số đo

| Việc | Máy | Kết quả |
|---|---|---|
| Phân tích ảnh 768×480, lần đầu (gồm khởi tạo model) | Chrome, Windows, 2026-12-18 | 8,7 giây |
| Phân tích ảnh 768×480, lần sau | như trên | 0,56 giây |
| Điện thoại tầm trung, cao cấp | — | Chưa đo (A3) |

Hai số trên đo một lần, chỉ để tham khảo. Chúng không phải số đo hiệu năng theo NFR-01.

## Hạn chế đã biết

- Selfie Multiclass có thể đoán nhầm núi, đá là người trong ảnh phong cảnh. Ảnh thử `in.png` có 4,3% ảnh bị đoán nhầm dù không có ai. App cảnh báo khi có vùng được giữ mà không thấy khuôn mặt nào, và người dùng xóa được bằng cọ "Cho đổi mùa".
- Model nhận 256×256, nên viền tóc mảnh phụ thuộc vào bước lọc guided filter phía sau.
- Người quay lưng hoặc mặt quá nhỏ thì không có khuôn mặt, nhưng vẫn có thể được tách người.

## AI tạo ảnh trên máy (M6)

Chưa chọn model. Xem IMPLEMENTATION_PLAN mục 2.1.
