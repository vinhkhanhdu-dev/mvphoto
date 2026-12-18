# AI Bốn Mùa trong KVPhoto — Đặc tả tích hợp

Tài liệu này viết lại bản đặc tả "AI Four Seasons" để làm **bên trong KVPhoto**, không làm thành app riêng. Bản gốc nhắm tới app Android viết bằng Kotlin và Jetpack Compose. Bản này giữ nguyên mục tiêu, quy tắc và tiêu chí nghiệm thu của bản gốc, nhưng đổi phần công nghệ, cấu trúc code và kế hoạch cho khớp với KVPhoto hiện tại.

Tài liệu liên quan:
- [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md): khảo sát, đánh giá khả thi, milestone và trạng thái.
- [ASSUMPTIONS.md](ASSUMPTIONS.md): giả định và quyết định còn chờ.

Chỗ nào còn chờ quyết định thì ghi **(chờ A…)**, theo mã trong ASSUMPTIONS.

## Quy tắc làm việc

1. Bảo toàn mọi tính năng KVPhoto đang có: chỉnh màu, đường cong, HSL, retouch, trang điểm, ảnh thẻ, thay trời, chỉnh vùng, chỉnh từng người, kết nối máy ảnh, kích hoạt, cập nhật, bản trình duyệt, bản Android. Không tạo dự án mới đè lên.
2. Giữ công nghệ hiện tại: React, TypeScript, WebGL2, Capacitor. Chỉ viết code Android gốc (Kotlin/Java, dạng plugin Capacitor) khi WebView không làm được, ví dụ chạy model tạo ảnh.
3. Làm theo milestone. Sau mỗi milestone:
   - chạy `npx tsc -b`, vitest và `npm run apk`;
   - thử trên trình duyệt, và trên điện thoại nếu có máy;
   - ghi kết quả vào IMPLEMENTATION_PLAN;
   - sửa lỗi trước khi sang bước sau.
4. Không làm nút giả. Chức năng chưa xong thì ghi rõ "chưa khả dụng".
5. Không nói một model chạy được trên điện thoại khi chưa build và đo trên máy thật.
6. Chỉ dùng model và thư viện có nguồn chính thức. Đọc giấy phép trước khi đóng gói.
7. Bốn mùa không gửi ảnh, mặt nạ, điểm mốc khuôn mặt hay dữ liệu cá nhân ra mạng. Phần AI đám mây đang có là tính năng riêng, xem mục 2.3 **(chờ A1)**.
8. Không gắn cứng một loại chip hay bộ tăng tốc. Luôn có đường chạy bằng CPU.
9. Thiếu thông tin thì ghi giả định vào ASSUMPTIONS, không tự coi là yêu cầu chắc chắn.
10. Ưu tiên cách đơn giản, dễ test. Không dựng kiến trúc lớn cho bản đầu.
11. Không làm AI tạo ảnh trên máy trước khi bốn mùa Classic và phần bảo vệ người chạy ổn định.

Thứ tự ưu tiên:
1. App build và chạy ổn định.
2. Xử lý ảnh không cần mạng.
3. Tách người, bảo vệ mặt và người.
4. Bốn mùa Classic.
5. Xem trước và xuất ảnh chất lượng cao.
6. Tối ưu RAM, tốc độ, nhiệt.
7. AI tạo ảnh trên máy, chỉ cho máy đã xác nhận chạy được.

## 1. Tổng quan

### 1.1. Mô tả

Bốn mùa là một công cụ trong KVPhoto, nằm ở thẻ "Bốn mùa" của trình chỉnh sửa (đã có từ 0.13.0). Người dùng mở ảnh, chọn Xuân, Hạ, Thu hoặc Đông, chỉnh cường độ, xem trước rồi xuất ảnh mới. Cây cối, bầu trời, mặt đất và ánh sáng đổi theo mùa. Mặt, tóc, cơ thể và quần áo giữ nguyên.

Bốn mùa dùng chung với phần còn lại của KVPhoto: ảnh đã đổi mùa vẫn chỉnh màu, retouch, trang điểm, cắt được như mọi ảnh khác, và nằm trong lịch sử undo/redo.

