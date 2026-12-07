const prisma = require('../config/db')
const { hashPassword } = require('../utils/passwordUtils')
const { savePersistentMedia } = require('../utils/mediaStorage')
const { normalizeSizes } = require('../utils/gstHelper')
// GET /api/admin/stats — Dashboard overview cards
exports.getStats = async (req, res) => {
  try {
    const [totalRevenue, totalOrders, totalCustomers, activeProducts] = await Promise.all([
      // Sum of all PAID orders
      prisma.order.aggregate({
        _sum: { total: true },
        where: { paymentStatus: 'PAID' },
      }),
      prisma.order.count(),
      prisma.user.count({ where: { role: 'USER' } }),
      prisma.product.count({ where: { inStock: true } }),
    ])

    res.json({
      success: true,
      data: {
        totalRevenue: totalRevenue._sum.total || 0,
        totalOrders,
        totalCustomers,
        activeProducts,
      },
    })
  } catch (err) {
    console.error('Admin stats error:', err)
    res.status(500).json({ success: false, message: 'Failed to fetch stats' })
  }
}

// GET /api/admin/orders — All orders with user info
exports.getOrders = async (req, res) => {
  try {
    const orders = await prisma.order.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        address: true,
        items: {
          include: {
            product: { select: { id: true, name: true, image: true, price: true } },
          },
        },
      },
    })

    res.json({ success: true, data: orders })
  } catch (err) {
    console.error('Admin orders error:', err)
    res.status(500).json({ success: false, message: 'Failed to fetch orders' })
  }
}

// GET /api/admin/customers — All users
exports.getCustomers = async (req, res) => {
  try {
    const customers = await prisma.user.findMany({
      where: { role: 'USER' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        avatar: true,
        role: true,
        createdAt: true,
        addresses: { orderBy: { createdAt: 'desc' }, take: 1 },
        _count: { select: { orders: true } },
      },
    })

    res.json({ success: true, data: customers })
  } catch (err) {
    console.error('Admin customers error:', err)
    res.status(500).json({ success: false, message: 'Failed to fetch customers' })
  }
}

// GET /api/admin/products — All products
exports.getProducts = async (req, res) => {
  try {
    const products = await prisma.product.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        brand: true,
        category: true,
        price: true,
        originalPrice: true,
        image: true,
        inStock: true,
        stockQuantity: true,
        isNew: true,
        isTrending: true,
        createdAt: true,
      },
    })

    res.json({ success: true, data: products })
  } catch (err) {
    console.error('Admin products error:', err)
    res.status(500).json({ success: false, message: 'Failed to fetch products' })
  }
}

// ── PRODUCT CRUD ──────────────────────────────────────

// POST /api/admin/products
exports.createProduct = async (req, res) => {
  try {
    const {
      name, brand, category, price, originalPrice, description,
      image, images, specs, sizes, gstInclusive, gstRate,
      isNew, isTrending, stockQuantity,
    } = req.body
    const product = await prisma.product.create({
      data: {
        name, brand, category,
        price: parseFloat(price),
        originalPrice: originalPrice ? parseFloat(originalPrice) : null,
        description: description || '',
        image: image || '',
        images: images || [],
        specs: specs || [],
        sizes: normalizeSizes(sizes),
        gstInclusive: !!gstInclusive,
        gstRate: Math.max(0, parseFloat(gstRate) || 0),
        isNew: !!isNew,
        isTrending: !!isTrending,
        inStock: (parseInt(stockQuantity) || 0) > 0,
        stockQuantity: parseInt(stockQuantity) || 0,
      },
    })
    res.status(201).json({ success: true, data: product })
  } catch (err) {
    console.error('Create product error:', err)
    res.status(500).json({ success: false, message: 'Failed to create product' })
  }
}

