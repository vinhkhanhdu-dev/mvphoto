# EditPhoto

Web chỉnh sửa ảnh chân dung, lấy ý tưởng từ Evoto. Ảnh được xử lý hoàn toàn trong trình duyệt
(WebGL2 và MediaPipe), không có máy chủ và không tải ảnh lên đâu cả.

```
npm install
npm run dev      # http://localhost:5173
npm test
npm run build    # ra thư mục dist/
```

## Kết nối mạng

Lần đầu dùng phần chân dung hoặc nền, trình duyệt tải hai mô hình AI (khoảng 20 MB) từ
`storage.googleapis.com`. Muốn tự lưu trữ thì chép file vào `public/` rồi sửa `MODELS` trong
`src/engine/analyze.ts`.

## Ảnh RAW

Giải mã bằng LibRaw (gói `libraw-wasm`) ngay trong trình duyệt: CR2, CR3, NEF, ARW, DNG, RAF, ORF,
RW2… Bản xem trước và bản xuất đều dùng dữ liệu 16-bit. Cân bằng trắng lấy theo máy ảnh.

## Đưa lên hosting

Hosting tĩnh nào cũng được, miễn là gửi kèm hai header sau. Thiếu chúng thì RAW không mở được, các
định dạng khác vẫn chạy:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

## Bản Android và cập nhật qua GitHub Releases

- Build APK: đặt `JAVA_HOME` (JDK 21) và `ANDROID_HOME`, rồi chạy `npm run apk`. File nằm ở `android/app/build/outputs/apk/debug/app-debug.apk`.
- Số phiên bản của web và APK lấy chung từ `version` trong `package.json`.
- Để app tự báo có bản mới, điền repo vào `repository` trong `package.json` (ví dụ `"github:ten-ban/edit-photo"`). Repo phải công khai: app gọi GitHub không kèm đăng nhập.
- Ra bản mới: tăng `version`, chạy `npm run apk`, tạo một Release trên GitHub với tag `v<version>` (ví dụ `v0.2.0`) và đính kèm file `.apk`. Nội dung Release hiện trong app như ghi chú bản mới.
- App Android kiểm tra khi mở; ai bấm "Để sau" sẽ không bị nhắc lại bản đó. Ở màn mở đầu có nút "Kiểm tra cập nhật".
- Các bản APK phải ký cùng một khóa thì mới cài đè được. Bản debug ký bằng khóa riêng của máy build, nên hãy build trên cùng một máy hoặc chuyển sang khóa phát hành.


## Cấu trúc

| Nơi | Việc |
| --- | --- |
| `src/engine/edit.ts` | Mọi tham số chỉnh sửa; thêm thanh trượt mới bắt đầu từ đây |
| `src/engine/shaders.ts` | Công thức xử lý ảnh trên GPU |
| `src/engine/renderer.ts` | Thứ tự các bước: da, dáng mặt, màu, nền, cắt; có cache |
| `src/engine/analyze.ts` | Tìm khuôn mặt, tách da và nền, tạo mask |
| `src/engine/math.ts` | Hàm thuần: hình học, đường cong, mask, tự động cân sáng |
| `src/raw.ts` | Giải mã RAW |
| `src/media.ts` | Đọc ảnh, cache, xuất file và ZIP |
| `src/store.ts` | Trạng thái, hoàn tác, đồng bộ hàng loạt |
| `src/presets.ts` | Preset có sẵn và preset của người dùng (localStorage) |

Chỉnh sửa là phi phá hủy: file gốc không đổi, bản xem trước dùng ảnh thu nhỏ 2560 px, còn khi xuất
thì tính lại từ ảnh gốc.

## Phím tắt

`Ctrl+Z` hoàn tác, `Ctrl+Shift+Z` làm lại, `\` giữ để xem ảnh gốc, `←` `→` chuyển ảnh,
`B` bật tắt cọ xóa mụn, `[` `]` đổi cỡ cọ,
`Ctrl+A` chọn tất cả, `Ctrl+E` xuất. Nhấp đúp vào thanh trượt để đặt lại.
# mvphoto
