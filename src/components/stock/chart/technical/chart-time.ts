import { TickMarkType, defaultHorzScaleBehavior, type Time } from 'lightweight-charts';
import { newYorkWallClock, thaiBarDay, thaiBarTime } from '@/src/lib/analytics/trading-day';

type ScalePoints = Parameters<InstanceType<ReturnType<typeof defaultHorzScaleBehavior>>['fillWeightsForPoints']>[0];

/**
 * The library reads every time as UTC when it decides where a new day or hour
 * begins on the date axis. Intraday bars are read on New York's clock here, so
 * the day changes at New York's midnight. Bar times themselves are never moved.
 */
export class NewYorkTimeScale extends defaultHorzScaleBehavior() {
  /** False for daily and longer bars, whose stamp already names their day. */
  intraday = false;

  fillWeightsForPoints(points: ScalePoints, startIndex: number): void {
    if (!this.intraday) { super.fillWeightsForPoints(points, startIndex); return; }
    const shifted = points.map((point) => ({
      ...point,
      time: this.convertHorzItemToInternal(newYorkWallClock(Number(point.originalTime)) as Time),
    }));
    super.fillWeightsForPoints(shifted, startIndex);
    for (let index = startIndex; index < points.length; index += 1) points[index].timeWeight = shifted[index].timeWeight;
  }
}

/**
 * Written in Thai whatever the browser's own language is, and a day always names
 * its month: a bare `14` between two months could be in either.
 */
const TICK_FORMATS: Record<TickMarkType, Intl.DateTimeFormatOptions> = {
  [TickMarkType.Year]: { year: 'numeric' },
  [TickMarkType.Month]: { month: 'short' },
  [TickMarkType.DayOfMonth]: { day: 'numeric', month: 'short' },
  [TickMarkType.Time]: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  [TickMarkType.TimeWithSeconds]: { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' },
};

/**
 * Labels on the date axis and under the pointer. `english` matters to a year on
 * its own only: months are translated as they are drawn, but nothing in a bare
 * `2570` says which calendar it counts in.
 */
export function chartTimeOptions(intraday: boolean, english = false) {
  const day = (epochSeconds: number) => (intraday ? newYorkWallClock(epochSeconds) : epochSeconds);
  return {
    localization: { timeFormatter: (time: Time) => (intraday ? thaiBarTime(Number(time)) : thaiBarDay(Number(time))) },
    timeScale: {
      timeVisible: intraday,
      tickMarkFormatter: (time: Time, type: TickMarkType): string => {
        if (type === TickMarkType.Year && english) return String(new Date(day(Number(time)) * 1_000).getUTCFullYear());
        const text = new Date(day(Number(time)) * 1_000).toLocaleString('th-TH', { ...TICK_FORMATS[type], timeZone: 'UTC' });
        // Thai puts "พ.ศ." before a year that stands alone.
        return type === TickMarkType.Year ? text.replace(/\D/g, '') : text;
      },
    },
  };
}
