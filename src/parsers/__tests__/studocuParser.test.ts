import assert from 'node:assert/strict'
import test from 'node:test'
import {
  reconstructDocumentPages,
  type PdfPageInput,
  type PdfTextItem,
} from '../pdfLayoutAnalyzer'
import { parseLinesToQuestions } from '../stateMachineParser'
import type { ParsedLine } from '../lineClassifier'
import { matchesQuestionSearch } from '../../utils/questionSearch'

function makeItem(
  str: string,
  x: number,
  y: number,
  width = str.length * 5,
  height = 10,
): PdfTextItem {
  return { str, x, y, width, height }
}

function toParsedLines(lines: string[], pageNumber = 1): ParsedLine[] {
  return lines.map((text) => ({
    text,
    html: text,
    imageIds: [],
    pageNumber,
  }))
}

function getSelectedOptionLabel(
  question: ReturnType<typeof parseLinesToQuestions>['questions'][number],
): string | null {
  if (!question.correctOptionId) return null
  return (
    question.options.find((option) => option.id === question.correctOptionId)
      ?.label ?? null
  )
}

test('Case 1: Lọc boilerplate Studocu xuyên trang, số trang đáy và bảo toàn cột bằng tab', () => {
  const pageWidth = 595
  const pageHeight = 842

  const makeFooter = (pageNum: number): PdfTextItem[] => [
    makeItem(String(pageNum), 290, 56, 12, 10), // y/H ~ 0.066 (< 0.085)
    makeItem('Scan to open on Studeersnel', 380, 42, 150, 9),
    makeItem('Downloaded by Quang Khôi (aibietoke2020@gmail.com)', 310, 28, 220, 9),
    makeItem('lOMoARcPSD|76485463', 420, 14, 110, 9),
  ]

  const pages: PdfPageInput[] = [
    {
      pageNumber: 1,
      pageWidth,
      pageHeight,
      items: [
        makeItem('560 câu trắc nghiệm môn Cnxhkh', 150, 580, 250, 16),
        makeItem(
          'Studocu is not sponsored or endorsed by any college or university',
          140,
          30,
          280,
          9,
        ),
        ...makeFooter(1),
      ],
    },
    {
      pageNumber: 2,
      pageWidth,
      pageHeight,
      items: [
        makeItem('Câu 1: Nội dung câu hỏi trang 2?', 60, 720, 220, 11),
        makeItem('A. Phương án A', 60, 695, 90, 11),
        ...makeFooter(2),
      ],
    },
    {
      pageNumber: 3,
      pageWidth,
      pageHeight,
      items: [
        makeItem('Câu 32: Tác phẩm này là của ai?', 60, 720, 200, 11),
        makeItem('A. C. Mác', 60, 695, 55, 11),
        makeItem('B. Ph. Ăngghen', 280, 695, 85, 11),
        ...makeFooter(3),
      ],
    },
    {
      pageNumber: 4,
      pageWidth,
      pageHeight,
      items: [
        makeItem('Câu 33: Câu tiếp theo', 60, 720, 150, 11),
        ...makeFooter(4),
      ],
    },
    {
      pageNumber: 5,
      pageWidth,
      pageHeight,
      items: [
        makeItem('ĐÁP ÁN CHƯƠNG 6', 240, 760, 120, 12),
        makeItem('Câu 81', 75, 42, 35, 10),
        makeItem('C', 155, 42, 10, 10),
        ...makeFooter(5),
      ],
    },
    {
      // Trang chỉ có 1 cột bảng đáp án bên trái + footer bên phải: không được hiểu nhầm thành 2 cột
      pageNumber: 6,
      pageWidth,
      pageHeight,
      items: [
        makeItem('Câu 82', 75, 740, 35, 10),
        makeItem('D', 155, 740, 10, 10),
        makeItem('Câu 83', 75, 715, 35, 10),
        makeItem('A', 155, 715, 10, 10),
        makeItem('Câu 84', 75, 690, 35, 10),
        makeItem('C', 155, 690, 10, 10),
        ...makeFooter(6),
      ],
    },
  ]

  const reconstructed = reconstructDocumentPages(pages)
  const allJoined = reconstructed.flatMap((page) => page.lines).join('\n')

  assert.equal(allJoined.includes('Studeersnel'), false)
  assert.equal(allJoined.includes('Downloaded by'), false)
  assert.equal(allJoined.includes('lOMoARcPSD'), false)
  assert.equal(allJoined.includes('Studocu is not sponsored'), false)
  assert.equal(reconstructed.some((p) => p.lines.includes('2')), false)

  // Trang 3 phải giữ dấu \t giữa 2 cột A và B
  assert.ok(reconstructed[2].lines.includes('A. C. Mác\tB. Ph. Ăngghen'))

  // Trang 5 vẫn giữ được Câu 81 C ở cột trái dù nằm cùng hàng với footer ở cột phải
  assert.ok(reconstructed[4].lines.includes('Câu 81\tC'))

  // Trang 6 đọc đúng thứ tự dòng của 1 cột (không bị xé dọc thành cột trái rồi cột phải)
  assert.deepEqual(reconstructed[5].lines, [
    'Câu 82\tD',
    'Câu 83\tA',
    'Câu 84\tC',
  ])
})

