'use client';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const NICKNAME_STORAGE_KEY = 'prompt_crimes_nickname';
const CLIENT_ID_STORAGE_KEY = 'prompt_crimes_client_id';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase: SupabaseClient = createClient(
  supabaseUrl,
  supabaseAnonKey
);

export function generateCaseCode(): string {
  let code = '';
  for (let i = 0; i < 4; i += 1) {
    const idx = Math.floor(Math.random() * CODE_ALPHABET.length);
    code += CODE_ALPHABET[idx];
  }
  return code;
}

export function getOrCreateClientId(): string {
  if (typeof window === 'undefined') {
    return 'ssr';
  }

  try {
    const existing = window.sessionStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && existing.trim().length > 0) {
      return existing.trim();
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(CLIENT_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getStoredNickname(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const value = window.sessionStorage.getItem(NICKNAME_STORAGE_KEY);
    if (!value) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function setStoredNickname(nickname: string): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const trimmed = nickname.trim();
    if (trimmed.length === 0) {
      window.sessionStorage.removeItem(NICKNAME_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(NICKNAME_STORAGE_KEY, trimmed);
  } catch {
    // Ignore sessionStorage errors (e.g. restricted browsing contexts)
  }
}

export async function ensureAnonSession(
  nickname: string
): Promise<{ userId: string; nickname: string }> {
  const trimmedNickname = nickname.trim();
  if (!trimmedNickname) {
    throw new Error('Please enter a nickname before continuing.');
  }

  setStoredNickname(trimmedNickname);

  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();

  if (sessionError) {
    throw new Error(`Failed to check auth session: ${sessionError.message}`);
  }

  const existingUserId = sessionData.session?.user?.id;
  if (existingUserId) {
    return { userId: existingUserId, nickname: trimmedNickname };
  }

  const { data, error } = await supabase.auth.signInAnonymously();

  if (error) {
    const errorCode =
      'code' in error && typeof error.code === 'string' ? error.code : '';
    const messageLower = error.message.toLowerCase();

    if (
      errorCode === 'anonymous_provider_disabled' ||
      (messageLower.includes('anonymous') &&
        (messageLower.includes('disabled') ||
          messageLower.includes('not enabled')))
    ) {
      throw new Error(
        'Anonymous sign-ins are disabled on this Supabase project. Please enable Anonymous Sign-Ins in Supabase Dashboard -> Authentication -> Sign In / Providers.'
      );
    }

    throw new Error(`Failed to sign in anonymously: ${error.message}`);
  }

  const userId = data.user?.id ?? data.session?.user?.id;
  if (!userId) {
    throw new Error('Anonymous sign-in did not return a user ID.');
  }

  return { userId, nickname: trimmedNickname };
}
