const Razorpay = require('razorpay')
const crypto  = require('crypto')
const prisma  = require('../config/db')
const { calculateItemGst, roundCurrency } = require('../utils/gstHelper')

async function computeOrderPricing(cartItems, shippingCost = 0, giftWrap = false) {
  const productIds = cartItems.map(i => parseInt(i.productId || i.id, 10)).filter(Boolean)
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, price: true, gstInclusive: true, gstRate: true }
  })
  const productMap = Object.fromEntries(products.map(p => [p.id, p]))

  let subtotal = 0
  let tax = 0
  const resolvedItems = []

  for (const item of cartItems) {
    const pid = parseInt(item.productId || item.id, 10)
    const product = productMap[pid]
    if (!product) {
      return { missingProductId: item.productId || item.id }
    }
    const qty = Math.max(1, parseInt(item.quantity, 10) || 1)
    const gst = calculateItemGst({
      price: product.price,
      quantity: qty,
      gstInclusive: product.gstInclusive,
      gstRate: product.gstRate,
    })
    subtotal += gst.lineSubtotal
    tax += gst.extraGst
    resolvedItems.push({ productId: pid, quantity: qty, price: product.price })
  }

  subtotal = roundCurrency(subtotal)
  tax = roundCurrency(tax)
  const parsedShipping = Math.max(0, Number(shippingCost) || 0)
  const giftWrapCost = giftWrap ? 500 : 0
  const total = roundCurrency(subtotal + parsedShipping + giftWrapCost + tax)

  return { subtotal, shippingCost: parsedShipping, tax, total, resolvedItems }
}

// ── Razorpay Instance ──────────────────────────────────
const razorpay = new Razorpay({
  key_id:     process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
})

// ─────────────────────────────────────────────────────────────
// POST /api/payment/create-order
// Body: { cartItems, shippingInfo, shippingCost, tax }
// Creates a Razorpay order + a DB Order record with PENDING status
// ─────────────────────────────────────────────────────────────
exports.createOrder = async (req, res) => {
  try {
    const userId = req.user.id
    const { cartItems, shippingInfo, shippingCost = 0, giftWrap = false } = req.body

    if (!cartItems || cartItems.length === 0) {
      return res.status(400).json({ success: false, message: 'Cart is empty' })
    }

    // 1. Compute subtotal & GST securely from DB product configuration
    const pricing = await computeOrderPricing(cartItems, shippingCost, giftWrap)
    if (pricing.missingProductId) {
      return res.status(400).json({ success: false, message: `Product ${pricing.missingProductId} not found` })
    }
    const { subtotal, shippingCost: finalShippingCost, tax, total, resolvedItems } = pricing
    const amountInPaise = Math.round(total * 100)

    // 2. Create Razorpay Order
    const rzpOrder = await razorpay.orders.create({
      amount:   amountInPaise,
      currency: 'INR',
      receipt:  `rcpt_user${userId}_${Date.now()}`,
      notes: {
        userId:    String(userId),
        customer:  shippingInfo?.firstName || '',
      },
    })

    // 3. Optional: Create shipping address
    let addressId = null
    if (shippingInfo && (shippingInfo.address || shippingInfo.city || shippingInfo.district)) {
      try {
        const addr = await prisma.address.create({
          data: {
            userId,
            label: shippingInfo.district ? `TN - ${shippingInfo.district}` : 'Shipping',
            name: `${shippingInfo.firstName || ''} ${shippingInfo.lastName || ''}`.trim() || 'Customer',
            address: shippingInfo.address || '',
            apartment: shippingInfo.apartment || (shippingInfo.district ? `District: ${shippingInfo.district}` : null),
            city: shippingInfo.district ? `${shippingInfo.city || ''} (${shippingInfo.district})` : (shippingInfo.city || ''),
            state: shippingInfo.state || 'Tamil Nadu',
            pincode: shippingInfo.pincode || '',
            phone: shippingInfo.phone || '',
          }
        })
        addressId = addr.id
      } catch (addrErr) {
        console.warn('Address creation note:', addrErr.message)
      }
    }

    // 4. Persist Order in DB (PENDING until payment verified)
    const dbOrder = await prisma.order.create({
      data: {
        userId,
        addressId:      addressId || undefined,
        subtotal,
        shippingCost:   finalShippingCost,
        tax,
        total,
        paymentMethod:  'razorpay',
        paymentStatus:  'PENDING',
        status:         'PROCESSING',
        items: {
          create: resolvedItems
        },
        payment: {
          create: {
            razorpayOrderId: rzpOrder.id,
            amount:          total,
            status:          'PENDING',
          }
        },
      }
    })

    res.status(201).json({
      success: true,
      data: {
        razorpayOrderId: rzpOrder.id,
        amount:          amountInPaise,
        currency:        'INR',
        dbOrderId:       dbOrder.id,
        keyId:           process.env.RAZORPAY_KEY_ID,
      }
    })
  } catch (error) {
    console.error('❌ createOrder error:', error)
    res.status(500).json({ success: false, message: 'Failed to create order' })
  }
}

