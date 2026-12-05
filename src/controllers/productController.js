const prisma = require('../config/db')

// Get all products
exports.getProducts = async (req, res) => {
  try {
    const { category, search, sort, limit } = req.query

    // Build the query object
    const query = {
      where: {}
    }

    if (category && category.toLowerCase() !== 'all') {
      const rawCat = category.trim()
      const spaceCat = rawCat.replace(/-/g, ' ').replace(/\s+/g, ' ').trim()
      const words = spaceCat.split(' ').filter(w => w.length > 0)
      query.where.AND = query.where.AND || []
      query.where.AND.push({
        OR: [
          { category: { contains: rawCat, mode: 'insensitive' } },
          { category: { contains: spaceCat, mode: 'insensitive' } },
          ...(words.length > 1
            ? [{ AND: words.map(w => ({ category: { contains: w, mode: 'insensitive' } })) }]
            : []),
        ],
      })
    }

    if (req.query.trending === 'true' || req.query.isTrending === 'true') {
      query.where.isTrending = true
    }

    if (search) {
      const searchWords = search.split(' ').filter(w => w.trim().length > 0)
      if (searchWords.length > 0) {
        query.where.OR = [
          { AND: searchWords.map(word => ({ name: { contains: word, mode: 'insensitive' } })) },
          { AND: searchWords.map(word => ({ description: { contains: word, mode: 'insensitive' } })) },
          { AND: searchWords.map(word => ({ brand: { contains: word, mode: 'insensitive' } })) },
          { AND: searchWords.map(word => ({ category: { contains: word, mode: 'insensitive' } })) },
        ]
      }
    }

    if (sort) {
      if (sort === 'newest') {
        query.orderBy = { createdAt: 'desc' };
      } else {
        const [field, order] = sort.split('-') // e.g. price-asc -> ['price', 'asc']
        if (field && order) {
          query.orderBy = {
            [field]: order
          }
        }
      }
    }

    if (limit) {
      query.take = parseInt(limit, 10);
    }

    const products = await prisma.product.findMany(query)

    res.json({
      success: true,
      count: products.length,
      data: products
    })
  } catch (error) {
    console.error('Error fetching products:', error)
    res.status(500).json({ success: false, message: 'Server error fetching products' })
  }
}

// Get single product
exports.getProductById = async (req, res) => {
  try {
    const { id } = req.params
    const product = await prisma.product.findUnique({
      where: { id: parseInt(id) }
    })

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' })
    }

    res.json({
      success: true,
      data: product
    })
  } catch (error) {
    console.error('Error fetching product:', error)
    res.status(500).json({ success: false, message: 'Server error fetching product' })
  }
}

// Get all categories with representative image and product count
exports.getCategories = async (req, res) => {
  try {
    const content = await prisma.siteContent.findUnique({
      where: { pageName: 'categories' }
    })
    
    let customList = null
    if (content && content.content) {
      if (Array.isArray(content.content.list)) {
        customList = content.content.list
      } else if (Array.isArray(content.content)) {
        customList = content.content
      }
    }

    const products = await prisma.product.findMany({
      select: {
        id: true,
        category: true,
        image: true,
        images: true
      },
      orderBy: { id: 'desc' }
    })

    const normalizeCatKey = (s) => (s || '').toLowerCase().replace(/[-\s]+/g, ' ').trim()
    const categoryMap = new Map()

    for (const p of products) {
      if (!p.category) continue
      const catName = p.category.trim()
      const key = normalizeCatKey(catName)
      const img = p.image || p.images?.[0] || '/assets/images/boutique_1.jpg'
      if (!categoryMap.has(key)) {
        categoryMap.set(key, {
          name: catName,
          slug: key.replace(/\s+/g, '-'),
          image: img,
          count: 1
        })
      } else {
        const item = categoryMap.get(key)
        item.count += 1
        if (!item.image && img) item.image = img
      }
    }

    // Default image mappings for well known categories
    const defaultImages = {
      'sarees': '/assets/images/ivory_saree_model.png',
      'suits & kurtis': '/assets/images/banner_kurtis.jpg',
      'ethnic wear': '/assets/images/boutique_2.jpg',
      'lehengas': 'https://images.unsplash.com/photo-1595777457583-95e059d581b8?w=800&q=80',
      'jewellery': '/assets/images/velvet_jewel_box.png',
      'return gifts': '/assets/images/gift_1.jpg',
      'accessories': 'https://images.unsplash.com/photo-1567401893414-76b7b1e5a7a5?w=800&q=80',
      'home accessories': 'https://images.unsplash.com/photo-1612196808214-b8e1d6145a8c?q=80&w=800'
    }

    const result = []
    const processed = new Set()

    if (customList !== null) {
      for (const c of customList) {
        if (!c) continue
        const catName = (typeof c === 'string' ? c : (c.name || '')).trim()
        if (!catName) continue
        const lower = catName.toLowerCase()
        const normKey = normalizeCatKey(catName)
        processed.add(normKey)

        const productData = categoryMap.get(normKey)
        const count = productData ? productData.count : 0
        const customImage = typeof c === 'object' && c.image ? c.image : null
        const image = customImage || defaultImages[lower] || (productData ? productData.image : '/assets/images/boutique_1.jpg')
        const slug = (typeof c === 'object' && c.slug) ? c.slug : lower.replace(/\s+/g, '-')

        result.push({
          name: catName,
          slug,
          image,
          count
        })
      }
    } else {
      for (const [key, defImg] of Object.entries(defaultImages)) {
        const productData = categoryMap.get(key)
        const name = productData ? productData.name : key.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
        result.push({
          name,
          slug: key,
          image: defImg,
          count: productData ? productData.count : 0
        })
        processed.add(key)
      }
      for (const [lower, item] of categoryMap.entries()) {
        if (!processed.has(lower)) {
          result.push(item)
        }
      }
    }

    res.json({
      success: true,
      count: result.length,
      data: result
    })
  } catch (error) {
    console.error('Error fetching categories:', error)
    res.status(500).json({ success: false, message: 'Server error fetching categories' })
  }
}
