# Báo cáo Google Sheets theo ngày (v3)

## Luồng chạy

07:00:00 giờ Việt Nam mỗi ngày, server lấy đơn có `crm_status_updated_at` từ 00:00 hôm trước
đến trước 00:00 hôm nay (UTC+7). Đơn mới chưa có timestamp CRM (null) được lấy theo ngày tạo trong cùng khoảng. Không lọc trạng thái, nhóm sở hữu hoặc dấu đã xuất.
Không cập nhật `exported_at`, `sheets_exported_at`, không sửa/xóa đơn hay log đồng bộ.
Chỉ ghi activity log EXPORT để theo dõi kết quả.
Mỗi đơn một dòng, dù có nhiều gói/tùy chọn. File vẫn chia theo năm,
nhưng tab mới là `YYYY-MM-DD`, chứa tất cả sản phẩm trong ngày.
Các tab tháng/sản phẩm cũ giữ nguyên. Thêm tab `Tổng hợp` chứa toàn bộ đơn đã báo cáo trong cùng năm. Mỗi lượt chạy ghi vào cả tab ngày và tab Tổng hợp; mã đã có được cập nhật, mã mới nối cuối. Khi nâng cấp, lượt xuất tiếp theo tự gộp các tab ngày cũ vào Tổng hợp một lần.

Tám cột: `ma_don`, `ngay_tao`, `san_pham`, `trang_thai_crm`, `dong_bo`, `tong_tien`, `don_test`, `ngay_cap_nhat`.
- Cột ngay_tao giữ ngày tạo ban đầu dạng ISO 8601 UTC. Chọn đơn, tên tab và năm file theo ngày cập nhật trạng thái CRM (UTC+7), fallback ngày tạo chỉ khi timestamp CRM null.
- Tên sản phẩm là tên landing page trên bảng Đơn hàng + tên XML ID/tùy chọn nếu có.
- Trạng thái CRM dùng cùng mapping giao diện; mã chưa biết giữ nguyên; chưa có là Chờ xác nhận.
- Đồng bộ: SUCCESS → Thành công; PENDING → Chờ xử lý; FAILED/TIMEOUT → Thất bại.
- Tổng tiền gồm ship, UZS đầy đủ, dạng số.
- Đơn test: CRM `testy` hoặc tên khách trim/lowercase bằng `test`. Không xuất thông tin khách hàng.
- Gửi lại cùng ngày sẽ cập nhật dòng theo `ma_don` và thêm dòng chưa có, không nối trùng.
- Ngày không có đơn: job trả skipped và không tạo tab rỗng.
- Đơn cũ đổi trạng thái hôm qua được xuất lại vào tab hôm qua; Tổng hợp trong file năm cập nhật cùng ma_don. Tab ngày cũ giữ dữ liệu ở lần xuất trước. Một đơn có thể xuất hiện ở nhiều tab ngày nhưng chỉ một dòng trong Tổng hợp của mỗi năm.
- Năm mới tạo file theo năm cập nhật; Tổng hợp của năm cũ giữ nguyên, không đồng bộ ngược file năm cũ.
- Dùng timestamp thay đổi trạng thái từ CRM, không dùng updated_at chung hoặc thời điểm job kiểm tra CRM. Nếu CRM trả timestamp thuộc ngày cũ do webhook đến muộn, job quét hôm qua không tự bắt bù.
- Đây là trạng thái hiện tại trong DB tại thời điểm xuất, không phải lịch sử mọi lần chuyển trạng thái. Nếu một đơn đổi nhiều lần, chỉ xuất trạng thái mới nhất đang lưu.

## Cấu hình Apps Script (bắt buộc cập nhật khi chuyển từ v2)