### 1.2. Mục tiêu

- Xử lý ngay trên máy: WebGL trên điện thoại hoặc máy tính.
- Chạy không cần mạng sau khi cài app. Muốn vậy, model phải nằm sẵn trong app (M1).
- Bốn mùa không tải ảnh lên server.
- Không cần tài khoản. App vẫn cần mã kích hoạt như hiện tại; mã kiểm tra bằng chữ ký số, không cần mạng.
- Không ghi đè ảnh gốc. Mọi chỉnh sửa đều có thể bỏ.
- Có bốn mùa, mỗi mùa có cấu hình riêng có version, để sau này thêm phong cách mới.
- Chạy trên trình duyệt máy tính và Android 8 trở lên (minSdk 26). Tự thử GPU, lỗi thì dùng CPU.

### 1.3. Ngoài phạm vi

- Video.
- Đổi mặt, đổi quần áo.
- Tạo ảnh từ chữ khi không có ảnh đầu vào.
- Đồng bộ tài khoản, mạng xã hội, bán preset.
- Bản iOS.

## 2. Nguyên tắc

### 2.1. Bảo vệ người trong ảnh

- Không đổi khuôn mặt, cơ thể, tư thế, quần áo.
- Mặc định giữ nguyên tuyệt đối điểm ảnh của người: không ánh sáng mùa, không hạt rơi, không tuyết trên người **(A6)**.
- Chỉ đổi vùng nền.
- Mặt nạ không đáng tin (rỗng, hoặc phủ gần hết ảnh) thì không áp, mà báo người dùng và mở màn sửa mặt nạ.
- Cơ chế chính là mặt nạ bảo vệ cộng với ghép lại điểm ảnh gốc. Nhận diện khuôn mặt chỉ giúp dựng mặt nạ, không tự nó bảo đảm giữ được danh tính.

### 2.2. Hai đường xử lý trên máy

**Classic: bắt buộc, đã có phần lớn.**
- Dùng mặt nạ MediaPipe, shader WebGL `SEASON` và cấu hình mùa.
- Không cần model tạo ảnh. Nhẹ, không cần mạng, chạy được trên nhiều máy, dễ kiểm soát vùng.

**AI tạo ảnh trên máy: giai đoạn sau (M6).**
- Vẽ lại cảnh trong vùng nền bằng model inpainting chạy trên điện thoại.
- Cần plugin Android gốc vì WebView không chạy được các runtime này.
- Chỉ bật trên máy đã đo. Tắt nó thì Classic vẫn chạy bình thường.
- Sau khi vẽ, luôn ghép lại vùng người từ ảnh gốc.

### 2.3. AI đám mây (tính năng riêng, đã chốt ở A1)

KVPhoto đang có "Vẽ lại bằng AI": bản trình duyệt trên máy tính gửi ảnh tới OpenAI qua Codex, rồi ghép người từ ảnh gốc trở lại. Phần 5 (điện thoại nhờ máy tính vẽ) đang làm dở và chưa commit. Bản đặc tả gốc cấm gửi ảnh ra mạng, nên có hai cách:

- **Giữ làm tính năng riêng:**
  - Tách hẳn khỏi bốn mùa Classic.
  - Người dùng phải tự bấm.
  - Ngay cạnh nút ghi rõ "Ảnh sẽ được gửi tới OpenAI".
  - Không bao giờ chạy ngầm.
  - Mọi tiêu chí "không gửi ảnh" trong tài liệu này áp cho bốn mùa Classic và AI trên máy.
- **Bỏ:** gỡ "Vẽ lại bằng AI" và phần 5 để toàn app đúng quy tắc không gửi ảnh.

Chủ dự án chọn cách thứ nhất (2026-12-18).

## 3. Công nghệ

### 3.1. Đối chiếu bản gốc với KVPhoto