exports.createCODOrder = async (req, res) => {
  try {
    const userId = req.user.id
    const { cartItems, shippingInfo, shippingCost = 0, giftWrap = false } = req.body

    if (!cartItems || cartItems.length === 0) {
      return res.status(400).json({ success: false, message: 'Cart is empty' })
    }

    const pricing = await computeOrderPricing(cartItems, shippingCost, giftWrap)
    if (pricing.missingProductId) {
      return res.status(400).json({ success: false, message: `Product ${pricing.missingProductId} not found` })
    }
    const { subtotal, shippingCost: finalShippingCost, tax, total, resolvedItems } = pricing

    let addressId = null
    if (shippingInfo && (shippingInfo.address || shippingInfo.city || shippingInfo.district)) {
      try {
        const addr = await prisma.address.create({
          data: {
            userId,
            label: shippingInfo.district ? `TN - ${shippingInfo.district}` : 'Shipping',
            name: `${shippingInfo.firstName || ''} ${shippingInfo.lastName || ''}`.trim() || 'Customer',
            address: shippingInfo.address || '',
            apartment: shippingInfo.apartment || (shippingInfo.district ? `District: ${shippingInfo.district}` : null),
            city: shippingInfo.district ? `${shippingInfo.city || ''} (${shippingInfo.district})` : (shippingInfo.city || ''),
            state: shippingInfo.state || 'Tamil Nadu',
            pincode: shippingInfo.pincode || '',
            phone: shippingInfo.phone || '',
          }
        })
        addressId = addr.id
      } catch (addrErr) {
        console.warn('Address creation note:', addrErr.message)
      }
    }

    const dbOrder = await prisma.order.create({
      data: {
        userId,
        addressId:      addressId || undefined,
        subtotal,
        shippingCost:   finalShippingCost,
        tax,
        total,
        paymentMethod:  'cod',
        paymentStatus:  'PENDING',
        status:         'PROCESSING',
        items: {
          create: resolvedItems
        },
      }
    })

    // Clear the user's cart
    await prisma.cartItem.deleteMany({ where: { userId } })

    res.status(201).json({
      success: true,
      data: { dbOrderId: dbOrder.id }
    })
  } catch (error) {
    console.error('❌ createCODOrder error:', error)
    res.status(500).json({ success: false, message: 'Failed to create COD order' })
  }
}

// ─────────────────────────────────────────────────────────────
// POST /api/payment/verify
// Body: { razorpay_order_id, razorpay_payment_id, razorpay_signature, dbOrderId }
// Validates HMAC signature; on success → marks order PAID & clears cart
// ─────────────────────────────────────────────────────────────
exports.verifyPayment = async (req, res) => {
  try {
    const userId = req.user.id
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      dbOrderId,
    } = req.body

    // 1. HMAC-SHA256 signature verification
    const body      = `${razorpay_order_id}|${razorpay_payment_id}`
    const expected  = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(body)
      .digest('hex')

    if (expected !== razorpay_signature) {
      return res.status(400).json({ success: false, message: 'Payment verification failed: invalid signature' })
    }

    // 2. Update Payment record
    await prisma.payment.update({
      where:  { orderId: Number(dbOrderId) },
      data: {
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        status:            'PAID',
      }
    })

    // 3. Update Order status
    await prisma.order.update({
      where: { id: Number(dbOrderId) },
      data:  { paymentStatus: 'PAID', status: 'PROCESSING' }
    })

    // 4. Clear the user's cart
    await prisma.cartItem.deleteMany({ where: { userId } })

    res.json({
      success: true,
      message: 'Payment verified successfully',
      data:    { orderId: dbOrderId }
    })
  } catch (error) {
    console.error('❌ verifyPayment error:', error)
    res.status(500).json({ success: false, message: 'Payment verification failed' })
  }
}

// ─────────────────────────────────────────────────────────────
// GET /api/payment/orders
// Returns all orders (with items + products) for the logged-in user
// ─────────────────────────────────────────────────────────────
exports.getMyOrders = async (req, res) => {
  try {
    const userId = req.user.id

    const orders = await prisma.order.findMany({
      where:   { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        items: {
          include: {
            product: {
              select: { id: true, name: true, brand: true, image: true, price: true }
            }
          }
        },
        payment: {
          select: { razorpayPaymentId: true, razorpayOrderId: true, status: true }
        }
      }
    })

    res.json({ success: true, data: orders })
  } catch (error) {
    console.error('❌ getMyOrders error:', error)
    res.status(500).json({ success: false, message: 'Failed to fetch orders' })
  }
}

// ─────────────────────────────────────────────────────────────
// PATCH /api/payment/orders/:id/cancel
// Cancels an order — only allowed when status === PROCESSING
// ─────────────────────────────────────────────────────────────
exports.cancelOrder = async (req, res) => {
  try {
    const userId  = req.user.id
    const orderId = parseInt(req.params.id)

    const order = await prisma.order.findFirst({
      where: { id: orderId, userId }
    })

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' })
    }

    if (order.status !== 'PROCESSING') {
      return res.status(400).json({
        success: false,
        message: `Cannot cancel an order that is already ${order.status.toLowerCase()}`
      })
    }

    const updated = await prisma.order.update({
      where: { id: orderId },
      data:  { status: 'CANCELLED' }
    })

    res.json({ success: true, data: updated, message: 'Order cancelled successfully' })
  } catch (error) {
    console.error('❌ cancelOrder error:', error)
    res.status(500).json({ success: false, message: 'Failed to cancel order' })
  }
}

// ─────────────────────────────────────────────────────────────
// PATCH /api/payment/orders/:id/return
// Returns an order — only allowed when status === DELIVERED
// ─────────────────────────────────────────────────────────────
exports.returnOrder = async (req, res) => {
  try {
    const userId  = req.user.id
    const orderId = parseInt(req.params.id)

    const order = await prisma.order.findFirst({
      where: { id: orderId, userId }
    })

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' })
    }

    if (order.status !== 'DELIVERED') {
      return res.status(400).json({
        success: false,
        message: `Cannot return an order that is ${order.status.toLowerCase()}`
      })
    }

    const updated = await prisma.order.update({
      where: { id: orderId },
      data:  { status: 'RETURNED' }
    })

    res.json({ success: true, data: updated, message: 'Order returned successfully' })
  } catch (error) {
    console.error('❌ returnOrder error:', error)
    res.status(500).json({ success: false, message: 'Failed to return order' })
  }
}
