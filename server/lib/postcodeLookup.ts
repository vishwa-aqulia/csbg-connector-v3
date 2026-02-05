const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';

export interface PostcodeLookupResult {
  success: boolean;
  postcode?: string;
  error?: string;
}

async function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function lookupPostcodeByAddress(
  addressLine1: string,
  town: string,
  county?: string | null
): Promise<PostcodeLookupResult> {
  if (!addressLine1 || !town) {
    return { success: false, error: 'Address line 1 and town are required' };
  }

  try {
    await delay(1100);
    
    const searchQuery = `${addressLine1}, ${town}${county ? ', ' + county : ''}, United Kingdom`;
    
    const url = `${NOMINATIM_BASE}/search?format=json&addressdetails=1&limit=1&countrycodes=gb&q=${encodeURIComponent(searchQuery)}`;
    
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'KeystoneCommusoftConnector/1.0 (postcode-enrichment)'
      }
    });
    
    if (!response.ok) {
      return { success: false, error: `Nominatim API error: ${response.status}` };
    }
    
    const results = await response.json();
    
    if (results && results.length > 0 && results[0].address?.postcode) {
      return { success: true, postcode: results[0].address.postcode };
    }
    
    await delay(1100);
    const streetOnly = addressLine1.replace(/^\d+\s*/, '');
    const fallbackQuery = `${streetOnly}, ${town}, United Kingdom`;
    const fallbackUrl = `${NOMINATIM_BASE}/search?format=json&addressdetails=1&limit=1&countrycodes=gb&q=${encodeURIComponent(fallbackQuery)}`;
    
    const fallbackResponse = await fetch(fallbackUrl, {
      headers: {
        'User-Agent': 'KeystoneCommusoftConnector/1.0 (postcode-enrichment)'
      }
    });
    
    if (fallbackResponse.ok) {
      const fallbackResults = await fallbackResponse.json();
      if (fallbackResults && fallbackResults.length > 0 && fallbackResults[0].address?.postcode) {
        return { success: true, postcode: fallbackResults[0].address.postcode };
      }
    }
    
    return { success: false, error: 'No postcode found for address' };
    
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) };
  }
}

export async function enrichMissingPostcodes(
  engineers: Array<{
    id: number;
    addressLine1: string | null;
    town: string | null;
    county: string | null;
    postcode: string | null;
  }>
): Promise<{
  enriched: number;
  failed: number;
  results: Array<{ id: number; postcode: string | null; error?: string }>;
}> {
  const results: Array<{ id: number; postcode: string | null; error?: string }> = [];
  let enriched = 0;
  let failed = 0;
  
  for (const eng of engineers) {
    if (eng.postcode) {
      results.push({ id: eng.id, postcode: eng.postcode });
      continue;
    }
    
    if (!eng.addressLine1 || !eng.town) {
      results.push({ id: eng.id, postcode: null, error: 'Missing address data' });
      failed++;
      continue;
    }
    
    await delay(100);
    
    const lookup = await lookupPostcodeByAddress(eng.addressLine1, eng.town, eng.county);
    
    if (lookup.success && lookup.postcode) {
      results.push({ id: eng.id, postcode: lookup.postcode });
      enriched++;
    } else {
      results.push({ id: eng.id, postcode: null, error: lookup.error });
      failed++;
    }
  }
  
  return { enriched, failed, results };
}