| Bản gốc | Trong KVPhoto | Ghi chú |
|---|---|---|
| Kotlin | TypeScript | |
| Jetpack Compose | React 19 và zustand (`src/store.ts`) | |
| Coroutines | Web Worker (`analyze.worker.ts`), Promise, `AbortSignal` | Nhận diện chạy ngoài luồng giao diện. |
| Photo Picker / SAF | Ô chọn file của WebView; Android mở trình chọn ảnh của hệ thống | |
| MediaStore | `@capacitor/filesystem`, lưu vào `Pictures/KVPhoto` (`src/media.ts`) | Cần kiểm tra ảnh có hiện trong thư viện ảnh trên Android 10 trở lên (M4). |
| OpenCV / C++ | Shader WebGL2 (`src/engine/shaders.ts`) và TypeScript | |
| LiteRT / ONNX Runtime | MediaPipe Tasks Vision 1.4 chạy WASM (TFLite bên trong) | Thử GPU trước, lỗi thì dùng CPU. |
| GPU/NPU delegate | Chỉ có WebGL và WebGPU của trình duyệt. NPU cần plugin gốc. | |
| Model inpainting | Plugin Capacitor viết Kotlin (M6) | Chưa chọn model. |

### 3.2. Model

| Việc | Đang dùng | Ghi chú |
|---|---|---|
| Khuôn mặt, điểm mốc | MediaPipe `face_landmarker` float16 | Hỗ trợ nhiều mặt. |
| Người, tóc, da, quần áo | MediaPipe `selfie_multiclass_256x256` | Có sẵn lớp tóc. Tóc mảnh được tinh lại bằng guided filter. |
| Bầu trời | Thuật toán riêng (`src/engine/sky.ts`) | Không cần model. |
| Phân vùng cảnh, độ sâu | Chưa dùng | Chỉ thêm khi thật cần, không chặn bản đầu. |
| Inpainting | Chưa có | M6. |

Mọi model ghi vào `docs/MODEL_EVALUATION.md` với các mục:
- tên và phiên bản, nguồn tải chính thức;
- giấy phép và điều kiện thương mại;
- kích thước, đầu vào/đầu ra, độ phân giải;
- runtime và CPU/GPU đã thử thật;
- RAM đỉnh, thời gian chạy, thiết bị đã thử;
- hạn chế đã biết;
- checksum SHA-256 của file đóng gói.

Không commit model lớn vào Git khi không cần. Hai model MediaPipe tổng khoảng 20 MB. Nếu giấy phép cho phép, chúng sẽ được đóng gói vào app qua script tải về lúc build, có kiểm checksum **(chờ A5)**.

## 4. Kiến trúc

### 4.1. Luồng xử lý trong KVPhoto

```
Mở ảnh (media.ts: giải mã, xoay theo EXIF, tạo bản xem trước)
        |
        v
Phân tích trong Web Worker (analyze.ts, 1024 px)
   |-- face_landmarker      -> khuôn mặt, điểm mốc
   |-- selfie_multiclass    -> người, tóc, da
   '-- sky.ts               -> bầu trời
        |
        v
Mặt nạ bảo vệ (mới: protect.ts)
   hợp(mặt, tóc, người) + nét cọ sửa tay -> kiểm tra -> viền mềm
        |
        v
Renderer WebGL (renderer.ts), từng khung hình:
   heal -> swapSky -> SEASON -> retouch -> warp -> areas -> grade -> finish
                       |
                       '-- chỉ đổi vùng nền, ghép lại người từ ảnh gốc
        |
        v
Xem trước (Viewer) / Xuất ảnh full độ phân giải (ExportDialog, media.ts)
        |
        '-- (M6) Inpainting trên máy, qua plugin gốc -> ghép lại người -> trở thành ảnh mới
```

### 4.2. Nguyên tắc

- Component React không gọi trực tiếp model. Model chỉ được gọi từ `src/engine` và worker.
- Phần `src/engine` không phụ thuộc DOM hay React, để test được bằng vitest. Riêng renderer và WebGL được phép dùng DOM.
- Việc nặng chạy trong worker hoặc GPU, không chặn giao diện.
- Đổi mùa không cần huỷ job, vì shader vẽ lại mỗi khung hình. Phân tích và AI tạo ảnh phải huỷ được bằng `AbortSignal`.
- Giải phóng `ImageBitmap`, texture WebGL và phiên model khi không dùng.
- Mọi việc bất đồng bộ có đủ trạng thái: chờ, đang chạy, tiến độ (nếu đo được), xong, lỗi, đã huỷ.
- Nhật ký kỹ thuật không chứa nội dung ảnh.

