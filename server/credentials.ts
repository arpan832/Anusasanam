import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface CredentialStatus {
  configured: boolean;
  hint: string | null;
}

const ENV_MAP: Record<string, string> = {
  openai_api_key: 'OPENAI_API_KEY',
  hackatime_api_key: 'HACKATIME_API_KEY',
  wakatime_api_key: 'WAKATIME_API_KEY',
  github_token: 'GITHUB_TOKEN',
};

function maskSecret(secret: string): string {
  const t = secret.trim();
  if (t.length <= 6) return '••••';
  return `${t.slice(0, Math.min(3, t.length))}…${t.slice(-4)}`;
}

export class LocalCredentialStore {
  private readonly dir: string;
  private readonly keyPath: string;
  private readonly storePath: string;

  constructor(dataDir: string) {
    this.dir = dataDir;
    this.keyPath = path.join(dataDir, '.anusasanam.key');
    this.storePath = path.join(dataDir, '.anusasanam.secrets.enc');
  }

  private ensureKey(): Buffer {
    fs.mkdirSync(this.dir, { recursive: true });
    if (fs.existsSync(this.keyPath)) {
      const buf = fs.readFileSync(this.keyPath);
      if (buf.length === 32) return buf;
    }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(this.keyPath, key, { mode: 0o600 });
    return key;
  }

  private readAll(): Record<string, string> {
    if (!fs.existsSync(this.storePath)) return {};
    try {
      const key = this.ensureKey();
      const raw = JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as {
        iv: string;
        tag: string;
        data: string;
      };
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(raw.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(raw.tag, 'base64'));
      const plain = Buffer.concat([decipher.update(Buffer.from(raw.data, 'base64')), decipher.final()]);
      return JSON.parse(plain.toString('utf8')) as Record<string, string>;
    } catch {
      return {};
    }
  }

  private writeAll(map: Record<string, string>): void {
    const key = this.ensureKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(JSON.stringify(map), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    fs.writeFileSync(
      this.storePath,
      JSON.stringify({ iv: iv.toString('base64'), tag: tag.toString('base64'), data: enc.toString('base64') }),
      { mode: 0o600 },
    );
  }

  set(account: string, value: string): CredentialStatus {
    const trimmed = value.trim();
    if (!trimmed) {
      throw new Error('Credential value cannot be empty.');
    }
    const map = this.readAll();
    map[account] = trimmed;
    this.writeAll(map);
    return { configured: true, hint: maskSecret(trimmed) };
  }

  get(account: string): string | null {
    const map = this.readAll();
    if (map[account] && map[account].trim()) return map[account].trim();
    const envName = ENV_MAP[account];
    if (envName && process.env[envName] && process.env[envName]!.trim()) {
      return process.env[envName]!.trim();
    }
    return null;
  }

  status(account: string): CredentialStatus {
    const val = this.get(account);
    return val ? { configured: true, hint: maskSecret(val) } : { configured: false, hint: null };
  }

  delete(account: string): void {
    const map = this.readAll();
    if (account in map) {
      delete map[account];
      this.writeAll(map);
    }
  }
}
