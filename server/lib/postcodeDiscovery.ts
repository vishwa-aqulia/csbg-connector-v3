import { CommusoftClient } from './commusoftClient';
import type { AppSettings } from './settings';

export interface PostcodeDiscoveryResult {
  endpoint: string;
  success: boolean;
  recordCount?: number;
  postcodeField?: string;
  sampleRecords?: any[];
  linkableField?: string;
  error?: string;
}

const ENDPOINTS_TO_CHECK = [
  'users',
  'contacts',
  'customers',
  'suppliers',
  'addresses',
  'userAddresses',
  'user_addresses',
  'properties',
  'sites',
  'locations',
  'engineers',
  'diary',
  'jobs',
  'estimates',
  'quotes',
  'invoices',
  'reports/users',
  'v1/users',
  'v1/contacts',
  'v1/customers',
];

const POSTCODE_FIELD_NAMES = [
  'postcode', 'Postcode', 'PostCode', 'post_code', 'PostalCode', 'postalcode',
  'zip', 'Zip', 'zipcode', 'ZipCode', 'zip_code',
  'mailingpostcode', 'mailing_postcode', 'addresspostcode',
];

const LINKABLE_FIELD_NAMES = [
  'id', 'ID', 'Id', 'userId', 'UserId', 'user_id', 'engineerId', 'engineer_id',
  'email', 'Email', 'username', 'Username',
];

function findFieldInObject(obj: any, fieldNames: string[]): { field: string; value: any } | null {
  if (!obj || typeof obj !== 'object') return null;
  
  for (const key of Object.keys(obj)) {
    if (fieldNames.includes(key) && obj[key] !== null && obj[key] !== undefined && obj[key] !== '') {
      return { field: key, value: obj[key] };
    }
    if (typeof obj[key] === 'object' && obj[key] !== null) {
      const nested = findFieldInObject(obj[key], fieldNames);
      if (nested) {
        return { field: `${key}.${nested.field}`, value: nested.value };
      }
    }
  }
  return null;
}

export async function discoverPostcodeEndpoints(
  settings: AppSettings,
  client: CommusoftClient
): Promise<PostcodeDiscoveryResult[]> {
  const results: PostcodeDiscoveryResult[] = [];
  
  console.log('[PostcodeDiscovery] Starting endpoint discovery...');
  
  for (const endpoint of ENDPOINTS_TO_CHECK) {
    try {
      console.log(`[PostcodeDiscovery] Checking endpoint: ${endpoint}`);
      
      const records = await client.list(endpoint, { maxresults: 5 });
      
      if (!records || records.length === 0) {
        results.push({
          endpoint,
          success: true,
          recordCount: 0,
        });
        continue;
      }
      
      let postcodeField: string | undefined;
      let linkableField: string | undefined;
      const sampleRecords: any[] = [];
      
      for (const record of records.slice(0, 3)) {
        const postcodeResult = findFieldInObject(record, POSTCODE_FIELD_NAMES);
        if (postcodeResult) {
          postcodeField = postcodeResult.field;
        }
        
        const linkableResult = findFieldInObject(record, LINKABLE_FIELD_NAMES);
        if (linkableResult) {
          linkableField = linkableResult.field;
        }
        
        sampleRecords.push({
          ...record,
          _foundPostcode: postcodeResult,
          _foundLinkable: linkableResult,
        });
      }
      
      results.push({
        endpoint,
        success: true,
        recordCount: records.length,
        postcodeField,
        linkableField,
        sampleRecords: postcodeField ? sampleRecords : undefined,
      });
      
      if (postcodeField) {
        console.log(`[PostcodeDiscovery] FOUND postcode field '${postcodeField}' in endpoint '${endpoint}'`);
      }
      
    } catch (e: any) {
      results.push({
        endpoint,
        success: false,
        error: e?.message || String(e),
      });
    }
  }
  
  return results;
}

export function findPostcodeBearingEndpoints(results: PostcodeDiscoveryResult[]): PostcodeDiscoveryResult[] {
  return results.filter(r => r.success && r.postcodeField && r.recordCount && r.recordCount > 0);
}