### 4.3. Module

| Module bản gốc | File trong KVPhoto |
|---|---|
| image | `src/media.ts`, `src/library.ts` |
| vision | `src/engine/analyze.ts`, `analyze.worker.ts`, `analyzer.ts`, `landmarks.ts`, `sky.ts` |
| mask, protection | mới: `src/engine/protect.ts`; dùng lại `regions.ts` (nét cọ) |
| season | `src/engine/season.ts`, shader `SEASON` trong `shaders.ts`, `renderer.ts` |
| generation | `src/seasonAi.ts` (đám mây, chờ A1); M6: plugin Android mới |
| runtime | phần thử GPU rồi CPU trong `analyze.ts` |
| storage | `src/library.ts` (lịch sử, IndexedDB), `src/engine/edit.ts` (chỉnh sửa lưu theo ảnh) |
| ui | `src/components/Seasons.tsx`, mới: `MaskEditor.tsx`, `Viewer.tsx`, `ExportDialog.tsx` |

### 4.4. Giao diện kiểu dữ liệu (TypeScript)

```ts
// src/engine/protect.ts (mới)
export interface ProtectionMasks {
  w: number;
  h: number;
  /** 0..255, 255 = giữ nguyên tuyệt đối. Đã gồm nét cọ sửa tay. */
  protect: Uint8Array;
  /** Tỉ lệ ảnh được bảo vệ, 0..1, dùng để kiểm tra. */
  share: number;
}

export type MaskCheck =
  | { ok: true }
  | { ok: false; reason: 'empty' | 'nearly-all' | 'no-analysis' };

export function protectionOf(analysis: Analysis, strokes: MaskStroke[]): ProtectionMasks;
export function checkMask(masks: ProtectionMasks): MaskCheck;

// Nét cọ sửa mặt nạ, lưu trong Edit.season như các chỉnh sửa khác
export interface MaskStroke {
  mode: 'protect' | 'allow';
  size: number;      // theo tỉ lệ cạnh dài của ảnh
  points: Point[];   // toạ độ ảnh 0..1
}

// M6, plugin gốc
export interface Inpainter {
  available(): Promise<{ ok: boolean; why?: string; device?: string }>;
  inpaint(png: Blob, editable: Blob, prompt: string, seed: number, signal: AbortSignal): Promise<Blob>;
}
```

## 5. Yêu cầu chức năng

### FR-01. Mở ảnh
- Mở JPEG và PNG từ thư viện hoặc máy ảnh. Mở HEIC nếu WebView giải mã được.
- Xoay đúng theo EXIF. Có test cho ảnh xoay 90°, 180° và 270°.
- Không ghi đè file gốc.
- Không giữ nhiều bản full độ phân giải cùng lúc. Xem trước dùng bản thu nhỏ.
- File hỏng hoặc không hỗ trợ: báo "Không đọc được ảnh này", không treo app.
- Có trạng thái đang mở ảnh.
- *Đã có:* phần lớn. *Cần làm:* test xoay ảnh, thông báo lỗi giải mã rõ ràng.

### FR-02. Phân tích ảnh
- Tách người, nhận mặt và điểm mốc khi model sẵn sàng.
- Ảnh không có người: báo "Không thấy người, đổi mùa cho cả cảnh".
- Nhiều người: mặc định bảo vệ tất cả.
- Model lỗi: báo lỗi, không ra kết quả sai một cách im lặng.
- *Đã có:* tách người, mặt, tóc, trời, nhiều mặt. *Cần làm:* model nằm sẵn trong app, thông báo ảnh không có người.

