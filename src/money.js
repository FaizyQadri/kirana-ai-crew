export const rupees = paise => '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });

export function computeBill(lines, discountPercent = 0) {
  const gross = lines.reduce((s, l) => s + l.mrp * l.qty, 0);
  const discount = Math.round(gross * discountPercent / 100);
  let left = discount;
  const items = lines.map((l, i) => {
    const amount = l.mrp * l.qty;
    const cut = i === lines.length - 1 ? left : Math.round(amount * discountPercent / 100);
    left -= cut;
    const net = amount - cut;
    const tax = Math.round(net * l.gst / (100 + l.gst));
    const cgst = Math.floor(tax / 2);
    return { sku: l.sku, name: l.name, qty: l.qty, mrp: l.mrp, gst: l.gst, cost: l.cost, amount, net, cgst, sgst: tax - cgst };
  });
  const sum = k => items.reduce((s, i) => s + i[k], 0);
  const net = sum('net');
  const payable = Math.round(net / 100) * 100;
  return { items, gross, discountPercent, discount, cgst: sum('cgst'), sgst: sum('sgst'), taxable: net - sum('cgst') - sum('sgst'), roundOff: payable - net, payable };
}
