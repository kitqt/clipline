// Numbers typed by hand.
export interface NumberRule {
  min: number
  max: number
  /** "seconds", "GB", ... */
  unit: string
  /** Digits allowed after the point */
  digits?: number
}

/** Accepts "20", "7,5" and "20 GB". */
export function readNumber(text: string, { min, max, unit, digits = 0 }: NumberRule): { value: number } | { problem: string } {
  const range = `Choose between ${min.toLocaleString('en')} and ${max.toLocaleString('en')} ${unit}.`
  const typed = /^(-?[\d\s.,]*\d)\s*[a-z%]*$/i.exec(text.trim())?.[1]?.replace(/\s/g, '')
  if (!typed) return { problem: text.trim() ? 'Type a number.' : range }
  // One comma followed by one or two digits is a decimal comma; any other comma parts thousands.
  const value = Number(/^\d+,\d{1,2}$/.test(typed) ? typed.replace(',', '.') : typed.replace(/,/g, ''))
  if (Number.isNaN(value)) return { problem: 'Type a number.' }
  const rounded = Number(value.toFixed(digits))
  return rounded < min || rounded > max ? { problem: range } : { value: rounded }
}
