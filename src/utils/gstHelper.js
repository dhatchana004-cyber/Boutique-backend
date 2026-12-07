const DEFAULT_SIZES = ['M', 'L', 'XL', 'XXL', 'XXXL']

function roundCurrency(value) {
  return Math.round((Number(value) || 0) * 100) / 100
}

function normalizeSizes(sizes) {
  if (!Array.isArray(sizes)) return [...DEFAULT_SIZES]
  const cleaned = [...new Set(sizes.map(s => String(s || '').trim()).filter(Boolean))]
  return cleaned.length > 0 ? cleaned : [...DEFAULT_SIZES]
}

function calculateItemGst({ price = 0, quantity = 1, gstInclusive = false, gstRate = 0 }) {
  const unitPrice = Math.max(0, Number(price) || 0)
  const qty = Math.max(1, parseInt(quantity, 10) || 1)
  const rate = Math.max(0, Number(gstRate) || 0)
  const lineSubtotal = roundCurrency(unitPrice * qty)

  if (rate <= 0) {
    return { lineSubtotal, extraGst: 0, includedGst: 0, lineTotal: lineSubtotal }
  }

  if (gstInclusive) {
    const includedGst = roundCurrency(lineSubtotal - lineSubtotal / (1 + rate / 100))
    return { lineSubtotal, extraGst: 0, includedGst, lineTotal: lineSubtotal }
  }

  const extraGst = roundCurrency((lineSubtotal * rate) / 100)
  return {
    lineSubtotal,
    extraGst,
    includedGst: 0,
    lineTotal: roundCurrency(lineSubtotal + extraGst),
  }
}

module.exports = {
  DEFAULT_SIZES,
  roundCurrency,
  normalizeSizes,
  calculateItemGst,
}
