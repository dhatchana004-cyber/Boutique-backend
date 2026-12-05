require('dotenv').config()
const express = require('express')
const cors = require('cors')
const morgan = require('morgan')
const path = require('path')

// Routes Import
const authRoutes    = require('./routes/authRoutes');
const addressRoutes = require('./routes/addressRoutes');
const { servePersistentMedia } = require('./utils/mediaStorage');

const app = express()
app.set('trust proxy', 1)

// ── Middleware ────────────────────────────────────────
const allowedOrigins = [
  process.env.CLIENT_URL,
  'http://localhost:5173',
  'http://localhost:5174',
  'https://vedhikaboutique.com',
  'http://vedhikaboutique.com',
  'https://www.vedhikaboutique.com',
  'http://www.vedhikaboutique.com',
  'https://api.vedhikaboutique.com'
].filter(Boolean);

const corsOptions = {
  origin: function (origin, callback) {
    // Allow requests with no origin (like mobile apps, curl, postman)
    if (!origin) return callback(null, true);
    const cleanOrigin = origin.replace(/\/$/, '');
    if (
      allowedOrigins.includes(cleanOrigin) ||
      cleanOrigin.endsWith('vedhikaboutique.com') ||
      cleanOrigin.endsWith('vercel.app')
    ) {
      return callback(null, true);
    }
    return callback(null, true);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
  optionsSuccessStatus: 200
};

app.use(cors(corsOptions));

if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'))
}

app.use(express.json({ limit: '50mb' }))
app.use(express.urlencoded({ limit: '50mb', extended: true }))

// ── Persistent Media Serving (PostgreSQL-backed + static disk fallback) ──
app.get('/api/media/:filename', async (req, res, next) => {
  const served = await servePersistentMedia(req.params.filename, res)
  if (!served) return next()
})

app.use('/uploads', express.static(path.join(__dirname, '../uploads')))
app.use('/uploads', async (req, res, next) => {
  const filename = path.basename(req.path || '')
  const served = await servePersistentMedia(filename, res)
  if (!served) return next()
})

// ── Health Check ──────────────────────────────────────
app.get('/', (req, res) => {
  res.json({
    message: '🛍️ Luxe Precision API is running!',
    version: '1.0.0',
    status: 'healthy',
  })
})

// ── API Routes ────────────────────────────────────────
app.use('/api/auth',      authRoutes)
app.use('/api/addresses', addressRoutes)
app.use('/api/products',  require('./routes/productRoutes'))
app.use('/api/cart',      require('./routes/cart.routes'))
app.use('/api/payment',   require('./routes/paymentRoutes'))
app.use('/api/wishlist',  require('./routes/wishlistRoutes'))
app.use('/api/admin',     require('./routes/adminRoutes'))
app.use('/api/content',   require('./routes/contentRoutes'))
app.use('/api/enquiries', require('./routes/enquiryRoutes'))

// ── 404 Handler ───────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ 
    success: false,
    message: `Route ${req.originalUrl} not found` 
  })
})

// ── Error Handler ─────────────────────────────────────
app.use((err, req, res, next) => {
  console.error(err.stack)
  res.status(err.status || 500).json({ 
    success: false,
    message: err.message || 'Internal server error' 
  })
})

module.exports = app