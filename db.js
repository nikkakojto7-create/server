require('dotenv').config();
const { Pool } = require('pg');

// Используем твою строку подключения, но убираем возможные конфликтующие параметры
// NeonDB лучше всего работает с простым sslmode=require в строке + настройками SSL в конфиге
const connectionString = 'postgresql://neondb_owner:npg_2pNQOc8hjoZI@ep-red-sea-aeljzdo4-pooler.c-2.us-east-2.aws.neon.tech/neondb?sslmode=require';

const pool = new Pool({
  connectionString: connectionString,
  ssl: {
    rejectUnauthorized: false, // Важно для NeonDB
  },
  // Увеличим таймаут подключения на всякий случай
  connectionTimeoutMillis: 5000, 
});

// Проверка подключения при старте
pool.connect((err, client, release) => {
  if (err) {
    return console.error('❌ Ошибка подключения к базе данных:', err.message);
  }
  console.log('✅ Успешное подключение к NeonDB!');
  release();
});

module.exports = pool;