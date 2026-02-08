require('dotenv').config();
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs'); // Requires: npm install bcryptjs
const jwt = require('jsonwebtoken'); // Requires: npm install jsonwebtoken
const crypto = require('crypto');
const pool = require('./db');
const { sendDonationRequest } = require('./bot');

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-key-change-in-prod';

// --- CONFIGURATION ---
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123'; 

// DISCORD CONFIG
// 1. Application ID (Client ID)
const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || '1470138646324580577';
// 2. Client Secret (Обновлено)
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || 'k_dpZKlVeepNe3Wd8TQy8JxHCOxWuUpC';
// 3. Redirect URI
const DISCORD_REDIRECT_URI = process.env.DISCORD_REDIRECT_URI || 'http://localhost:5173'; 

// Ensure uploads directory exists
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir);
}

// Middleware
app.use(cors()); 
app.use(express.json());
app.use('/uploads', express.static(uploadDir)); 

// Multer Storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir); 
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + path.extname(file.originalname));
  }
});
const upload = multer({ storage });

// === PUBLIC ROUTES ===

app.get('/', (req, res) => {
  res.send(`<h1>Garry's Mod Donation Server is Running 🟢</h1>`);
});

// --- AUTHENTICATION ROUTES ---

// Register
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, password, email } = req.body;

    if (!username || !password || !email) {
      return res.status(400).json({ success: false, message: 'Все поля (Ник, Email, Пароль) обязательны' });
    }

    const userCheck = await pool.query(
      'SELECT id FROM users WHERE username = $1 OR email = $2',
      [username, email]
    );

    if (userCheck.rows.length > 0) {
      return res.status(400).json({ success: false, message: 'Пользователь с таким ником или email уже существует' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const newUser = await pool.query(
      `INSERT INTO users (username, email, password_hash, is_blocked, created_at) 
       VALUES ($1, $2, $3, false, NOW()) 
       RETURNING id, username, email, created_at`,
      [username, email, passwordHash]
    );

    res.json({ success: true, message: 'Регистрация успешна', user: newUser.rows[0] });

  } catch (err) {
    console.error('Registration Error:', err);
    res.status(500).json({ success: false, message: 'Ошибка сервера при регистрации: ' + err.message });
  }
});

// Login with Brute Force Protection
app.post('/api/auth/login', async (req, res) => {
  try {
    const { login, password } = req.body;

    const result = await pool.query(
      'SELECT * FROM users WHERE username = $1 OR email = $1',
      [login]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ success: false, message: 'Неверный логин или пароль' });
    }

    const user = result.rows[0];

    // 1. Check if Blocked
    if (user.is_blocked) {
      return res.status(403).json({ success: false, message: 'Аккаунт заблокирован администрацией' });
    }

    // 2. Check Brute Force Lock
    if (user.lock_until && new Date() < new Date(user.lock_until)) {
       const waitMinutes = Math.ceil((new Date(user.lock_until) - new Date()) / 60000);
       return res.status(429).json({ success: false, message: `Слишком много попыток. Попробуйте через ${waitMinutes} мин.` });
    }

    // 3. Check Password
    const isMatch = await bcrypt.compare(password, user.password_hash);
    
    if (!isMatch) {
      const newFailedLogins = (user.failed_logins || 0) + 1;
      let lockUpdate = '';
      
      if (newFailedLogins >= 5) {
        lockUpdate = ", lock_until = NOW() + INTERVAL '15 minutes'";
      }

      await pool.query(
        `UPDATE users SET failed_logins = $1 ${lockUpdate} WHERE id = $2`,
        [newFailedLogins, user.id]
      );

      return res.status(400).json({ success: false, message: 'Неверный логин или пароль' });
    }

    // 4. Success
    await pool.query(
      'UPDATE users SET failed_logins = 0, lock_until = NULL WHERE id = $1',
      [user.id]
    );

    const token = jwt.sign(
      { id: user.id, username: user.username },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({ 
      success: true, 
      token, 
      user: { 
        id: user.id, 
        username: user.username, 
        email: user.email, 
        steam_id: user.steam_id,
        discord_id: user.discord_id,
        created_at: user.created_at 
      } 
    });

  } catch (err) {
    console.error('Login Error:', err);
    res.status(500).json({ success: false, message: 'Ошибка сервера при входе' });
  }
});

// Get Current User
app.get('/api/auth/me', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  
  if (!token) {
    return res.status(401).json({ success: false, message: 'No token' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const result = await pool.query('SELECT id, username, email, steam_id, discord_id, created_at FROM users WHERE id = $1', [decoded.id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({ success: true, user: result.rows[0] });
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid token' });
  }
});

// --- PASSWORD RESET ---

app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    const userResult = await pool.query('SELECT id FROM users WHERE email = $1', [email]);

    if (userResult.rows.length === 0) {
      return res.json({ success: true, message: 'Если почта существует, мы отправили инструкцию.' });
    }

    const userId = userResult.rows[0].id;
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 3600000); 

    await pool.query(
      'INSERT INTO password_resets (user_id, reset_token, expires_at) VALUES ($1, $2, $3)',
      [userId, token, expiresAt]
    );

    const resetLink = `${DISCORD_REDIRECT_URI}/?reset_token=${token}`; 
    console.log('================================================');
    console.log(`📧 [EMAIL SIMULATION] Password Reset for ${email}`);
    console.log(`🔗 Link: ${resetLink}`);
    console.log('================================================');

    res.json({ success: true, message: 'Если почта существует, мы отправили инструкцию.' });

  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Ошибка сервера' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { token, newPassword } = req.body;

    const tokenResult = await pool.query(
      'SELECT user_id FROM password_resets WHERE reset_token = $1 AND used = FALSE AND expires_at > NOW()',
      [token]
    );

    if (tokenResult.rows.length === 0) {
      return res.status(400).json({ success: false, message: 'Срок действия ссылки истек или она неверна.' });
    }

    const userId = tokenResult.rows[0].user_id;
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(newPassword, salt);

    await pool.query(
      'UPDATE users SET password_hash = $1, failed_logins = 0, lock_until = NULL WHERE id = $2',
      [passwordHash, userId]
    );

    await pool.query(
      'UPDATE password_resets SET used = TRUE WHERE reset_token = $1',
      [token]
    );

    res.json({ success: true, message: 'Пароль успешно изменен. Теперь вы можете войти.' });

  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Ошибка сервера' });
  }
});

