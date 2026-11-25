import { readFileSync } from 'node:fs';
import process from 'node:process';
import { ServiceDatabase } from '../database/service-database.js';
import { hashPassword } from './identity-crypto.js';
import { loginInput } from './identity-input.js';

export async function createOwner(database: ServiceDatabase, credentials: { email: string; password: string }): Promise<void> {
  const { email, password } = loginInput(credentials);
  if (Array.from(password).length < 16) {
    throw new Error('Choose an owner password with at least 16 characters');
  }
  const passwordHash = await hashPassword(password);
  await database.transaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('tropio-owner-bootstrap', 0))`);
    const existing = await client.query(`SELECT 1 FROM identity.user_roles WHERE role_code = 'super_admin'`);
    if (existing.rowCount) {
      throw new Error('The owner account already exists');
    }
    const { rows: [account] } = await client.query<{ id: string }>(
      `INSERT INTO identity.users (email_normalized, password_hash, email_verified_at, display_name)
       VALUES ($1, $2, now(), 'Администратор') ON CONFLICT (email_normalized) DO NOTHING RETURNING id`,
      [email, passwordHash],
    );
    if (!account) {
      throw new Error('Choose an email address that does not belong to an existing application account');
    }
    await client.query(`INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, 'super_admin')`, [account.id]);
  });
}

async function main() {
  if (process.stdin.isTTY || !process.env.TROPIO_IDENTITY_DATABASE_URL) {
    throw new Error('Run this command from the VPS console with private input and the Identity database environment');
  }
  const [email, password, ...extra] = readFileSync(0, 'utf8').replace(/\r?\n$/, '').split(/\r?\n/);
  if (!email || !password || extra.length) {
    throw new Error('Expected the email and password on two private input lines');
  }
  const database = new ServiceDatabase(process.env.TROPIO_IDENTITY_DATABASE_URL, 'tropio_identity_runtime');
  try {
    await createOwner(database, { email, password });
  }
  finally {
    await database.onModuleDestroy();
  }
}

if (import.meta.main) {
  try {
    await main();
    process.stdout.write('Owner account created.\n');
  }
  catch {
    process.stderr.write('Owner setup failed. Check the local environment, password length and availability of the chosen email.\n');
    process.exitCode = 1;
  }
}
