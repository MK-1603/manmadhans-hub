import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import { query } from '../lib/db.js';
import { getApiUrl } from './env.js';

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const API_URL = getApiUrl();

if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && API_URL) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: GOOGLE_CLIENT_ID,
        clientSecret: GOOGLE_CLIENT_SECRET,
        callbackURL: `${API_URL}/api/v1/auth/google/callback`,
      },
      async (_accessToken, _refreshToken, profile, done) => {
        try {
          const email = profile.emails?.[0]?.value?.trim().toLowerCase();
          if (!email) {
            return done(null, false, { message: 'No email found in Google profile' });
          }

          const result = await query(
            'SELECT id, email, username, role, must_change_password, COALESCE(token_version, 1) AS token_version FROM users WHERE LOWER(email) = $1',
            [email]
          );

          if (result.rows.length === 0) {
            return done(null, false, { message: 'Unauthorized account' });
          }

          return done(null, result.rows[0]);
        } catch (err) {
          return done(err as Error);
        }
      }
    )
  );
}

passport.serializeUser((user: any, done) => {
  done(null, user.id);
});

passport.deserializeUser(async (id: number, done) => {
  try {
    const result = await query('SELECT id, email, username, role FROM users WHERE id = $1', [id]);
    if (result.rows.length === 0) {
      return done(new Error('User not found'), null);
    }
    done(null, result.rows[0]);
  } catch (err) {
    done(err, null);
  }
});

export default passport;
