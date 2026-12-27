const path = require('path');
const bcrypt = require('bcryptjs');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '../.env') });

const { prisma } = require('../config/prisma');

async function seedAdmin() {
  try {
    const adminEmail = (process.env.ADMIN_DEFAULT_EMAIL || 'deepak@unfoldinn.com').trim().toLowerCase();
    const existing = await prisma.admin.findUnique({ where: { email: adminEmail } });

    if (existing) {
      console.log('Admin already exists:', adminEmail);
      await prisma.$disconnect();
      process.exit(0);
    }

    const adminPassword = process.env.ADMIN_DEFAULT_PASSWORD;
    if (!adminPassword || adminPassword.length < 10) {
      console.error('Error: ADMIN_DEFAULT_PASSWORD environment variable (min 10 chars) is required to seed an admin account.');
      await prisma.$disconnect();
      process.exit(1);
    }

    const passwordHash = await bcrypt.hash(adminPassword, 12);
    await prisma.admin.create({
      data: {
        name: 'Deepak Sogani',
        email: adminEmail,
        passwordHash,
        role: 'superadmin',
        isActive: true
      }
    });

    console.log('Superadmin user created successfully:', adminEmail);
    await prisma.$disconnect();
    process.exit(0);
  } catch (error) {
    console.error('Error seeding admin:', error);
    await prisma.$disconnect().catch(() => {});
    process.exit(1);
  }
}

if (require.main === module) {
  seedAdmin();
}

module.exports = { seedAdmin };
