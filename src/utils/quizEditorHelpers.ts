import type { Option, Question, Quiz } from '../types/quiz'

const RECALCULATED_WARNING_PREFIXES = [
  'Thiếu nội dung câu hỏi',
  'Số phương án không hợp lệ',
  'Ít hơn 4 phương án',
  'Có phương án bị rỗng',
  'Thiếu đáp án đúng',
  'Chưa có đáp án',
  'Nhãn phương án bị trùng',
  'Thứ tự nhãn phương án không liên tục',
]

const LOCKED_OPTION_PHRASES =
  /cả\s+[a-d](?:\s*(?:,|và)\s*[a-d])+|[a-d]\s+và\s+[a-d]\s+đều\s+(?:đúng|sai)|tất\s+cả\s+(?:các\s+)?(?:phương\s+án|đáp\s+án|ý|câu)\s+(?:trên\s+)?đều\s+(?:đúng|sai)|tất\s+cả\s+các\s+phương\s+án|tất\s+cả\s+đều\s+đúng|phương\s+án\s+a\s+và\s+b|không\s+(?:có\s+)?(?:phương\s+án|đáp\s+án)\s+nào\s+đúng/iu

function optionHasContent(option: Option): boolean {
  return option.rawText.trim().length > 0 || option.displayHtml.trim().length > 0
}

function getNormalizedOptionText(option: Option): string {
  const source =
    option.rawText.trim().length > 0
      ? option.rawText
      : option.displayHtml.replace(/<[^>]+>/g, ' ')
  return source
    .trim()
    .replace(/[.!?]+$/, '')
    .trim()
    .toLowerCase()
}

function isTrueFalseQuestion(options: Option[]): boolean {
  if (options.length !== 2) return false
  const texts = new Set(options.map(getNormalizedOptionText))
  return (
    (texts.has('đúng') && texts.has('sai')) ||
    (texts.has('true') && texts.has('false'))
  )
}

function nextOptionLabel(index: number): string {
  let value = Math.max(0, Math.floor(index)) + 1
  let label = ''

  while (value > 0) {
    value -= 1
    label = String.fromCharCode(65 + (value % 26)) + label
    value = Math.floor(value / 26)
  }

  return label
}

export function recalculateQuestionMeta(question: Question): Question {
  const generatedWarnings: string[] = []
  const preservedWarnings = question.parseWarnings.filter(
    (warning) =>
      !RECALCULATED_WARNING_PREFIXES.some((prefix) =>
        warning.startsWith(prefix),
      ) && !warning.startsWith('Thiếu phương án'),
  )

  let confidenceScore = 100
  const hasQuestionContent =
    question.rawText.trim().length > 0 ||
    question.displayHtml.trim().length > 0
  const nonEmptyOptionCount = question.options.filter(optionHasContent).length
  const emptyOptionCount = question.options.length - nonEmptyOptionCount
  const hasCorrectOption =
    question.correctOptionId !== null &&
    question.options.some((option) => option.id === question.correctOptionId)

  const labels = question.options.map((option) =>
    option.label.trim().toUpperCase(),
  )
  const labelCounts = new Map<string, number>()
  for (const label of labels) {
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1)
  }
  const duplicatedLabels: string[] = []
  for (const [label, count] of labelCounts) {
    if (count >= 2 && label.length > 0) {
      duplicatedLabels.push(label)
    }
  }
  const validTrueFalse =
    isTrueFalseQuestion(question.options) && duplicatedLabels.length === 0

  if (!hasQuestionContent) {
    confidenceScore -= 20
    generatedWarnings.push('Thiếu nội dung câu hỏi')
  }

  if (nonEmptyOptionCount < 2 || nonEmptyOptionCount > 6) {
    confidenceScore -= 25
    generatedWarnings.push('Số phương án không hợp lệ (cần 2–6 phương án có nội dung)')
  }

  if (question.options.length < 4 && !validTrueFalse) {
    confidenceScore -= 15
    generatedWarnings.push('Ít hơn 4 phương án')
  }

  if (emptyOptionCount > 0) {
    confidenceScore -= Math.min(30, emptyOptionCount * 10)
    generatedWarnings.push('Có phương án bị rỗng')
  }

  if (duplicatedLabels.length > 0) {
    confidenceScore -= 25
    generatedWarnings.push(
      `Nhãn phương án bị trùng (${duplicatedLabels.join(', ')})`,
    )
  } else if (
    labels.length > 0 &&
    labels.some((label, index) => label !== nextOptionLabel(index))
  ) {
    confidenceScore -= 10
    generatedWarnings.push(
      `Thứ tự nhãn phương án không liên tục (${labels.join(', ')})`,
    )
  }

  if (!hasCorrectOption) {
    confidenceScore -= 30
    generatedWarnings.push('Chưa có đáp án đúng')
  }

  const optionContent = question.options
    .map((option) => `${option.rawText}\n${option.displayHtml}`)
    .join('\n')

  return {
    ...question,
    lockShuffleOptions: LOCKED_OPTION_PHRASES.test(optionContent),
    confidenceScore: Math.max(0, confidenceScore),
    parseWarnings: [...new Set([...preservedWarnings, ...generatedWarnings])],
  }
}

