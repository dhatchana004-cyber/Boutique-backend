const express = require('express')
const router = express.Router()
const { protect } = require('../middleware/authMiddleware')
const admin = require('../controllers/adminController')
const enquiry = require('../controllers/enquiryController')
const upload = require('../middleware/upload')

// All admin routes require authentication
router.use(protect)

// Admin role guard
router.use((req, res, next) => {
  if (req.user.role !== 'ADMIN') {
    return res.status(403).json({ success: false, message: 'Admin access required' })
  }
  next()
})

// Dashboard
router.get('/stats',     admin.getStats)

// Orders
router.get('/orders',              admin.getOrders)
router.patch('/orders/:id/status', admin.updateOrderStatus)
router.delete('/orders/:id',        admin.deleteOrder)

// Customers
router.get('/customers',              admin.getCustomers)
router.post('/customers',             admin.createCustomer)
router.patch('/customers/:id',        admin.updateCustomer)
router.patch('/customers/:id/role',   admin.updateCustomerRole)
router.delete('/customers/:id',       admin.deleteCustomer)

// Products
router.get('/products',       admin.getProducts)
router.post('/products',      admin.createProduct)
router.patch('/products/:id', admin.updateProduct)
router.delete('/products/:id', admin.deleteProduct)

// Upload Image
router.post('/upload', upload.single('image'), admin.uploadImage)

// Content Management
router.put('/content/:pageName', admin.updateContent)

// Enquiries
router.get('/enquiries',              enquiry.getEnquiries)
router.patch('/enquiries/:id/status', enquiry.updateEnquiryStatus)
router.put('/enquiries/:id',          enquiry.updateEnquiryStatus)
router.delete('/enquiries/:id',       enquiry.deleteEnquiry)

module.exports = router