// PATCH /api/admin/products/:id
exports.updateProduct = async (req, res) => {
  try {
    const { id } = req.params
    const body = req.body || {}
    const data = {}
    if (body.name !== undefined) data.name = body.name
    if (body.brand !== undefined) data.brand = body.brand
    if (body.category !== undefined) data.category = body.category
    if (body.price !== undefined && body.price !== '') data.price = parseFloat(body.price)
    if (body.originalPrice !== undefined) data.originalPrice = body.originalPrice ? parseFloat(body.originalPrice) : null
    if (body.description !== undefined) data.description = body.description
    if (body.image !== undefined) data.image = body.image
    if (body.images !== undefined) data.images = body.images
    if (body.specs !== undefined) data.specs = body.specs
    if (body.sizes !== undefined) data.sizes = normalizeSizes(body.sizes)
    if (body.gstInclusive !== undefined) data.gstInclusive = !!body.gstInclusive
    if (body.gstRate !== undefined) data.gstRate = Math.max(0, parseFloat(body.gstRate) || 0)
    if (body.stockQuantity !== undefined) {
      data.stockQuantity = parseInt(body.stockQuantity) || 0
      data.inStock = data.stockQuantity > 0
    }
    if (body.isTrending !== undefined) {
      data.isTrending = !!body.isTrending
    }
    if (body.isNew !== undefined) {
      data.isNew = !!body.isNew
    }
    const product = await prisma.product.update({ where: { id: parseInt(id) }, data })
    res.json({ success: true, data: product })
  } catch (err) {
    console.error('Update product error:', err)
    res.status(500).json({ success: false, message: 'Failed to update product' })
  }
}

// DELETE /api/admin/products/:id
exports.deleteProduct = async (req, res) => {
  try {
    const productId = parseInt(req.params.id)

    if (isNaN(productId)) {
      return res.status(400).json({ success: false, message: 'Invalid product ID' })
    }

    const product = await prisma.product.findUnique({ where: { id: productId } })
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' })
    }

    // Delete related records first to avoid foreign key violations
    await prisma.$transaction([
      prisma.cartItem.deleteMany({ where: { productId } }),
      prisma.wishlist.deleteMany({ where: { productId } }),
      prisma.review.deleteMany({ where: { productId } }),
      prisma.orderItem.deleteMany({ where: { productId } }),
      prisma.product.delete({ where: { id: productId } }),
    ])

    res.json({ success: true, message: 'Product deleted successfully' })
  } catch (err) {
    console.error('Delete product error:', err)
    res.status(500).json({ success: false, message: 'Failed to delete product', error: err.message })
  }
}

// ── ORDER STATUS ──────────────────────────────────────

// PATCH /api/admin/orders/:id/status
exports.updateOrderStatus = async (req, res) => {
  try {
    const { status, estimatedDelivery } = req.body
    const data = {}
    if (status) data.status = status
    if (estimatedDelivery !== undefined) data.estimatedDelivery = estimatedDelivery
    const order = await prisma.order.update({
      where: { id: parseInt(req.params.id) },
      data,
    })
    res.json({ success: true, data: order })
  } catch (err) {
    console.error('Update order status error:', err)
    res.status(500).json({ success: false, message: 'Failed to update order' })
  }
}

// DELETE /api/admin/orders/:id
exports.deleteOrder = async (req, res) => {
  try {
    const orderId = parseInt(req.params.id)

    if (isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid order ID' })
    }

    const order = await prisma.order.findUnique({ where: { id: orderId } })
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' })
    }

    await prisma.order.delete({ where: { id: orderId } })

    res.json({ success: true, message: 'Order deleted successfully' })
  } catch (err) {
    console.error('Delete order error:', err)
    res.status(500).json({ success: false, message: 'Failed to delete order', error: err.message })
  }
}

