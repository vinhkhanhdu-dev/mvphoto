# KVPhoto

Web chỉnh sửa ảnh chân dung, lấy ý tưởng từ Evoto. Ảnh được xử lý hoàn toàn trong trình duyệt
(WebGL2 và MediaPipe), không có máy chủ và không tải ảnh lên đâu cả. Ngoại lệ duy nhất là cách xử lý
bằng Codex trong phần ảnh thẻ, chỉ chạy khi bạn đã chọn.

```
npm install
npm run dev      # http://localhost:5173
npm test
npm run build    # ra thư mục dist/
```

## Kích hoạt bản quyền

Mỗi máy (điện thoại có app, hoặc trình duyệt trên máy tính) cần một mã kích hoạt riêng. Chưa có mã hợp lệ thì app chỉ hiện màn hình kích hoạt.

1. Người dùng mở app, sao chép hoặc gửi **mã máy** (dạng `XXXX-XXXX-XXXX-XXXX`).
2. Trên máy tính có khóa bí mật, tạo mã kích hoạt. Dễ nhất là màn hình quản trị:

   ```sh
   npm run admin
   ```

   Trình duyệt mở trang quản trị (chỉ mở được trên chính máy này): dán mã máy, ghi tên khách, chọn thời hạn (không giới hạn, 30 ngày, 3 tháng, 6 tháng, 1 năm, hoặc tự chọn số ngày / ngày hết hạn), bấm "Tạo mã kích hoạt", rồi "Sao chép tin nhắn gửi khách". Bảng "Mã đã cấp" lưu mọi mã đã tạo, tìm được theo tên hoặc mã máy, có nút "Gia hạn" để cấp mã mới cho cùng máy. Nhấn Ctrl+C trong cửa sổ dòng lệnh để tắt.

   Hoặc dùng dòng lệnh:

   ```sh
   npm run license -- XXXX-XXXX-XXXX-XXXX                       # không hết hạn
   npm run license -- XXXX-XXXX-XXXX-XXXX --days 365 --name "Studio An"
   npm run license -- XXXX-XXXX-XXXX-XXXX --until 2027-12-31
   ```

   Hoặc dùng app **KVPhoto Admin** trên điện thoại (xem dưới).

3. Gửi lại dòng bắt đầu bằng `KVP1.`; người dùng dán vào app và bấm "Kích hoạt". Không cần mạng.

- Khóa bí mật nằm ở `license/private.jwk`, danh sách mã đã cấp ở `license/issued.json` (cả hai không đưa lên git). **Sao lưu file này**: mất nó thì không tạo được mã mới cho các bản app đang phát hành. `npm run license -- init` chỉ chạy một lần, khi chưa có khóa; tạo khóa mới sẽ làm mọi mã cũ hết dùng được.
- Mã máy lưu trong dữ liệu của app: gỡ app, xóa dữ liệu app hoặc xóa dữ liệu trình duyệt sẽ ra mã máy mới và cần mã kích hoạt mới. Cập nhật app thì giữ nguyên.
- Mã có hạn hết hiệu lực sau ngày cuối; app kiểm tra lại mỗi khi được mở lại. Chỉnh lùi đồng hồ máy không kéo dài được hạn.
- Ở màn Thư viện có dòng "Đã kích hoạt … · Đổi mã" để nhập mã gia hạn.

### App KVPhoto Admin

App riêng để tạo mã trên điện thoại, cài song song với KVPhoto (mã gói `com.editphoto.app.admin`, màu vàng, biểu tượng có huy hiệu chìa khóa). Chỉ dùng nội bộ, không phát hành và không đính kèm vào GitHub Release.

