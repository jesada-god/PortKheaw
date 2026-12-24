/**
 * The calendar file's `referencePeriod`, short and in Thai, for the line under a
 * release name: "November 2026" is "พ.ย.".
 *
 * Display only. `consensus.ts` matches on the original English string, so the
 * file itself must not change. Anything unrecognised is printed as it is.
 */
const MONTH_TH: Record<string, string> = {
  Jan: 'ม.ค.', Feb: 'ก.พ.', Mar: 'มี.ค.', Apr: 'เม.ย.', May: 'พ.ค.', Jun: 'มิ.ย.',
  Jul: 'ก.ค.', Aug: 'ส.ค.', Sep: 'ก.ย.', Oct: 'ต.ค.', Nov: 'พ.ย.', Dec: 'ธ.ค.',
};
const GDP_ROUND: Record<string, number> = { advance: 1, second: 2, third: 3 };

export function periodLabelTh(referencePeriod: string): string {
  if (referencePeriod === 'weekly') return 'รายสัปดาห์';

  const quarter = /^Q([1-4]) \d{4} (advance|second|third)$/.exec(referencePeriod);
  if (quarter) return `ไตรมาส ${quarter[1]} ครั้งที่ ${GDP_ROUND[quarter[2]]}`;

  const week = /^week ending ([A-Z][a-z]{2}) (\d{1,2}), \d{4}$/.exec(referencePeriod);
  if (week && MONTH_TH[week[1]]) return `สัปดาห์ถึง ${week[2]} ${MONTH_TH[week[1]]}`;

  const meeting = /^([A-Z][a-z]{2}) (\d{1,2}-\d{1,2}) meeting$/.exec(referencePeriod);
  if (meeting && MONTH_TH[meeting[1]]) return `ประชุม ${meeting[2]} ${MONTH_TH[meeting[1]]}`;

  const month = /^([A-Z][a-z]{2})[a-z]* \d{4}$/.exec(referencePeriod);
  return (month && MONTH_TH[month[1]]) || referencePeriod;
}