1. Dùng tài khoản có quyền chỉnh sửa thư mục Google Drive đích.
2. Mở Apps Script đang triển khai. Thay code bằng toàn bộ `src/lib/google-apps-script.js`.
3. Giữ các Script Properties:
   - EXPORT_FOLDER_ID: ID thư mục Drive.
   - EXPORT_SECRET: khóa dùng chung với GOOGLE_APPS_SCRIPT_SECRET của ứng dụng.
   - EXPORT_FILE_PREFIX: tùy chọn, mặc định Lead Admin.
   - Giữ YEAR_SPREADSHEET_YYYY để tiếp tục dùng file năm đã tạo. Không xóa các properties cũ.
4. Chạy `checkSetup` trong editor và cấp quyền Drive/Sheets nếu được hỏi.
5. Deploy → Manage deployments → Edit → New version → Deploy.
   Execute as: Me; quyền gọi web app: Anyone (script tự xác thực secret).
   Giữ URL /exec cũ. Chỉ Save code không cập nhật deployment đang chạy.
6. Không dùng chung một file báo cáo cho nhiều database có `ma_don` trùng nhau.
   Local nên dùng deployment/thư mục riêng để không ghi đè báo cáo production.

## Cấu hình ứng dụng

```dotenv
GOOGLE_APPS_SCRIPT_URL=https://script.google.com/macros/s/YOUR_DEPLOYMENT/exec
GOOGLE_APPS_SCRIPT_SECRET=YOUR_PRIVATE_SECRET
CRON_SECRET=YOUR_INTERNAL_CRON_SECRET
SHEETS_EXPORT_TIME=07:00:00
```

SHEETS_EXPORT_TIME có dạng HH:mm:ss, luôn UTC+7, không phụ thuộc TZ của server.
Bỏ SHEETS_EXPORT_MONTHS cũ. Không cần REPORT_EXPORT_KEY hay API CSV.
Để kiểm thử chu kỳ, chỉ đặt một biến (thắng lịch chạy theo giờ):

```dotenv
SHEETS_EXPORT_INTERVAL_SECONDS=30
# hoặc SHEETS_EXPORT_INTERVAL_MINUTES=5
# hoặc SHEETS_EXPORT_INTERVAL_HOURS=1
```

Restart server sau khi đổi env. Chế độ interval chạy lần đầu sau 15 giây,
sau đó theo chu kỳ; nếu lượt cũ chưa xong thì bỏ qua lượt trùng.
Trong dev, lịch theo giờ chỉ bật khi đặt rõ SHEETS_EXPORT_TIME, hoặc đặt interval.
Production mặc định 07:00:00. Lịch ngày không chạy ngay lúc khởi động.
Scheduler trong tiến trình cần app chạy liên tục (PM2 một instance như hiện tại).
Nếu server tắt đúng giờ hoặc lượt xuất lỗi, gọi cron thủ công trong ngày để chạy lại;
không tự bù nhiều ngày cũ và không tự retry lỗi ở chế độ lịch ngày.

## Kiểm thử

1. Dùng database và Apps Script test riêng. Chuẩn bị đơn có thời gian cập nhật CRM hôm qua và hôm nay, bao gồm đơn tạo từ nhiều ngày trước.
2. Đặt SHEETS_EXPORT_INTERVAL_SECONDS=30, restart `npm run dev`.
3. Theo dõi log `[Cron/ExportSheets]`; mở file năm, tab ngày hôm qua.
4. Kiểm tra chỉ có đơn cập nhật CRM hôm qua (hoặc đơn mới hôm qua có timestamp CRM null) theo UTC+7; 8 cột, không có tên/SĐT/địa chỉ khách.
5. Chờ chạy lần hai: số dòng giữ nguyên. Đổi trạng thái một đơn test và giữ timestamp trong ngày hôm qua rồi chạy lại:
   dòng ma_don đó cập nhật, không thêm dòng trùng.
