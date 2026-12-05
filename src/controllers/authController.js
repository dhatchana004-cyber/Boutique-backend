const jwt = require('jsonwebtoken');
const { hashPassword, comparePassword } = require('../utils/passwordUtils');
const prisma = require('../config/db');
const { savePersistentMedia } = require('../utils/mediaStorage');

function normalizePhoneDigits(raw) {
    return String(raw || '').replace(/\D/g, '');
}

async function findUserByPhoneOrEmail(identifier) {
    const clean = String(identifier || '').trim();
    if (!clean) return null;

    if (clean.includes('@')) {
        return prisma.user.findFirst({
            where: { email: { equals: clean, mode: 'insensitive' } }
        });
    }

    const digits = normalizePhoneDigits(clean);
    const tail10 = digits.length >= 10 ? digits.slice(-10) : digits;

    // 1. Exact phone match
    let user = await prisma.user.findFirst({ where: { phone: clean } });
    if (user) return user;

    // 2. Match by normalized digits or last 10 digits (e.g. 9876543210 vs +91 9876543210)
    if (tail10.length >= 7) {
        const candidates = await prisma.user.findMany({
            where: { phone: { not: null } }
        });
        user = candidates.find(u => {
            const uDigits = normalizePhoneDigits(u.phone);
            const uTail = uDigits.length >= 10 ? uDigits.slice(-10) : uDigits;
            return uDigits === digits || (uTail.length >= 10 && uTail === tail10);
        });
        if (user) return user;
    }

    // 3. Fallback: exact username/email match
    return prisma.user.findFirst({ where: { email: clean } });
}

// ── REGISTER ───────────────────────────────────────────
exports.register = async (req, res) => {
    try {
        const { name, email, phone, password } = req.body;
        const cleanPhone = String(phone || '').trim();
        const cleanEmail = email && String(email).trim() ? String(email).trim() : null;

        if (!name || !cleanPhone || !password) {
            return res.status(400).json({ success: false, message: "Please enter Name, Phone Number, and Password" });
        }

        const phoneDigits = normalizePhoneDigits(cleanPhone);
        if (phoneDigits.length < 10) {
            return res.status(400).json({ success: false, message: "Please enter a valid 10-digit phone number" });
        }

        const tail10 = phoneDigits.slice(-10);
        const existingWithPhone = await prisma.user.findMany({
            where: { phone: { not: null } },
            select: { id: true, phone: true }
        });
        if (existingWithPhone.some(u => normalizePhoneDigits(u.phone).slice(-10) === tail10)) {
            return res.status(400).json({ success: false, message: "Phone number already registered" });
        }

        if (cleanEmail) {
            const existingEmail = await prisma.user.findFirst({
                where: { email: { equals: cleanEmail, mode: 'insensitive' } }
            });
            if (existingEmail) {
                return res.status(400).json({ success: false, message: "Email already registered" });
            }
        }

        const hashedPassword = await hashPassword(password);

        const newUser = await prisma.user.create({
            data: {
                name: String(name).trim(),
                email: cleanEmail,
                phone: cleanPhone,
                password: hashedPassword
            }
        });

        const accessToken = jwt.sign(
            { id: newUser.id, role: newUser.role },
            process.env.JWT_SECRET || 'access_secret',
            { expiresIn: '15m' }
        );

        const refreshToken = jwt.sign(
            { id: newUser.id },
            process.env.REFRESH_SECRET || 'refresh_secret',
            { expiresIn: '7d' }
        );

        res.status(201).json({
            success: true,
            message: "Account created successfully!",
            accessToken,
            refreshToken,
            user: {
                id: newUser.id,
                name: newUser.name,
                email: newUser.email,
                phone: newUser.phone,
                avatar: newUser.avatar,
                role: newUser.role,
                createdAt: newUser.createdAt
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ── LOGIN ──────────────────────────────────────────────
exports.login = async (req, res) => {
    try {
        const { phone, email, identifier, password } = req.body;
        const loginId = phone || email || identifier;

        if (!loginId || !password) {
            return res.status(400).json({ success: false, message: "Phone number and password are required" });
        }

        const user = await findUserByPhoneOrEmail(loginId);
        if (!user) {
            return res.status(404).json({ success: false, message: "Account not found for this phone number" });
        }

        const isMatch = await comparePassword(password, user.password);
        if (!isMatch) {
            return res.status(401).json({ success: false, message: "Invalid password" });
        }

        const accessToken = jwt.sign(
            { id: user.id, role: user.role },
            process.env.JWT_SECRET || 'access_secret',
            { expiresIn: '15m' }
        );

        const refreshToken = jwt.sign(
            { id: user.id },
            process.env.REFRESH_SECRET || 'refresh_secret',
            { expiresIn: '7d' }
        );

        res.status(200).json({
            success: true,
            message: `Welcome back, ${user.name}`,
            accessToken,
            refreshToken,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                phone: user.phone,
                avatar: user.avatar,
                role: user.role,
                createdAt: user.createdAt
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ── UPDATE PROFILE ────────────────────────────────────
exports.updateProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const { name, phone, email } = req.body;

        // Check if email is already taken by another user
        if (email) {
            const existing = await prisma.user.findFirst({ where: { email } });
            if (existing && existing.id !== userId) {
                return res.status(400).json({ success: false, message: 'Email already in use' });
            }
        }

        const dataToUpdate = { name, phone: phone || null };
        if (email) dataToUpdate.email = email;

        const updatedUser = await prisma.user.update({
            where: { id: userId },
            data: dataToUpdate
        });

        res.status(200).json({
            success: true,
            message: "Profile updated successfully",
            user: {
                id: updatedUser.id,
                name: updatedUser.name,
                email: updatedUser.email,
                phone: updatedUser.phone,
                avatar: updatedUser.avatar,
                role: updatedUser.role
            }
        });
    } catch (error) {
        console.error("Update Error:", error);
        res.status(500).json({ success: false, message: "Server error during update" });
    }
};

// ── UPLOAD AVATAR ─────────────────────────────────────
exports.uploadAvatar = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded.' });
        }

        // Persist avatar in Cloudinary / PostgreSQL so Render restarts never wipe it
        const saved = await savePersistentMedia(req, req.file, 'avatars');
        const avatarUrl = saved.imageUrl;

        const updatedUser = await prisma.user.update({
            where: { id: req.user.id },
            data: { avatar: avatarUrl },
        });

        res.json({
            success: true,
            message: 'Avatar updated successfully',
            avatarUrl,
            user: {
                id: updatedUser.id,
                name: updatedUser.name,
                email: updatedUser.email,
                phone: updatedUser.phone,
                avatar: updatedUser.avatar,
                role: updatedUser.role,
            },
        });
    } catch (error) {
        console.error('Avatar Upload Error:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// ── CHANGE PASSWORD ───────────────────────────────────
exports.changePassword = async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ success: false, message: 'Both current and new password are required.' });
        }

        if (newPassword.length < 6) {
            return res.status(400).json({ success: false, message: 'New password must be at least 6 characters.' });
        }

        // Fetch user with password hash
        const user = await prisma.user.findUnique({ where: { id: req.user.id } });

        const isMatch = await comparePassword(currentPassword, user.password);
        if (!isMatch) {
            return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
        }

        const hashedNewPassword = await hashPassword(newPassword);

        await prisma.user.update({
            where: { id: req.user.id },
            data: { password: hashedNewPassword },
        });

        res.json({ success: true, message: 'Password changed successfully.' });
    } catch (error) {
        console.error('Change Password Error:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};