// --- USER PROFILE UPDATES ---

app.post('/api/user/update-steam', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ success: false });

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const { steam_id } = req.body;

    if (!steam_id || steam_id.length < 8) {
       return res.status(400).json({ success: false, message: 'Некорректный SteamID' });
    }

    await pool.query('UPDATE users SET steam_id = $1 WHERE id = $2', [steam_id, decoded.id]);
    res.json({ success: true, steam_id });

  } catch (err) {
    res.status(500).json({ success: false, message: 'Ошибка сервера' });
  }
});

app.post('/api/user/link-discord', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ success: false });

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const { code } = req.body;

    if (!code) return res.status(400).json({ success: false, message: 'No OAuth code provided' });

    // Exchange Code for Token
    const params = new URLSearchParams({
      client_id: DISCORD_CLIENT_ID,
      client_secret: DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
      redirect_uri: DISCORD_REDIRECT_URI,
    });

    const tokenResponse = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      body: params,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });

    const tokenData = await tokenResponse.json();

    if (tokenData.error) {
       console.error("Discord Token Error", tokenData);
       return res.status(400).json({ success: false, message: 'Discord OAuth Error: ' + tokenData.error_description });
    }

    const userResponse = await fetch('https://discord.com/api/users/@me', {
      headers: { authorization: `${tokenData.token_type} ${tokenData.access_token}` },
    });
    const userData = await userResponse.json();

    if (!userData.id) {
       return res.status(400).json({ success: false, message: 'Failed to fetch Discord user' });
    }

    await pool.query('UPDATE users SET discord_id = $1 WHERE id = $2', [userData.id, decoded.id]);

    res.json({ success: true, discord_id: userData.id, username: userData.username });

  } catch (err) {
    console.error('Discord Link Error:', err);
    res.status(500).json({ success: false, message: 'Ошибка привязки Discord' });
  }
});

// --- DONATION ROUTES ---

app.post('/api/donate', upload.single('screenshot'), async (req, res) => {
  try {
    const { steamId, method, amount, currency, comment } = req.body;
    const dbPaymentMethod = method === 'Monobank' ? 'MONOBANK' : 'USDT_TRC20';
    
    if (!req.file) {
        return res.status(400).json({ success: false, message: 'Screenshot is required' });
    }

    const screenshotPath = req.file.path; 
    const filename = req.file.filename;
    const publicUrl = `/uploads/${filename}`;

    const amountReceived = Math.floor(Number(amount) * 2);

    const result = await pool.query(
      `INSERT INTO donation_requests (steam_id, payment_method, amount, amount_with_bonus, status, screenshot_url, created_at) 
       VALUES ($1, $2, $3, $4, 'PENDING', $5, NOW()) RETURNING *`,
      [steamId, dbPaymentMethod, amount, amountReceived, publicUrl]
    );

    const donation = result.rows[0];
    donation.full_path = screenshotPath; 
    
    sendDonationRequest(donation).catch(err => console.error("Webhook Error:", err));

    res.json({ success: true, donationId: donation.id, status: 'PENDING' });
  } catch (err) {
    console.error("Database Insert Error:", err);
    res.status(500).json({ success: false, message: 'Server error: ' + err.message });
  }
});

app.get('/api/donate/status/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('SELECT status, reject_reason FROM donation_requests WHERE id = $1', [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    res.json({ success: true, status: result.rows[0].status, reason: result.rows[0].reject_reason });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// === ADMIN ROUTES ===

const checkAdmin = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  if (!authHeader || authHeader !== `Bearer ${ADMIN_PASSWORD}`) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  next();
};

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  if (password === ADMIN_PASSWORD) {
    res.json({ success: true });
  } else {
    res.status(401).json({ success: false, message: 'Invalid password' });
  }
});

app.get('/api/admin/donations', checkAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT * FROM donation_requests 
      ORDER BY 
        CASE WHEN status = 'PENDING' THEN 1 ELSE 2 END,
        created_at DESC 
      LIMIT 50
    `);
    res.json({ success: true, donations: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'DB Error' });
  }
});

app.post('/api/admin/update-status', checkAdmin, async (req, res) => {
  try {
    const { id, status, reason } = req.body; 
    
    if (!['APPROVED', 'REJECTED'].includes(status)) {
       return res.status(400).json({ success: false, message: 'Invalid status' });
    }

    await pool.query(
      'UPDATE donation_requests SET status = $1, reject_reason = $2 WHERE id = $3',
      [status, reason || null, id]
    );

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'DB Error' });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`🔑 Admin Password: ${ADMIN_PASSWORD}`);
});