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

const TICK_FORMATS: Record<TickMarkType, Intl.DateTimeFormatOptions> = {
  [TickMarkType.Year]: { year: 'numeric' },
  [TickMarkType.Month]: { month: 'short' },
  [TickMarkType.DayOfMonth]: { day: 'numeric' },
  [TickMarkType.Time]: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  [TickMarkType.TimeWithSeconds]: { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' },
};

/** Labels on the date axis and under the pointer; `null` leaves the library's own. */
export function chartTimeOptions(intraday: boolean) {
  return {
    localization: { timeFormatter: (time: Time) => (intraday ? thaiBarTime(Number(time)) : thaiBarDay(Number(time))) },
    timeScale: {
      timeVisible: intraday,
      tickMarkFormatter: (time: Time, type: TickMarkType, locale: string): string | null => (intraday
        ? new Date(newYorkWallClock(Number(time)) * 1_000).toLocaleString(locale, { ...TICK_FORMATS[type], timeZone: 'UTC' })
        : null),
    },
  };
}