6. Kiểm tra các dấu xuất và bản ghi đơn không thay đổi.
7. Kiểm tra ranh giới: crm_status_updated_at hôm qua 00:00 có mặt; hôm nay 00:00 không có mặt. Sau đó chuyển timestamp sang ngày kế tiếp và chạy ở ngày tương ứng: xuất vào tab mới, Tổng hợp chỉ cập nhật dòng cũ.
8. Kiểm tra đơn CRM testy và tên ` Test ` đều có don_test=1.
9. Kiểm tra không có đơn hôm qua trả skipped; secret sai trả 401.
10. Kết thúc test: bỏ tất cả SHEETS_EXPORT_INTERVAL_*, giữ SHEETS_EXPORT_TIME=07:00:00 và restart.

Gọi thủ công trên server (Linux), lấy secret từ cấu hình riêng, không gửi lên nhóm:

```bash
curl --fail-with-body -H "x-cron-secret: YOUR_CRON_SECRET" http://127.0.0.1:3000/api/cron/export-sheets
```

API vẫn được bảo vệ bằng CRON_SECRET. Không gọi từ cửa sổ ẩn danh mà thiếu header này.
Chạy test tự động, không gọi Google hoặc database thật:

```bash
node --test scripts/test-sheets.cjs scripts/test-background-jobs.cjs scripts/test-export-retains-orders.cjs
```

Không cần migration database cho thay đổi này. Khi deploy: cập nhật Apps Script v3,
cấu hình env, build ứng dụng, restart PM2 với --update-env. Không chạy đồng thời cron ngoài
và scheduler nội bộ nếu không cần. Apps Script có khóa ghi để chống ghi chồng; ma_don chống trùng.

## Tab Tổng hợp (cập nhật Apps Script)

Thay code bằng `src/lib/google-apps-script.js`, Save và Deploy → Manage deployments → Edit → New version → Deploy.
Không cần thay URL, env hay database. Giao thức vẫn là v3.
Lần xuất tiếp theo tự tạo Tổng hợp và gộp các tab YYYY-MM-DD hiện có trong file năm.
Các tab tháng/sản phẩm từ định dạng cũ không được gộp vì khác cấu trúc cột.
Nếu cần gộp ngay cả khi hôm qua không có đơn, hoặc cập nhật lại toàn bộ Tổng hợp từ các tab ngày:
chọn hàm `mergeAllDailyReports` trong Apps Script editor và Run. Hàm chạy cho các file
YEAR_SPREADSHEET_YYYY đang đăng ký, không query database và không sửa các tab ngày.
Chạy lại không thêm dòng trùng, giữ nguyên 8 cột. Tổng hợp chứa dữ liệu đã xuất,
không phải tất cả đơn trong database chưa từng được xuất.
Nếu ghi tab Tổng hợp lỗi sau khi tab ngày đã thành công, request báo lỗi; gọi lại job sẽ sửa đủ cả hai tab.
Để test, xuất hai ngày khác nhau rồi xác nhận Tổng hợp có tổng số đơn của cả hai ngày;
chạy lại cùng ngày hoặc đổi trạng thái rồi gửi lại: số dòng không tăng, dữ liệu cập nhật ở cả hai nơi.

## Nạp toàn bộ đơn lịch sử vào Tổng hợp của năm hiện tại

API mới `POST /api/orders/export-sheets/bootstrap` yêu cầu đăng nhập Admin tổng (role ADMIN).
Luồng này chỉ đọc toàn bộ đơn còn trong DB, không lọc ngày/trạng thái/nhóm/dấu xuất,
không sửa đơn hay đánh dấu đã xuất. Chỉ ghi tab Tổng hợp của năm hiện tại theo UTC+7,
không tạo tab ngày lịch sử; trạng thái là dữ liệu hiện tại lúc đọc từng lô.
Không tự chạy khi restart hoặc theo lịch. Mỗi request đọc/gửi tối đa 500 đơn.
Lượt đầu chốt ID tối đa để các đơn mới đến không kéo dài quá trình; các lượt sau
sử dụng nextCursor giữ nguyên file năm, kể cả nếu quá trình chạy qua giao thừa.
Chạy lại từ đầu an toàn nhờ upsert ma_don. Không xóa những dòng đã có trên Sheet.

