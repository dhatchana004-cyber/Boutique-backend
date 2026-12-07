const app = require('./src/app')
const prisma = require('./src/config/db'); // Path correct-ah paarunga

const PORT = process.env.PORT || 5000

async function ensureSchema() {
  try {
    await prisma.$executeRawUnsafe(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "isTrending" BOOLEAN NOT NULL DEFAULT false;`)
    await prisma.$executeRawUnsafe(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "sizes" TEXT[] NOT NULL DEFAULT ARRAY['M', 'L', 'XL', 'XXL', 'XXXL']::TEXT[];`)
    await prisma.$executeRawUnsafe(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "gstInclusive" BOOLEAN NOT NULL DEFAULT false;`)
    await prisma.$executeRawUnsafe(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "gstRate" DOUBLE PRECISION NOT NULL DEFAULT 0;`)
    await prisma.$executeRawUnsafe(`ALTER TABLE "cart_items" ADD COLUMN IF NOT EXISTS "size" TEXT;`)
    await prisma.$executeRawUnsafe(`ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "estimatedDelivery" TEXT;`)
    await prisma.$executeRawUnsafe(`ALTER TABLE "enquiries" ALTER COLUMN "enquiryType" DROP NOT NULL;`)
    await prisma.$executeRawUnsafe(`ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;`)
  } catch (err) {
    console.warn('Schema sync check note:', err.message)
  }
}

ensureSchema().finally(() => {
  app.listen(PORT, () => {
    console.log(`🚀 Luxe Precision Server running on port ${PORT}`)
  })
})