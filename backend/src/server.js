import 'dotenv/config';
import { app } from './app.js';
const port = Number(process.env.PORT || 4000);
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET.startsWith('REPLACE_WITH_')) throw new Error('Set a unique JWT_SECRET of at least 32 characters in backend/.env before starting the API.');
if (process.env.AUTH_DEV_OTP === 'true' && process.env.NODE_ENV !== 'development') throw Error('AUTH_DEV_OTP requires development mode.');
if (process.env.NODE_ENV === 'production') {
  const origins = (process.env.CORS_ORIGIN || '').split(',').map(value=>value.trim());
  if (!origins.every(origin=>{try{const url=new URL(origin);return url.protocol==='https:' && url.origin===origin;}catch{return false;}})) {
    throw Error('Set CORS_ORIGIN to explicit HTTPS storefront origins.');
  }
}
const host = process.env.AUTH_DEV_OTP === 'true' ? '127.0.0.1' : (process.env.HOST || '127.0.0.1');
app.listen(port, host, () => console.log(`FreshNest API listening on http://localhost:${port}`));
