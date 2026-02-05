interface NominatimResult {
  place_id: number;
  address?: {
    postcode?: string;
    road?: string;
    town?: string;
    city?: string;
    county?: string;
  };
}

const postcodeCache = new Map<string, { postcode: string | null; timestamp: number }>();
const CACHE_TTL = 24 * 60 * 60 * 1000;
const RATE_LIMIT_DELAY = 1100;

let lastRequestTime = 0;

function normalizeAddress(addressLine1: string, town: string, county?: string): string {
  const parts = [addressLine1, town, county].filter(Boolean).map(p => p!.trim());
  return parts.join(', ');
}

async function rateLimitedFetch(url: string): Promise<Response> {
  const now = Date.now();
  const timeSinceLastRequest = now - lastRequestTime;
  
  if (timeSinceLastRequest < RATE_LIMIT_DELAY) {
    await new Promise(r => setTimeout(r, RATE_LIMIT_DELAY - timeSinceLastRequest));
  }
  
  lastRequestTime = Date.now();
  
  return fetch(url, {
    method: 'GET',
    headers: { 
      'Accept': 'application/json',
      'User-Agent': 'KeystoneCommusoftConnector/1.0 (https://replit.com)'
    },
    signal: AbortSignal.timeout(10000),
  });
}

export async function lookupPostcode(
  addressLine1: string,
  town: string,
  county?: string | null
): Promise<string | null> {
  if (!addressLine1 || !town) return null;

  const cacheKey = normalizeAddress(addressLine1, town, county || undefined).toLowerCase();
  
  const cached = postcodeCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    console.log(`[PostcodeService] Cache hit for "${addressLine1}, ${town}": ${cached.postcode}`);
    return cached.postcode;
  }

  try {
    const query = encodeURIComponent(`${addressLine1}, ${town}, UK`);
    const url = `https://nominatim.openstreetmap.org/search?q=${query}&format=json&addressdetails=1&limit=1`;
    
    console.log(`[PostcodeService] Looking up: ${addressLine1}, ${town}`);
    
    const res = await rateLimitedFetch(url);

    if (!res.ok) {
      console.warn(`[PostcodeService] Nominatim returned ${res.status}`);
      return null;
    }

    const data: NominatimResult[] = await res.json();
    
    if (data && data.length > 0 && data[0].address?.postcode) {
      const postcode = data[0].address.postcode;
      postcodeCache.set(cacheKey, { postcode, timestamp: Date.now() });
      console.log(`[PostcodeService] Found postcode ${postcode} for "${addressLine1}, ${town}"`);
      return postcode;
    }
    
    // Fallback: try without house number
    const addressWithoutNumber = addressLine1.replace(/^\d+\s*/, '').trim();
    if (addressWithoutNumber !== addressLine1) {
      const fallbackQuery = encodeURIComponent(`${addressWithoutNumber}, ${town}, UK`);
      const fallbackUrl = `https://nominatim.openstreetmap.org/search?q=${fallbackQuery}&format=json&addressdetails=1&limit=1`;
      
      const fallbackRes = await rateLimitedFetch(fallbackUrl);
      if (fallbackRes.ok) {
        const fallbackData: NominatimResult[] = await fallbackRes.json();
        if (fallbackData && fallbackData.length > 0 && fallbackData[0].address?.postcode) {
          const postcode = fallbackData[0].address.postcode;
          postcodeCache.set(cacheKey, { postcode, timestamp: Date.now() });
          console.log(`[PostcodeService] Found postcode ${postcode} via fallback`);
          return postcode;
        }
      }
    }
    
    postcodeCache.set(cacheKey, { postcode: null, timestamp: Date.now() });
    return null;
  } catch (error) {
    console.error(`[PostcodeService] Error looking up postcode:`, error);
    return null;
  }
}