export function parseBulkAnswerKey(
  rawInput: string,
  questions: Question[],
): { updatedQuestions: Question[]; appliedCount: number; errors: string[] } {
  const errors: string[] = []
  const indexedAnswers = new Map<number, string>()
  const indexedPattern =
    /(?:^|[\s,;|])(?:câu\s*)?(\d+)\s*[:.)-]?\s*([A-F])(?=$|[\s,;|])/giu

  for (const match of rawInput.matchAll(indexedPattern)) {
    const questionNumber = Number(match[1])
    const answerLabel = match[2].toUpperCase()

    if (questionNumber < 1 || questionNumber > questions.length) {
      errors.push(
        `Số thứ tự câu ${questionNumber} nằm ngoài phạm vi 1–${questions.length}.`,
      )
      continue
    }

    if (indexedAnswers.has(questionNumber)) {
      errors.push(`Câu ${questionNumber} có nhiều đáp án được cung cấp.`)
      continue
    }
    indexedAnswers.set(questionNumber, answerLabel)
  }

  let answerByQuestionIndex = indexedAnswers
  if (indexedAnswers.size === 0) {
    const isSequentialInput =
      rawInput.trim().length > 0 &&
      /^[A-F](?:[\s,;|.:-]*[A-F])*$/iu.test(rawInput.trim())

    if (isSequentialInput) {
      answerByQuestionIndex = new Map(
        Array.from(rawInput.replace(/[\s,;|.:-]/g, '').toUpperCase()).map(
          (answer, index) => [index + 1, answer],
        ),
      )
    } else if (rawInput.trim().length === 0) {
      errors.push('Chưa nhập đáp án.')
    } else {
      errors.push('Không nhận diện được định dạng đáp án.')
    }
  }

  const optionIdByQuestionIndex = new Map<number, string>()
  for (const [questionNumber, answerLabel] of answerByQuestionIndex) {
    const question = questions[questionNumber - 1]
    if (!question) continue

    const matchingOptions = question.options.filter(
      (option) => option.label.trim().toUpperCase() === answerLabel,
    )
    if (matchingOptions.length === 0) {
      errors.push(
        `Câu ${questionNumber} không có phương án ${answerLabel}.`,
      )
      continue
    }
    if (matchingOptions.length > 1) {
      errors.push(
        `Câu ${questionNumber} có nhiều phương án cùng nhãn ${answerLabel}, cần kiểm tra thủ công.`,
      )
      continue
    }
    optionIdByQuestionIndex.set(questionNumber, matchingOptions[0].id)
  }

  const missingQuestionNumbers = questions
    .map((_, index) => index + 1)
    .filter((questionNumber) => !answerByQuestionIndex.has(questionNumber))
  if (missingQuestionNumbers.length > 0) {
    errors.push(
      `Thiếu đáp án cho ${missingQuestionNumbers.length} câu: ${missingQuestionNumbers.join(', ')}.`,
    )
  }

  const extraSequentialAnswers = Array.from(answerByQuestionIndex.keys()).filter(
    (questionNumber) => questionNumber > questions.length,
  )
  if (extraSequentialAnswers.length > 0) {
    errors.push(
      `Có ${extraSequentialAnswers.length} đáp án thừa so với ${questions.length} câu hỏi.`,
    )
  }

  let appliedCount = 0
  const updatedQuestions = questions.map((question, index) => {
    const optionId = optionIdByQuestionIndex.get(index + 1)
    if (!optionId) return question

    appliedCount += 1
    return recalculateQuestionMeta({
      ...question,
      correctOptionId: optionId,
    })
  })

  return { updatedQuestions, appliedCount, errors }
}

export function createNewOption(currentOptionsCount: number): Option {
  return {
    id: crypto.randomUUID(),
    label: nextOptionLabel(currentOptionsCount),
    rawText: '',
    displayHtml: '',
    imageIds: [],
  }
}

export function stripAnswersFromQuiz(quiz: Quiz): Quiz {
  return {
    ...quiz,
    questions: quiz.questions.map((question) =>
      recalculateQuestionMeta({
        ...question,
        correctOptionId: null,
        options: question.options.map((option) => ({
          ...option,
          isAutoDetectedCorrect: false,
        })),
      }),
    ),
  }
}
