const express = require('express')
const router = express.Router()
const contentController = require('../controllers/contentController')
const adminController = require('../controllers/adminController')
const { protect } = require('../middleware/authMiddleware')

router.get('/:pageName', contentController.getContent)
router.put('/:pageName', protect, adminController.updateContent)

module.exports = router