- Build: `npm run apk:admin` (cần chạy `npm run apk` ít nhất một lần trước) → `KVPhoto-Admin-<version>.apk`. Khi chạy `npm run dev`, trang này ở `/admin.html`.
- APK không chứa khóa bí mật. Mở app lần đầu, chọn file `license/private.jwk` (chép sang điện thoại qua cáp, Zalo "Cloud của tôi"…) hoặc dán nội dung file. Khóa được kiểm tra khớp với app rồi cất trong app, không đọc ra lại được; xóa file đã chép sau khi nạp.
- Các chức năng giống trang `npm run admin`, thêm nút "Gửi cho khách" mở bảng chia sẻ (Zalo, Messenger, SMS…). Danh sách mã đã cấp lưu trong app, riêng với `license/issued.json` trên máy tính.
- Biểu tượng và màn khởi động vẽ bằng `python scripts/android-icons-admin.py` vào `android/app/src/admin/res`.
- "Gỡ khóa quản trị khỏi máy này" xóa khóa và danh sách khỏi điện thoại; mã đã cấp vẫn dùng được.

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

## Chỉnh từng vùng và từng người

- Công cụ "Vùng": tô bằng cọ, chuyển dần, vòng tròn, hoặc để AI chọn người, nền, da, tóc, quần áo. Mỗi vùng có thanh sáng và màu riêng, cộng thêm vào mức của cả ảnh. Tối đa 8 vùng một ảnh.
- Ảnh từ hai người trở lên: trong "Chân dung" và "Trang điểm", chọn một người (bấm số trên ảnh hoặc hình mặt trong bảng) để chỉnh riêng. Thứ chưa chỉnh riêng vẫn theo mức "Tất cả".
- Khi áp dụng hàng loạt, chỉ vùng do AI chọn được chép sang ảnh khác; nét cọ, vị trí đặt tay và mức riêng từng người thì không.

## Thay bầu trời

- Tab "Nền", mục "Bầu trời": chọn trời xanh, mây bồng, hoàng hôn, chạng vạng, u ám, hoặc một ảnh của bạn. "Độ hòa trộn" giữ lại một phần trời cũ, "Dời mây ngang" đẩy mây sang hai bên.
- Bầu trời được tìm tự động: đường chân trời liền từ trái sang phải, chạy theo các mép mạnh, nên không tràn xuống mặt nước hay sườn núi. Nhận được trời xanh, trắng, xám và trời hoàng hôn màu cam, hồng. Người đứng trước trời được giữ nguyên.
- Ảnh không có trời (chụp trong nhà, phông màu) thì bảng báo không ghép được. Tường xám nhạt trơn có thể bị coi là trời u ám.
- Ảnh trời của bạn được giữ như ảnh nền: mất khi tải lại trang.
- Muốn chỉnh màu riêng cho trời hay cảnh vật: thêm vùng "Bầu trời" hoặc "Khung cảnh" trong công cụ "Vùng".

## Bốn mùa

Ý tưởng từ chế độ chụp "bốn mùa" của vivo, nhưng xử lý ngay trên máy và giữ nguyên người trong ảnh.

