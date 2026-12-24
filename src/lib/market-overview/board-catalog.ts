/**
 * EVERY MARKET ตลาดวันนี้ TALKS ABOUT, AND WHAT EACH ONE IS.
 *
 * One table drives the card, the detail page and the provider request, so a
 * name or an explanation cannot differ between the place a reader taps and the
 * page it opens. The explanations describe how a market USUALLY relates to
 * shares. They never say why it moved today, and never what to do about it.
 */

export type BoardKey =
  | 'SPX' | 'NDX' | 'DJI' | 'RUT'
  | 'VIX'
  | 'US10Y' | 'DXY'
  | 'GOLD' | 'SILVER' | 'OIL' | 'REMX' | 'BTC'
  | 'ES' | 'NQ'
  | 'USDTHB';

export type BoardGroup = 'stocks' | 'fear' | 'rates' | 'goods' | 'extra';
export type BoardClock = 'us-index' | 'us-extended-index' | 'futures' | 'weekday' | 'always';

export interface BoardInstrument {
  key: BoardKey;
  /** The app's spelling, used in the URL. */
  symbol: string;
  /** What Yahoo is asked for. */
  providerSymbol: string;
  /** Whole on a phone card, and the name a reader would search for. */
  name: string;
  /** One line under the name. */
  summary: string;
  group: BoardGroup;
  clock: BoardClock;
  /** `yield` prints as a percentage and is judged on points, not on % of a %. */
  kind: 'price' | 'yield';
  unit: string | null;
  digits: number;
  logoUrl: string | null;
  /** What it is, then how it usually relates to shares. */
  about: readonly string[];
  /** The page is this board's own, not the stock page. */
  ownPage: boolean;
}

