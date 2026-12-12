# BioBling: nhập Word và giao diện làm đề

Áp dụng patch trên nhánh kiểm thử rồi chạy:
    git apply --check BioBling-Nhap-Word-va-Phong-Thi-Fullscreen.patch
    git apply BioBling-Nhap-Word-va-Phong-Thi-Fullscreen.patch
    node check-navigator.cjs
    node build-site.cjs

Patch này bao gồm cả bản nhập Word di truyền trước đó; không áp thêm patch Word cũ. Nếu nhánh đã sửa các cùng chỗ, hãy đọc diff, hợp nhất phần thay đổi, chạy kiểm thử rồi mới triển khai. Không bỏ phần đăng đề Docs/PDF đang dùng.

## Giao diện theo ảnh tham chiếu
- Dùng màu BioBling. Ở đề có nội dung câu hỏi cấu trúc: mỗi câu là một thẻ, ảnh/bảng/phép lai nằm trong thân câu, bốn phương án A–D có NỘI DUNG hiển thị ngang trên desktop; tự xuống hai hoặc một cột khi hẹp. Đúng/Sai vẫn theo từng ý.
- Bảng số câu bên phải, số đã làm/tổng, bấm tới câu; trên điện thoại bảng đưa lên trước nội dung. Xử lý độc lập trạng thái chưa làm, làm một phần, đã làm và cờ xem lại. Một câu có thể đã làm và vẫn có cờ. Cờ ở góc phải thẻ. Số câu trùng giữa các phần không được trùng ID.
- Bản nhập Word có nút ở thanh Phòng Khảo Thí và cửa sổ gần kín màn hình. Trong đó, nút “Làm thử đề” cho phép thử bộ đầy đủ trên nội dung đã nhập hoặc đề mẫu. Đây là mô phỏng, không ghi bài làm lên hệ thống.
- Với đề cũ là tài liệu Docs/PDF nằm trong iframe: vẫn giữ phần đọc bên trái, phiếu trả lời/bảng câu bên phải; chỉ xếp bốn nút chữ cái ngang và làm rõ trạng thái/cờ. Không thể lấy nội dung phương án từ iframe để đưa cạnh chữ cái.

## Việc cần làm nếu muốn học sinh làm đề Word đã đăng thật
Hiện lối lưu của BioBling yêu cầu link Docs/Drive; patch không thay máy chủ hay đưa nội dung đã nhập lên hệ thống. Thêm kiểu đề có dữ liệu nội dung có cấu trúc ở phía máy chủ, quyền giáo viên soát và đăng, phiên bản đề và quyền xem bài; màn học sinh chỉ nhận câu hỏi và phương án sau khi được phép bắt đầu, tuyệt đối không gửi đáp án/chấm điểm trước thời điểm cho phép. Dùng luồng nộp bài, đồng hồ, quyền lớp, lưu nháp và chấm hiện có thay vì dùng logic mô phỏng. Duy trì hỗ trợ các đề cũ. Không tự deploy production.

## Kiểm thử nên chạy trên nhánh thử
1. Đề Word 18+4: thấy 4 ô có nội dung mỗi dòng desktop; trên mobile không tràn. Bảng ở phải/đầu trang thích hợp.
2. Chọn câu 1: bộ đếm tăng. Đánh dấu câu 1: vẫn đếm đã làm nhưng có cờ. Bấm số câu: cuộn và focus đúng. Chọn 1/4 ý Đ/S: là làm một phần, chưa tính hoàn tất.
3. Kiểm tra câu có ảnh, phép lai chữ hoa/chữ thường, chỉ số alen, bảng Punnett. Giữ nguyên thứ tự và không diễn giải lại.
4. Bài Docs/PDF cũ nộp và xem lại được; tài khoản học sinh không thấy nút quản trị. Kiểm tra nháp, cờ xem lại, nộp bài, điểm và quyền trước khi phát hành.


## Bắt buộc giữ nguyên khi Codex tích hợp
- Dùng chung **một luồng phòng thi thật**, không lấy logic của preview thay phần thi thật. Thay bố cục/render nội dung thôi. Giữ ID và hook hiện có của màn thi, khung điều khiển giám sát và nút thoát.
- startExamRoom yêu cầu fullscreen ngay trong click Bắt đầu/Tiếp tục, trước mạng. Nếu trình duyệt từ chối/không hỗ trợ, #liveExamModal vẫn phủ 100% vùng nhìn, nút Toàn màn hình vẫn dùng được. Xem lại điểm không tự bật fullscreen. Không coi việc browser từ chối fullscreen là gián đoạn hay gian lận.
- Đồng hồ thật dùng startExamTimer, hạn expiresAt và examServerOffset từ máy chủ; giữ đề vô hạn, resume không cấp thêm thời gian, tự nộp hết giờ đúng một lần. Bộ đếm preview không được copy sang production.
- Không sửa các API và hành vi /attempt/start, /attempt/presence, lưu/khôi phục nháp, đồng bộ đáp án/đánh dấu theo mã lượt, heartbeat, khi rời/mất kết nối, nộp bài và chấm/lịch sử. Không thay tiêu chí hủy lượt hoặc bỏ sự kiện visibilitychange.
- Giữ trang **Giám sát phòng thi** nhiều học viên, chế độ xem trực tiếp 1:1, tiến độ, tín hiệu/emote, thông báo và các điều khiển của mentor. Giữ nguyên quyền lớp/quyền admin, tách rõ xem lại và đang làm. Không mở quyền xem điểm/đáp án trước giờ được phép.
- Giữ tải lại đề/zoom/highlight/gạch chân/tẩy/xóa nét vẽ, nút mở đề lớn và trạng thái thu gọn phiếu cho đề Docs/PDF. Đối với đề Word, chỉ bật công cụ nào đã nối vào nội dung thực; không bỏ tính năng ở đề cũ.
- Cờ vàng là trạng thái độc lập: câu có thể đã làm và vẫn có cờ vàng, tô vàng cả biểu tượng trong thẻ câu và ô trên bảng. Đ/S làm một phần vẫn hiển thị riêng. Bấm số cuộn tới câu; giữ ID theo phần và số câu.

## Kiểm thử trước khi triển khai
Cùng lớp kiểm thử với hai tài khoản riêng (học viên và mentor): Bắt đầu → đồng hồ giảm → chọn đáp án/đánh dấu → thấy tiến độ ở màn giám sát → phát tín hiệu thử → lưu nháp/tải lại → hết giờ/nộp → xem lại. Chạy cả đề vô hạn, một trình duyệt từ chối fullscreen, và ca bắt đầu thất bại; không dùng lớp thật. Test node check-navigator.cjs, node build-site.cjs, và cd server && npm test. Kiểm tra DOCX/phép lai độc lập; các bước có backend thật chỉ chạy ở staging.