- Tab "Bốn mùa": mỗi ô xem trước là chính ảnh của bạn ở mùa đó. Xuân: cây trổ hoa anh đào, cánh hoa rơi, tông pastel. Hạ: lá xanh đậm, trời xanh, nắng vàng ở góc trên. Thu: lá vàng, cam, đỏ, lá rơi, ánh chiều ấm. Đông: cây phủ tuyết, tuyết rơi, trời xám bạc.
- "Mức độ" chỉnh độ đổi mùa; thanh thứ hai chỉnh lượng cánh hoa, lá, tuyết rơi (mùa hạ là độ nắng); "Đổi kiểu hoa lá" đổi cách hoa lá phân bố.
- Cây lá được nhận theo màu xanh lá và độ chi tiết của tán lá, trừ người và bầu trời. Mỗi cây mang một màu riêng (thu có cây đỏ, cây cam, cây vàng, vài cây còn xanh; xuân có cây nở hoa, cây chỉ ra lá non). Mặt nước và bóng cây phản chiếu dưới nước không bị tô thành mảng; nước nhận ánh của mùa (hồng nhạt, mát, ấm, băng giá). Ánh sáng mùa chiếu từ góc trên bên phải. Hoa, lá, tuyết rơi có hình riêng (cánh anh đào, lá có gân, bông tuyết) ở ba lớp xa gần, lớp gần to và nhòe như ngoài vùng nét. Vật khác màu xanh lá (tường, xe) cũng có thể đổi theo; khi đó giảm "Mức độ".
- Người trong ảnh (người, mặt, tóc, quần áo) giữ nguyên tuyệt đối như ảnh gốc: không ánh sáng mùa, không hoa, lá, tuyết rơi lên người. Bảng hiện bao nhiêu phần ảnh đang được giữ, và cảnh báo khi có gì bất thường: thấy mặt mà không tách được người, gần như cả ảnh bị giữ, hoặc có vùng được giữ mà không thấy khuôn mặt nào (AI có thể nhầm núi, đá là người).
- "Sửa vùng giữ nguyên": vùng giữ hiện màu xanh trên ảnh; cọ "Giữ nguyên" tô thêm, cọ "Cho đổi mùa" xóa bớt, phím [ và ] đổi cỡ cọ, nút hoàn tác bỏ từng nét, "Về vùng AI tìm" bỏ hết nét đã tô. Nét cọ lưu theo ảnh như mọi chỉnh sửa khác.
- Màu sắc và độ mạnh của từng mùa nằm trong cấu hình có phiên bản (`SEASON_CONFIGS` trong `src/engine/season.ts`); shader đọc từ đó.
- Không cần mạng: hai mô hình nhận diện (Apache 2.0) nằm sẵn trong app. `scripts/models.mjs` tải chúng từ Google khi khởi động Vite và kiểm tra checksum; `npm run apk` không build nếu thiếu. Chi tiết ở `docs/MODEL_EVALUATION.md`.
- Máy ảnh: chọn Thường / Xuân / Hạ / Thu / Đông trước khi chụp; khung ngắm có màu gợi ý, ảnh chụp xong mở thẳng vào mùa đã chọn để chỉnh tiếp.
- "Vẽ lại bằng AI" là tính năng riêng, **gửi ảnh qua Internet tới OpenAI**; ngay trên nút có dòng báo điều này. Phần bốn mùa ở trên không gửi ảnh đi. Chỉ khi mở trên máy tính đã cài Codex CLI: OpenAI vẽ lại cả khung cảnh cho giống thật hơn, khoảng một phút, ra một ảnh mới trong thư viện; ảnh gốc giữ nguyên. Ảnh được đệm cho vừa khổ AI vẽ rồi cắt lại đúng khung gốc, cảnh AI vẽ được căn khớp với ảnh gốc theo đường nét và phóng về đúng kích thước gốc. Người trong ảnh (khi app tìm thấy khuôn mặt) được lấy lại từ ảnh gốc với viền mềm, nên mặt và dáng không bị AI vẽ khác. Nếu AI vẽ lệch hẳn khung, ảnh giữ nguyên như AI vẽ và thông báo cho biết.

## Ảnh thẻ, giấy tờ

Tự tìm mặt, dựng thẳng đầu, tách người, thay phông và căn tỷ lệ cho 3x4, 4x6, 2x3, 3,5x4,5 và 5x5 cm;
lưu ảnh lẻ 600 dpi hoặc tờ in 300 dpi. Thông số từng khổ nằm trong `src/engine/idspec.ts`, quy trình trong
`src/idphoto.ts`.

