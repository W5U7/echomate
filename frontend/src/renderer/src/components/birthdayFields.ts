import { MIN_BIRTH_YEAR } from '@renderer/utils/authPolicy'

export type BirthdayParts = {
  year: string
  month: string
  day: string
}

export function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function splitIsoDate(value: string): BirthdayParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) return { year: '', month: '', day: '' }
  return { year: match[1], month: match[2], day: match[3] }
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

export function birthYearOptions(today = new Date()): number[] {
  const years: number[] = []
  for (let year = today.getFullYear(); year >= MIN_BIRTH_YEAR; year -= 1) {
    years.push(year)
  }
  return years
}

export function birthMonthOptions(year: string, today = new Date()): number[] {
  const lastMonth = year === String(today.getFullYear()) ? today.getMonth() + 1 : 12
  return Array.from({ length: lastMonth }, (_, index) => index + 1)
}

export function birthDayOptions(year: string, month: string, today = new Date()): number[] {
  if (!year || !month) return Array.from({ length: 31 }, (_, index) => index + 1)

  const yearNumber = Number(year)
  const monthNumber = Number(month)
  let lastDay = daysInMonth(yearNumber, monthNumber)
  if (yearNumber === today.getFullYear() && monthNumber === today.getMonth() + 1) {
    lastDay = Math.min(lastDay, today.getDate())
  }
  return Array.from({ length: lastDay }, (_, index) => index + 1)
}

export function joinIsoDate(parts: BirthdayParts, today = new Date()): string {
  if (!parts.year || !parts.month || !parts.day) return ''

  const months = birthMonthOptions(parts.year, today)
  const monthNumber = Number(parts.month)
  const safeMonth = months.includes(monthNumber) ? monthNumber : months[months.length - 1]
  if (!safeMonth) return ''
  const month = pad2(safeMonth)

  const allowedDays = birthDayOptions(parts.year, month, today)
  const dayNumber = Number(parts.day)
  const safeDay = allowedDays.includes(dayNumber) ? dayNumber : allowedDays[allowedDays.length - 1]
  if (!safeDay) return ''
  return `${parts.year}-${month}-${pad2(safeDay)}`
}