### FR-03. Mặt nạ bảo vệ
- `protect = hợp(mặt, tóc, người) + cọ bảo vệ − cọ cho phép đổi`. Phần còn lại là vùng được đổi.
- Mặt nạ mềm, xử lý được tóc bán trong suốt và viền răng cưa.
- Viền mềm có kiểm soát. Không co giãn tuỳ tiện làm mất tóc hay ăn vào người.
- Kiểm tra mặt nạ rỗng (khi ảnh có mặt) hoặc phủ trên 90% ảnh, rồi cảnh báo.
- Xem được lớp phủ vùng bảo vệ.

### FR-04. Sửa mặt nạ bằng tay
- Cọ bảo vệ, cọ cho phép đổi, cỡ cọ.
- Undo/redo, đặt lại về mặt nạ tự động.
- Lớp phủ màu bán trong suốt.
- Phóng to và kéo ảnh.
- Nét cọ lưu theo ảnh, mở lại vẫn còn.
- Dùng lại hạ tầng cọ của công cụ Vùng (shader `STROKE`, `regions.ts`).

### FR-05. Chọn mùa
Mỗi mùa có cấu hình riêng (mục 6), không chỉ đổi màu toàn ảnh.

| Mùa | Nội dung |
|---|---|
| Xuân | Tông sáng, mềm. Cây trổ hoa hồng. Nắng dịu. Cánh hoa rơi. |
| Hạ | Lá xanh đậm. Nắng mạnh nhưng không cháy. Trời xanh. Nắng lóe. |
| Thu | Lá vàng, cam, đỏ. Tông ấm. Ánh chiều. Lá rơi. |
| Đông | Tông lạnh. Tuyết trên cây và mặt đất. Sương nhẹ. Tuyết rơi. Không phủ tuyết lên người hay quần áo. |

*Đã có:* cả bốn mùa từ 0.13.0.

### FR-06. Bộ vẽ mùa Classic
- Nhận ảnh, mặt nạ, cấu hình mùa, cường độ, seed.
- Chỉ đổi vùng nền. Vùng bảo vệ giữ nguyên điểm ảnh gốc, kể cả hạt rơi và ánh sáng mùa.
- Có cường độ mùa và cường độ hạt rơi.
- Cùng seed thì cùng kết quả.
- Không đổi kích thước ảnh.
- *Còn hai lỗi:* hạt rơi đang vẽ lên người, và ánh sáng mùa phủ lên người khoảng 40–45%. Sửa ở M3.

### FR-07. AI tạo ảnh trên máy (tuỳ chọn, M6)
- Chỉ làm sau khi Classic đạt nghiệm thu.
- **Đầu vào:** ảnh, mặt nạ vùng được đổi, prompt theo mùa, seed, độ mạnh, kích thước chạy.
- **Đầu ra:** ảnh mới, tên và phiên bản model/runtime, thời gian, lỗi hoặc cảnh báo.
- Không gọi cloud.
- Không chạy khi chưa có model hoặc máy không đủ điều kiện. Khi đó ghi rõ "Máy này chưa hỗ trợ".
- Huỷ được. Có giới hạn RAM và kích thước ảnh.
- Luôn ghép lại vùng người từ ảnh gốc.
- Không hứa giữ danh tính tuyệt đối khi chưa test.

### FR-08. Xem trước
- Có "Giữ để xem gốc" và chế độ chia đôi trước/sau. *Đã có.*
- Phóng to và kéo. *Đã có.*
- Xem trước dùng ảnh thu nhỏ. Đổi mùa hiện ngay, vì shader vẽ lại mỗi khung hình.
- Giao diện không bị chặn.

### FR-09. Xuất ảnh
- Lưu file mới, không ghi đè gốc. *Đã có.*
- JPEG và PNG có chọn chất lượng; WebP, AVIF đã có thêm.
- Giữ tỉ lệ và độ phân giải gốc nếu đủ bộ nhớ. Thiếu bộ nhớ thì giảm kích thước và báo rõ.
- Android: lưu vào `Pictures/KVPhoto`. Kiểm tra ảnh hiện trong thư viện ảnh của máy.
- Không giữ mặt nạ hay file tạm lâu hơn cần thiết.
- Báo lưu thành công hoặc thất bại.

