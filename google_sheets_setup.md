# Báo cáo Google Sheets theo ngày (v3)

## Luồng chạy

07:00:00 giờ Việt Nam mỗi ngày, server lấy tất cả đơn tạo từ 00:00 hôm trước
đến trước 00:00 hôm nay (UTC+7). Không lọc trạng thái, nhóm sở hữu hoặc dấu đã xuất.
Không cập nhật `exported_at`, `sheets_exported_at`, không sửa/xóa đơn hay log đồng bộ.
Chỉ ghi activity log EXPORT để theo dõi kết quả.
Mỗi đơn một dòng, dù có nhiều gói/tùy chọn. File vẫn chia theo năm,
nhưng tab mới là `YYYY-MM-DD`, chứa tất cả sản phẩm trong ngày.
Các tab tháng/sản phẩm cũ giữ nguyên. Thêm tab `Tổng hợp` chứa toàn bộ đơn đã báo cáo trong cùng năm. Mỗi lượt chạy ghi vào cả tab ngày và tab Tổng hợp; mã đã có được cập nhật, mã mới nối cuối. Khi nâng cấp, lượt xuất tiếp theo tự gộp các tab ngày cũ vào Tổng hợp một lần.

Bảy cột: `ma_don`, `ngay_tao`, `san_pham`, `trang_thai_crm`, `dong_bo`, `tong_tien`, `don_test`.
- Ngày tạo là ISO 8601 UTC, còn việc chọn ngày và tên tab theo UTC+7.
- Tên sản phẩm là tên landing page trên bảng Đơn hàng + tên XML ID/tùy chọn nếu có.
- Trạng thái CRM dùng cùng mapping giao diện; mã chưa biết giữ nguyên; chưa có là Chờ xác nhận.
- Đồng bộ: SUCCESS → Thành công; PENDING → Chờ xử lý; FAILED/TIMEOUT → Thất bại.
- Tổng tiền gồm ship, UZS đầy đủ, dạng số.
- Đơn test: CRM `testy` hoặc tên khách trim/lowercase bằng `test`. Không xuất thông tin khách hàng.
- Gửi lại cùng ngày sẽ cập nhật dòng theo `ma_don` và thêm dòng chưa có, không nối trùng.
- Ngày không có đơn: job trả skipped và không tạo tab rỗng.
- Ngày sau không tự cập nhật trạng thái của ngày trước nữa. Gọi lại trong cùng ngày chạy
  sẽ đọc lại trạng thái hiện tại của đơn tạo hôm trước.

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

1. Dùng database và Apps Script test riêng. Chuẩn bị đơn hôm qua và hôm nay.
2. Đặt SHEETS_EXPORT_INTERVAL_SECONDS=30, restart `npm run dev`.
3. Theo dõi log `[Cron/ExportSheets]`; mở file năm, tab ngày hôm qua.
4. Kiểm tra chỉ có đơn tạo hôm qua theo UTC+7; 7 cột, không có tên/SĐT/địa chỉ khách.
5. Chờ chạy lần hai: số dòng giữ nguyên. Đổi trạng thái một đơn test trong DB rồi chạy lại:
   dòng ma_don đó cập nhật, không thêm dòng trùng.
6. Kiểm tra các dấu xuất và bản ghi đơn không thay đổi.
7. Kiểm tra ranh giới: hôm qua 00:00 có mặt; hôm nay 00:00 không có mặt.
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
Chạy lại không thêm dòng trùng, giữ nguyên 7 cột. Tổng hợp chứa dữ liệu đã xuất,
không phải tất cả đơn trong database chưa từng được xuất.
Nếu ghi tab Tổng hợp lỗi sau khi tab ngày đã thành công, request báo lỗi; gọi lại job sẽ sửa đủ cả hai tab.
Để test, xuất hai ngày khác nhau rồi xác nhận Tổng hợp có tổng số đơn của cả hai ngày;
chạy lại cùng ngày hoặc đổi trạng thái rồi gửi lại: số dòng không tăng, dữ liệu cập nhật ở cả hai nơi.
