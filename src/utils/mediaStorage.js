const path = require('path');
const prisma = require('../config/db');

function hasCloudinaryConfig() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );
}

async function uploadToCloudinary(fileBuffer, folder = 'vedhika_boutique') {
  const cloudinary = require('cloudinary').v2;
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: 'image' },
      (err, result) => {
        if (err) return reject(err);
        resolve(result.secure_url);
      }
    );
    stream.end(fileBuffer);
  });
}

/**
 * Persist an uploaded image file permanently (Cloudinary when configured,
 * otherwise PostgreSQL SiteContent table so Render ephemeral disk resets never lose files).
 */
async function savePersistentMedia(req, file, folder = 'products') {
  const ext = path.extname(file.originalname || '') || '.jpg';
  const safeName = `${folder}-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;

  if (hasCloudinaryConfig()) {
    const secureUrl = await uploadToCloudinary(file.buffer, `vedhika_${folder}`);
    return {
      filename: safeName,
      imageUrl: secureUrl,
      persistent: true,
    };
  }

  const base64 = file.buffer.toString('base64');
  const mimeType = file.mimetype || 'image/jpeg';

  await prisma.siteContent.upsert({
    where: { pageName: `media:${safeName}` },
    update: { content: { mimeType, base64, folder, updatedAt: new Date().toISOString() } },
    create: {
      pageName: `media:${safeName}`,
      content: { mimeType, base64, folder, createdAt: new Date().toISOString() },
    },
  });

  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.get('host');
  const imageUrl = `${protocol}://${host}/api/media/${safeName}`;

  return {
    filename: safeName,
    imageUrl,
    dataUrl: `data:${mimeType};base64,${base64}`,
    persistent: true,
  };
}

/**
 * Serve persisted media binary from PostgreSQL by filename.
 */
async function servePersistentMedia(filename, res) {
  if (!filename) return false;
  try {
    const record = await prisma.siteContent.findUnique({
      where: { pageName: `media:${filename}` },
    });
    if (!record || !record.content || !record.content.base64) {
      return false;
    }

    const buffer = Buffer.from(record.content.base64, 'base64');
    res.setHeader('Content-Type', record.content.mimeType || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(buffer);
    return true;
  } catch (err) {
    console.error('servePersistentMedia error:', err);
    return false;
  }
}

module.exports = {
  savePersistentMedia,
  servePersistentMedia,
};
