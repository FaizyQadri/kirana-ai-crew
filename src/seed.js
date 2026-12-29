const DAY = 86400000;

export const SUPPLIERS = [
  ['S1', 'Fresh Dairy Supply', '5550000201', 1],
  ['S2', 'Annapurna Wholesale', '5550000202', 2],
  ['S3', 'City FMCG Traders', '5550000203', 3]
];

export const PRODUCTS = [
  ['MLK500', 'Full cream milk 500 ml', ['full cream milk', 'milk', 'doodh', 'dudh'], 3400, 3150, 0, 42, 20, 'S1', 2, 14],
  ['BRD400', 'Wheat bread 400 g', ['wheat bread', 'bread', 'pav roti'], 4500, 3800, 0, 6, 12, 'S1', 3, 8],
  ['EGG006', 'Eggs pack of 6', ['eggs', 'egg', 'anda', 'ande'], 4800, 4100, 0, 18, 10, 'S1', 9, 7],
  ['PNR200', 'Paneer 200 g', ['paneer'], 9000, 7600, 0, 14, 6, 'S1', 3, 2],
  ['BTR100', 'Table butter 100 g', ['table butter', 'butter', 'makhan'], 6000, 5300, 5, 15, 8, 'S1', 60, 3],
  ['RIC005', 'Basmati rice 5 kg', ['basmati rice', 'basmati', 'rice', 'chawal'], 62500, 53000, 5, 9, 5, 'S2', 300, 1],
  ['ATA005', 'Wheat atta 5 kg', ['wheat atta', 'atta', 'aata'], 26000, 22800, 5, 4, 10, 'S2', 80, 3],
  ['SGR001', 'Sugar 1 kg', ['sugar', 'cheeni', 'chini', 'shakkar'], 4800, 4300, 5, 30, 15, 'S2', 400, 5],
  ['DAL001', 'Toor dal 1 kg', ['toor dal', 'tur dal', 'dal', 'daal'], 16500, 14200, 5, 14, 8, 'S2', 200, 3],
  ['OIL001', 'Sunflower oil 1 L', ['sunflower oil', 'oil', 'tel'], 15500, 13900, 5, 3, 12, 'S2', 180, 4],
  ['TEA250', 'Tea powder 250 g', ['tea powder', 'tea', 'chai patti', 'chai', 'chaipatti'], 14000, 11600, 5, 22, 10, 'S3', 300, 2],
  ['BIS100', 'Glucose biscuits 100 g', ['glucose biscuits', 'biscuits', 'biscuit'], 1000, 820, 5, 85, 40, 'S3', 120, 12],
  ['NDL070', 'Instant noodles 70 g', ['instant noodles', 'noodles', 'noodle', 'maggi'], 1400, 1190, 5, 60, 30, 'S3', 150, 9],
  ['NMK200', 'Masala namkeen 200 g', ['masala namkeen', 'namkeen'], 5500, 4300, 5, 48, 10, 'S3', 12, 0],
  ['TPS150', 'Toothpaste 150 g', ['toothpaste'], 9800, 8100, 5, 16, 10, 'S3', 500, 1],
  ['DET001', 'Detergent powder 1 kg', ['detergent powder', 'detergent', 'surf'], 11500, 9700, 18, 11, 8, 'S3', 600, 1]
];

export const CUSTOMERS = [
  ['C1', 'Ayesha Khan', '5550000101', 45000, 200000, 12, 120],
  ['C2', 'Rohan Patil', '5550000102', 182000, 200000, 41, 45],
  ['C3', 'Priya Nair', '5550000103', 0, 300000, 0, 310],
  ['C4', 'Imran Shaikh', '5550000104', 96000, 150000, 34, 0],
  ['C5', 'Neha Joshi', '5550000105', 23000, 100000, 5, 80]
];

export const ORDERS = [
  ['KD-1001', 'C1', 'delivered', 6, [['MLK500', 2], ['BRD400', 1], ['EGG006', 1]]],
  ['KD-1002', 'C2', 'on_the_way', null, [['RIC005', 1], ['DAL001', 1]]],
  ['KD-1003', 'C3', 'delivered', 72, [['OIL001', 3], ['DET001', 1]]],
  ['KD-1004', 'C4', 'delivered', 288, [['TPS150', 2]]],
  ['KD-1005', 'C5', 'packing', null, [['NDL070', 6], ['TEA250', 1]]]
];

export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function seedRows(now) {
  let x = 7919;
  const rand = () => (x = (x * 48271) % 2147483647) / 2147483647;
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const weighted = PRODUCTS.flatMap(p => Array(p[10]).fill(p));
  const sales = [];
  for (let back = 13; back >= 0; back--) {
    const start = new Date(midnight); start.setDate(start.getDate() - back);
    const weekend = [0, 6].includes(start.getDay());
    const bills = back === 0 ? 9 : 13 + Math.floor(rand() * 7) + (weekend ? 6 : 0);
    const seven = start.getTime() + 7 * 3600000;
    const open = back === 0 && now < seven + 3600000 ? start.getTime() : seven;
    const span = back === 0 ? Math.max(now - open, 1000) : 14 * 3600000;
    for (let b = 0; b < bills; b++) {
      const picked = new Map();
      const count = 1 + Math.floor(rand() * 4);
      for (let i = 0; i < count; i++) {
        const p = weighted[Math.floor(rand() * weighted.length)];
        picked.set(p, (picked.get(p) || 0) + 1 + Math.floor(rand() * 2));
      }
      sales.push({ ts: Math.floor(open + span * (b + 0.5) / bills), method: ['upi', 'upi', 'cash', 'card'][Math.floor(rand() * 4)], lines: [...picked] });
    }
  }
  return { sales, expiry: days => dayKey(midnight.getTime() + days * DAY + DAY / 2) };
}