### FR-10. Không cần mạng và quyền riêng tư
- Sau khi cài app, bốn mùa Classic chạy được khi tắt Wi-Fi và dữ liệu di động.
- Bốn mùa không gửi ảnh, mặt nạ, điểm mốc ra mạng.
- Không dùng SDK thống kê hay báo lỗi gửi kèm ảnh.
- App vẫn giữ quyền INTERNET cho: kiểm tra bản cập nhật trên GitHub, kết nối máy ảnh và điện thoại qua Wi-Fi, và AI đám mây nếu được giữ **(A1)**. Những tính năng này không gửi ảnh, trừ AI đám mây do người dùng tự bấm.
- Xoá file tạm sau khi xong.

## 6. Cấu hình mùa

Đã làm ở M3: `SEASON_CONFIGS` trong `src/engine/season.ts`. Shader đọc màu và độ mạnh qua uniform (`seasonUniforms`). Cách vẽ riêng của từng mùa (hình hoa, lá, tuyết, cách nhận cây, nước) vẫn nằm trong shader. Kiểu dữ liệu thật có ở `SeasonConfig`; bản dưới là bản dự kiến ban đầu.

```ts
// src/engine/season.ts
export interface SeasonConfig {
  schemaVersion: 1;
  id: 'spring' | 'summer' | 'autumn' | 'winter';
  label: string;            // 'Mùa Thu'
  grade: { temperature: number; saturation: number; contrast: number; light: number };
  foliage: { hues: [string, string, string]; share: number };   // màu lá/hoa và tỉ lệ cây đổi màu
  sky: { tint: string; mix: number };
  ground: { kind: 'blossom' | 'grass' | 'leaves' | 'snow'; amount: number };
  water: { tint: string; mix: number };
  effects: { fall: 'petals' | 'sun' | 'leaves' | 'snow'; fog: number };
  /** Chỉ dùng cho AI tạo ảnh (M6) hoặc AI đám mây. Classic không phụ thuộc vào prompt. */
  generation: { enabled: boolean; prompt: string };
}
```

- Có đủ bốn file cấu hình, có test kiểm tra từng file đúng schema.
- Đổi cấu hình thì ảnh đổi theo mà không phải sửa shader.
- `schemaVersion` dùng để nâng cấp chỉnh sửa đã lưu khi schema đổi.

## 7. Giao diện

KVPhoto đã có màn chính và trình chỉnh sửa. Bốn mùa không tạo màn hình riêng mà gắn vào chỗ sẵn có.

| Màn bản gốc | Trong KVPhoto |
|---|---|
| Home / chọn ảnh | Màn Thư viện và nút mở ảnh hoặc chụp ảnh (đã có). Thêm dòng trạng thái "Nhận diện: sẵn sàng / chưa sẵn sàng". |
| Editor | Thẻ "Bốn mùa": bốn nút mùa, thanh cường độ, thanh hạt rơi, nút "Sửa vùng giữ nguyên". Undo/redo, trước/sau và xuất ảnh dùng nút chung của trình chỉnh sửa. |
| Mask Editor | Mới: lớp phủ trên ảnh, cọ bảo vệ, cọ cho phép đổi, cỡ cọ, undo/redo, đặt lại, xong. |
| Export | Hộp xuất ảnh (đã có). |

Mọi việc bất đồng bộ có đủ trạng thái. Không hiện phần trăm giả khi không đo được tiến độ.

## 8. Yêu cầu phi chức năng

### NFR-01. Tốc độ
Mục tiêu để đo, không phải cam kết cho mọi máy:

| Hạng mục | Mục tiêu trên máy tham chiếu |
|---|---|
| Phân tích (mặt, người, trời) | khoảng 2 giây hoặc ít hơn |
| Đổi mùa trên xem trước | tức thì (mỗi khung hình) |
| Xuất ảnh full độ phân giải | khoảng 3–10 giây |
| Giao diện | không bị chặn |

Đo riêng từng bước: giải mã, phân tích, dựng mặt nạ, vẽ mùa, ghép, xuất.

