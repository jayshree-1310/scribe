/**
 * Site-wide counts for the landing page. Public, the same for every caller.
 */

import { request } from '../lib/api-client'
import type { SiteStats } from '../types/stats'

export async function getSiteStats(): Promise<SiteStats> {
  return request<SiteStats>('/stats')
}