Có hai cách xử lý. "Trên máy" chạy ngay trong trình duyệt hoặc app. "Codex" dựng lại tóc, vai, ánh sáng
và trang phục trên phông đơn sắc bằng OpenAI, soát lỗi giấy tờ, rồi ghép khuôn mặt thật từ ảnh gốc vào; mặt
bị vẽ lệch thì ảnh đó bị loại. Mỗi kết quả là một bước trong lịch sử, có thể làm tiếp từ bất kỳ bước nào. Cách này cần Codex CLI trên máy chạy `npm run dev` hoặc `npm run preview` và
một lần đăng nhập ChatGPT (có nút ngay trong app); cầu nối là `server/openai.ts`, chỉ nhận yêu cầu từ chính
trang này trên cùng máy. Bản đưa lên hosting và app Android chỉ có cách "Trên máy".

## Chụp bằng máy ảnh rời hoặc điện thoại khác

Mở từ nút "Kết nối". Nối máy ảnh rời chỉ có trong app Android; web chỉ nối được với điện thoại có app. Phần nối máy nằm ở `android/…/tether`, giao diện ở
`src/components/Tether.tsx` và `TetherHost.tsx`.

- Máy ảnh: chuẩn PTP qua cáp USB hoặc PTP/IP qua Wi-Fi (cổng 15740), có lệnh riêng cho Canon, Nikon, Sony và Fujifilm. Fujifilm chỉ nối được bằng cáp.
- Điện thoại khác có KVPhoto: cùng mạng Wi-Fi, cổng 47820, vào bằng mã 4 số. Hình truyền giữa hai máy không được mã hóa, nên đừng dùng trên Wi-Fi công cộng.
- Web trên máy tính: trang gọi thẳng HTTP tới điện thoại ở cổng 47821 (`WebHost.java`, `src/webRemote.ts`), không qua máy chủ. Trang phải mở qua https hoặc localhost. Chrome và Edge sẽ hỏi quyền vào mạng nội bộ.
- Kiểm thử phần nối máy bằng máy ảnh giả: `gradlew :app:testDebugUnitTest` trong thư mục `android`.

## Bản Android và cập nhật qua GitHub Releases

- Build APK: đặt `JAVA_HOME` (JDK 21) và `ANDROID_HOME`, rồi chạy `npm run apk`. File `KVPhoto-<version>.apk` nằm ở thư mục gốc (bản debug thêm `-debug` nếu chưa có khóa ký trong `android/keys`).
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
| `src/license.ts`, `src/licenseState.ts` | Mã kích hoạt: định dạng, kiểm tra chữ ký, mã máy |
| `src/engine/sky.ts` | Tìm bầu trời và các bầu trời có sẵn |
| `src/engine/season.ts`, `src/engine/protect.ts`, `src/seasonAi.ts`, `src/engine/align.ts` | Bốn mùa: cấu hình các mùa, vùng giữ nguyên, bản vẽ lại bằng AI qua máy tính, và căn ảnh AI khớp ảnh gốc |
| `src/engine/regions.ts` | Chỉnh từng vùng và chỉnh riêng từng người: tra cứu, hình học, nét cọ |
| `src/engine/math.ts` | Hàm thuần: hình học, đường cong, mask, tự động cân sáng |
| `src/raw.ts` | Giải mã RAW |
| `src/media.ts` | Đọc ảnh, cache, xuất file và ZIP |
| `src/store.ts` | Trạng thái, hoàn tác, đồng bộ hàng loạt |
| `src/presets.ts` | Preset có sẵn và preset của người dùng (localStorage) |

Chỉnh sửa là phi phá hủy: file gốc không đổi, bản xem trước dùng ảnh thu nhỏ 2560 px, còn khi xuất
thì tính lại từ ảnh gốc.

## Phím tắt

`Ctrl+Z` hoàn tác, `Ctrl+Shift+Z` làm lại, `\` giữ để xem ảnh gốc, `←` `→` chuyển ảnh,
`B` bật tắt cọ xóa mụn, `[` `]` đổi cỡ cọ (cả cọ vùng), `Esc` cất cọ,
`Ctrl+A` chọn tất cả, `Ctrl+E` xuất. Nhấp đúp vào thanh trượt để đặt lại.
# mvphoto
