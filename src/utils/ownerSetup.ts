// Read-only onboarding: uses the current authenticated owner's tenant and existing RLS.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Profile, Tenant } from '../types'

export type SetupCounts = {
  barbers: number
  services: number
  products: number
  firstAttention: boolean
}

export function ownerSetupPath(
  profile: Pick<Profile, 'role' | 'tenant_id'>,
  tenant: Pick<Tenant, 'id' | 'slug'> | null,
  requestedSlug: string | null,
  requestedSetup: boolean,
): '/owner/setup' | null {
  return requestedSetup && profile.role === 'owner' && tenant !== null &&
    profile.tenant_id === tenant.id && requestedSlug === tenant.slug
    ? '/owner/setup' : null
}

export function ownerSetupProgress(counts: SetupCounts, ownerWorks: boolean) {
  const teamReady = counts.barbers > 0 || ownerWorks
  const servicesReady = counts.services > 0
  const attentionReady = counts.firstAttention
  const completed = Number(teamReady) + Number(servicesReady) + Number(attentionReady)
  return { teamReady, servicesReady, attentionReady, completed, total: 3 }
}

type CountResult = { count: number | null; error: unknown }

function requireCount(result: CountResult): number {
  if (result.error || result.count === null || !Number.isInteger(result.count) || result.count < 0) {
    throw new Error('No pudimos comprobar la configuración.')
  }
  return result.count
}

/** No writes, no credentials, no row contents. Products are optional. */
export async function readOwnerSetupCounts(
  client: Pick<SupabaseClient, 'from'>,
  tenantId: string,
  signal: AbortSignal,
): Promise<SetupCounts> {
  if (!tenantId.trim()) throw new Error('No se encontró la barbería.')
  const [barbers, services, products, attention] = await Promise.all([
    client.from('profiles').select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId).eq('role', 'barber').eq('is_active', true).abortSignal(signal),
    client.from('services_catalog').select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId).eq('category', 'servicio').eq('is_active', true).abortSignal(signal),
    client.from('services_catalog').select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId).eq('category', 'producto').eq('is_active', true).abortSignal(signal),
    // A product-only sale isn't a service. Limit the historical read to existence.
    client.from('service_logs').select('id')
      .eq('tenant_id', tenantId).in('status', ['completed', 'closed']).gt('price_charged', 0).limit(1).abortSignal(signal),
  ])
  if (attention.error || !Array.isArray(attention.data)) throw new Error('No pudimos comprobar la primera atención.')
  return {
    barbers: requireCount(barbers),
    services: requireCount(services),
    products: requireCount(products),
    firstAttention: attention.data.length > 0,
  }
}