test('Case 2: Không cắt nhầm viết tắt tên riêng C. Mác khi tách inline option', () => {
  const lines = toParsedLines([
    'Câu 32: Tác phẩm Phê phán cương lĩnh Gôta là của….',
    'A. C. Mác\tB. Ph. Ăngghen',
    'C. C. Mác và Ph. Ăngghen   D. V.I. Lênin',
  ])

  const { questions, unparsedBlocks } = parseLinesToQuestions(lines)
  assert.equal(unparsedBlocks.length, 0)
  assert.equal(questions.length, 1)

  const [q] = questions
  assert.equal(q.options.length, 4)
  assert.deepEqual(
    q.options.map((opt) => ({
      label: opt.label,
      text: opt.rawText.trim(),
    })),
    [
      { label: 'A', text: 'C. Mác' },
      { label: 'B', text: 'Ph. Ăngghen' },
      { label: 'C', text: 'C. Mác và Ph. Ăngghen' },
      { label: 'D', text: 'V.I. Lênin' },
    ],
  )
})

test('Case 3: Đa chương reset đánh số Câu 1 mỗi chương & tiêu đề chương 2-3 dòng', () => {
  const lines = toParsedLines([
    'CHƯƠNG 1: NHẬP MÔN CHỦ NGHĨA XÃ HỘI KHOA HỌC',
    'Câu 1: Câu hỏi 1 chương 1?',
    'A. Đáp án 1A',
    'B. Đáp án 1B',
    'C. Đáp án 1C',
    'D. Đáp án 1D',
    'Câu 2: Câu hỏi 2 chương 1?',
    'A. Đáp án 2A',
    'B. Đáp án 2B',
    'C. Đáp án 2C',
    'D. Đáp án 2D',
    'ĐÁP ÁN CHƯƠNG 1',
    'Câu 1 B Câu 2 D',
    'CHƯƠNG 2: SỨ MỆNH LỊCH SỬ CỦA GIAI CẤP CÔNG NHÂN',
    'Câu 1: Câu hỏi 1 chương 2?',
    'A. Đáp án 2.1A',
    'B. Đáp án 2.1B',
    'C. Đáp án 2.1C',
    'D. Đáp án 2.1D',
    'Câu 2: Câu hỏi 2 chương 2?',
    'A. Đáp án 2.2A',
    'B. Đáp án 2.2B',
    'C. Đáp án 2.2C',
    'D. Đáp án 2.2D',
    'ĐÁP ÁN CHƯƠNG 2',
    'Câu 1 A Câu 2 C',
    'CHƯƠNG 3',
    'CNXH VÀ THỜI KÌ QUÁ ĐỘ LÊN',
    'CNXH',
    'Câu 1: Câu hỏi 1 chương 3?',
    'A. Đáp án 3.1A',
    'B. Đáp án 3.1B',
    'C. Đáp án 3.1C',
    'D. Đáp án 3.1D',
    'ĐÁP ÁN CHƯƠNG 3',
    'Câu 1 C',
  ])

  const { questions, unparsedBlocks } = parseLinesToQuestions(lines)
  assert.equal(unparsedBlocks.length, 0)
  assert.equal(questions.length, 5)

  assert.equal(questions[0].section, 'CHƯƠNG 1: NHẬP MÔN CHỦ NGHĨA XÃ HỘI KHOA HỌC')
  assert.equal(getSelectedOptionLabel(questions[0]), 'B')
  assert.equal(getSelectedOptionLabel(questions[1]), 'D')

  assert.equal(questions[2].section, 'CHƯƠNG 2: SỨ MỆNH LỊCH SỬ CỦA GIAI CẤP CÔNG NHÂN')
  assert.equal(getSelectedOptionLabel(questions[2]), 'A')
  assert.equal(getSelectedOptionLabel(questions[3]), 'C')

  assert.equal(questions[4].section, 'CHƯƠNG 3: CNXH VÀ THỜI KÌ QUÁ ĐỘ LÊN CNXH')
  assert.equal(getSelectedOptionLabel(questions[4]), 'C')
})

