function partsAt(timestamp: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(timestamp))
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value)
  return [value('year'), value('month'), value('day'), value('hour'), value('minute')]
}

export function zonedInput(iso: string, timeZone: string) {
  const [year, month, day, hour, minute] = partsAt(new Date(iso).getTime(), timeZone)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`
}

export function zonedInputToIso(value: string, timeZone: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) throw new Error('أدخل تاريخًا ووقتًا صالحين.')
  const target = match.slice(1).map(Number)
  const asUtc = ([year, month, day, hour, minute]: number[]) => Date.UTC(year, month - 1, day, hour, minute)
  const desired = asUtc(target)
  let guess = desired
  for (let i = 0; i < 4; i++) {
    const difference = desired - asUtc(partsAt(guess, timeZone))
    if (!difference) break
    guess += difference
  }
  if (partsAt(guess, timeZone).some((part, index) => part !== target[index])) {
    throw new Error('هذا الوقت غير متاح في المنطقة الزمنية المحددة.')
  }
  return new Date(guess).toISOString()
}
