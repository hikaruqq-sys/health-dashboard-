import type { NextRequest } from 'next/server';
import { supabase } from '@/lib/supabase';

export const PASSKEY_KV_KEY = 'agy_passkeys_health_v1';
export const PASSKEY_USER_ID = 'hikaru-life-hub-owner';
export const PASSKEY_USER_NAME = 'admin';
export const PASSKEY_DISPLAY_NAME = 'Life Hub Owner';

export interface StoredPasskeyCredential {
  id: string; // Base64URL credential ID
  passkeyUserId: string;
  credentialPublicKey: string; // Base64URL public key
  credentialType: 'public-key';
  credentialDeviceType: 'singleDevice' | 'multiDevice';
  credentialBackedUp: boolean;
  aaguid: string;
  name: string;
  transports: string[];
  lastUsedAt?: number;
  registeredAt: number;
  counter: number;
}

export function getRpConfig(req: NextRequest): { rpId: string; rpName: string; origin: string } {
  const rawHost = req.headers.get('x-forwarded-host') || req.headers.get('host') || 'localhost:3000';
  const host = rawHost.split(',')[0].trim();
  const rpId = host.split(':')[0];
  const proto =
    req.headers.get('x-forwarded-proto')?.split(',')[0].trim() ||
    (rpId === 'localhost' || rpId === '127.0.0.1' ? 'http' : 'https');
  const origin = `${proto}://${host}`;
  return {
    rpId,
    rpName: 'Life Hub (Health Dashboard)',
    origin,
  };
}

export async function loadPasskeys(): Promise<StoredPasskeyCredential[]> {
  if (!supabase) return [];
  const { data } = await supabase
    .from('lifeplan_kv')
    .select('data')
    .eq('key', PASSKEY_KV_KEY)
    .maybeSingle();
  return Array.isArray(data?.data) ? (data.data as StoredPasskeyCredential[]) : [];
}

export async function savePasskeys(creds: StoredPasskeyCredential[]): Promise<void> {
  if (!supabase) return;
  await supabase.from('lifeplan_kv').upsert({
    key: PASSKEY_KV_KEY,
    data: creds,
    updated_at: new Date().toISOString(),
  });
}