### NFR-02. Bộ nhớ
- Không giữ nhiều bản full độ phân giải.
- Giải phóng `ImageBitmap`, texture, phiên model.
- Có giới hạn kích thước xem trước và kích thước texture theo máy.
- Thử ảnh 50 MP.
- Mục tiêu RAM chỉ đặt sau khi đo trên máy thật.

### NFR-03. Nhiệt và pin
- Không vẽ lại liên tục khi người dùng không thao tác (hạt rơi chỉ chuyển động khi cần).
- Huỷ được việc dài.
- Không giữ phiên model khi không dùng.

### NFR-04. Tương thích
- Luôn có đường CPU. Không crash khi GPU không khởi tạo được.
- Có danh sách máy đã thử trong `docs/TEST_PLAN.md`.

### NFR-05. Dễ bảo trì
- Logic ảnh nằm trong `src/engine`, không nằm trong component React.
- Có test cho phép toán mặt nạ, cấu hình mùa và phép ghép.
- Không phụ thuộc cứng vào một nhà cung cấp AI.

## 9. Milestone

Chi tiết file và tiêu chí "xong" ở [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) mục 3.

| Milestone | Nội dung | Ghi chú |
|---|---|---|
| M0 | Khảo sát | Xong. |
| M1 | Model nằm sẵn trong app, xoay EXIF, lỗi giải mã, ảnh không có người | Chờ A5 (giấy phép). |
| M2 | Mặt nạ bảo vệ, kiểm tra, màn sửa mặt nạ | |
| M3 | Bảo vệ người tuyệt đối, cấu hình mùa có version, test | |
| M4 | Xuất ảnh, ảnh lớn, lưu vào thư viện ảnh | |
| M5 | Đo trên máy thật | Chờ A3, A4 (thiết bị, ảnh thử). |
| M6 | Nghiên cứu AI tạo ảnh trên máy | Không bắt buộc để phát hành. |
| M7 | Kiểm tra quyền riêng tư, giấy phép, phát hành | Mỗi lần phát hành cần chủ dự án duyệt. |

## 10. Tiêu chí nghiệm thu

**Chức năng**
- [ ] Mở được JPG và PNG, xoay đúng EXIF.
- [ ] Tách được người, nhận được mặt.
- [ ] Xem được vùng bảo vệ và sửa được bằng cọ.
- [ ] Đủ bốn mùa, có cường độ, có trước/sau.
- [ ] Lưu ảnh mới, không ghi đè gốc.
- [ ] Bốn mùa chạy khi tắt Wi-Fi và dữ liệu di động.
- [ ] Bốn mùa không gửi ảnh ra mạng (kiểm tra bằng nhật ký mạng).
- [ ] Mọi tính năng cũ vẫn chạy (test cũ đều qua).

**Chất lượng**
- [ ] Không có viền cắt ghép rõ trong bộ ảnh thử.
- [ ] Vùng người giống hệt ảnh gốc: test so điểm ảnh, sai số bằng 0.
- [ ] Tóc xử lý hợp lý.
- [ ] Không có tuyết, hoa, lá đè lên người.
- [ ] Ảnh xuất đúng kích thước và chiều.
- [ ] Xử lý liên tiếp 20 ảnh không crash, RAM không tăng mãi.

**Hiệu năng:** ghi số đo thật, kèm máy, chip, RAM, phiên bản Android, phiên bản model, GPU hay CPU, độ phân giải và số lần chạy.

## 11. Kiểm thử

- **Test tự động (vitest):** phép toán mặt nạ, kiểm tra mặt nạ, cấu hình mùa, ghép ảnh, xoay EXIF, nét cọ.
- **Test trên trình duyệt:** chạy bốn mùa trên ảnh mẫu, chụp ảnh so sánh.
- **Test trên máy:** cần ít nhất một máy tầm trung và một máy cao cấp **(A3)**.
- **Bộ ảnh thử:** 100 ảnh có quyền sử dụng **(A4)**, gồm 25 cận mặt, 25 nửa người, 25 toàn thân, 25 nhiều người hoặc cảnh khó.
  - Tình huống bắt buộc: tóc dài, tóc bay, tóc hoặc áo trùng màu nền, ngược sáng, thiếu sáng, nền nhiều cây, đứng trước kính, bị che một phần, nhiều người, ảnh rất lớn, ảnh không có người, file hỏng.
  - Mỗi ảnh có mã riêng, để ngoài repo. Không đưa ảnh cá nhân vào repo công khai.