test('Case 4: Bảng đáp án 4 cột & ngắt trang nhảy cột (1..10, 16..20 rồi 11..15)', () => {
  const questionLines: string[] = ['CHƯƠNG 6: VẤN ĐỀ DÂN TỘC VÀ TÔN GIÁO']
  const expectedAnswers = [
    'A', 'B', 'C', 'D', 'A',
    'B', 'C', 'D', 'A', 'B',
    'C', 'D', 'A', 'B', 'C',
    'D', 'A', 'B', 'C', 'D',
  ]

  for (let i = 1; i <= 20; i += 1) {
    questionLines.push(
      `Câu ${i}: Nội dung câu ${i}?`,
      `A. Lựa chọn A${i}`,
      `B. Lựa chọn B${i}`,
      `C. Lựa chọn C${i}`,
      `D. Lựa chọn D${i}`,
    )
  }

  // Giả lập bảng nhiều cột + nhảy cột qua trang giống trang 96-97
  questionLines.push(
    'ĐÁP ÁN CHƯƠNG 6',
    'Câu 1 A Câu 6 B Câu 16 D',
    'Câu 2 B Câu 7 C Câu 17 A',
    'Câu 3 C Câu 8 D Câu 18 B',
    'Câu 4 D Câu 9 A Câu 19 C',
    'Câu 5 A Câu 10 B Câu 20 D',
    // Trang sau mới tới 11..15
    'Câu 11 C',
    'Câu 12 D',
    'Câu 13 A',
    'Câu 14 B',
    'Câu 15 C',
  )

  const { questions, unparsedBlocks } = parseLinesToQuestions(
    toParsedLines(questionLines),
  )
  assert.equal(unparsedBlocks.length, 0)
  assert.equal(questions.length, 20)

  for (let i = 0; i < 20; i += 1) {
    assert.equal(
      getSelectedOptionLabel(questions[i]),
      expectedAnswers[i],
      `Câu ${i + 1} phải khớp đáp án ${expectedAnswers[i]}`,
    )
    assert.equal(questions[i].confidenceScore, 100)
  }
})