export const BOARD_INSTRUMENTS: readonly BoardInstrument[] = [
  {
    key: 'SPX', symbol: '^GSPC', providerSymbol: '^GSPC', name: 'S&P 500',
    summary: 'หุ้นใหญ่ราว 500 บริษัทในสหรัฐฯ',
    group: 'stocks', clock: 'us-index', kind: 'price', unit: 'จุด', digits: 2,
    logoUrl: '/market-logos/spy.svg', ownPage: true,
    about: [
      'ดัชนีนี้รวมหุ้นบริษัทใหญ่ราว 500 แห่งในสหรัฐฯ บริษัทยิ่งใหญ่ยิ่งมีผลต่อตัวเลขมาก',
      'คนส่วนใหญ่ใช้ดูภาพรวมของตลาดหุ้นสหรัฐฯ ถ้าดัชนีขึ้น แปลว่ามูลค่าหุ้นใหญ่โดยรวมเพิ่มขึ้น แต่ไม่ได้แปลว่าหุ้นทุกตัวขึ้น',
    ],
  },
  {
    key: 'NDX', symbol: '^NDX', providerSymbol: '^NDX', name: 'Nasdaq 100',
    summary: 'หุ้นใหญ่ 100 บริษัทในตลาด Nasdaq เน้นกลุ่มเทค',
    group: 'stocks', clock: 'us-index', kind: 'price', unit: 'จุด', digits: 2,
    logoUrl: '/market-logos/qqq.svg', ownPage: true,
    about: [
      'ดัชนีนี้รวมบริษัทใหญ่ 100 แห่งในตลาด Nasdaq ไม่นับกลุ่มการเงิน หุ้นเทคจึงมีน้ำหนักมาก',
      'ปกติจะขึ้นลงแรงกว่า S&P 500 และช่วยให้เห็นว่าหุ้นเทคแข็งแรงหรืออ่อนกว่าตลาดโดยรวม',
    ],
  },
  {
    key: 'DJI', symbol: '^DJI', providerSymbol: '^DJI', name: 'Dow',
    summary: 'หุ้นบริษัทชั้นนำ 30 แห่งในสหรัฐฯ',
    group: 'stocks', clock: 'us-index', kind: 'price', unit: 'จุด', digits: 2,
    logoUrl: '/market-logos/dia.svg', ownPage: true,
    about: [
      'Dow หรือ Dow Jones รวมหุ้นบริษัทชั้นนำ 30 แห่งจากหลายธุรกิจ หุ้นที่ราคาต่อหุ้นสูงจะมีผลต่อตัวเลขมากกว่า',
      'มีหุ้นแค่ 30 ตัว จึงอาจไปคนละทางกับ S&P 500 ได้ ควรดูคู่กัน',
    ],
  },
  {
    key: 'RUT', symbol: '^RUT', providerSymbol: '^RUT', name: 'Russell 2000',
    summary: 'หุ้นบริษัทขนาดเล็กในสหรัฐฯ',
    group: 'stocks', clock: 'us-index', kind: 'price', unit: 'จุด', digits: 2,
    logoUrl: '/market-logos/iwm.svg', ownPage: true,
    about: [
      'ดัชนีนี้รวมหุ้นบริษัทขนาดเล็กราว 2,000 แห่งในสหรัฐฯ',
      'บริษัทเล็กมักพึ่งเงินกู้และเศรษฐกิจในประเทศมากกว่า ถ้าหุ้นเล็กขึ้นไปพร้อมหุ้นใหญ่ แปลว่าการขึ้นกระจายไปหลายขนาดบริษัท',
    ],
  },
  {
    key: 'VIX', symbol: '^VIX', providerSymbol: '^VIX', name: 'VIX',
    summary: 'ตลาดคาดว่าหุ้นจะผันผวนแค่ไหน ยิ่งสูงยิ่งกังวล',
    group: 'fear', clock: 'us-extended-index', kind: 'price', unit: 'จุด', digits: 2,
    logoUrl: null, ownPage: true,
    about: [
      'VIX คำนวณจากราคาออปชันของ S&P 500 บอกว่าตลาดคาดว่าหุ้นจะขึ้นลงแรงแค่ไหนใน 30 วันข้างหน้า',
      'ปกติ VIX จะขึ้นเมื่อหุ้นลง และลงเมื่อหุ้นขึ้น แต่ไม่ใช่ทุกครั้ง',
      'VIX ไม่ได้บอกว่าหุ้นจะขึ้นหรือลง บอกแค่ว่าคาดว่าจะผันผวนมากหรือน้อย',
    ],
  },
  {
    key: 'US10Y', symbol: '^TNX', providerSymbol: '^TNX', name: 'บอนด์ 10 ปี',
    summary: 'ดอกเบี้ยพันธบัตรรัฐบาลสหรัฐฯ 10 ปี',
    group: 'rates', clock: 'us-extended-index', kind: 'yield', unit: null, digits: 2,
    logoUrl: null, ownPage: true,
    about: [
      'ตัวเลขนี้คือดอกเบี้ยต่อปีที่คนซื้อพันธบัตรรัฐบาลสหรัฐฯ อายุ 10 ปีจะได้ หลายที่เรียกว่า US 10Y หรือ Treasury Yield',
      'ใช้เป็นตัวเทียบดอกเบี้ยอื่นๆ เช่น เงินกู้บ้านและเงินกู้ของบริษัท',
      'ปกติถ้าดอกเบี้ยขึ้นเร็ว หุ้นมักถูกกดดัน โดยเฉพาะหุ้นที่คนหวังกำไรในอนาคต แต่บางช่วงก็ขึ้นไปพร้อมกันได้',
    ],
  },
  {
    key: 'DXY', symbol: 'DX-Y.NYB', providerSymbol: 'DX-Y.NYB', name: 'ดอลลาร์',
    summary: 'ค่าเงินดอลลาร์เทียบกับสกุลเงินหลัก',
    group: 'rates', clock: 'weekday', kind: 'price', unit: 'จุด', digits: 2,
    logoUrl: null, ownPage: true,
    about: [
      'ดัชนีดอลลาร์ หรือ DXY เทียบเงินดอลลาร์กับเงิน 6 สกุล เช่น ยูโรและเยน ตัวเลขขึ้นแปลว่าดอลลาร์แข็งขึ้น',
      'ดอลลาร์ที่แข็งขึ้นมักทำให้รายได้จากต่างประเทศของบริษัทสหรัฐฯ ดูน้อยลง และมักกดดันราคาทองกับน้ำมัน',
      'ตัวเลขนี้ไม่ใช่ราคาดอลลาร์ต่อเงินบาท',
    ],
  },
  {
    key: 'GOLD', symbol: 'GC-F', providerSymbol: 'GC=F', name: 'ทองคำ',
    summary: 'ราคาซื้อขายล่วงหน้า ดอลลาร์ต่อออนซ์',
    group: 'goods', clock: 'futures', kind: 'price', unit: 'ดอลลาร์ต่อทรอยออนซ์', digits: 2,
    logoUrl: '/market-logos/gc-f.svg', ownPage: false,
    about: [
      'เป็นราคาทองที่ตกลงซื้อขายกันล่วงหน้าในตลาด COMEX ใช้อ้างอิงราคาทองโลก ไม่ใช่ราคาทองรูปพรรณหรือทองแท่งในไทย',
      'หลายคนถือทองในช่วงที่กังวล ทองจึงขึ้นตอนหุ้นลงได้ แต่ไม่ใช่ทุกครั้ง และมักถูกกดดันเมื่อดอกเบี้ยหรือดอลลาร์ขึ้น',
    ],
  },
  {
    key: 'SILVER', symbol: 'SI-F', providerSymbol: 'SI=F', name: 'เงิน (โลหะ)',
    summary: 'ราคาซื้อขายล่วงหน้า ดอลลาร์ต่อออนซ์',
    group: 'goods', clock: 'futures', kind: 'price', unit: 'ดอลลาร์ต่อทรอยออนซ์', digits: 2,
    logoUrl: '/market-logos/si-f.svg', ownPage: false,
    about: [
      'เป็นราคาโลหะเงินที่ตกลงซื้อขายกันล่วงหน้าในตลาด COMEX',
      'โลหะเงินใช้ทั้งเก็บมูลค่าและใช้ในโรงงาน เช่น แผงโซลาร์ ราคาจึงขึ้นกับเศรษฐกิจด้วย และมักขึ้นลงแรงกว่าทอง',
    ],
  },
  {
    key: 'OIL', symbol: 'CL-F', providerSymbol: 'CL=F', name: 'น้ำมัน WTI',
    summary: 'ราคาซื้อขายล่วงหน้า ดอลลาร์ต่อบาร์เรล',
    group: 'goods', clock: 'futures', kind: 'price', unit: 'ดอลลาร์ต่อบาร์เรล', digits: 2,
    logoUrl: '/market-logos/cl-f.svg', ownPage: false,
    about: [
      'เป็นราคาน้ำมันดิบ WTI ของสหรัฐฯ ที่ตกลงซื้อขายกันล่วงหน้า ไม่ใช่ราคาน้ำมันหน้าปั๊ม',
      'น้ำมันที่แพงขึ้นมักดีกับหุ้นพลังงาน แต่เพิ่มต้นทุนให้ธุรกิจอื่น เช่น สายการบินและขนส่ง',
    ],
  },
  {
    key: 'REMX', symbol: 'REMX', providerSymbol: 'REMX', name: 'แร่หายาก',
    summary: 'ใช้ราคากองทุน REMX แทนราคาแร่',
    group: 'goods', clock: 'us-index', kind: 'price', unit: 'ดอลลาร์ต่อหน่วย', digits: 2,
    logoUrl: '/market-logos/remx.svg', ownPage: false,
    about: [
      'แร่หายากไม่มีราคากลางที่ดูได้ง่าย จึงใช้ราคากองทุน REMX แทน กองทุนนี้ถือหุ้นบริษัทที่ทำเหมืองและแปรรูปแร่',
      'ราคาจึงขึ้นลงตามหุ้นของบริษัทเหล่านั้น อาจไม่ตรงกับราคาแร่จริง',
    ],
  },
  {
    key: 'BTC', symbol: 'BTC-USD', providerSymbol: 'BTC-USD', name: 'Bitcoin',
    summary: 'ราคาเป็นดอลลาร์ ซื้อขายตลอด 24 ชั่วโมง',
    group: 'goods', clock: 'always', kind: 'price', unit: 'ดอลลาร์', digits: 2,
    logoUrl: '/market-logos/btc.svg', ownPage: false,
    about: [
      'Bitcoin ซื้อขายทุกวันตลอด 24 ชั่วโมง ไม่มีเวลาปิดตลาด ที่นี่เทียบกับราคาตอนจบวันก่อนตามเวลาสากล ซึ่งตรงกับ 07:00 น. ในไทย',
      'บางช่วงขึ้นลงไปทางเดียวกับหุ้นเทค แต่มักแรงกว่า และบางช่วงก็ไปคนละทาง',
    ],
  },
  {
    key: 'ES', symbol: 'ES-F', providerSymbol: 'ES=F', name: 'S&P 500 ล่วงหน้า',
    summary: 'ราคาซื้อขายล่วงหน้าของ S&P 500',
    group: 'extra', clock: 'futures', kind: 'price', unit: 'จุด', digits: 2,
    logoUrl: null, ownPage: true,
    about: [
      'เป็นราคาที่ตกลงซื้อขาย S&P 500 กันล่วงหน้า ซื้อขายได้เกือบตลอดวัน จึงเห็นการขยับแม้ตลาดหุ้นปิด',
      'ใช้ดูว่าตลาดกำลังเอนไปทางไหนก่อนเปิด แต่พอตลาดเปิดจริงอาจไม่ไปตามนั้น และตัวเลขจะไม่เท่ากับดัชนีจริง',
    ],
  },
  {
    key: 'NQ', symbol: 'NQ-F', providerSymbol: 'NQ=F', name: 'Nasdaq 100 ล่วงหน้า',
    summary: 'ราคาซื้อขายล่วงหน้าของ Nasdaq 100',
    group: 'extra', clock: 'futures', kind: 'price', unit: 'จุด', digits: 2,
    logoUrl: null, ownPage: true,
    about: [
      'เป็นราคาที่ตกลงซื้อขาย Nasdaq 100 กันล่วงหน้า ซื้อขายได้เกือบตลอดวัน จึงเห็นการขยับแม้ตลาดหุ้นปิด',
      'ใช้ดูว่าหุ้นเทคกำลังเอนไปทางไหนก่อนเปิด แต่พอตลาดเปิดจริงอาจไม่ไปตามนั้น และตัวเลขจะไม่เท่ากับดัชนีจริง',
    ],
  },
  {
    key: 'USDTHB', symbol: 'USDTHB', providerSymbol: 'THB=X', name: 'บาทต่อดอลลาร์',
    summary: '1 ดอลลาร์แลกได้กี่บาท',
    group: 'extra', clock: 'weekday', kind: 'price', unit: 'บาท', digits: 2,
    logoUrl: null, ownPage: true,
    about: [
      'ตัวเลขนี้บอกว่า 1 ดอลลาร์สหรัฐฯ แลกได้กี่บาท ตัวเลขขึ้นแปลว่าบาทอ่อนลง ตัวเลขลงแปลว่าบาทแข็งขึ้น',
      'คนไทยที่ถือหุ้นสหรัฐฯ จะได้หรือเสียจากค่าเงินด้วย ถ้าบาทอ่อนลง หุ้นเดิมจะคิดเป็นเงินบาทได้มากขึ้น',
      'เป็นราคากลางในตลาด ไม่ใช่ราคาที่ธนาคารหรือแอปแลกเงินใช้จริง และอาจต่างเล็กน้อยจากอัตราที่ใช้คำนวณพอร์ต',
    ],
  },
];

const BY_SYMBOL = new Map(BOARD_INSTRUMENTS.map((item) => [item.symbol, item]));
const BY_KEY = new Map(BOARD_INSTRUMENTS.map((item) => [item.key, item]));

export function boardInstrument(symbol: string): BoardInstrument | null {
  return BY_SYMBOL.get(symbol.trim().toUpperCase()) ?? null;
}

export function boardInstrumentByKey(key: BoardKey): BoardInstrument {
  return BY_KEY.get(key)!;
}
