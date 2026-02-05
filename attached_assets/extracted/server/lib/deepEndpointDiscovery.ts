import { CommusoftClient } from './commusoftClient';
import type { AppSettings } from './settings';

export interface DeepDiscoveryResult {
  endpoint: string;
  status: 'success' | 'error' | 'no_data';
  postcodeFields: string[];
  sampleData?: any;
  error?: string;
}

const COLLECTION_ENDPOINTS = [
  'users',
  'customers', 
  'contacts',
  'suppliers',
  'properties',
  'sites',
  'addresses',
  'branches',
  'clientbranches',
  'client-branches',
  'settings/branches',
  'settings/clientbranches',
  'settings/engineer',
  'settings/engineers',
  'diary',
  'jobs',
  'estimates',
  'quotes',
  'invoices',
  'resources',
  'staff',
  'engineers',
  'reports',
  'reports/users',
  'reports/engineers',
  'reports/staff',
  'useraddresses',
  'user-addresses',
  'engineeraddresses',
  'settings',
  'settings/users',
  'company',
  'company/settings',
  'locations',
  'offices',
  'depots',
  'users/2',
  'users/6',
  'user/2',
  'user/6',
  'users/2/address',
  'users/2/details',
  'users/2/profile',
  'settings/users/2',
  'engineer/2',
  'engineers/2',
  'staff/2',
  'resources/2',
];

function findPostcodeFields(obj: any, path: string = ''): string[] {
  const fields: string[] = [];
  if (!obj || typeof obj !== 'object') return fields;
  
  for (const [key, value] of Object.entries(obj)) {
    const currentPath = path ? `${path}.${key}` : key;
    const lowerKey = key.toLowerCase();
    
    if (lowerKey.includes('postcode') || lowerKey.includes('postal') || lowerKey.includes('zipcode') || lowerKey === 'zip') {
      if (value !== null && value !== undefined && value !== '') {
        fields.push(`${currentPath}=${value}`);
      }
    }
    
    if (typeof value === 'object' && value !== null) {
      fields.push(...findPostcodeFields(value, currentPath));
    }
  }
  
  return fields;
}

export async function deepDiscoverPostcodes(
  settings: AppSettings,
  client: CommusoftClient
): Promise<DeepDiscoveryResult[]> {
  const results: DeepDiscoveryResult[] = [];
  
  console.log('[DeepDiscovery] Starting comprehensive endpoint search for postcode data...');
  
  for (const endpoint of COLLECTION_ENDPOINTS) {
    try {
      console.log(`[DeepDiscovery] Checking: ${endpoint}`);
      const records = await client.list(endpoint, { maxresults: 10 });
      
      if (!records || records.length === 0) {
        results.push({ endpoint, status: 'no_data', postcodeFields: [] });
        continue;
      }
      
      const allPostcodeFields: string[] = [];
      for (const record of records.slice(0, 5)) {
        const fields = findPostcodeFields(record);
        allPostcodeFields.push(...fields);
      }
      
      const uniqueFields = [...new Set(allPostcodeFields)];
      
      if (uniqueFields.length > 0) {
        console.log(`[DeepDiscovery] FOUND postcodes in ${endpoint}: ${uniqueFields.slice(0, 3).join(', ')}`);
      }
      
      results.push({
        endpoint,
        status: 'success',
        postcodeFields: uniqueFields,
        sampleData: uniqueFields.length > 0 ? records[0] : undefined,
      });
      
    } catch (e: any) {
      results.push({
        endpoint,
        status: 'error',
        postcodeFields: [],
        error: e?.message?.substring(0, 100),
      });
    }
    
    await new Promise(r => setTimeout(r, 100));
  }
  
  return results;
}