test('Case 5: Typo thực tế (viết thường, thiếu dấu cách, Đúng/Sai, đảo nhãn, trùng nhãn, khóa trộn)', () => {
  const lines = toParsedLines([
    'CHƯƠNG 4: DÂN CHỦ XÃ HỘI CHỦ NGHĨA',
    // 1. Nhãn viết thường c., thiếu khoảng trắng B.Cơ cấu..., A.2007., câu hỏi dấu chấm
    'Câu 87. Câu hỏi dùng dấu chấm và lỗi khoảng trắng?',
    'A.2007.',
    'B.Cơ cấu xã hội',
    'c. văn hoá',
    'D. Cả A, B, C đều sai',
    // 2. Câu Đúng/Sai 2 đáp án trên 1 dòng
    'Câu 6: Trong chế độ phong kiến tồn tại nền dân chủ phong kiến.',
    'A. Đúng\tB. Sai',
    // 3. Câu đảo thứ tự nhãn (B, A, C, D)
    'Câu 47: V.I. Lênin muốn nói đến khái niệm nào dưới đây?',
    'B. Nhà nước.',
    'A. Chuyên chính vô sản.',
    'C. Hiệp hội.',
    'D. Công đoàn.',
    // 4. Câu trùng nhãn (A, B, A, C)
    'Câu 69: Nhiệm vụ trên lĩnh vực nào?',
    'A. kinh tế',
    'B. tư tưởng',
    'A. chính trị - xã hội',
    'C. văn hoá',
    // 5. Câu trùng nhãn Đúng/Sai (B, B) + khóa đảo phương án khác
    'Câu 7: Nền dân chủ XHCN là nền dân chủ cho tất cả mọi người.',
    'B. Đúng\tB. Sai',
    'Câu 8: Khóa trộn phương án B và C?',
    'A. Phương án 1',
    'B. Phương án 2',
    'C. Phương án 3',
    'D. B và C đều đúng',
    'ĐÁP ÁN CHƯƠNG 4',
    'Câu 87 D Câu 6 B Câu 47 A Câu 69 A Câu 7 B Câu 8 D',
  ])

  const { questions, unparsedBlocks } = parseLinesToQuestions(lines)
  assert.equal(unparsedBlocks.length, 0)
  assert.equal(questions.length, 6)

  // 1. Typo khoảng trắng, chữ thường, dấu chấm, lockShuffleOptions
  const q87 = questions[0]
  assert.equal(q87.originalNumber, 'Câu 87')
  assert.equal(q87.options.length, 4)
  assert.equal(q87.options[0].rawText.trim(), '2007.')
  assert.equal(q87.options[1].rawText.trim(), 'Cơ cấu xã hội')
  assert.equal(q87.options[2].label, 'C')
  assert.equal(q87.options[2].rawText.trim(), 'văn hoá')
  assert.equal(getSelectedOptionLabel(q87), 'D')
  assert.equal(q87.lockShuffleOptions, true)
  assert.equal(q87.confidenceScore, 100)

  // 2. Đúng/Sai 2 phương án không bị trừ điểm 'Ít hơn 4 phương án'
  const q6 = questions[1]
  assert.equal(q6.options.length, 2)
  assert.equal(getSelectedOptionLabel(q6), 'B')
  assert.equal(q6.confidenceScore, 100)
  assert.equal(
    q6.parseWarnings.some((w) => w.includes('Ít hơn 4 phương án')),
    false,
  )

  // 3. Đảo nhãn (B, A, C, D) -> vẫn chọn đúng option nhãn A ('Chuyên chính vô sản.') + có cảnh báo thứ tự
  const q47 = questions[2]
  assert.equal(getSelectedOptionLabel(q47), 'A')
  assert.equal(
    q47.options.find((o) => o.id === q47.correctOptionId)?.rawText.trim(),
    'Chuyên chính vô sản.',
  )
  assert.ok(
    q47.parseWarnings.some((w) =>
      w.startsWith('Thứ tự nhãn phương án không liên tục'),
    ),
  )

  // 4. Trùng nhãn (A, B, A, C) -> không đoán bừa correctOptionId, có cảnh báo trùng nhãn
  const q69 = questions[3]
  assert.equal(q69.correctOptionId, null)
  assert.ok(
    q69.parseWarnings.some((w) => w.startsWith('Nhãn phương án bị trùng (A)')),
  )
  assert.ok(q69.confidenceScore < 100)

  // 5. Trùng nhãn (B, B) -> không đoán bừa correctOptionId, có cảnh báo trùng nhãn
  const q7 = questions[4]
  assert.equal(q7.correctOptionId, null)
  assert.ok(
    q7.parseWarnings.some((w) => w.startsWith('Nhãn phương án bị trùng (B)')),
  )

  // 6. LOCKED_OPTION_PHRASES mở rộng ('B và C đều đúng')
  const q8 = questions[5]
  assert.equal(q8.lockShuffleOptions, true)
  assert.equal(getSelectedOptionLabel(q8), 'D')
})

