import { supabase } from '../lib/supabase'

/** URL publica del logo de un cliente (bucket client-logos, compartido con DS); null si no tiene. */
export function clientLogoUrl(logoPath: string | null | undefined): string | null {
  if (!logoPath) return null
  return supabase.storage.from('client-logos').getPublicUrl(logoPath).data.publicUrl
}