- Mỗi lần thử ghi: mã ảnh, máy, phiên bản model, kết quả mong đợi, kết quả thật, thời gian, RAM nếu đo được, đạt hay không, ghi chú.

## 12. Lỗi và cách xử lý

| Lỗi | Cách xử lý |
|---|---|
| Không giải mã được ảnh | Báo "Không đọc được ảnh này". |
| Thiếu model | Bản Android: không xảy ra sau M1. Bản trình duyệt: tải từ nguồn chính thức, báo nếu không có mạng. |
| Khởi tạo GPU lỗi | Chuyển sang CPU (đã có). |
| Phân tích lỗi | Báo lỗi, không áp mùa có bảo vệ người. |
| Mặt nạ không hợp lệ | Báo và mở màn sửa mặt nạ. |
| Hết bộ nhớ khi xuất | Giảm kích thước, báo người dùng. |
| Máy không hỗ trợ AI tạo ảnh | Ghi "Máy này chưa hỗ trợ", Classic vẫn dùng được. |
| Lưu ảnh lỗi | Báo lỗi, giữ kết quả trong trình chỉnh sửa để thử lại. |
| Người dùng huỷ | Dừng việc, giải phóng tài nguyên. |

Không nuốt lỗi. Nhật ký có thông tin kỹ thuật nhưng không có ảnh hay thông tin riêng tư.

## 13. Bảo mật, quyền riêng tư, giấy phép

- Bốn mùa không cần backend và không tải ảnh lên.
- Không ghi ảnh vào nhật ký.
- Chỉ dùng model có nguồn rõ ràng. Kiểm tra giấy phép code, trọng số model và mọi asset; ghi attribution nếu giấy phép yêu cầu.
- Chỉ xin quyền thật cần. Quyền hiện có: INTERNET, CAMERA, ACCESS_NETWORK_STATE, ACCESS_LOCAL_NETWORK, WRITE_EXTERNAL_STORAGE (chỉ Android 10 trở xuống).
- App KVPhoto Admin là bản nội bộ, không phát hành, không liên quan tới bốn mùa.

## 14. Tài liệu phải duy trì

1. `README.md`: giới thiệu, cách build và chạy (đã có, bổ sung phần bốn mùa).
2. `docs/REQUIREMENTS.md`: tài liệu này.
3. `docs/ARCHITECTURE.md`: sơ đồ và luồng dữ liệu, tạo ở M2.
4. `docs/IMPLEMENTATION_PLAN.md`: kế hoạch và trạng thái.
5. `docs/MODEL_EVALUATION.md`: model, giấy phép, số đo; tạo ở M1.
6. `docs/TEST_PLAN.md`: test và kết quả; tạo ở M3.
7. `docs/ASSUMPTIONS.md`: giả định và quyết định.

Sau mỗi milestone, báo lại:
- đã xong gì;
- file nào đổi;
- lệnh build/test đã chạy và kết quả;
- vấn đề còn lại;
- bước tiếp theo.

## 15. Lệnh khởi động cho Claude Code

> Đọc `docs/REQUIREMENTS.md`, `docs/IMPLEMENTATION_PLAN.md` và `docs/ASSUMPTIONS.md`. Làm lần lượt M1 đến M5 trong KVPhoto hiện có, giữ nguyên công nghệ và mọi tính năng cũ. Ưu tiên bốn mùa Classic chạy không cần mạng, bảo vệ tuyệt đối người trong ảnh, có màn sửa mặt nạ, xem trước và xuất ảnh. Sau mỗi milestone chạy `npx tsc -b`, vitest, `npm run apk`, cập nhật tài liệu và báo kết quả. Không làm nút giả, không gửi ảnh ra server trong bốn mùa, không đóng gói model khi chưa đọc giấy phép. Chưa làm AI tạo ảnh trên máy. Không commit, push hay phát hành khi chưa được duyệt.
