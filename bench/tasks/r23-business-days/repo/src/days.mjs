export const isWeekend = (date) => [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay())
