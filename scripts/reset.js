import { config } from '../src/config.js';
import { openDb } from '../src/db.js';

const db = openDb(config.dbPath);
db.reset();
db.close();
console.log('Naya sample data taiyaar.');