test('Case 6: Tìm kiếm thông minh (có dấu, không dấu, số câu) và hiệu năng trên 560 câu', () => {
  const sampleLines: string[] = ['CHƯƠNG 1: NHẬP MÔN CHỦ NGHĨA XÃ HỘI KHOA HỌC']
  for (let i = 1; i <= 560; i += 1) {
    sampleLines.push(
      `Câu ${i}: Nội dung câu hỏi số ${i} về ${i === 345 ? 'Học thuyết giá trị thặng dư của C. Mác' : 'chủ nghĩa xã hội khoa học'}?`,
      'A. Phương án thứ nhất',
      'B. Phương án thứ hai',
      'C. Phương án thứ ba',
      'D. Phương án thứ tư',
    )
  }

  const { questions } = parseLinesToQuestions(toParsedLines(sampleLines))
  assert.equal(questions.length, 560)

  const start = performance.now()
  const asciiMatches = questions.filter((q, idx) =>
    matchesQuestionSearch(q, 'gia tri thang du', idx + 1),
  )
  const diacriticMatches = questions.filter((q, idx) =>
    matchesQuestionSearch(q, 'giá trị thặng dư', idx + 1),
  )
  const byNumberMatches = questions.filter((q, idx) =>
    matchesQuestionSearch(q, 'câu 345', idx + 1),
  )
  const elapsedMs = performance.now() - start

  assert.equal(asciiMatches.length, 1)
  assert.equal(asciiMatches[0].originalNumber, 'Câu 345')
  assert.equal(diacriticMatches.length, 1)
  assert.equal(byNumberMatches.length, 1)
  assert.ok(elapsedMs < 200, `Tìm kiếm 560 câu mất quá nhiều thời gian: ${elapsedMs}ms`)
})

test('Case 7: Tương thích ngược với định dạng file PDF/DOCX cũ (1 dấu cách, nhãn đứng riêng, B. dài 2 dòng)', () => {
  const lines = toParsedLines([
    // 1. Các phương án trên 1 dòng chỉ cách nhau 1 dấu cách và không có dấu chấm cuối
    'Câu 1: Thành phố nào là thủ đô Việt Nam?',
    'A. Hà Nội B. Đà Nẵng C. Huế D. Cần Thơ',
    // 2. Nhãn phương án đứng một mình trên dòng, nội dung rớt xuống dòng dưới
    'Câu 2: Câu có nhãn đứng riêng một dòng?',
    'A.',
    'Nội dung phương án A ở dòng dưới',
    'B.',
    'Nội dung phương án B ở dòng dưới',
    'C. Nội dung phương án C',
    'D. Nội dung phương án D',
    // 3. Câu bị mất A., bắt đầu bằng B. có nội dung dài 2 dòng
    'Câu 3: Câu thiếu A bắt đầu từ B và xuống dòng?',
    'B. Nội dung phương án B dòng 1',
    'dòng 2 của phương án B',
    'C. Nội dung phương án C',
    // 4. Câu có Đúng/Sai cách nhau 1 dấu cách
    'Câu 4: Trái đất quay quanh Mặt Trời?',
    'A. Đúng B. Sai',
    // 5. Đảm bảo C. Mác trong thân câu hỏi xuống dòng vẫn KHÔNG bị nhận nhầm thành phương án C
    'Câu 5: Ai là tác giả của',
    'C. Mác và Ph. Ăngghen viết tác phẩm này?',
    'A. Phương án A',
    'B. Phương án B',
  ])

  const { questions, unparsedBlocks } = parseLinesToQuestions(lines)
  assert.equal(unparsedBlocks.length, 0)
  assert.equal(questions.length, 5)

  assert.deepEqual(
    questions[0].options.map((o) => ({ label: o.label, text: o.rawText.trim() })),
    [
      { label: 'A', text: 'Hà Nội' },
      { label: 'B', text: 'Đà Nẵng' },
      { label: 'C', text: 'Huế' },
      { label: 'D', text: 'Cần Thơ' },
    ],
  )

  assert.equal(questions[1].options.length, 4)
  assert.equal(questions[1].options[0].rawText.trim(), 'Nội dung phương án A ở dòng dưới')
  assert.equal(questions[1].options[1].rawText.trim(), 'Nội dung phương án B ở dòng dưới')

  assert.equal(questions[2].options.length, 2)
  assert.equal(questions[2].options[0].label, 'B')
  assert.ok(questions[2].options[0].rawText.includes('dòng 2 của phương án B'))

  assert.deepEqual(
    questions[3].options.map((o) => ({ label: o.label, text: o.rawText.trim() })),
    [
      { label: 'A', text: 'Đúng' },
      { label: 'B', text: 'Sai' },
    ],
  )

  assert.equal(questions[4].options.length, 2)
  assert.ok(questions[4].rawText.includes('C. Mác và Ph. Ăngghen'))
})