// POST /api/admin/customers
exports.createCustomer = async (req, res) => {
  try {
    const { name, email, phone, role, password, address, city, state, pincode } = req.body
    const cleanPhone = String(phone || '').trim()
    const cleanEmail = email && String(email).trim() ? String(email).trim() : null

    if (!name || !cleanPhone || !password) {
      return res.status(400).json({ success: false, message: 'Name, phone number, and password are required' })
    }

    if (cleanEmail) {
      const existingEmail = await prisma.user.findUnique({ where: { email: cleanEmail } })
      if (existingEmail) {
        return res.status(400).json({ success: false, message: 'Email already registered' })
      }
    }

    const cleanDigits = cleanPhone.replace(/\D/g, '').slice(-10)
    if (cleanDigits.length >= 10) {
      const allUsers = await prisma.user.findMany({ where: { phone: { not: null } }, select: { phone: true } })
      if (allUsers.some(u => String(u.phone || '').replace(/\D/g, '').slice(-10) === cleanDigits)) {
        return res.status(400).json({ success: false, message: 'Phone number already registered' })
      }
    }

    const hashedPassword = await hashPassword(password)

    const user = await prisma.user.create({
      data: {
        name,
        email: cleanEmail,
        phone: cleanPhone,
        role: role || 'USER',
        password: hashedPassword,
        ...(address && city && state && pincode ? {
          addresses: {
            create: { name, phone: cleanPhone, address, city, state, pincode, isDefault: true }
          }
        } : {})
      },
      include: { addresses: true }
    })

    res.status(201).json({ success: true, data: user })
  } catch (err) {
    console.error('Create customer error:', err)
    res.status(500).json({ success: false, message: 'Failed to create customer' })
  }
}

// PATCH /api/admin/customers/:id
exports.updateCustomer = async (req, res) => {
  try {
    const { id } = req.params
    const { name, email, phone, role, addressId, address, city, state, pincode } = req.body
    const cleanEmail = email && String(email).trim() ? String(email).trim() : null
    const cleanPhone = phone && String(phone).trim() ? String(phone).trim() : null

    // Update user basic info
    const user = await prisma.user.update({
      where: { id: parseInt(id) },
      data: { name, email: cleanEmail, phone: cleanPhone, role },
    })

    // If address info is provided
    if (address && city && state && pincode) {
      if (addressId) {
        // Update existing address
        await prisma.address.update({
          where: { id: parseInt(addressId) },
          data: { name, phone: phone || '', address, city, state, pincode }
        })
      } else {
        // Create new address for user
        await prisma.address.create({
          data: { userId: parseInt(id), name, phone: phone || '', address, city, state, pincode, isDefault: true }
        })
      }
    }

    res.json({ success: true, data: user })
  } catch (err) {
    console.error('Update customer error:', err)
    res.status(500).json({ success: false, message: 'Failed to update customer' })
  }
}

// PATCH /api/admin/customers/:id/role
exports.updateCustomerRole = async (req, res) => {
  try {
    const { role } = req.body
    const user = await prisma.user.update({
      where: { id: parseInt(req.params.id) },
      data: { role },
      select: { id: true, name: true, email: true, role: true },
    })
    res.json({ success: true, data: user })
  } catch (err) {
    console.error('Update role error:', err)
    res.status(500).json({ success: false, message: 'Failed to update role' })
  }
}

// DELETE /api/admin/customers/:id
exports.deleteCustomer = async (req, res) => {
  try {
    await prisma.user.delete({ where: { id: parseInt(req.params.id) } })
    res.json({ success: true, message: 'Customer deleted' })
  } catch (err) {
    console.error('Delete customer error:', err)
    res.status(500).json({ success: false, message: 'Failed to delete customer' })
  }
}

// POST /api/admin/upload
exports.uploadImage = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No image uploaded' })
    }
    const saved = await savePersistentMedia(req, req.file, 'products')
    res.json({
      success: true,
      persistent: saved.persistent,
      imageUrl: saved.imageUrl,
      dataUrl: saved.dataUrl,
    })
  } catch (err) {
    console.error('Upload error:', err)
    res.status(500).json({ success: false, message: 'Failed to upload image' })
  }
}

// PUT /api/admin/content/:pageName
exports.updateContent = async (req, res) => {
  try {
    const { pageName } = req.params;
    const content = req.body;

    const updatedContent = await prisma.siteContent.upsert({
      where: { pageName },
      update: { content },
      create: { pageName, content }
    });

    res.json({ success: true, data: updatedContent.content });
  } catch (error) {
    console.error('Error updating site content:', error);
    res.status(500).json({ success: false, message: 'Failed to update content' });
  }
}