Bắt buộc cập nhật TOÀN BỘ Apps Script và Deploy New version để hỗ trợ action bootstrap,
sau đó build/restart ứng dụng. URL, secret và database không thay đổi.

Cách chạy từ trình duyệt sau khi đăng nhập Admin tổng, tại trang Lead Admin:
Mở F12 → Console, chạy đoạn sau (có thể dùng trong local với deployment test):

```javascript
(async () => {
  let cursor = null;
  let total = 0;
  for (;;) {
    const response = await fetch('/api/orders/export-sheets/bootstrap', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cursor }),
    });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.error || 'Nạp dữ liệu lỗi; có thể chạy lại từ đầu');
    total += data.totalRows;
    console.log({ total, ...data });
    if (data.done) break;
    cursor = data.nextCursor;
  }
})();
```

Hoặc trong Postman dùng cookie đăng nhập Admin, POST body `{}` lần đầu;
chưa done thì POST `{ "cursor": <nextCursor từ phản hồi trước> }` đến khi done=true.
Không dùng CRON_SECRET thay quyền đăng nhập ở API này.
Kiểm tra Tổng hợp chứa đơn từ nhiều năm cũ trong file năm hiện tại, không có tab ngày cũ mới tạo.
Chạy lại không tăng số dòng trùng; sau đó job ngày cập nhật đơn cũ theo ma_don như bình thường.
Khi sang năm mới, job ngày tiếp tục chia file theo năm cập nhật trạng thái;
không tự sao chép toàn bộ Tổng hợp năm trước sang năm mới.

## Cột ngay_cap_nhat

Cột H `ngay_cap_nhat` là updated_at của bản ghi đơn trong database dạng ISO 8601 UTC, ví dụ 2026-12-20T05:30:00Z.
Cột này không phụ thuộc timestamp CRM; phản ánh lần ghi bản ghi gần nhất, bao gồm các thao tác khác ngoài đổi trạng thái. Bộ lọc chọn đơn và tên tab vẫn theo crm_status_updated_at, fallback ngày tạo khi timestamp CRM null.
Áp dụng cả xuất ngày lẫn bootstrap Tổng hợp. Cập nhật ứng dụng và deploy New version Apps Script.
Script tự bổ sung cột H khi truy cập tab cũ đúng định dạng 7 cột; dữ liệu A–G giữ nguyên.
Các dòng cũ cần chạy lại bootstrap để lấy updated_at từ database; không dựng timestamp từ Sheet cũ.
Muốn điền ngày cập nhật hiện có cho toàn bộ Tổng hợp, chạy lại bootstrap; không tạo tab ngày lịch sử.

## Đồng bộ ngay_cap_nhat cho tab ngày cũ

Sau khi deploy bản Apps Script mới, gọi lại bootstrap đủ tất cả lô. Ngoài Tổng hợp,
script tìm ma_don trong các tab YYYY-MM-DD hiện có của cùng file năm và cập nhật duy nhất
cột H từ updated_at được ứng dụng gửi sang. Không thêm/xóa dòng hoặc tạo tab ngày lịch sử;
các cột A–G, đặc biệt trạng thái ngày cũ, giữ nguyên. Tab cũ 7 cột được thêm header H.
Job xuất ngày cũng đồng bộ cột H cho các đơn được chọn ở lượt đó trên các tab ngày cùng năm.
Dòng không thuộc lô được giữ nguyên. Bản ghi đã xóa khỏi DB không có dữ liệu để điền lại.
Lưu ý cột ngay_cap_nhat ở tab cũ nay là thời gian cập nhật bản ghi gần nhất đã xuất,
không phải thời gian của trạng thái lịch sử trên dòng đó.
Không dùng mergeAllDailyReports thay bootstrap để lấy updated_at: hàm merge chỉ đọc dữ liệu đã có trên Sheet.
Không cần migration, đổi env hoặc rebuild app cho phần cập nhật riêng Apps Script này.