test('Case 8: Sửa lỗi thực tế từ cnxh.zip (câu đáy trang sát boilerplate, số câu đầu trang, whitespace rộng, B. C. Mác, C.Mác:)', () => {
  const pageWidth = 612
  const pageHeight = 792

  // 1. Mô phỏng câu đáy trang sát Scan to open... (y=45.7, h=14 vs y=41.8, h=8) và câu đầu trang bị tách item "29"
  const pages: PdfPageInput[] = [
    {
      pageNumber: 1,
      pageWidth,
      pageHeight,
      items: [
        makeItem('Câu 30: Vai trò của V.I. Lênin biểu hiện như thế nào?', 21.6, 45.7, 468.4, 14),
        makeItem('Scan to open on Studeersnel', 418.8, 41.8, 103.2, 8),
        makeItem('Câu', 21.6, 757.7, 24.9, 14),
        makeItem('29', 50.0, 757.7, 14.0, 14),
        makeItem(': Nội dung câu hỏi đầu trang?', 64.0, 757.7, 180, 14),
      ],
    },
    {
      pageNumber: 2,
      pageWidth,
      pageHeight,
      items: [
        // Whitespace-only item rộng 241.4px giữa B. Đúng và B. Sai
        makeItem('B.', 39.6, 108.9, 12.9, 14),
        makeItem(' ', 52.5, 108.9, 5.2, 0),
        makeItem('Đúng', 57.6, 108.9, 31.1, 14),
        makeItem(' ', 88.8, 108.9, 241.4, 0),
        makeItem('B. Sai', 330.2, 108.9, 34.4, 14),
      ],
    },
  ]

  const reconstructed = reconstructDocumentPages(pages)
  assert.ok(
    reconstructed[0].lines.includes('Câu 29: Nội dung câu hỏi đầu trang?'),
    'Không được xóa số 29 trong Câu 29 ở đầu trang',
  )
  assert.ok(
    reconstructed[0].lines.includes(
      'Câu 30: Vai trò của V.I. Lênin biểu hiện như thế nào?',
    ),
    'Không được xóa Câu 30 ở đáy trang dù nằm sát Scan to open on Studeersnel',
  )
  assert.deepEqual(reconstructed[1].lines, ['B. Đúng\tB. Sai'])

  // 2. Không cắt nhầm "B. C. Mác và Ph. Ăngghen" hay "C.Mác:" viết dính
  const { questions, unparsedBlocks } = parseLinesToQuestions(
    toParsedLines([
      'Câu 44: Giai đoạn hình thành chủ nghĩa Mác do ai thực hiện?',
      'A. C. Mác',
      'B. C. Mác và Ph. Ăngghen',
      'C. V.I. Lênin',
      'D. C. Mác, Ph. Ăngghen và V.I. Lênin',
      'Câu 51: Điền từ ngữ thích hợp để hoàn thành đoạn trích của',
      'C.Mác: “Đối với chúng ta, chủ nghĩa cộng sản là...”',
      'A. lí tưởng, trạng thái, hiện thực.',
      'B. trạng thái, lí tưởng, hiện thực',
      'C. trạng thái, hiện thực, lí tưởng.',
      'D. hiện thực, lí tưởng, trạng thái.',
    ]),
  )

  assert.equal(unparsedBlocks.length, 0)
  assert.equal(questions.length, 2)
  assert.deepEqual(
    questions[0].options.map((o) => ({ label: o.label, text: o.rawText.trim() })),
    [
      { label: 'A', text: 'C. Mác' },
      { label: 'B', text: 'C. Mác và Ph. Ăngghen' },
      { label: 'C', text: 'V.I. Lênin' },
      { label: 'D', text: 'C. Mác, Ph. Ăngghen và V.I. Lênin' },
    ],
  )
  assert.equal(questions[1].options.length, 4)
  assert.ok(questions[1].rawText.includes('C.Mác:'))
})
